"""Run one message against one or more providers in parallel and normalise their output.

Every result has:
  model / effort                   what you asked for
  reported_model / reported_effort what the provider says it actually used (None = not reported)
  limits                           plan usage the provider reported, e.g. [{name, used_percent, resets_at}]
  tokens                           input (cached included), cached, cache_write, output, thinking, total
"""
import asyncio
import datetime as dt
import glob
import json
import os
import re
import subprocess
import tempfile
import time
import tomllib
from pathlib import Path

from auth import find_binary
from config import EFFORTS, PROVIDERS, RUN_TIMEOUT_S, clean_env

_SAFE_MODEL = re.compile(r"^[A-Za-z0-9][\w.\-:\[\]/]*$")
_ALLOWED_EFFORTS = set(EFFORTS) | {"ultra", "minimal", "none"}


def _tokens(**kw) -> dict:
    t = {k: kw.get(k) for k in ("input", "cached", "cache_write", "output", "thinking", "total")}
    if t["total"] is None and t["input"] is not None and t["output"] is not None:
        t["total"] = t["input"] + t["output"]
    return t


def _json_lines(stdout: str):
    for line in stdout.splitlines():
        line = line.strip()
        if line.startswith("{"):
            try:
                yield json.loads(line)
            except ValueError:
                pass


def _window_name(minutes) -> str:
    if not minutes:
        return "window"
    return f"{round(minutes / 1440)}-day" if minutes >= 1440 else f"{round(minutes / 60)}-hour"


# ---------- Claude ----------

def _claude_cmd(bin_, model, effort, system_prompt, message, workdir):
    sp_file = Path(workdir) / "system_prompt.md"
    sp_file.write_text(system_prompt, encoding="utf-8")
    argv = [bin_, "-p", "--output-format", "stream-json", "--verbose", "--model", model,
            "--system-prompt-file", str(sp_file),
            "--tools", "", "--strict-mcp-config", "--disable-slash-commands",
            "--setting-sources", "", "--no-session-persistence", "--permission-prompts", "none"]
    if effort:
        argv += ["--effort", effort]
    return argv, message, "replaced"


def _claude_parse(stdout, stderr, rc, model, effort):
    init, final, limits = {}, None, []
    for ev in _json_lines(stdout):
        t = ev.get("type")
        if t == "system" and ev.get("subtype") == "init":
            init = ev
        elif t == "rate_limit_event":
            windows = (ev.get("rate_limit_info") or {}).get("unifiedWindows") or {}
            limits = [{"name": name.replace("_", "-").replace("five", "5").replace("seven", "7"),
                       "used_percent": round((w.get("utilization") or 0) * 100, 1),
                       "resets_at": w.get("resetsAt")} for name, w in windows.items()]
        elif t == "result":
            final = ev
    if final is None:
        raise ValueError(stderr.strip()[-500:] or f"claude exited with {rc} and no result")
    # modelUsage covers every request the run made (including small side calls), so it is
    # the honest number for what your plan was charged.
    mu = final.get("modelUsage") or {}
    if mu:
        s = lambda k: sum(v.get(k) or 0 for v in mu.values())
        cached, write = s("cacheReadInputTokens"), s("cacheCreationInputTokens")
        tokens = _tokens(input=s("inputTokens") + cached + write, cached=cached, cache_write=write,
                         output=s("outputTokens"), thinking=s("thinkingTokens"))
    else:
        u = final.get("usage") or {}
        cached, write = u.get("cache_read_input_tokens", 0), u.get("cache_creation_input_tokens", 0)
        tokens = _tokens(input=u.get("input_tokens", 0) + cached + write, cached=cached,
                         cache_write=write, output=u.get("output_tokens"),
                         thinking=(u.get("output_tokens_details") or {}).get("thinking_tokens"))
    err = final.get("result") if final.get("is_error") else None
    return {"text": "" if err else final.get("result", ""), "error": err, "tokens": tokens,
            "reported_model": init.get("model") or (next(iter(mu)) if mu else None),
            "reported_effort": init.get("effort"),  # Claude Code doesn't report effort today
            "models_used": list(mu), "limits": limits, "cost_usd": final.get("total_cost_usd")}


# ---------- Codex ----------

def _codex_mcp_off() -> list[str]:
    """Turn off every MCP server in your Codex config for this run (they add tool tokens)."""
    cfg = _codex_home() / "config.toml"
    try:
        servers = tomllib.loads(cfg.read_text(encoding="utf-8")).get("mcp_servers", {})
    except Exception:
        return []
    args = []
    for name in servers:
        if re.fullmatch(r"[\w-]+", name):  # Codex's -c dotted paths don't accept quoted keys
            args += ["-c", f"mcp_servers.{name}.enabled=false"]
    return args


def _codex_home() -> Path:
    return Path(os.environ.get("CODEX_HOME", Path.home() / ".codex"))


def _codex_cmd(bin_, model, effort, system_prompt, message, workdir):
    sp_file = Path(workdir) / "system_prompt.md"
    sp_file.write_text(system_prompt, encoding="utf-8")
    # Not --ephemeral: the saved session is the only place Codex records the model/effort it
    # really used and your plan usage. We read it and then delete it (see _codex_session).
    argv = [bin_, "exec", "--json", "--skip-git-repo-check", "-s", "read-only",
            "-m", model, "-c", f"model_instructions_file={json.dumps(str(sp_file))}"]
    if effort:
        argv += ["-c", f'model_reasoning_effort="{effort}"']
    for feat in PROVIDERS["codex"]["disable_features"]:
        argv += ["--disable", feat]
    argv += _codex_mcp_off() + ["-"]  # "-" = read the prompt from stdin
    return argv, message, "replaced"


def _codex_session(thread_id: str) -> dict:
    """Read model/effort/plan usage from Codex's saved session file, then delete the session."""
    out = {"reported_model": None, "reported_effort": None, "limits": []}
    sessions = _codex_home() / "sessions"
    days = {d.strftime("%Y/%m/%d") for d in (dt.datetime.now(), dt.datetime.now(dt.timezone.utc),
                                             dt.datetime.now() - dt.timedelta(days=1))}
    files = [f for d in days for f in glob.glob(str(sessions / d / f"*{thread_id}*.jsonl"))] or \
        glob.glob(str(sessions / "**" / f"*{thread_id}*.jsonl"), recursive=True)
    if files:
        for line in Path(files[0]).read_text(encoding="utf-8", errors="replace").splitlines():
            try:
                ev = json.loads(line)
            except ValueError:
                continue
            p = ev.get("payload") or {}
            if ev.get("type") == "turn_context":
                out["reported_model"] = p.get("model")
                out["reported_effort"] = p.get("effort") or p.get("reasoning_effort")
            elif p.get("type") == "token_count" and p.get("rate_limits"):
                rl = p["rate_limits"]
                out["limits"] = [{"name": _window_name(w.get("window_minutes")),
                                  "used_percent": w.get("used_percent"), "resets_at": w.get("resets_at")}
                                 for w in (rl.get("primary"), rl.get("secondary")) if w]
                if rl.get("plan_type"):
                    out["plan"] = rl["plan_type"]
    subprocess.run([find_binary("codex"), "delete", "--force", thread_id], capture_output=True,
                   stdin=subprocess.DEVNULL, env=clean_env(), timeout=30)
    return out


def _codex_error_text(raw):
    try:  # errors often arrive as a JSON string inside the message
        inner = json.loads(raw)
        return (inner.get("error") or {}).get("message") or raw
    except (ValueError, TypeError, AttributeError):
        return raw


def _codex_parse(stdout, stderr, rc, model, effort):
    text, err, thread_id = "", None, None
    totals = {"input": 0, "cached": 0, "cache_write": 0, "output": 0, "thinking": 0}
    for ev in _json_lines(stdout):
        t = ev.get("type")
        item = ev.get("item") or {}
        if t == "thread.started":
            thread_id = ev.get("thread_id")
        elif t == "item.completed" and item.get("type") == "agent_message":
            text = item.get("text", "")
        elif t == "turn.completed":
            u = ev.get("usage") or {}
            totals["input"] += u.get("input_tokens", 0)
            totals["cached"] += u.get("cached_input_tokens", 0)
            totals["cache_write"] += u.get("cache_write_input_tokens", 0)
            totals["output"] += u.get("output_tokens", 0)
            totals["thinking"] += u.get("reasoning_output_tokens", 0)
        elif t == "turn.failed":
            err = _codex_error_text((ev.get("error") or {}).get("message", "turn failed"))
        elif t == "error" and not err:
            err = _codex_error_text(ev.get("message", "error"))
    if rc != 0 and not err:
        err = stderr.strip()[-500:] or f"codex exited with {rc}"
    result = {"text": text, "error": err, "tokens": _tokens(**totals), "models_used": [],
              "cost_usd": None, "reported_model": None, "reported_effort": None, "limits": []}
    if thread_id and re.fullmatch(r"[0-9a-fA-F-]{36}", thread_id):
        try:
            result.update(_codex_session(thread_id))
        except Exception:
            pass  # the answer still counts even if the session file can't be read
    return result


# ---------- Gemini (Antigravity CLI) ----------

def _gemini_cmd(bin_, model, effort, system_prompt, message, workdir):
    # agy puts the effort in the model name (gemini-4-neon-high) and rejects --effort for those,
    # so the app shows base model + effort and joins them back here.
    if effort and not model.endswith(f"-{effort}"):
        model = f"{model}-{effort}"
    # agy has no system-prompt flag, so the system prompt is put in front of the message.
    prompt = f"{system_prompt}\n\n---\n\n{message}" if system_prompt.strip() else message
    argv = [bin_, "-p", prompt, "--output-format", "stream-json", "--model", model,
            "--print-timeout", f"{RUN_TIMEOUT_S}s", "--disable-slash-commands"]
    return argv, None, "prepended"


def _gemini_parse(stdout, stderr, rc, model, effort):
    init, final = {}, None
    for ev in _json_lines(stdout):
        if "init" in ev or ev.get("type") == "init":
            init = ev.get("init") or ev
        if "result" in ev and isinstance(ev["result"], dict):
            final = ev["result"]
        elif ev.get("type") == "result":
            final = ev
        elif "status" in ev and "response" in ev:  # plain json envelope
            final = ev
    if final is None:
        raise ValueError(stderr.strip()[-500:] or "agy printed no result")
    u = final.get("usage") or {}
    err = None
    if final.get("status") != "SUCCESS":
        e = final.get("error")
        err = (e.get("message") if isinstance(e, dict) else e) or f"status {final.get('status')}"
    reported = init.get("model")
    m = re.search(r"-(low|medium|high|xhigh|max)$", reported or "")
    return {"text": final.get("response") or "", "error": err,
            "tokens": _tokens(input=u.get("input_tokens"), cached=u.get("cache_read_tokens"),
                              output=u.get("output_tokens"), thinking=u.get("thinking_tokens"),
                              total=u.get("total_tokens")),
            "reported_model": reported, "reported_effort": m.group(1) if m else None,
            "models_used": [], "limits": [], "cost_usd": None}


_ADAPTERS = {
    "claude": (_claude_cmd, _claude_parse),
    "codex": (_codex_cmd, _codex_parse),
    "gemini": (_gemini_cmd, _gemini_parse),
}


def run_one(provider: str, model: str, effort: str, system_prompt: str, message: str) -> dict:
    result = {"provider": provider, "model": model, "effort": effort or "default", "ok": False,
              "text": "", "error": None, "tokens": _tokens(), "duration_s": None,
              "system_prompt_mode": None, "reported_model": None, "reported_effort": None,
              "models_used": [], "limits": [], "cost_usd": None}
    if provider not in _ADAPTERS:
        return {**result, "error": f"unknown provider {provider}"}
    if not _SAFE_MODEL.match(model or ""):
        return {**result, "error": f"invalid model name: {model!r}"}
    if effort and effort not in _ALLOWED_EFFORTS:
        return {**result, "error": f"invalid effort: {effort!r}"}
    bin_ = find_binary(provider)
    if not bin_:
        return {**result, "error": f"{PROVIDERS[provider]['label']} CLI is not installed"}

    build, parse = _ADAPTERS[provider]
    start = time.monotonic()
    with tempfile.TemporaryDirectory(prefix="llmc-", ignore_cleanup_errors=True) as workdir:
        argv, stdin_text, sp_mode = build(bin_, model, effort, system_prompt, message, workdir)
        result["system_prompt_mode"] = sp_mode
        try:
            p = subprocess.run(argv, cwd=workdir, env=clean_env(), capture_output=True, text=True,
                               encoding="utf-8", errors="replace", timeout=RUN_TIMEOUT_S,
                               input=stdin_text,
                               stdin=None if stdin_text is not None else subprocess.DEVNULL)
            result.update(parse(p.stdout, p.stderr, p.returncode, model, effort))
        except subprocess.TimeoutExpired:
            result["error"] = f"timed out after {RUN_TIMEOUT_S}s"
        except Exception as e:
            result["error"] = f"could not read output: {e}"
    result["duration_s"] = round(time.monotonic() - start, 2)
    result["ok"] = result["error"] is None
    return result


async def run_many(targets: list[dict], system_prompt: str, message: str) -> list[dict]:
    """targets: [{provider, model, effort, system_prompt?}] -> results in the same order, run in
    parallel. A target's own system_prompt (if not None) replaces the shared one."""
    jobs = [asyncio.to_thread(run_one, t["provider"], t["model"], t.get("effort") or "",
                              system_prompt if t.get("system_prompt") is None else t["system_prompt"],
                              message) for t in targets]
    return await asyncio.gather(*jobs)
