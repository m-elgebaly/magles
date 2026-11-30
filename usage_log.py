"""Append every call to data/runs.jsonl and total it up for the usage page."""
import json
import time

from config import RUNS_FILE

_TOKEN_KEYS = ("input", "cached", "cache_write", "output", "thinking", "total")


def record(result: dict, message: str, meta: dict | None = None) -> None:
    """meta: {session_id, council, mode, member, role} - who asked what, for the usage page."""
    meta = meta or {}
    entry = {
        "ts": time.strftime("%Y-%m-%d %H:%M:%S"),
        "session_id": meta.get("session_id") or None, "council": meta.get("council") or None,
        "mode": meta.get("mode") or None, "member": meta.get("member") or None,
        "role": meta.get("role") or "member",
        "provider": result["provider"], "model": result["model"], "effort": result["effort"],
        "reported_model": result.get("reported_model"), "reported_effort": result.get("reported_effort"),
        "ok": result["ok"], "duration_s": result["duration_s"], "tokens": result["tokens"],
        "limits": result.get("limits") or [], "plan": result.get("plan"),
        "cost_usd": result.get("cost_usd"), "preview": message[:160],
        "error": (result.get("error") or "")[:200] or None,
    }
    with RUNS_FILE.open("a", encoding="utf-8") as f:
        f.write(json.dumps(entry) + "\n")


def _entries():
    if not RUNS_FILE.exists():
        return []
    out = []
    for line in RUNS_FILE.read_text(encoding="utf-8").splitlines():
        try:
            out.append(json.loads(line))
        except ValueError:
            pass
    return out


def reported_models(provider: str) -> list[str]:
    """Every model id this provider has reported using in past runs."""
    return sorted({e["reported_model"] for e in _entries()
                   if e.get("provider") == provider and e.get("reported_model")})


def _tok(e, k="total"):
    return (e.get("tokens") or {}).get(k) or 0


def stats() -> dict:
    rows, latest_limits, daily, sessions = {}, {}, {}, {}
    entries = _entries()
    for e in entries:
        if e.get("limits"):  # later entries overwrite earlier ones -> most recent wins
            latest_limits[e["provider"]] = {"ts": e["ts"], "plan": e.get("plan"), "limits": e["limits"]}

        model = e.get("reported_model") or e["model"]  # group by what actually answered
        r = rows.setdefault((e["provider"], model), {
            "provider": e["provider"], "model": model, "calls": 0, "errors": 0, "seconds": 0.0,
            "cost_usd": 0.0, **{k: 0 for k in _TOKEN_KEYS}})
        r["calls"] += 1
        r["errors"] += 0 if e.get("ok") else 1
        r["seconds"] += e.get("duration_s") or 0
        r["cost_usd"] += e.get("cost_usd") or 0
        for k in _TOKEN_KEYS:
            r[k] += _tok(e, k)

        day = daily.setdefault(e["ts"][:10], {})
        day[e["provider"]] = day.get(e["provider"], 0) + _tok(e)

        # one session = one question sent to a council (older entries: same second + same text)
        key = e.get("session_id") or f'{e["ts"]}|{e.get("preview")}'
        s = sessions.setdefault(key, {"id": key, "ts": e["ts"], "council": e.get("council"),
                                      "mode": e.get("mode") or "ask", "preview": e.get("preview"),
                                      "calls": [], "total": 0})
        s["calls"].append({"member": e.get("member"), "role": e.get("role") or "member",
                           "provider": e["provider"], "model": model, "ok": e.get("ok"),
                           "total": _tok(e), "duration_s": e.get("duration_s")})
        s["total"] += _tok(e)

    for r in rows.values():
        r["avg_seconds"] = round(r["seconds"] / r["calls"], 1)
        r["cost_usd"] = round(r["cost_usd"], 4)
    return {
        "models": sorted(rows.values(), key=lambda r: -r["total"]),
        "limits": latest_limits,
        "daily": [{"date": d, **v} for d, v in sorted(daily.items())][-30:],
        "sessions": list(sessions.values())[-60:][::-1],
        "totals": {"calls": len(entries), "sessions": len(sessions),
                   "tokens": sum(_tok(e) for e in entries),
                   "errors": sum(1 for e in entries if not e.get("ok"))},
    }
