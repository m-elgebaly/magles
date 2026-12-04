"""FastAPI app: serves the page (index.html + static/) and a small JSON API. Run:  python app.py"""
import asyncio
import threading
from concurrent.futures import ThreadPoolExecutor
from contextlib import asynccontextmanager
from pathlib import Path

import uvicorn
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import auth
import discovery
import history
import modes
import runner
import usage_log
from config import HOST, PORT, PROVIDERS, clean_council, clean_personas, load_settings, save_settings

ROOT = Path(__file__).parent


@asynccontextmanager
async def lifespan(app):
    # discover models in the background so the page opens straight away
    threading.Thread(target=discovery.get_all, kwargs={"refresh": True}, daemon=True).start()
    yield


app = FastAPI(title="Magles", lifespan=lifespan)
app.mount("/static", StaticFiles(directory=ROOT / "static"), name="static")
_ALLOWED_HOSTS = {f"127.0.0.1:{PORT}", f"localhost:{PORT}"}


@app.middleware("http")
async def local_only(request: Request, call_next):
    # This app runs programs on your machine. Block other websites from calling it:
    # the Host check stops DNS rebinding, and the custom header on writes forces a CORS
    # preflight that this server never approves.
    if request.headers.get("host") not in _ALLOWED_HOSTS:
        return JSONResponse({"error": "forbidden host"}, status_code=403)
    if request.method not in ("GET", "HEAD") and request.headers.get("x-llmc") != "1":
        return JSONResponse({"error": "missing x-llmc header"}, status_code=403)
    response = await call_next(request)
    # Make the browser re-check the page and its scripts on every load (a cheap ETag check on
    # localhost); otherwise it can keep running an old copy of a JS module after an update.
    if request.url.path == "/" or request.url.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache"
    return response


class Target(BaseModel):
    provider: str
    model: str
    effort: str = ""
    name: str = ""                     # the member's name in the council (for logs / verdict)
    system_prompt: str | None = None   # None = use the shared system prompt
    member_id: str = ""                # for saved history
    persona: str = ""
    position: int = 0


class RunRequest(BaseModel):
    system_prompt: str = ""
    message: str
    targets: list[Target]
    session_id: str = ""
    council: str = ""
    council_id: str = ""
    theme: str = ""
    mode: str = "ask"


def _council_meta(req) -> dict:
    return {"id": getattr(req, "council_id", ""), "name": req.council,
            "mode": getattr(req, "mode", "verdict"), "theme": getattr(req, "theme", "")}


class Answer(BaseModel):
    name: str
    model: str = ""
    text: str = ""
    ok: bool = True


class VerdictRequest(BaseModel):
    question: str
    answers: list[Answer]
    orchestrator: Target
    session_id: str = ""
    council: str = ""
    council_id: str = ""
    theme: str = ""
    mode: str = "verdict"            # "debate" when it closes a debate


class Named(BaseModel):
    name: str = ""
    text: str = ""


class DebateTurn(BaseModel):
    question: str
    member: Target                    # includes the member's own system prompt
    own: str = ""
    others: list[Named]
    round: int = 1
    rounds: int = 1
    session_id: str = ""
    council: str = ""
    council_id: str = ""
    theme: str = ""
    mode: str = "debate"


class Labelled(BaseModel):
    label: str
    text: str = ""
    avg: float | None = None
    best_votes: int = 0


class Ballot(BaseModel):
    question: str
    voter: Target
    answers: list[Labelled]           # never names: the vote is blind
    labels: dict[str, str] = {}       # member_id -> label, only for saved history
    session_id: str = ""
    council: str = ""
    council_id: str = ""
    theme: str = ""
    mode: str = "vote"


class VoteFinal(BaseModel):
    question: str
    answers: list[Labelled]
    orchestrator: Target
    tally: list[dict] = []
    session_id: str = ""
    council: str = ""
    council_id: str = ""
    theme: str = ""
    mode: str = "vote"


def _meta(req, name, role):
    return {"session_id": req.session_id, "council": req.council,
            "mode": getattr(req, "mode", "verdict"), "member": name, "role": role}


@app.get("/")
def index():
    return FileResponse(ROOT / "index.html")


@app.get("/api/status")
def get_status():
    with ThreadPoolExecutor(len(PROVIDERS)) as pool:
        return list(pool.map(auth.status, PROVIDERS))


@app.post("/api/login/{pid}")
def login(pid: str):
    if pid not in PROVIDERS:
        raise HTTPException(404, "unknown provider")
    return auth.open_login(pid)


@app.get("/api/models")
def get_models(refresh: bool = False):
    return discovery.get_all(refresh=refresh)


@app.get("/api/settings")
def get_settings():
    return load_settings()


@app.put("/api/settings")
def put_settings(settings: dict):
    """Partial update: send only the keys you want to change."""
    current = load_settings()
    if isinstance(settings.get("councils"), list):
        councils = [c for c in map(clean_council, settings["councils"]) if c]
        if councils:
            current["councils"] = councils
    ids = [c["id"] for c in current["councils"]]
    if settings.get("active_council") in ids:
        current["active_council"] = settings["active_council"]
    elif current["active_council"] not in ids:
        current["active_council"] = ids[0]
    for pid, models in (settings.get("extra_models") or {}).items():
        if pid in PROVIDERS:
            current["extra_models"][pid] = sorted({str(m).strip() for m in models if str(m).strip()})
    if isinstance(settings.get("personas"), list):
        current["personas"] = clean_personas(settings["personas"])
    if "web_search" in settings:
        current["web_search"] = bool(settings["web_search"])
    save_settings(current)
    return current


@app.post("/api/run")
async def run(req: RunRequest):
    if not req.message.strip():
        raise HTTPException(400, "message is empty")
    if not req.targets:
        raise HTTPException(400, "pick at least one member")
    results = await runner.run_many([t.model_dump() for t in req.targets],
                                    req.system_prompt, req.message)
    for t, r in zip(req.targets, results):
        r["name"] = t.name
        usage_log.record(r, req.message, _meta(req, t.name, "member"))
        if req.session_id:
            member = {"id": t.member_id or f"m{t.position}", "name": t.name, "provider": t.provider,
                      "model": t.model, "effort": t.effort, "persona": t.persona, "position": t.position}
            prompt = req.system_prompt if t.system_prompt is None else t.system_prompt
            _safe(history.save_member, req.session_id, req.message, _council_meta(req), member, prompt, r)
    return results


@app.post("/api/verdict")
async def verdict(req: VerdictRequest):
    o = req.orchestrator
    result = await asyncio.to_thread(modes.verdict, req.question,
                                     [a.model_dump() for a in req.answers], o.model_dump(), req.mode)
    result["name"] = o.name
    usage_log.record(result, req.question, _meta(req, o.name, "orchestrator"))
    if req.session_id:
        chair = {"name": o.name, "provider": o.provider, "model": o.model, "effort": o.effort}
        _safe(history.save_verdict, req.session_id, req.question, _council_meta(req), chair, result)
    return result


def _member(t: Target) -> dict:
    return {"id": t.member_id or t.name, "name": t.name, "provider": t.provider, "model": t.model,
            "effort": t.effort, "persona": t.persona, "position": t.position}


@app.post("/api/debate/turn")
async def debate_turn(req: DebateTurn):
    m = req.member
    result = await asyncio.to_thread(modes.debate_turn, req.question, m.model_dump(), req.own,
                                     [o.model_dump() for o in req.others], req.round, req.rounds)
    result["name"] = m.name
    usage_log.record(result, req.question, _meta(req, m.name, f"debate round {req.round}"))
    if req.session_id:
        _safe(history.save_debate, req.session_id, req.question, _council_meta(req), req.round, _member(m), result)
    return result


@app.post("/api/vote/ballot")
async def vote_ballot(req: Ballot):
    v = req.voter
    result = await asyncio.to_thread(modes.ballot, req.question, v.model_dump(), [a.model_dump() for a in req.answers])
    result["name"] = v.name
    usage_log.record(result, req.question, _meta(req, v.name, "voter"))
    if req.session_id:
        _safe(history.save_ballot, req.session_id, req.question, _council_meta(req), req.labels, _member(v), result)
    return result


@app.post("/api/vote/final")
async def vote_final(req: VoteFinal):
    o = req.orchestrator
    result = await asyncio.to_thread(modes.vote_final, req.question, [a.model_dump() for a in req.answers], o.model_dump())
    result["name"] = o.name
    usage_log.record(result, req.question, _meta(req, o.name, "orchestrator"))
    if req.session_id:
        chair = {"name": o.name, "provider": o.provider, "model": o.model, "effort": o.effort}
        _safe(history.save_vote_final, req.session_id, req.question, _council_meta(req), chair, req.tally, result)
    return result


def _safe(fn, *args):
    """History is a convenience: a failed save must never lose the answer you're waiting for."""
    try:
        fn(*args)
    except Exception as e:
        print(f"history not saved: {e}")


@app.get("/api/history")
def list_history(q: str = "", limit: int = 100):
    return history.list_sessions(q, min(max(limit, 1), 500))


@app.get("/api/history/{sid}")
def get_history(sid: str):
    try:
        s = history.get(sid)
    except ValueError:
        s = None
    if not s:
        raise HTTPException(404, "not found")
    return s


@app.delete("/api/history/{sid}")
def delete_history(sid: str):
    try:
        return {"deleted": history.delete(sid)}
    except ValueError:
        raise HTTPException(400, "bad id")


@app.get("/api/stats")
def get_stats():
    return usage_log.stats()


if __name__ == "__main__":
    print(f"Magles on http://{HOST}:{PORT}")
    uvicorn.run(app, host=HOST, port=PORT)
