"""Discover which models each signed-in subscription offers; fall back to editable lists."""
import json
import re
import subprocess
import threading
from concurrent.futures import ThreadPoolExecutor

import usage_log
from auth import find_binary
from config import EFFORTS, PROVIDERS, clean_env, load_settings

_cache: dict = {}
_lock = threading.Lock()


def _model(mid: str, label: str | None = None, efforts=None, default_effort=None) -> dict:
    return {"id": mid, "label": label or mid,
            "efforts": list(EFFORTS) if efforts is None else efforts,
            "default_effort": default_effort, "requires_effort": False}


def _run(argv: list[str]) -> str:
    p = subprocess.run(argv, capture_output=True, text=True, encoding="utf-8", errors="replace",
                       stdin=subprocess.DEVNULL, env=clean_env(), timeout=60)
    if p.returncode != 0:
        raise RuntimeError((p.stderr or p.stdout).strip()[-300:] or f"exit {p.returncode}")
    return p.stdout


def _codex(path: str) -> list[dict]:
    catalog = json.loads(_run([path, "debug", "models"]))
    models = sorted(catalog.get("models", []), key=lambda m: m.get("priority", 99))
    return [_model(m["slug"], m.get("display_name"),
                   [lvl["effort"] if isinstance(lvl, dict) else lvl
                    for lvl in m.get("supported_reasoning_levels") or []] or None,
                   m.get("default_reasoning_level"))
            for m in models if m.get("visibility") == "list"]


_EFFORT_SUFFIX = re.compile(r"^(.+)-(low|medium|high|xhigh|max)$")


def _gemini(path: str) -> list[dict]:
    return _group_by_effort(_run([path, "models"]).splitlines())


def _group_by_effort(lines: list[str]) -> list[dict]:
    """`agy models` prints "slug<TAB>Label" lines, e.g. "gemini-4-neon-high  Gemini 4 Neon (High)".
    Most slugs end in an effort level, so group them: one entry per base model, efforts as options."""
    groups: dict[str, dict] = {}
    for line in lines:
        parts = line.strip().split("\t")
        slug = parts[0].strip()
        if not re.fullmatch(r"[a-z0-9][a-z0-9.\-_]*-[a-z0-9.\-_]+", slug, re.I):
            continue  # e.g. "Fetching available models..."
        label = parts[1].strip() if len(parts) > 1 else slug
        m = _EFFORT_SUFFIX.match(slug)
        if m:
            base, effort = m.groups()
            g = groups.setdefault(base, _model(base, re.sub(r"\s*\([^)]*\)$", "", label), []))
            g["efforts"].append(effort)
            g["requires_effort"] = True  # agy only accepts the full slug, so an effort must be picked
        else:
            groups.setdefault(slug, _model(slug, label, []))
    if not groups:
        raise RuntimeError("could not read any model names from `agy models`")
    for g in groups.values():
        g["efforts"].sort(key=EFFORTS.index)
        if g["efforts"]:
            g["default_effort"] = "medium" if "medium" in g["efforts"] else g["efforts"][0]
    return list(groups.values())


def _claude_models() -> list[dict]:
    """Claude Code has no model-list command: offer the aliases (they always point at the
    newest model), known full ids, and every model a past run reported back."""
    models = [_model(a, f"{a} (latest)") for a in PROVIDERS["claude"]["fallback_models"]]
    seen = set(PROVIDERS["claude"]["known_models"]) | set(usage_log.reported_models("claude"))
    models += [_model(m) for m in sorted(seen, reverse=True)]
    return models


_LIVE = {"codex": _codex, "gemini": _gemini}


def discover(pid: str) -> dict:
    extra = load_settings()["extra_models"].get(pid, [])
    result = {"provider": pid, "source": "fallback", "error": None, "models": []}
    path = find_binary(pid)
    if path and pid in _LIVE:
        try:
            result["models"] = _LIVE[pid](path)
            result["source"] = "live"
        except Exception as e:
            result["error"] = str(e)
    if not result["models"]:
        fallback = PROVIDERS[pid]["fallback_models"]
        if pid == "claude":
            result["models"], result["source"] = _claude_models(), "aliases + models seen in runs"
        elif pid == "gemini":
            result["models"] = _group_by_effort(fallback)
        else:
            result["models"] = [_model(m) for m in fallback]
    # models you typed in yourself are always offered
    known = {m["id"] for m in result["models"]}
    result["models"] += [_model(m, f"{m} (custom)") for m in extra if m not in known]
    return result


def get_all(refresh: bool = False) -> dict:
    """Cached model lists; the first call (made at app startup) or refresh=True re-discovers."""
    with _lock:
        if refresh or not _cache:
            with ThreadPoolExecutor(len(PROVIDERS)) as pool:
                results = list(pool.map(discover, PROVIDERS))
            _cache.clear()
            _cache.update({r["provider"]: r for r in results})
        return dict(_cache)
