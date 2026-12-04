// Answer cards (one per member) and the Chair's verdict card.
import { avatar, el } from "./marks.js";
import { compact, esc, fmt, markdown, providerLabel, resetText, state, verifyModel } from "./store.js";

const ICON = {
  check: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5l3 3 6-7"/></svg>`,
  warn: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M8 2l6.5 11.5h-13z"/><path d="M8 6.5v3.2M8 11.6v.1" stroke-linecap="round"/></svg>`,
  info: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="8" cy="8" r="6.2"/><path d="M8 7.3v4M8 5v.1" stroke-linecap="round"/></svg>`,
  err: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="8" cy="8" r="6.2"/><path d="M5.8 5.8l4.4 4.4M10.2 5.8l-4.4 4.4" stroke-linecap="round"/></svg>`,
  web: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6"><circle cx="8" cy="8" r="6.2"/><path d="M1.8 8h12.4M8 1.8c-2.2 2.3-2.2 10.1 0 12.4M8 1.8c2.2 2.3 2.2 10.1 0 12.4"/></svg>`,
  split: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M8 14V8M8 8L3.5 3.5M8 8l4.5-4.5M3.5 3.5v3M3.5 3.5h3M12.5 3.5v3M12.5 3.5h-3"/></svg>`,
};

export function pendingCard(m) {
  return el(`<article class="panel answer" style="--accent: var(--${m.provider})" data-member="${m.id}">
    <div class="answer-head">${avatar(m.provider)}<div class="who"><b>${esc(m.name)}</b><span>asking ${esc(m.model)}${m.effort ? ` · ${esc(m.effort)}` : ""}…</span></div></div>
    <div class="answer-body"><div class="skeleton" style="width:92%"></div><div class="skeleton" style="width:76%"></div><div class="skeleton" style="width:84%"></div></div>
  </article>`);
}

// Web search: what the switch was and which lookups the model really made (read from the CLI's events).
const lookupText = (w) => (w.kind === "search" ? `search “${w.query}”` : `opened ${w.url}`);
function webBadge(r) {
  const used = r.web_used || [];
  if (!used.length) return "";
  const n = used.filter((w) => w.kind === "search").length, opened = used.length - n;
  const label = [n ? `${n} search${n > 1 ? "es" : ""}` : "", opened ? `${opened} page${opened > 1 ? "s" : ""}` : ""].filter(Boolean).join(" · ");
  const off = r.web_search === false;  // only Gemini can do this: its web tools can't be switched off
  const tip = [off ? "Searched even though Web search was off." : "Used the web:", ...used.map(lookupText)].join("\n");
  return `<span class="badge ${off ? "warn" : "web"}" title="${esc(tip)}">${ICON.web} ${label}</span>`;
}
function webRow(r) {
  if (r.web_search === undefined) return null;  // saved before this feature existed
  const used = r.web_used || [];
  if (used.length) return ["Web search", `${r.web_search ? "" : "switch was off, but "}used: ${used.map(lookupText).join(" · ")}`];
  return ["Web search", r.web_search ? "on, but this answer didn't use it" : "off"];
}

function detailsTable(m, r, check) {
  const t = r.tokens || {};
  const rows = [
    ["Requested model", `${m.model}${m.effort ? ` · effort ${m.effort}` : " · model default effort"}`],
    ["Answered by (reported)", r.reported_model ? `${r.reported_model}${r.reported_effort ? ` · effort ${r.reported_effort}` : " · effort not reported"}` : "not reported by this CLI"],
    ["Check", check.note],
    r.models_used?.filter((x) => x !== r.reported_model).length ? ["Side calls by the CLI", r.models_used.filter((x) => x !== r.reported_model).join(", ")] : null,
    ["Tokens", `in ${fmt(t.input)} (cached ${fmt(t.cached)}${t.cache_write ? `, cache write ${fmt(t.cache_write)}` : ""}) · out ${fmt(t.output)} · thinking ${fmt(t.thinking)} · total ${fmt(t.total)}`],
    webRow(r),
    ["Time", `${r.duration_s ?? "?"} s`],
    r.cost_usd ? ["API-price estimate", `≈ $${r.cost_usd.toFixed(4)} (your plan isn't billed this; it's for comparison)`] : null,
    r.limits?.length ? ["Plan usage", r.limits.map((l) => `${l.name} ${l.used_percent ?? "?"}%${l.resets_at ? `, resets ${resetText(l.resets_at)}` : ""}`).join(" · ")] : null,
    ["System prompt", r.system_prompt_mode === "prepended" ? "added to the start of the message (no system-prompt option in this CLI)" : "sent as the system prompt"],
  ].filter(Boolean);
  return `<div class="details hidden"><table>${rows.map(([k, v]) => `<tr><th>${k}</th><td>${esc(v)}</td></tr>`).join("")}
    <tr><th>Prompt used</th><td class="prompt">${esc(m.__prompt || "")}</td></tr></table></div>`;
}

// opts: { label: "A" (blind-vote letter), tag: extra badge html, quote: text shown above the answer }
export function answerCard(m, r, opts = {}) {
  const check = verifyModel(m.provider, m.model, m.effort, r.reported_model, r.reported_effort);
  const t = r.tokens || {};
  const badge = !r.ok ? `<span class="badge err">${ICON.err} failed</span>`
    : check.state === "match" ? `<span class="badge ok" title="${esc(check.note)}">${ICON.check} verified</span>`
    : check.state === "mismatch" ? `<span class="badge warn" title="${esc(check.note)}">${ICON.warn} different model</span>`
    : `<span class="badge" title="${esc(check.note)}">${ICON.info} unverified</span>`;
  const card = el(`<article class="panel answer" style="--accent: var(--${m.provider})" data-member="${m.id}">
    <div class="answer-head">${avatar(m.provider)}
      <div class="who"><b>${opts.label ? `<span class="letter">${opts.label}</span>` : ""}${esc(m.name)}</b><span title="Model reported by the provider">${esc(r.reported_model || m.model)}${r.reported_effort ? ` · ${esc(r.reported_effort)}` : ""}</span></div>
      ${opts.tag || ""}${webBadge(r)}${badge}
    </div>
    ${opts.quote ? `<blockquote class="quote">${esc(opts.quote)}</blockquote>` : ""}
    ${r.ok && check.state === "mismatch" ? `<div class="notice warn">${ICON.warn}<div><b>Not the model you picked.</b> ${esc(check.note)}</div></div>` : ""}
    ${!r.ok ? `<div class="notice err">${ICON.err}<div>${esc(r.error)}</div></div>` : ""}
    ${r.ok ? `<div class="answer-body md">${markdown(r.text)}</div>` : ""}
    ${detailsTable(m, r, check)}
    <div class="answer-foot">
      <span class="tok" title="All prompt tokens, cached included">in <b>${compact(t.input)}</b></span>
      <span class="tok" title="Prompt tokens served from cache">cached <b>${compact(t.cached)}</b></span>
      <span class="tok" title="Generated tokens">out <b>${compact(t.output)}</b></span>
      <span class="tok" title="Reasoning tokens">thinking <b>${compact(t.thinking)}</b></span>
      <span class="tok">${r.duration_s ?? "?"}s</span>
      <span class="grow"></span>
      ${r.ok ? `<button class="link-btn" data-act="copy">Copy</button>` : ""}
      <button class="link-btn" data-act="details">Details</button>
    </div>
  </article>`);
  const body = card.querySelector(".answer-body");
  if (body && (r.text || "").length > 1400) {
    body.classList.add("clamped");
    const more = el(`<button class="link-btn" style="margin:0 14px 6px">Show full answer</button>`);
    more.onclick = () => { body.classList.remove("clamped"); more.remove(); };
    body.after(more);
  }
  card.querySelector("[data-act=details]").onclick = (e) => {
    const d = card.querySelector(".details");
    d.classList.toggle("hidden");
    e.target.textContent = d.classList.contains("hidden") ? "Details" : "Hide details";
  };
  const copy = card.querySelector("[data-act=copy]");
  if (copy) copy.onclick = async () => { await navigator.clipboard.writeText(r.text); copy.textContent = "Copied"; setTimeout(() => (copy.textContent = "Copy"), 1200); };
  return card;
}

const SEAL = `<svg class="seal" viewBox="-24 -24 48 48"><circle r="22" fill="currentColor" fill-opacity=".12" stroke="currentColor"/>
  <circle r="16" fill="none" stroke="currentColor" stroke-dasharray="2 3" opacity=".7"/>
  <path d="M0,-10 C1,-3 3,-1 10,0 C3,1 1,3 0,10 C-1,3 -3,1 -10,0 C-3,-1 -1,-3 0,-10Z" fill="currentColor"/></svg>`;

export function verdictPending(o) {
  return el(`<article class="panel verdict">
    <div class="verdict-head">${SEAL}<div><div class="kicker">${esc(o.name)} is deliberating</div>
      <h3 class="muted">Reading every answer to find where the council agrees…</h3></div></div>
    <div class="verdict-body"><div class="skeleton" style="width:70%"></div><div class="skeleton" style="width:55%"></div></div>
  </article>`);
}

export function verdictCard(o, r, members, kicker = null) {
  const byName = Object.fromEntries(members.map((m) => [m.name.toLowerCase(), m]));
  const who = (name) => byName[String(name || "").toLowerCase()];
  const mark = (name) => (who(name) ? avatar(who(name).provider) : "");
  const v = r.verdict;
  const consensus = { strong: "Strong consensus", mixed: "Mixed views", split: "Split council" }[v?.consensus] || "";
  const check = verifyModel(o.provider, o.model, o.effort, r.reported_model, r.reported_effort);
  const footer = `<div class="answer-foot">
      <span class="tok">Chair: <b>${esc(r.reported_model || o.model)}</b></span>
      <span class="tok">in <b>${compact(r.tokens?.input)}</b></span><span class="tok">out <b>${compact(r.tokens?.output)}</b></span>
      <span class="tok">${r.duration_s ?? "?"}s</span>${webBadge(r)}
      ${check.state === "mismatch" ? `<span class="badge warn" title="${esc(check.note)}">${ICON.warn} different model</span>` : ""}
    </div>`;
  if (!r.ok) {
    return el(`<article class="panel verdict"><div class="verdict-head">${SEAL}<div><div class="kicker">${esc(o.name)}</div>
      <h3>The Chair couldn't deliver a verdict</h3></div></div><div class="notice err" style="margin:0 18px 14px">${ICON.err}<div>${esc(r.error)}</div></div>${footer}</article>`);
  }
  if (!v) {  // the model didn't return the JSON shape - show its text as is
    return el(`<article class="panel verdict"><div class="verdict-head">${SEAL}<div><div class="kicker">${esc(o.name)}'s summary</div>
      <h3>The council has been heard</h3></div></div><div class="verdict-body md">${markdown(r.text)}</div>${footer}</article>`);
  }
  const list = (items, render) => (items?.length ? `<ul>${items.map(render).join("")}</ul>` : `<p class="faint" style="margin:0">None noted.</p>`);
  return el(`<article class="panel verdict">
    <div class="verdict-head">${SEAL}
      <div style="flex:1"><div class="kicker">${esc(kicker || `${o.name}'s verdict`)}${consensus ? ` · ${consensus}` : ""}</div><h3>${esc(v.headline || "")}</h3></div>
    </div>
    <div class="verdict-body">
      ${v.verdict ? `<div class="md">${markdown(v.verdict)}</div>` : ""}
      <div class="verdict-cols">
        <div><h4>${ICON.check} Where they agree</h4>${list(v.agreements, (a) => `<li>${esc(a)}</li>`)}</div>
        <div><h4>${ICON.split} Where they differ</h4>${list(v.disagreements, (d) => `<li><b>${esc(d.topic || "")}</b>
          ${(d.positions || []).map((p) => `<div class="position">${mark(p.member)}<div><b>${esc(p.member)}:</b> ${esc(p.position)}</div></div>`).join("")}</li>`)}</div>
      </div>
      ${v.members?.length ? `<div><h4>Each member's stance</h4><div class="stances">${v.members.map((s) =>
        `<span class="stance">${mark(s.name)}<span><b>${esc(s.name)}</b> <em>${esc(s.stance || "")}</em><br>${esc(s.summary || "")}</span></span>`).join("")}</div></div>` : ""}
    </div>
    ${footer}
  </article>`);
}

// ---------------------------------------------------------------------------------------------
// One renderer for every mode, used for live runs and for saved questions in History.
// run: { question, mode, steps, step, busy, order, members{id:{member,result,phase}}, rounds[], vote, chair }

const STANCE = { kept: ["Kept position", ""], partly: ["Partly changed", "warn"], changed: ["Changed mind", "ok"], unclear: ["", ""] };

export function stepper(run) {
  if (!run.steps || run.steps.length < 2) return null;
  const done = (i) => i < run.step, now = (i) => i === run.step && run.busy;
  return el(`<ol class="stepper" aria-label="Progress">${run.steps.map((s, i) => `
    <li class="${done(i) ? "done" : now(i) ? "now" : ""}"><span class="dot">${done(i) ? ICON.check : i + 1}</span>${esc(s)}</li>`).join("")}</ol>`);
}

function section(title, sub, open = true) {
  const d = el(`<details class="round" ${open ? "open" : ""}><summary><span class="r-title">${esc(title)}</span><span class="r-sub">${esc(sub || "")}</span></summary><div class="answers"></div></details>`);
  return [d, d.querySelector(".answers")];
}

function voteFinalCard(o, r, run) {
  const f = r.final;
  const who = (label) => {
    const id = Object.keys(run.vote?.labels || {}).find((k) => run.vote.labels[k] === label);
    return id ? run.members[id]?.member : null;
  };
  const used = (f?.built_from || []).map((l) => {
    const m = who(l);
    return `<span class="chip"><span class="letter">${esc(l)}</span>${m ? `${avatar(m.provider)}${esc(m.name)}` : ""}</span>`;
  }).join("");
  if (!r.ok) {
    return el(`<article class="panel verdict"><div class="verdict-head">${SEAL}<div><div class="kicker">${esc(o.name)}</div><h3>No final answer</h3></div></div>
      <div class="notice err" style="margin:0 18px 14px">${ICON.err}<div>${esc(r.error)}</div></div></article>`);
  }
  return el(`<article class="panel verdict">
    <div class="verdict-head">${SEAL}<div style="flex:1"><div class="kicker">The council's choice · decided by blind vote</div><h3>${esc(f?.headline || "Final answer")}</h3></div></div>
    <div class="verdict-body">
      <div class="md">${markdown(f?.answer || r.text)}</div>
      ${f?.why ? `<p class="muted" style="margin:0">${esc(f.why)}</p>` : ""}
      ${used ? `<div><h4>${ICON.check} Built mostly from</h4><div class="stances">${used}</div></div>` : ""}
    </div>
    <div class="answer-foot"><span class="tok">Chair: <b>${esc(r.reported_model || o.model)}</b></span><span class="tok">in <b>${compact(r.tokens?.input)}</b></span>
      <span class="tok">out <b>${compact(r.tokens?.output)}</b></span><span class="tok">${r.duration_s ?? "?"}s</span>${webBadge(r)}</div>
  </article>`);
}

function leaderboard(run) {
  const t = run.vote?.tally;
  if (!t) return null;
  const rows = t.map((x, i) => {
    const m = run.members[x.id].member;
    return `<div class="lb-row">
      <span class="rank">${i + 1}</span><span class="letter big">${x.label}</span>
      <span class="lb-who">${avatar(m.provider)}<b>${esc(m.name)}</b><small>${esc(run.members[x.id].result?.reported_model || m.model)}</small></span>
      <span class="lb-bar"><i style="width:${((x.avg || 0) / 10) * 100}%;background:var(--${m.provider}-chart)"></i></span>
      <span class="lb-score"><b>${x.avg ?? "—"}</b>/10${x.best ? ` · ${x.best}★` : ""}</span>
    </div>`;
  }).join("");
  const voters = run.order.filter((id) => run.vote.ballots[id]);
  const cell = (b, v, x) => {
    if (x.id === v) return `<td class="num" title="Members don't score their own answer"><span class="faint">own</span></td>`;
    const r = b.ballot?.ratings?.[x.label];
    return `<td class="num" title="${esc(r?.reason || "")}">${r ? `<b>${r.score}</b>${b.ballot.best === x.label ? "★" : ""}` : "—"}</td>`;
  };
  const matrix = `<div class="table-wrap"><table class="data-table ballots"><thead><tr><th>Voter ↓ · Answer →</th>${t.map((x) => `<th class="num">${x.label}</th>`).join("")}</tr></thead><tbody>
    ${voters.map((v) => {
      const b = run.vote.ballots[v], m = run.members[v].member;
      return `<tr><td>${avatar(m.provider)} ${esc(m.name)}${b.ok ? "" : ` <span class="tag offline">failed</span>`}</td>${t.map((x) => cell(b, v, x)).join("")}</tr>`;
    }).join("")}
  </tbody></table></div>`;
  return el(`<section class="panel card leaderboard"><h3>Blind vote results</h3>
    <div class="sub">Answers were scored under letters only; names are revealed now. ★ = picked as best. Hover a score for the reason.</div>
    <div class="lb">${rows}</div><details class="ballot-list"><summary>Every ballot</summary>${matrix}</details></section>`);
}

export function renderRun(root, run) {
  root.innerHTML = "";
  if (!run) return;
  const members = run.order.map((id) => run.members[id].member);
  const st = stepper(run);
  if (st) root.append(st);
  const label = (id) => run.vote?.labels?.[id];

  // the closing card first: verdict / negotiated agreement / blind-vote final answer
  if (run.chair) {
    const c = run.chair, r = c.result;
    if (!r) { if (c.phase === "thinking") root.append(verdictPending(c.snapshot)); }
    else if (run.mode === "vote") root.append(voteFinalCard(c.snapshot, r, run));
    else root.append(verdictCard(c.snapshot, r, members, run.mode === "debate" ? "Negotiated agreement" : null));
  }
  if (run.mode === "vote") { const lb = leaderboard(run); if (lb) root.append(lb); }

  // debate rounds, newest first and open
  if (run.mode === "debate" && run.rounds?.length) {
    for (let i = run.rounds.length - 1; i >= 0; i--) {
      const round = run.rounds[i], last = i === run.rounds.length - 1;
      const moved = Object.values(round).filter((r) => ["changed", "partly"].includes(r?.debate?.stance)).length;
      const [d, grid] = section(`Round ${i + 1}`, `${Object.keys(round).length} replies · ${moved} moved their position`, last);
      for (const id of run.order) {
        const r = round[id], m = run.members[id].member;
        if (!r) { if (last && run.busy && run.members[id].phase === "thinking") grid.append(pendingCard(m)); continue; }
        const [txt, cls] = STANCE[r.debate?.stance || "unclear"];
        grid.append(answerCard(m, r, { tag: txt ? `<span class="badge ${cls}">${txt}</span>` : "", quote: r.debate?.response }));
      }
      root.append(d);
    }
  }

  // everyone's first answer
  const first = run.mode === "debate" ? "Opening answers" : run.chair ? "Individual answers" : "The council's answers";
  const q = run.question.length > 140 ? run.question.slice(0, 140) + "…" : run.question;
  const [d, grid] = section(first, q, !(run.mode === "debate" && run.rounds?.length));
  for (const id of run.order) {
    const x = run.members[id];
    grid.append(x.result ? answerCard(x.member, x.result, { label: label(id) }) : pendingCard(x.member));
  }
  root.append(d);
}
