<div align="center">

# ✦ Magles · مجلس

**One question. A whole council.**

Ask Claude, ChatGPT, and Gemini using the subscriptions you already have.
Compare their answers, ask the Chair for a verdict, or have the council debate or vote.

*Magles (مجلس) means "council" in Arabic.*

![Python](https://img.shields.io/badge/python-3.11+-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-local%20server-009688?logo=fastapi&logoColor=white)
![Three.js](https://img.shields.io/badge/Three.js-3D%20chamber-000000?logo=threedotjs&logoColor=white)
![No build step](https://img.shields.io/badge/front%20end-no%20build%20step-d9b56c)
![Local only](https://img.shields.io/badge/runs-127.0.0.1%20only-555)

**Demo reel** · Instagram (coming soon) · YouTube (coming soon)

<!-- When the reel is live, replace the labels above with [Instagram](INSTAGRAM_REEL_URL) and [YouTube](YOUTUBE_VIDEO_URL). -->

<img src="docs/council.png" alt="The Magles council chamber with members seated around a 3D table" width="900">

</div>

## Why

Each AI lab ships its own app, and comparing them means copy-pasting between tabs. Magles wraps the
**official command-line tools** (`claude`, `codex`, `agy`) so every question goes through your
**logged-in subscriptions**, not pay-as-you-go API keys, and shows the answers side by side with
the real model, effort, token usage and plan usage each provider reports back.

## Four ways to ask

| Mode | What happens | Model calls* |
|---|---|---|
| **Ask** | Every member answers on their own; you compare them side by side. | n |
| **Verdict** | Everyone answers, then **the Chair** reads all answers and reports agreements, disagreements and one combined answer. | n + 1 |
| **Debate** | Everyone gives an opening answer. Each round, members read the others' answers, concede or push back, and revise (marked *kept / partly changed / changed mind*). The Chair writes up the negotiated agreement. | n × (1 + rounds) + 1 |
| **Blind vote** | Everyone answers. Answers get letters (A, B, C…) and each member scores the *others'* answers 1–10 without knowing who wrote them. The Chair writes the final answer from the letters and scores only; names are revealed afterwards on a leaderboard. | 2n + 1 |

<sub>* n = seated members. The app shows the estimate before you send.</sub>

<table><tr>
<td><img src="docs/debate.png" alt="A debate: the negotiated agreement and round one, with each member's stance" width="440"></td>
<td><img src="docs/blind-vote.png" alt="A blind vote: the final answer, the leaderboard and the anonymous answers" width="440"></td>
</tr></table>

## Features

- **Councils**: any number of members from any provider (two Claudes and a ChatGPT is fine), each with its own model, effort and persona. Save several councils.
- **Live model discovery**: Codex and Gemini list the models your account can use; Claude offers its aliases plus every model it has reported back.
- **Truth from the output**: each card shows the model and effort the provider *reports* it used, and warns you if that differs from what you picked.
- **Tokens and plan usage**: input, cached, output and thinking tokens per call, plus Claude's 5-hour / 7-day windows and Codex's weekly window.
- **Personas and reply styles**: 21 built-in personas (Engineer, Skeptic, Devil's Advocate, Teacher…), your own saved personas, one shared prompt or one per member.
- **History**: every question is saved with full answers, rounds, ballots and verdicts; search it and ask again.
- **Usage page**: plan meters, tokens per day and per model, every question at a glance.
- **3D chamber** (Three.js) with a flat "Classic" fallback; five themes (Walnut Night, Ivory, Nebula, Marble, Garden); works on phones.

## Setup

1. **Python 3.11+**, then:
   ```bash
   pip install -r requirements.txt
   ```
2. **Install and sign in to the CLIs you want.** Each one uses your own subscription:
   | Provider | CLI | Sign in |
   |---|---|---|
   | Claude | [Claude Code](https://docs.anthropic.com/en/docs/claude-code) (`claude`, or the copy bundled with the VS Code extension) | `claude auth login` |
   | ChatGPT | [Codex CLI](https://github.com/openai/codex) (`codex`) | `codex login` with your ChatGPT account |
   | Gemini | [Antigravity CLI](https://antigravity.google/docs/cli/install) (`agy`) | run `agy` once, or use **Sign in** in the app |
3. **Run** and open http://127.0.0.1:8765:
   ```bash
   python app.py          # or double-click run.bat on Windows
   ```

## How it works

```
browser ── FastAPI on 127.0.0.1 ──┬── claude -p --output-format stream-json   (API-key env vars removed)
                                  ├── codex exec --json                        (session read, then deleted)
                                  └── agy -p --output-format stream-json
```

Every call runs in a fresh temp folder with the CLI's tools, plugins and MCP servers switched off and its
built-in agent instructions replaced by your prompt, which keeps the fixed overhead low (about 1k tokens
for Claude, 5k for Codex; Gemini's ~9k can't be trimmed). Multi-round modes are just more of the same
calls, with prompts built in [`modes.py`](modes.py) and orchestrated in [`static/js/flows.js`](static/js/flows.js).

| Backend | | Front end (no build step) | |
|---|---|---|---|
| `app.py` | API, localhost only | `index.html` | page shell |
| `config.py` | providers, councils, settings | `static/js/flows.js` | how each mode runs |
| `auth.py` | find CLIs, sign-in status | `static/js/chamber3d.js` | 3D chamber |
| `discovery.py` | model lists | `static/js/chamber.js` | flat chamber |
| `runner.py` | run CLIs, read tokens/model/usage | `static/js/panel.js` | councils, modes, members |
| `modes.py` | verdict, debate, blind-vote prompts | `static/js/results.js` | answers, rounds, leaderboard |
| `history.py` | saved questions | `static/js/history.js` | history page |
| `usage_log.py` | usage totals | `static/js/usage.js` | usage page |

## Privacy and safety

- The server only listens on `127.0.0.1`, rejects other hosts, and requires a custom header on every write, so other websites can't drive it.
- Settings, history and the usage log live in `data/`, which is git-ignored. Nothing is sent anywhere except to the providers' own CLIs.
- API-key environment variables are stripped before each CLI starts, so calls always bill your subscription, never an API key.

## Notes

- Developed and tested on Windows. On macOS/Linux, sign in to `agy` in a terminal rather than with the in-app button.
- Provider marks in the app are simple original shapes, not official logos. Three.js is bundled under its MIT licence.
- Using these CLIs from another tool is up to each provider's terms; this is meant for personal use with your own accounts.
