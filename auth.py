"""Find each CLI, report whether it is signed in to a subscription, and open its sign-in flow."""
import glob
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

from config import PROVIDERS, clean_env

HOME = Path.home()

# Places a CLI can live when it is not on PATH (e.g. Claude Code bundled in the VS Code extension).
_EXTRA_LOCATIONS = {
    "claude": [
        str(HOME / ".local/bin/claude.exe"),
        str(HOME / ".claude/local/claude.exe"),
        str(HOME / ".vscode/extensions/anthropic.claude-code-*/resources/native-binary/claude.exe"),
        str(HOME / ".vscode-insiders/extensions/anthropic.claude-code-*/resources/native-binary/claude.exe"),
        str(HOME / ".cursor/extensions/anthropic.claude-code-*/resources/native-binary/claude.exe"),
    ],
    "codex": [str(HOME / "AppData/Local/Programs/OpenAI/Codex/bin/codex.exe")],
    "gemini": [
        str(HOME / "AppData/Local/Microsoft/WinGet/Packages/Google.AntigravityCLI_*/agy.exe"),
        str(HOME / "AppData/Local/agy/bin/agy.exe"),
        str(HOME / ".local/bin/agy.exe"),
    ],
}
_COMMAND_NAMES = {"claude": "claude", "codex": "codex", "gemini": "agy"}


def find_binary(pid: str) -> str | None:
    found = shutil.which(_COMMAND_NAMES[pid])
    if found:
        return found
    hits = []
    for pattern in _EXTRA_LOCATIONS.get(pid, []):
        hits += glob.glob(pattern, recursive=True)
    # newest install wins (extension folders keep old versions around)
    return max(hits, key=os.path.getmtime) if hits else None


def _run(argv: list[str], timeout: int = 20) -> subprocess.CompletedProcess:
    return subprocess.run(argv, capture_output=True, text=True, encoding="utf-8", errors="replace",
                          stdin=subprocess.DEVNULL, env=clean_env(), timeout=timeout)


def status(pid: str) -> dict:
    """{installed, path, signed_in (True/False/None=unknown), subscription, detail}"""
    out = {"provider": pid, "label": PROVIDERS[pid]["label"], "installed": False, "path": None,
           "signed_in": False, "subscription": False, "detail": ""}
    path = find_binary(pid)
    if not path:
        out["detail"] = f"'{_COMMAND_NAMES[pid]}' not found"
        return out
    out.update(installed=True, path=path)
    try:
        if pid == "claude":
            info = json.loads(_run([path, "auth", "status"]).stdout)
            out["signed_in"] = bool(info.get("loggedIn"))
            out["subscription"] = info.get("authMethod") == "claude.ai"
            out["detail"] = (f"{info.get('subscriptionType', '?')} plan" if out["subscription"]
                             else f"auth method: {info.get('authMethod')} (not a subscription)")
        elif pid == "codex":
            p = _run([path, "login", "status"])
            text = (p.stdout + p.stderr).strip()
            out["signed_in"] = p.returncode == 0 and "not logged in" not in text.lower()
            out["subscription"] = "chatgpt" in text.lower()
            out["detail"] = text.splitlines()[-1] if text else ""
        elif pid == "gemini":
            # agy has no status command, but `agy models` needs a sign-in and uses no quota.
            p = _run([path, "models"], timeout=45)
            text = (p.stdout + p.stderr).strip()
            if p.returncode == 0:
                out.update(signed_in=True, subscription=True, detail="signed in with Google")
            elif "sign in" in text.lower():
                out.update(signed_in=False, detail="signed out")
            else:
                out.update(signed_in=None, detail=text.splitlines()[-1][:120] if text else "unknown")
    except Exception as e:  # a broken CLI should show up as a status, not crash the page
        out["detail"] = f"status check failed: {e}"
    return out


def open_login(pid: str) -> dict:
    """Open the CLI's own sign-in in a new console window (it opens the browser for OAuth)."""
    path = find_binary(pid)
    if not path:
        return {"ok": False, "error": f"{pid} is not installed"}
    argv = [path, *PROVIDERS[pid]["login_args"]]
    flags = subprocess.CREATE_NEW_CONSOLE if sys.platform == "win32" else 0
    subprocess.Popen(argv, env=clean_env(), creationflags=flags, cwd=str(HOME))
    hint = ("Sign in inside the agy window that opened, then close it."
            if pid == "gemini" else "Finish sign-in in the browser window that opens.")
    return {"ok": True, "hint": hint}
