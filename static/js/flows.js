// How each council mode runs, step by step. The page shows these steps as a progress bar.
//   ask      Answers
//   verdict  Answers -> Verdict (the Chair compares)
//   debate   Opening answers -> Round 1..N (members read each other and revise) -> Agreement (the Chair)
//   vote     Answers -> Blind ballots (members score the others' anonymous answers) -> Final answer (the Chair)
import { api, effectivePrompt } from "./store.js";

export const MODE_INFO = {
  ask: {
    title: "Ask", tagline: "Everyone answers, side by side",
    steps: () => ["Answers"],
    calls: (n) => n,
    how: ["Every member answers on their own.", "You compare the answers side by side."],
  },
  verdict: {
    title: "Verdict", tagline: "The Chair sums up who agrees",
    steps: () => ["Answers", "Verdict"],
    calls: (n) => n + 1,
    how: ["Every member answers on their own.", "The Chair reads all answers and reports agreements, disagreements and one combined answer."],
  },
  debate: {
    title: "Debate", tagline: "They read each other and negotiate",
    steps: (c) => ["Opening", ...Array.from({ length: c.rounds || 1 }, (_, i) => `Round ${i + 1}`), "Agreement"],
    calls: (n, c) => n * (1 + (c.rounds || 1)) + 1,
    how: ["Every member gives an opening answer.", "Each round, members read the others' answers, concede or push back, and revise.",
          "The Chair writes up what they agreed on and what's still open."],
  },
  vote: {
    title: "Blind vote", tagline: "They score each other anonymously",
    steps: () => ["Answers", "Blind ballots", "Final answer"],
    calls: (n) => 2 * n + 1,
    how: ["Every member answers on their own.", "Answers get letters (A, B, C…). Each member scores the others' answers 1–10 without knowing who wrote them (never their own).",
          "The Chair writes the final answer from the letters and scores only; names are revealed afterwards."],
  },
};

const target = (m, position = 0) => ({ provider: m.provider, model: m.model, effort: m.effort, name: m.name,
  member_id: m.id, persona: m.persona || "", position, system_prompt: m.__prompt });
const chairTarget = (o) => ({ provider: o.provider, model: o.model, effort: o.effort, name: o.name });
const fail = (e, provider) => ({ ok: false, error: String(e.message || e), tokens: {}, provider });
const shuffle = (a) => { const b = [...a]; for (let i = b.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [b[i], b[j]] = [b[j], b[i]]; } return b; };

// Run one call per member in parallel; each seat lights up as its reply lands.
async function eachMember(run, ids, call, update) {
  for (const id of ids) run.members[id].phase = "thinking";
  update();
  await Promise.all(ids.map(async (id, i) => {
    const x = run.members[id];
    let r;
    try { r = await call(x.member, i); } catch (e) { r = fail(e, x.member.provider); }
    x.phase = r.ok ? "done" : "error";
    x.last = r;
    update(id, r);
  }));
}

export function newRun(c, question, list, session) {
  const info = MODE_INFO[c.mode] || MODE_INFO.ask;
  return {
    busy: true, question, mode: c.mode, session, order: list.map((m) => m.id),
    steps: info.steps(c), step: 0,
    members: Object.fromEntries(list.map((m) => [m.id, { phase: "thinking", member: { ...m, __prompt: effectivePrompt(c, m) }, result: null }])),
    rounds: [], vote: null,
    chair: c.mode === "ask" ? null : { phase: "waiting", snapshot: { ...c.orchestrator }, result: null, kind: c.mode },
  };
}

// The whole flow. `isCurrent()` stops a run whose council was switched mid-way.
export async function runFlow(run, c, { update, isCurrent, notify }) {
  const meta = { session_id: run.session, council: c.name, council_id: c.id, theme: c.theme, mode: c.mode };
  const ok = () => run.order.filter((id) => run.members[id].result?.ok);
  const latest = (id) => {
    for (let i = run.rounds.length - 1; i >= 0; i--) { const r = run.rounds[i][id]; if (r?.ok) return r.text; }
    return run.members[id].result?.text || "";
  };

  // step 1: everyone answers on their own
  await eachMember(run, run.order, (m, i) => api("/api/run", { method: "POST", body: JSON.stringify({
    ...meta, message: run.question, system_prompt: m.__prompt, targets: [target(m, i)] }) }).then((r) => r[0]),
  (id, r) => { if (id) run.members[id].result = r; update(); });
  if (!isCurrent()) return;

  // debate: rounds where each member reads the others and revises
  if (c.mode === "debate") {
    const rounds = c.rounds || 1;
    for (let k = 1; k <= rounds && ok().length >= 2; k++) {
      run.step = k; run.rounds.push({}); update();
      const ids = ok();
      const snapshot = Object.fromEntries(ids.map((id) => [id, latest(id)]));  // everyone reads the same version
      await eachMember(run, ids, (m) => api("/api/debate/turn", { method: "POST", body: JSON.stringify({
        ...meta, question: run.question, round: k, rounds, member: target(m, run.order.indexOf(m.id)), own: snapshot[m.id],
        others: ids.filter((id) => id !== m.id).map((id) => ({ name: run.members[id].member.name, text: snapshot[id] })) }) }),
      (id, r) => { if (id) run.rounds[k - 1][id] = r; update(); });
      if (!isCurrent()) return;
    }
  }

  // blind vote: letters instead of names, each member scores the others
  if (c.mode === "vote" && ok().length >= 2) {
    run.step = 1;
    const ids = ok();
    const labels = Object.fromEntries(shuffle(ids).map((id, i) => [id, String.fromCharCode(65 + i)]));
    run.vote = { labels, ballots: {}, tally: null };
    update();
    await eachMember(run, ids, (m) => api("/api/vote/ballot", { method: "POST", body: JSON.stringify({
      ...meta, question: run.question, voter: target(m, run.order.indexOf(m.id)), labels,
      answers: shuffle(ids.filter((id) => id !== m.id)).map((id) => ({ label: labels[id], text: run.members[id].result.text })) }) }),
    (id, r) => { if (id) run.vote.ballots[id] = r; update(); });
    if (!isCurrent()) return;
    run.vote.tally = tally(run);
    update();
  }

  // the Chair closes every mode except "ask"
  if (run.chair) {
    run.step = run.steps.length - 1;
    run.chair.phase = "thinking";
    for (const id of ok()) notify?.(id);
    update();
    try {
      if (c.mode === "vote" && run.vote?.tally) {
        const answers = run.vote.tally.map((t) => ({ label: t.label, text: run.members[t.id].result.text, avg: t.avg, best_votes: t.best }));
        run.chair.result = await api("/api/vote/final", { method: "POST", body: JSON.stringify({
          ...meta, question: run.question, answers, tally: run.vote.tally, orchestrator: chairTarget(run.chair.snapshot) }) });
      } else {
        const answers = run.order.map((id) => ({ name: run.members[id].member.name,
          model: run.members[id].result?.reported_model || run.members[id].member.model, text: latest(id), ok: !!run.members[id].result?.ok }));
        run.chair.result = await api("/api/verdict", { method: "POST", body: JSON.stringify({
          ...meta, question: run.question, answers, mode: c.mode === "debate" ? "debate" : "verdict", orchestrator: chairTarget(run.chair.snapshot) }) });
      }
    } catch (e) { run.chair.result = fail(e); }
    run.chair.phase = run.chair.result.ok ? "done" : "error";
  }
  run.step = run.steps.length;
  for (const id of run.order) if (run.members[id].result) run.members[id].phase = run.members[id].result.ok ? "done" : "error";
}

// average score each anonymous answer received, best first
export function tally(run) {
  const { labels, ballots } = run.vote;
  return Object.entries(labels).map(([id, label]) => {
    const scores = Object.entries(ballots).filter(([, b]) => b?.ballot?.ratings?.[label])
      .map(([voter, b]) => ({ voter, score: b.ballot.ratings[label].score, reason: b.ballot.ratings[label].reason }));
    const best = Object.values(ballots).filter((b) => b?.ballot?.best === label).length;
    const avg = scores.length ? Math.round((scores.reduce((s, x) => s + x.score, 0) / scores.length) * 10) / 10 : null;
    return { id, label, avg, best, scores };
  }).sort((a, b) => (b.avg ?? -1) - (a.avg ?? -1) || b.best - a.best);
}
