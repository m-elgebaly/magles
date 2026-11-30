"""Council modes that need more than one round. Each function builds a prompt, runs ONE model call
through the normal runner (so tokens/model/plan usage are tracked as usual) and reads the reply.

  verdict      the Chair compares everyone's answers (also closes a debate)
  debate_turn  a member reads the others' latest answers and revises its own
  ballot       a member scores the other answers without knowing who wrote them
  vote_final   the Chair writes the final answer from the anonymous answers + their scores
"""
import json
import re

import runner

ANSWER_LIMIT = 8000  # characters per answer passed on to the next round

VERDICT_SYSTEM_PROMPT = """You chair a council of AI models. Several members answered the same question.
Compare their answers fairly, without favouring any provider. Reply with ONLY a JSON object, no
markdown fences, in exactly this shape:
{
  "headline": "one sentence: the council's overall answer",
  "verdict": "the best combined answer, a short paragraph (markdown allowed)",
  "agreements": ["point most members agree on", "..."],
  "disagreements": [{"topic": "what they differ on", "positions": [{"member": "name", "position": "their view"}]}],
  "members": [{"name": "member name", "stance": "agrees|partly|disagrees|unique", "summary": "one line on their answer"}],
  "consensus": "strong|mixed|split"
}
Use the member names exactly as given. Leave a list empty rather than inventing points."""

DEBATE_NOTE = """
The members have just debated over several rounds, reading and answering each other. These are their
FINAL positions. Treat what they converged on as the council's negotiated agreement, and use
"disagreements" only for points that are still unresolved."""

DEBATE_TURN = """This is round {round} of {rounds} of a council discussion.
Goal: reach the best possible answer TOGETHER. Read the other members' answers, concede points that
are better than yours, push back clearly on anything you think is wrong, and look for common ground.

QUESTION:
{question}

YOUR CURRENT ANSWER:
{own}

THE OTHER MEMBERS' CURRENT ANSWERS:
{others}

Reply in exactly this format:
STANCE: kept | partly | changed
RESPONSE: one or two sentences to the other members (what you accept, what you dispute, and why)
ANSWER:
your full revised answer"""

BALLOT_SYSTEM_PROMPT = """You are a fair, careful judge on a council. You score answers written by other
council members. You do not know who wrote them; judge only the content: correctness, usefulness,
clarity and honesty about uncertainty. Reply with ONLY a JSON object, no markdown fences:
{"ratings": [{"answer": "A", "score": 7, "reason": "one short sentence"}], "best": "A"}
Scores are whole numbers from 1 (poor) to 10 (excellent). Rate every answer you are given."""

VOTE_FINAL_SYSTEM_PROMPT = """You chair a council that has voted blindly on several anonymous answers
(labelled A, B, C...). Using the answers and the scores they received, write the council's final answer:
lean on the highest-rated answers, keep correct points from the others, and drop anything that was
marked down. Never guess who wrote which answer. Reply with ONLY a JSON object, no markdown fences:
{"headline": "one sentence answer", "answer": "the final answer (markdown allowed)",
 "built_from": ["A"], "why": "one sentence on how the votes shaped this answer"}"""


def _clip(text: str) -> str:
    text = (text or "").strip()
    return text[:ANSWER_LIMIT] + " …[truncated]" if len(text) > ANSWER_LIMIT else text


def parse_json(text: str) -> dict | None:
    """Pull the JSON object out of a reply; None if the model didn't follow the format."""
    text = re.sub(r"^```(?:json)?\s*|\s*```$", "", (text or "").strip())
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        return None
    try:
        data = json.loads(text[start:end + 1])
    except ValueError:
        return None
    return data if isinstance(data, dict) else None


parse_verdict = parse_json  # kept for older callers


def _run(target: dict, system_prompt: str, message: str) -> dict:
    return runner.run_one(target["provider"], target["model"], target.get("effort") or "", system_prompt, message)


# ---------- verdict (also closes a debate) ----------

def build_prompt(question: str, answers: list[dict]) -> str:
    parts = [f"QUESTION:\n{question.strip()}\n", "ANSWERS:"]
    for a in answers:
        body = _clip(a.get("text")) if a.get("ok", True) and (a.get("text") or "").strip() else "(no answer - this member failed)"
        parts.append(f'\n--- Member "{a.get("name", "?")}" ({a.get("model", "?")}) ---\n{body}')
    return "\n".join(parts)


def verdict(question: str, answers: list[dict], orchestrator: dict, kind: str = "verdict") -> dict:
    system = VERDICT_SYSTEM_PROMPT + (DEBATE_NOTE if kind == "debate" else "")
    result = _run(orchestrator, system, build_prompt(question, answers))
    result["verdict"] = parse_json(result["text"]) if result["ok"] else None
    return result


# ---------- debate ----------

def parse_debate(text: str) -> dict:
    """STANCE / RESPONSE / ANSWER sections; if the model ignored the format, the whole reply is the answer."""
    m = re.search(r"STANCE:\s*\**\s*(kept|partly|changed)", text or "", re.I)
    r = re.search(r"RESPONSE:\s*(.+?)(?:\n\s*ANSWER:|\Z)", text or "", re.I | re.S)
    a = re.search(r"ANSWER:\s*\n?(.*)\Z", text or "", re.I | re.S)
    return {"stance": m.group(1).lower() if m else "unclear",
            "response": r.group(1).strip() if r else "",
            "answer": (a.group(1).strip() if a else (text or "").strip())}


def debate_turn(question: str, member: dict, own: str, others: list[dict], round_no: int, rounds: int) -> dict:
    others_text = "\n".join(f'\n--- {o.get("name", "?")} ---\n{_clip(o.get("text"))}' for o in others) or "(none)"
    message = DEBATE_TURN.format(round=round_no, rounds=rounds, question=question.strip(), own=_clip(own) or "(none)", others=others_text)
    result = _run(member, member.get("system_prompt") or "You are a helpful assistant.", message)
    if result["ok"]:
        result["debate"] = parse_debate(result["text"])
        result["text"] = result["debate"]["answer"]
    return result


# ---------- blind vote ----------

def ballot(question: str, voter: dict, answers: list[dict]) -> dict:
    """answers: [{label, text}] - never names. Returns result with result["ballot"] = {ratings: {A: {score, reason}}, best}."""
    body = "\n".join(f"\n--- Answer {a['label']} ---\n{_clip(a.get('text'))}" for a in answers)
    result = _run(voter, BALLOT_SYSTEM_PROMPT, f"QUESTION:\n{question.strip()}\n\nANSWERS TO SCORE:{body}")
    data = parse_json(result["text"]) if result["ok"] else None
    labels = {a["label"] for a in answers}
    ratings = {}
    for r in (data or {}).get("ratings") or []:
        lab = str(r.get("answer", "")).strip().upper().replace("ANSWER ", "")
        try:
            score = max(1, min(10, round(float(r.get("score")))))
        except (TypeError, ValueError):
            continue
        if lab in labels:
            ratings[lab] = {"score": score, "reason": str(r.get("reason", ""))[:300]}
    best = str((data or {}).get("best", "")).strip().upper().replace("ANSWER ", "")
    result["ballot"] = {"ratings": ratings, "best": best if best in labels else None}
    if result["ok"] and not ratings:
        result["ok"], result["error"] = False, "The ballot couldn't be read (the model didn't return scores)."
    return result


def vote_final(question: str, answers: list[dict], orchestrator: dict) -> dict:
    """answers: [{label, text, avg, best_votes}] sorted best first."""
    body = "\n".join(
        f"\n--- Answer {a['label']} · average score {a.get('avg', '?')}/10 · picked as best by {a.get('best_votes', 0)} ---\n{_clip(a.get('text'))}"
        for a in answers)
    result = _run(orchestrator, VOTE_FINAL_SYSTEM_PROMPT, f"QUESTION:\n{question.strip()}\n\nANSWERS AND VOTES:{body}")
    result["final"] = parse_json(result["text"]) if result["ok"] else None
    return result
