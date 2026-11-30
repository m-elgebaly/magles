"""Saved questions and answers: one JSON file per question in data/history/.

A "session" is one question put to a council: every member's full answer and details, plus the
Chair's verdict in verdict mode. Members answer in parallel requests, so writes are locked.
"""
import json
import re
import threading
import time

from config import DATA_DIR

HISTORY_DIR = DATA_DIR / "history"
HISTORY_DIR.mkdir(exist_ok=True)
_lock = threading.Lock()
_SAFE_ID = re.compile(r"^[\w-]{1,64}$")


def _path(sid: str):
    if not _SAFE_ID.match(sid or ""):
        raise ValueError("bad session id")
    return HISTORY_DIR / f"{sid}.json"


def _load(sid: str) -> dict | None:
    p = _path(sid)
    return json.loads(p.read_text(encoding="utf-8")) if p.exists() else None


def _update(sid: str, question: str, council: dict, change) -> None:
    with _lock:
        s = _load(sid) or {"id": sid, "ts": time.strftime("%Y-%m-%d %H:%M:%S"), "question": question,
                           "council": council, "calls": {}, "verdict": None}
        change(s)
        _path(sid).write_text(json.dumps(s, ensure_ascii=False), encoding="utf-8")


def save_member(sid: str, question: str, council: dict, member: dict, prompt: str, result: dict) -> None:
    def change(s):
        s["calls"][member["id"]] = {"member": member, "system_prompt": prompt, "result": result}
    _update(sid, question, council, change)


def save_verdict(sid: str, question: str, council: dict, chair: dict, result: dict) -> None:
    def change(s):
        s["verdict"] = {"chair": chair, "result": result}
    _update(sid, question, council, change)


def save_debate(sid: str, question: str, council: dict, round_no: int, member: dict, result: dict) -> None:
    def change(s):
        rounds = s.setdefault("rounds", [])
        while len(rounds) < round_no:
            rounds.append({})
        rounds[round_no - 1][member["id"]] = {"member": member, "result": result}
    _update(sid, question, council, change)


def save_ballot(sid: str, question: str, council: dict, labels: dict, voter: dict, result: dict) -> None:
    def change(s):
        v = s.setdefault("vote", {"labels": {}, "ballots": {}, "final": None})
        v["labels"] = labels or v["labels"]
        v["ballots"][voter["id"]] = {"member": voter, "result": result}
    _update(sid, question, council, change)


def save_vote_final(sid: str, question: str, council: dict, chair: dict, tally: list, result: dict) -> None:
    def change(s):
        v = s.setdefault("vote", {"labels": {}, "ballots": {}, "final": None})
        v["final"] = {"chair": chair, "tally": tally, "result": result}
    _update(sid, question, council, change)


def _all_results(s: dict) -> list[dict]:
    out = [c["result"] for c in s["calls"].values()]
    out += [x["result"] for r in s.get("rounds") or [] for x in r.values()]
    out += [b["result"] for b in ((s.get("vote") or {}).get("ballots") or {}).values()]
    for extra in ((s.get("verdict") or {}).get("result"), ((s.get("vote") or {}).get("final") or {}).get("result")):
        if extra:
            out.append(extra)
    return out


def _summary(s: dict) -> dict:
    calls = sorted(s["calls"].values(), key=lambda c: c["member"].get("position", 0))
    tokens = sum((r.get("tokens") or {}).get("total") or 0 for r in _all_results(s))
    v = s.get("verdict") or {}
    final = (((s.get("vote") or {}).get("final") or {}).get("result") or {}).get("final") or {}
    return {
        "id": s["id"], "ts": s["ts"], "question": s["question"][:300],
        "council": s.get("council") or {}, "tokens": tokens,
        "members": [{"name": c["member"].get("name"), "provider": c["member"].get("provider"),
                     "ok": c["result"].get("ok")} for c in calls],
        "headline": ((v.get("result") or {}).get("verdict") or {}).get("headline") or final.get("headline"),
    }


def list_sessions(q: str = "", limit: int = 100) -> list[dict]:
    files = sorted(HISTORY_DIR.glob("*.json"), key=lambda p: p.stat().st_mtime, reverse=True)
    out, q = [], q.lower().strip()
    for f in files:
        try:
            s = json.loads(f.read_text(encoding="utf-8"))
        except ValueError:
            continue
        if q and q not in s["question"].lower() and q not in json.dumps(s["calls"]).lower():
            continue
        out.append(_summary(s))
        if len(out) >= limit:
            break
    return out


def get(sid: str) -> dict | None:
    return _load(sid)


def delete(sid: str) -> bool:
    p = _path(sid)
    if p.exists():
        p.unlink()
        return True
    return False
