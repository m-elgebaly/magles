// The side panel: councils (+ theme), mode, prompts (personas, reply style), members, the Chair.
// Typing updates state in place (so focus is kept); structural changes re-render the panel.
import { avatar, el } from "./marks.js";
import { PERSONAS, REPLY_STYLES, personaById } from "./personas.js";
import { MODE_INFO } from "./flows.js";
import {
  PROVIDERS, availability, council, effortChoices, emit, esc, fixEffort, isOnline, newCouncil,
  newMember, providerLabel, save, state, uid,
} from "./store.js";

const CUSTOM = "__custom__";
const ICON = {
  chevron: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>`,
  dup: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="5" y="5" width="9" height="9" rx="2"/><path d="M11 5V3.5A1.5 1.5 0 0 0 9.5 2h-6A1.5 1.5 0 0 0 2 3.5v6A1.5 1.5 0 0 0 3.5 11H5"/></svg>`,
  del: `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/></svg>`,
};

const MODE_ICON = {
  ask: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M4 5h11v8H8l-4 3z"/><path d="M15 9h5v8l-3-2h-6v-2"/></svg>`,
  verdict: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="10" r="6"/><path d="M12 6.5l1 2.4 2.5.3-1.9 1.7.5 2.5L12 12.2l-2.1 1.2.5-2.5-1.9-1.7 2.5-.3z" fill="currentColor" stroke="none"/><path d="M9 16l-1.5 5L12 19l4.5 2L15 16"/></svg>`,
  debate: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M4 8h13l-3-3M20 16H7l3 3"/></svg>`,
  vote: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round"><path d="M4 13h16v7H4z"/><path d="M8 13V5h8v8"/><path d="M10 9l1.5 1.5L14 8" stroke-linecap="round"/></svg>`,
};

// ---------- small builders ----------
function modelOptions(provider, current) {
  const list = state.models[provider]?.models || [];
  const opts = list.map((m) => `<option value="${esc(m.id)}" ${m.id === current ? "selected" : ""}>${
    esc(m.label === m.id ? m.id : `${m.label} — ${m.id}`)}</option>`);
  if (current && !list.some((m) => m.id === current)) opts.push(`<option value="${esc(current)}" selected>${esc(current)} (custom)</option>`);
  opts.push(`<option value="${CUSTOM}">Custom model id…</option>`);
  return opts.join("");
}
function effortOptions(provider, model, current) {
  const { efforts, withDefault } = effortChoices(provider, model);
  if (!efforts.length) return `<option value="">n/a for this model</option>`;
  return (withDefault ? `<option value="" ${!current ? "selected" : ""}>model default</option>` : "") +
    efforts.map((e) => `<option value="${e}" ${e === current ? "selected" : ""}>${e}</option>`).join("");
}
const providerOptions = (current) => PROVIDERS.map((p) =>
  `<option value="${p}" ${p === current ? "selected" : ""}>${providerLabel(p)}</option>`).join("");

function personaOptions(current, edited) {
  const custom = state.settings.personas || [];
  const groups = {};
  for (const p of PERSONAS) (groups[p.group] ||= []).push(p);
  const opt = (p) => `<option value="${p.id}" ${p.id === current ? "selected" : ""}>${esc(p.name)}${p.blurb ? ` — ${esc(p.blurb)}` : ""}</option>`;
  return `<option value="" ${!current ? "selected" : ""}>${edited ? "Custom prompt (edited)" : "Choose a persona…"}</option>` +
    Object.entries(groups).map(([g, ps]) => `<optgroup label="${g}">${ps.map(opt).join("")}</optgroup>`).join("") +
    (custom.length ? `<optgroup label="My personas">${custom.map(opt).join("")}</optgroup>` : "");
}

// persona picker + prompt box bound to an object with {persona, <promptKey>}
function promptEditor(obj, key, { placeholder, onRename }) {
  const box = el(`<div>
    <label class="field"><span>Persona <button class="link-btn" data-act="save" title="Save this prompt to My personas">Save as persona</button></span>
      <select class="input" data-k="persona">${personaOptions(obj.persona, !obj.persona && obj[key])}</select></label>
    <label class="field"><textarea class="input" rows="4" placeholder="${esc(placeholder)}">${esc(obj[key])}</textarea></label>
  </div>`);
  const sel = box.querySelector("select"), ta = box.querySelector("textarea");
  sel.onchange = () => {
    const p = personaById(sel.value, state.settings.personas);
    obj.persona = sel.value;
    if (p) { ta.value = p.prompt; obj[key] = p.prompt; onRename?.(p); }
    save();
  };
  ta.oninput = () => {
    obj[key] = ta.value;
    const p = personaById(obj.persona, state.settings.personas);
    if (p && p.prompt !== ta.value) { obj.persona = ""; sel.innerHTML = personaOptions("", true); }
    save();
  };
  box.querySelector("[data-act=save]").onclick = (e) => {
    e.preventDefault();
    if (!ta.value.trim()) return;
    const name = (prompt("Name this persona:", personaById(obj.persona, state.settings.personas)?.name || "") || "").trim();
    if (!name) return;
    const p = { id: uid("p"), name, prompt: ta.value };
    (state.settings.personas ||= []).push(p);
    obj.persona = p.id;
    sel.innerHTML = personaOptions(p.id);
    save();
  };
  return box;
}

// model + effort pickers bound to any {provider, model, effort} object (a member or the Chair)
function bindPickers(root, obj, rerender) {
  const prov = root.querySelector("[data-k=provider]"), model = root.querySelector("[data-k=model]"), effort = root.querySelector("[data-k=effort]");
  prov.onchange = () => {
    obj.provider = prov.value;
    obj.model = (state.models[obj.provider]?.models || [])[0]?.id || "";
    obj.effort = "";
    fixEffort(obj); save(); rerender();
  };
  model.onchange = () => {
    if (model.value === CUSTOM) {
      const id = (prompt(`Model id for ${providerLabel(obj.provider)}:`, obj.model) || "").trim();
      if (id) obj.model = id;
    } else obj.model = model.value;
    fixEffort(obj); save(); rerender();
  };
  effort.onchange = () => { obj.effort = effort.value; save(); emit("council"); };
}

// ---------- the panel ----------
export function renderPanel(root) {
  const c = council();
  const rerender = () => { renderPanel(root); emit("council"); };
  const scroll = root.scrollTop;
  root.innerHTML = "";

  // ---- council: name, switcher, theme ----
  const head = el(`<section class="panel section">
    <h2><span class="grow">Council</span><span class="saved" id="savedNote"></span></h2>
    <div class="council-head">
      <input class="inline-edit council-name" value="${esc(c.name)}" aria-label="Council name (click to rename)" maxlength="60" title="Click to rename">
      <button class="icon-btn" title="Duplicate this council" data-act="dup">${ICON.dup}</button>
      <button class="icon-btn" title="Delete this council" data-act="del" ${state.settings.councils.length < 2 ? "disabled" : ""}>${ICON.del}</button>
    </div>
    <div class="council-tabs">
      ${state.settings.councils.map((x) => `<button data-id="${x.id}" class="${x.id === c.id ? "on" : ""}">${esc(x.name)} · ${x.members.length}</button>`).join("")}
      <button class="new" data-act="new">+ New council</button>
    </div>
  </section>`);
  const nameInput = head.querySelector(".council-name");
  nameInput.oninput = () => { c.name = nameInput.value; save(); emit("council"); };
  nameInput.onkeydown = (e) => { if (e.key === "Enter") nameInput.blur(); };
  nameInput.onchange = rerender;
  head.querySelectorAll(".council-tabs [data-id]").forEach((b) => (b.onclick = () => {
    state.settings.active_council = b.dataset.id; state.selected = null; state.run = null; save(); rerender(); emit("run");
  }));
  head.querySelector("[data-act=new]").onclick = () => {
    const nc = newCouncil(`Council ${state.settings.councils.length + 1}`);
    state.settings.councils.push(nc);
    state.settings.active_council = nc.id;
    for (const p of PROVIDERS.filter(isOnline)) nc.members.push(newMember(p, nc));
    state.run = null; save(); rerender(); emit("run");
    setTimeout(() => { const i = root.querySelector(".council-name"); i?.focus(); i?.select(); }, 30);  // name it right away
  };
  head.querySelector("[data-act=dup]").onclick = () => {
    const copy = JSON.parse(JSON.stringify(c));
    copy.id = uid("c"); copy.name = `${c.name} (copy)`;
    copy.members.forEach((m) => (m.id = uid("m")));
    state.settings.councils.push(copy); state.settings.active_council = copy.id; state.run = null; save(); rerender(); emit("run");
  };
  head.querySelector("[data-act=del]").onclick = () => {
    if (state.settings.councils.length < 2 || !confirm(`Delete the council "${c.name}"? Its members and prompts are removed; saved answers stay in History.`)) return;
    state.settings.councils = state.settings.councils.filter((x) => x.id !== c.id);
    state.settings.active_council = state.settings.councils[0].id; state.run = null; save(); rerender(); emit("run");
  };
  root.append(head);

  // ---- mode: four cards, then "how it works" + only the settings that mode uses ----
  const info = MODE_INFO[c.mode] || MODE_INFO.ask;
  const n = c.members.filter((m) => m.enabled).length;
  const chairJob = { verdict: "Reads every answer, then reports agreements, disagreements and one combined answer",
                     debate: "Writes up what the members agreed on after the rounds, and what's still open",
                     vote: "Writes the final answer from the anonymous answers and their scores" }[c.mode];
  const mode = el(`<section class="panel section">
    <h2>Mode</h2>
    <div class="modes" role="radiogroup" aria-label="Council mode">
      ${Object.entries(MODE_INFO).map(([id, m]) => `<button role="radio" aria-checked="${c.mode === id}" data-mode="${id}" class="mode-card ${c.mode === id ? "on" : ""}">
        <span class="mode-icon">${MODE_ICON[id]}</span><b>${m.title}</b><span>${m.tagline}</span></button>`).join("")}
    </div>
    <div class="how">
      <ol>${info.how.map((h) => `<li>${esc(h)}</li>`).join("")}</ol>
      <div class="how-meta"><span title="Model calls this mode makes for ${n} seated member(s)">≈ ${info.calls(n, c)} model calls per question</span>
        ${c.mode === "debate" ? `<span class="rounds">Rounds <span class="pills compact">${[1, 2, 3].map((r) => `<button data-rounds="${r}" class="${(c.rounds || 1) === r ? "on" : ""}">${r}</button>`).join("")}</span></span>` : ""}
      </div>
    </div>
    ${c.mode !== "ask" ? `
      <div class="member" style="margin-top:12px; --accent: var(--gold)">
        <div class="member-head">${avatar(c.orchestrator.provider)}
          <div class="who"><input class="inline-edit" data-k="name" value="${esc(c.orchestrator.name)}" maxlength="40" aria-label="Chair's name" title="Click to rename">
          <span>${chairJob}</span></div>
        </div>
        <div class="member-body">
          <div class="row2">
            <label class="field"><span>Provider</span><select class="input" data-k="provider">${providerOptions(c.orchestrator.provider)}</select></label>
            <label class="field"><span>Effort</span><select class="input" data-k="effort">${effortOptions(c.orchestrator.provider, c.orchestrator.model, c.orchestrator.effort)}</select></label>
          </div>
          <label class="field"><span>Model</span><select class="input" data-k="model">${modelOptions(c.orchestrator.provider, c.orchestrator.model)}</select></label>
        </div>
      </div>` : ""}
  </section>`);
  mode.querySelectorAll("[data-mode]").forEach((b) => (b.onclick = () => { c.mode = b.dataset.mode; save(); rerender(); }));
  mode.querySelectorAll("[data-rounds]").forEach((b) => (b.onclick = () => { c.rounds = +b.dataset.rounds; save(); rerender(); }));
  if (c.mode !== "ask") {
    const nm = mode.querySelector("[data-k=name]");
    nm.oninput = () => { c.orchestrator.name = nm.value; save(); emit("council"); };
    nm.onkeydown = (e) => { if (e.key === "Enter") nm.blur(); };
    bindPickers(mode.querySelector(".member-body"), c.orchestrator, rerender);
  }
  root.append(mode);

  // ---- prompts: who they are (persona) and how they reply (style) ----
  const sp = el(`<section class="panel section">
    <h2>Instructions</h2>
    <div class="seg small">
      <button data-pm="shared" class="${c.prompt_mode === "shared" ? "on" : ""}">Same for everyone</button>
      <button data-pm="individual" class="${c.prompt_mode === "individual" ? "on" : ""}">Each member their own</button>
    </div>
    <div class="shared-editor"></div>
    <label class="field"><span>Reply style <span class="faint">added for everyone</span></span></label>
    <div class="pills" role="radiogroup" aria-label="Reply style">${REPLY_STYLES.map((s) => `<button role="radio" aria-checked="${c.reply_style === s.id}" data-rs="${s.id}" class="${c.reply_style === s.id ? "on" : ""}" title="${esc(s.text || "No extra instruction")}">${s.label}</button>`).join("")}</div>
    <p class="faint" style="font-size:11.5px;margin:10px 0 0">Gemini has no system-prompt option, so its instructions go at the start of the message.</p>
  </section>`);
  sp.querySelectorAll("[data-pm]").forEach((b) => (b.onclick = () => { c.prompt_mode = b.dataset.pm; save(); rerender(); }));
  sp.querySelectorAll("[data-rs]").forEach((b) => (b.onclick = () => { c.reply_style = b.dataset.rs; save(); rerender(); }));
  sp.querySelector(".shared-editor").append(c.prompt_mode === "shared"
    ? promptEditor(c, "system_prompt", { placeholder: "How should every member behave?" })
    : el(`<p class="muted" style="font-size:12.5px;margin:10px 0 0">Open a member below (▾) to give it a persona or its own prompt. Members without one use the council's default.</p>`));
  root.append(sp);

  // ---- members ----
  const ms = el(`<section class="panel section" id="membersSection">
    <h2><span class="grow">Members · ${c.members.filter((m) => m.enabled).length} of ${c.members.length} seated</span></h2>
    <div class="members"></div>
    <div class="add-row">${PROVIDERS.map((p) => `<button data-add="${p}" style="--soft: var(--${p}-soft)">${avatar(p)} ${providerLabel(p)}</button>`).join("")}</div>
  </section>`);
  const list = ms.querySelector(".members");
  for (const m of c.members) list.append(memberCard(c, m, rerender));
  if (!c.members.length) list.append(el(`<p class="muted" style="margin:4px 0 0">No one is seated yet. Add a member below or click the empty chair.</p>`));
  ms.querySelectorAll("[data-add]").forEach((b) => (b.onclick = () => addMember(b.dataset.add)));
  root.append(ms);
  root.scrollTop = scroll;
}

function memberCard(c, m, rerender) {
  const open = state.selected === m.id;
  const av = availability(m.provider);
  const persona = personaById(m.persona, state.settings.personas);
  const card = el(`<div class="member ${open ? "selected" : ""}" style="--accent: var(--${m.provider})" data-id="${m.id}">
    <div class="member-head">
      ${avatar(m.provider)}
      <div class="who">
        <input class="inline-edit" data-k="name" value="${esc(m.name)}" maxlength="40" aria-label="Member name (click to rename)" title="Click to rename">
        <span>${providerLabel(m.provider)} · ${esc(m.model)}${m.effort ? ` · ${esc(m.effort)}` : ""}</span>
      </div>
      ${persona && c.prompt_mode === "individual" ? `<span class="tag persona" title="Persona">${esc(persona.name)}</span>` : ""}
      ${["online", "warn", "unknown"].includes(av) ? "" : `<span class="tag offline">${av === "missing" ? "not installed" : "signed out"}</span>`}
      <label class="switch" title="${m.enabled ? "Seated: answers questions" : "Resting: skipped"}"><input type="checkbox" ${m.enabled ? "checked" : ""} aria-label="Include ${esc(m.name)}"><span></span></label>
      <button class="expand" aria-expanded="${open}" aria-label="${open ? "Close" : "Edit"} ${esc(m.name)}" title="${open ? "Close" : "Model, persona and more"}">${ICON.chevron}</button>
    </div>
    ${open ? `<div class="member-body">
      <div class="row2">
        <label class="field"><span>Provider</span><select class="input" data-k="provider">${providerOptions(m.provider)}</select></label>
        <label class="field"><span>Effort</span><select class="input" data-k="effort">${effortOptions(m.provider, m.model, m.effort)}</select></label>
      </div>
      <label class="field"><span>Model</span><select class="input" data-k="model">${modelOptions(m.provider, m.model)}</select></label>
      <div class="prompt-slot"></div>
      <div class="member-actions">
        <button class="link-btn" data-act="dup">Duplicate</button>
        <button class="link-btn danger" data-act="remove">Remove from council</button>
      </div>
    </div>` : ""}
  </div>`);
  const name = card.querySelector("[data-k=name]");
  name.oninput = () => { m.name = name.value; save(); emit("council"); };
  name.onkeydown = (e) => { if (e.key === "Enter") name.blur(); if (e.key === "Escape") { name.blur(); } };
  name.onchange = () => { if (!name.value.trim()) { m.name = providerLabel(m.provider); name.value = m.name; save(); emit("council"); } };
  card.querySelector(".switch input").onchange = (e) => { m.enabled = e.target.checked; save(); rerender(); };
  card.querySelector(".expand").onclick = () => { state.selected = open ? null : m.id; rerender(); };
  if (open) {
    const body = card.querySelector(".member-body");
    bindPickers(body, m, rerender);
    if (c.prompt_mode === "individual") {
      body.querySelector(".prompt-slot").append(promptEditor(m, "system_prompt", {
        placeholder: c.system_prompt || "You are a helpful assistant.",
        // picking a persona renames a member that still has its default name
        onRename: (p) => {
          if (/^(Claude|ChatGPT|Gemini)$/.test(m.name) || PERSONAS.some((x) => x.name === m.name)) { m.name = p.name; rerender(); }
        },
      }));
    } else {
      body.querySelector(".prompt-slot").append(el(`<p class="faint" style="font-size:12px;margin:10px 0 0">Uses the council's shared instructions. Switch Instructions to “Each member their own” for a persona per member.</p>`));
    }
    body.querySelector("[data-act=remove]").onclick = () => { c.members = c.members.filter((x) => x.id !== m.id); state.selected = null; save(); rerender(); };
    body.querySelector("[data-act=dup]").onclick = () => {
      const copy = { ...newMember(m.provider, c), model: m.model, effort: m.effort, persona: m.persona, system_prompt: m.system_prompt };
      c.members.splice(c.members.indexOf(m) + 1, 0, copy); state.selected = copy.id; save(); rerender();
    };
  }
  return card;
}

export function addMember(provider) {
  const c = council();
  const m = newMember(provider);
  c.members.push(m);
  state.selected = m.id;
  save();
  emit("panel");
}
