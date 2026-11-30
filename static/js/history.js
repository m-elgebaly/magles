// History: every question you've put to a council, with full answers, verdicts and details.
import { avatar, el } from "./marks.js";
import { renderRun } from "./results.js";
import { MODE_INFO, tally } from "./flows.js";
import { api, compact, esc } from "./store.js";

let current = null, query = "", timer = null;

function dayLabel(ts) {
  const d = new Date(ts.replace(" ", "T")), today = new Date();
  const y = new Date(); y.setDate(today.getDate() - 1);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === y.toDateString()) return "Yesterday";
  return d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short", year: d.getFullYear() === today.getFullYear() ? undefined : "numeric" });
}

export async function renderHistory(root, { onAskAgain }) {
  root.innerHTML = `
    <div class="panel history-list">
      <div class="search">
        <input class="input" type="search" placeholder="Search questions and answers…" value="${esc(query)}" aria-label="Search history">
      </div>
      <div class="items"><div class="empty">Loading…</div></div>
    </div>
    <div class="history-detail"><div class="panel empty">Pick a question on the left to see every answer and its details.</div></div>`;
  const search = root.querySelector("input[type=search]");
  search.oninput = () => { clearTimeout(timer); timer = setTimeout(() => { query = search.value; loadList(root, onAskAgain); }, 250); };
  await loadList(root, onAskAgain);
}

async function loadList(root, onAskAgain) {
  const items = root.querySelector(".items");
  const list = await api(`/api/history?q=${encodeURIComponent(query)}`);
  if (!list.length) {
    items.innerHTML = `<div class="empty">${query ? "Nothing matches that search." : "No saved questions yet. Everything you ask from now on is kept here."}</div>`;
    return;
  }
  let lastDay = "";
  items.innerHTML = "";
  for (const s of list) {
    const day = dayLabel(s.ts);
    if (day !== lastDay) { items.append(el(`<div class="h-day">${day}</div>`)); lastDay = day; }
    const failed = s.members.filter((m) => m.ok === false).length;
    const b = el(`<button class="h-item ${s.id === current ? "on" : ""}" data-id="${s.id}">
      <div class="q">${esc(s.question)}</div>
      <div class="meta"><span class="faces">${s.members.map((m) => avatar(m.provider)).join("")}</span>
        <span>${esc(s.council?.name || "")}</span>·<span>${s.ts.slice(11, 16)}</span>·<span>${compact(s.tokens)} tokens</span>
        ${s.council?.mode && s.council.mode !== "ask" ? `<span class="tag persona">${(MODE_INFO[s.council.mode] || {}).title || s.council.mode}</span>` : ""}${failed ? `<span class="tag offline">${failed} failed</span>` : ""}</div>
    </button>`);
    b.onclick = () => openSession(root, s.id, onAskAgain);
    items.append(b);
  }
  if (current && list.some((s) => s.id === current)) openSession(root, current, onAskAgain, false);
}

async function openSession(root, id, onAskAgain, scroll = true) {
  current = id;
  root.querySelectorAll(".h-item").forEach((b) => b.classList.toggle("on", b.dataset.id === id));
  root.classList.add("detail-open");
  const detail = root.querySelector(".history-detail");
  detail.innerHTML = `<div class="panel empty">Loading…</div>`;
  const s = await api(`/api/history/${encodeURIComponent(id)}`);
  const calls = Object.values(s.calls).sort((a, b) => (a.member.position ?? 0) - (b.member.position ?? 0));
  // every call this question made: answers, debate rounds, ballots, verdict / final answer
  const all = [...calls.map((c) => c.result), ...(s.rounds || []).flatMap((r) => Object.values(r).map((x) => x.result)),
    ...Object.values(s.vote?.ballots || {}).map((b) => b.result), s.verdict?.result, s.vote?.final?.result].filter(Boolean);
  const tokens = all.reduce((n, r) => n + (r.tokens?.total || 0), 0);
  detail.innerHTML = "";
  const head = el(`<section class="panel q-card">
    <button class="btn back-btn" style="margin-bottom:10px">← All questions</button>
    <div class="kicker"><span>${esc(s.council?.name || "Council")}</span>·<span>${(MODE_INFO[s.council?.mode] || MODE_INFO.ask).title}</span>·<span>${esc(s.ts)}</span>·<span>${compact(tokens)} tokens</span></div>
    <h2>${esc(s.question)}</h2>
    <div class="actions">
      <button class="btn primary" data-act="again">Ask again</button>
      <button class="btn" data-act="copy">Copy question</button>
      <button class="btn" data-act="delete">Delete</button>
    </div>
  </section>`);
  head.querySelector(".back-btn").onclick = () => root.classList.remove("detail-open");
  head.querySelector("[data-act=again]").onclick = () => onAskAgain(s);
  head.querySelector("[data-act=copy]").onclick = async (e) => { await navigator.clipboard.writeText(s.question); e.target.textContent = "Copied"; };
  head.querySelector("[data-act=delete]").onclick = async () => {
    if (!confirm("Delete this question and all its answers from history? (Usage totals are kept.)")) return;
    await api(`/api/history/${encodeURIComponent(id)}`, { method: "DELETE" });
    current = null; root.classList.remove("detail-open");
    detail.innerHTML = `<div class="panel empty">Deleted.</div>`;
    loadList(root, onAskAgain);
  };
  detail.append(head);
  // rebuild a "run" from the saved question so it draws exactly like a live one
  const mode = s.council?.mode || "ask";
  const run = {
    question: s.question, mode, busy: false, steps: null, step: 0, order: calls.map((c) => c.member.id),
    members: Object.fromEntries(calls.map((c) => [c.member.id, { member: { ...c.member, __prompt: c.system_prompt }, result: c.result, phase: "" }])),
    rounds: (s.rounds || []).map((r) => Object.fromEntries(Object.entries(r).map(([id, x]) => [id, x.result]))),
    vote: s.vote ? { labels: s.vote.labels || {}, ballots: Object.fromEntries(Object.entries(s.vote.ballots || {}).map(([id, b]) => [id, b.result])), tally: s.vote.final?.tally?.length ? s.vote.final.tally : null } : null,
    chair: s.verdict ? { snapshot: s.verdict.chair, result: s.verdict.result } : s.vote?.final ? { snapshot: s.vote.final.chair, result: s.vote.final.result } : null,
  };
  if (run.vote && !run.vote.tally && Object.keys(run.vote.ballots).length) run.vote.tally = tally(run);
  const body = el(`<div class="results"></div>`);
  if (!calls.length) body.append(el(`<div class="panel empty">No member answers were saved for this question.</div>`));
  else renderRun(body, run);
  detail.append(body);
  if (scroll) detail.scrollIntoView({ behavior: "smooth", block: "start" });
}
