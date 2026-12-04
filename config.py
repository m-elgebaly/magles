"""Static configuration and user settings (defaults per provider, extra models)."""
import json
import os
from pathlib import Path

ROOT = Path(__file__).parent
DATA_DIR = ROOT / "data"
DATA_DIR.mkdir(exist_ok=True)
SETTINGS_FILE = DATA_DIR / "settings.json"
RUNS_FILE = DATA_DIR / "runs.jsonl"

HOST = "127.0.0.1"   # never expose this app on the network: it runs local programs
PORT = 8765
RUN_TIMEOUT_S = 300  # per provider, per message
DEFAULT_SYSTEM_PROMPT = "You are a helpful assistant."

EFFORTS = ["low", "medium", "high", "xhigh", "max"]

# Env vars that would make a CLI bill an API key instead of the subscription.
API_ENV_VARS = [
    "ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "ANTHROPIC_BASE_URL",
    "CLAUDE_CODE_USE_BEDROCK", "CLAUDE_CODE_USE_VERTEX", "CLAUDE_CODE_USE_FOUNDRY",
    "OPENAI_API_KEY", "CODEX_API_KEY", "OPENAI_BASE_URL",
    "GEMINI_API_KEY", "GOOGLE_API_KEY", "GOOGLE_GENAI_USE_VERTEXAI",
    "GOOGLE_APPLICATION_CREDENTIALS",
]

PROVIDERS = {
    "claude": {
        "label": "Claude",
        "login_args": ["auth", "login"],
        # Claude Code has no model-list command: these aliases always point at the latest models,
        # plus full ids; models that runs report back get added automatically.
        "fallback_models": ["fable", "opus", "sonnet", "haiku"],
        "known_models": ["claude-fable-5-2", "claude-opus-5-5", "claude-sonnet-5-5", "claude-haiku-5-5"],
        "default_model": "sonnet",
        "default_effort": "medium",
    },
    "codex": {
        "label": "OpenAI (Codex)",
        "login_args": ["login"],
        "fallback_models": ["gpt-6-astra", "gpt-5.6-sol", "gpt-5.6-terra", "gpt-5.6-luna"],
        "default_model": "gpt-5.6-terra",
        "default_effort": "medium",
        # Codex features turned off per call so plugin/tool definitions don't eat tokens.
        "disable_features": [
            "apps", "browser_use", "browser_use_external", "computer_use", "image_generation",
            "plugins", "remote_plugin", "multi_agent", "goals", "hooks", "skill_search",
            "tool_suggest", "in_app_browser", "personality", "memories", "shell_tool",
            "unified_exec", "view_image", "sleep_tool",
        ],
    },
    "gemini": {
        "label": "Gemini (Antigravity)",
        "login_args": [],  # agy has no login command: an interactive session signs you in
        # agy model names include the effort ("gemini-3.8-flash-medium"); the app groups them
        # into base model + effort. These are only used if `agy models` fails.
        "fallback_models": ["gemini-3.8-flash-medium"],
        "default_model": "gemini-3.8-flash",
        "default_effort": "medium",
    },
}


def clean_env() -> dict:
    """Current environment minus anything that would switch a CLI to API-key billing."""
    return {k: v for k, v in os.environ.items() if k.upper() not in API_ENV_VARS}


MODES = ("ask", "verdict", "debate", "vote")  # see modes.py and static/js/flows.js
PROMPT_MODES = ("shared", "individual")
CHAMBER_THEMES = ("walnut", "marble", "nebula", "garden")
REPLY_STYLES = ("", "brief", "tldr", "bullets", "steps", "detailed")
_DEFAULT_NAMES = {"claude": "Claude", "codex": "ChatGPT", "gemini": "Gemini"}


def clean_personas(items) -> list[dict]:
    """Your own saved personas (the built-in library lives in static/js/personas.js)."""
    out = []
    for p in (items or [])[:200]:
        if isinstance(p, dict) and str(p.get("name", "")).strip() and str(p.get("prompt", "")).strip():
            out.append({"id": _s(p.get("id"), 40) or _id("p"), "name": _s(p.get("name"), 40).strip(),
                        "prompt": _s(p.get("prompt"), 20000)})
    return out


def _id(prefix: str) -> str:
    return f"{prefix}-{os.urandom(4).hex()}"


def default_member(pid: str, name: str | None = None) -> dict:
    p = PROVIDERS[pid]
    return {"id": _id("m"), "name": name or _DEFAULT_NAMES[pid], "provider": pid,
            "model": p["default_model"], "effort": p["default_effort"], "enabled": True,
            "persona": "", "system_prompt": ""}


def default_council(name: str = "The Council") -> dict:
    return {"id": _id("c"), "name": name, "mode": "ask", "theme": "walnut", "reply_style": "", "rounds": 1,
            "prompt_mode": "shared", "persona": "", "system_prompt": DEFAULT_SYSTEM_PROMPT,
            "members": [default_member(pid) for pid in PROVIDERS],
            "orchestrator": {"name": "The Chair", "provider": "claude", "model": "opus",
                             "effort": "medium"}}


def _s(v, limit=200) -> str:
    return str(v if v is not None else "")[:limit]


def clean_council(c: dict) -> dict | None:
    """Validate a council coming from the page (or an old settings file)."""
    if not isinstance(c, dict):
        return None
    members = []
    for m in (c.get("members") or [])[:24]:
        if isinstance(m, dict) and m.get("provider") in PROVIDERS:
            members.append({"id": _s(m.get("id"), 40) or _id("m"), "name": _s(m.get("name"), 40) or
                            _DEFAULT_NAMES[m["provider"]], "provider": m["provider"],
                            "model": _s(m.get("model"), 100).strip(), "effort": _s(m.get("effort"), 20),
                            "enabled": bool(m.get("enabled", True)),
                            "persona": _s(m.get("persona"), 60),
                            "system_prompt": _s(m.get("system_prompt"), 20000)})
    o = c.get("orchestrator") if isinstance(c.get("orchestrator"), dict) else {}
    return {"id": _s(c.get("id"), 40) or _id("c"), "name": _s(c.get("name"), 60) or "Council",
            "mode": c.get("mode") if c.get("mode") in MODES else "ask",
            "theme": c.get("theme") if c.get("theme") in CHAMBER_THEMES else "walnut",
            "rounds": max(1, min(3, int(c.get("rounds") or 1))) if str(c.get("rounds") or 1).isdigit() else 1,
            "reply_style": c.get("reply_style") if c.get("reply_style") in REPLY_STYLES else "",
            "prompt_mode": c.get("prompt_mode") if c.get("prompt_mode") in PROMPT_MODES else "shared",
            "persona": _s(c.get("persona"), 60),
            "system_prompt": _s(c.get("system_prompt"), 20000),
            "members": members,
            "orchestrator": {"name": _s(o.get("name"), 40) or "The Chair",
                             "provider": o.get("provider") if o.get("provider") in PROVIDERS else "claude",
                             "model": _s(o.get("model"), 100).strip() or "opus",
                             "effort": _s(o.get("effort"), 20)}}


def _default_settings() -> dict:
    council = default_council()
    return {
        "councils": [council],
        "active_council": council["id"],
        # Model ids you typed yourself, offered in the model list from then on.
        "extra_models": {pid: [] for pid in PROVIDERS},
        "personas": [],
        "web_search": False,  # let every model look things up online (see runner.py)
    }


def load_settings() -> dict:
    s = _default_settings()
    if SETTINGS_FILE.exists():
        saved = json.loads(SETTINGS_FILE.read_text(encoding="utf-8"))
        councils = [c for c in map(clean_council, saved.get("councils") or []) if c]
        if not councils and isinstance(saved.get("targets"), list):  # settings from the first version
            c = default_council()
            c["system_prompt"] = saved.get("system_prompt", c["system_prompt"])
            c["members"] = [{**default_member(t["provider"]), "model": t.get("model", ""),
                             "effort": t.get("effort", ""), "enabled": t.get("enabled", True)}
                            for t in saved["targets"] if t.get("provider") in PROVIDERS]
            councils = [c]
        if councils:
            s["councils"] = councils
            ids = [c["id"] for c in councils]
            s["active_council"] = saved.get("active_council") if saved.get("active_council") in ids else ids[0]
        for pid, models in (saved.get("extra_models") or {}).items():
            if pid in PROVIDERS:
                s["extra_models"][pid] = list(models)
        s["personas"] = clean_personas(saved.get("personas"))
        s["web_search"] = bool(saved.get("web_search"))
    return s


def save_settings(s: dict) -> None:
    SETTINGS_FILE.write_text(json.dumps(s, indent=2), encoding="utf-8")
