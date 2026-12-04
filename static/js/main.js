// Boot + wiring: top bar (providers, light/dark), views, chamber, panel, composer, run flow.
import { Chamber } from "./chamber.js";
import { renderHistory } from "./history.js";
import { DEFS, THEMES, avatar } from "./marks.js";
import { addMember, renderPanel } from "./panel.js";
import { renderRun } from "./results.js";
import { MODE_INFO, newRun, runFlow } from "./flows.js";
import {
  PROVIDERS, api, availability, council, effectivePrompt, esc, fixEffort, isOnline, migrateNames,
  providerLabel, save, state, subscribe,
} from "./store.js";
import { renderUsage } from "./usage.js";

const $ = (id) => document.getElementById(id);
$("sharedDefs").innerHTML = DEFS;
const mobile = () => matchMedia("(max-width: 860px)").matches;

function toast(text) {
  const t = document.createElement("div");
  t.className = "toast"; t.textContent = text;
  document.body.append(t);
  setTimeout(() => t.remove(), 2200);
}

// ---------- appearance: themes + chamber style ----------
// Each theme restyles everything (surfaces, buttons, chamber); "system" follows the OS (Ivory / Walnut Night).
const THEMES_UI = [
  { id: "system", name: "Match system", note: "Ivory or Walnut Night", sw: "linear-gradient(90deg,#f5f3ee 50%,#0f1115 50%)", btn: "#d9b56c" },
  { id: "dark", name: "Walnut Night", note: "Dark", sw: "radial-gradient(120% 120% at 50% 100%,#3a2c1f,#0f1115)", btn: "linear-gradient(#e8c77f,#c99f52)", mode: "dark" },
  { id: "light", name: "Ivory", note: "Light", sw: "radial-gradient(120% 120% at 50% 100%,#eadbc2,#f8f5ef)", btn: "linear-gradient(#e3c27a,#c39a4e)", mode: "light" },
  { id: "nebula", name: "Nebula", note: "Dark · starfield", sw: "radial-gradient(120% 120% at 50% 100%,#2c2a78,#07080f)", btn: "linear-gradient(#92f0ff,#4fb2ff)", mode: "dark" },
  { id: "marble", name: "Marble", note: "Light · black & bronze", sw: "radial-gradient(120% 120% at 50% 100%,#dcd8d0,#fafafa)", btn: "linear-gradient(#2f333c,#16181d)", mode: "light" },
  { id: "garden", name: "Garden", note: "Light · sage", sw: "radial-gradient(120% 120% at 50% 100%,#c6d9a6,#f4f7ee)", btn: "linear-gradient(#86a94f,#5f7d32)", mode: "light" },
];
const ICON_PALETTE = `<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M8 1.8a6.2 6.2 0 1 0 0 12.4c1 0 1.3-.8.8-1.5-.6-.8-.2-1.9.9-1.9h1.6a2.9 2.9 0 0 0 2.9-2.9C14.2 4.5 11.4 1.8 8 1.8z"/><circle cx="5" cy="7" r=".9" fill="currentColor"/><circle cx="7.6" cy="4.6" r=".9" fill="currentColor"/><circle cx="10.6" cy="5.4" r=".9" fill="currentColor"/></svg>`;
let theme = localStorage.getItem("llmc-theme") || "system";
function applyTheme() {
  const sysDark = matchMedia("(prefers-color-scheme: dark)").matches;
  const id = theme === "system" ? (sysDark ? "dark" : "light") : theme;
  const t = THEMES_UI.find((x) => x.id === id) || THEMES_UI[1];
  document.documentElement.dataset.theme = id;
  document.documentElement.dataset.mode = t.mode;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", getComputedStyle(document.documentElement).getPropertyValue("--bg").trim());
  $("modeBtn").innerHTML = ICON_PALETTE;
  $("modeBtn").title = `Appearance: ${(THEMES_UI.find((x) => x.id === theme) || t).name}`;
  chamber?.applyTheme?.();
  if (state.view === "usage") renderUsage($("usageView"));
}
function openAppearance() {
  const old = document.querySelector(".appearance");
  if (old) { old.remove(); return; }
  const style = localStorage.getItem("llmc-chamber") || "3d";
  const menu = document.createElement("div");
  menu.className = "panel appearance";
  menu.innerHTML = `<h3>Theme</h3>
    <div class="theme-grid">${THEMES_UI.map((t) => `<button class="theme-card ${t.id === theme ? "on" : ""}" data-t="${t.id}">
      <span class="sw" style="background:${t.sw}"><i style="background:${t.btn}"></i></span>${t.name}<small>${t.note}</small></button>`).join("")}</div>
    <h3>Chamber</h3>
    <div class="seg small"><button data-c="3d" class="${style === "3d" ? "on" : ""}">3D</button><button data-c="classic" class="${style === "classic" ? "on" : ""}">Classic (flat)</button></div>`;
  document.body.append(menu);
  menu.querySelectorAll("[data-t]").forEach((b) => (b.onclick = () => {
    theme = b.dataset.t; localStorage.setItem("llmc-theme", theme); applyTheme();
    menu.querySelectorAll("[data-t]").forEach((x) => x.classList.toggle("on", x === b));
  }));
  menu.querySelectorAll("[data-c]").forEach((b) => (b.onclick = () => {
    if (b.dataset.c === style) return;
    localStorage.setItem("llmc-chamber", b.dataset.c); location.reload();
  }));
  setTimeout(() => document.addEventListener("click", function close(e) {
    if (!e.target.closest(".appearance") && !e.target.closest("#modeBtn")) { menu.remove(); document.removeEventListener("click", close); }
  }), 0);
}
$("webSearch").onchange = (e) => { state.settings.web_search = e.target.checked; save(); };
$("modeBtn").onclick = openAppearance;
matchMedia("(prefers-color-scheme: dark)").addEventListener("change", applyTheme);
let chamber = null;
applyTheme();

// ---------- top bar ----------
function renderProviders() {
  $("providers").innerHTML = PROVIDERS.map((p) => {
    const s = state.status[p], av = availability(p);
    const cls = av === "online" ? "online" : av === "warn" || av === "unknown" ? "warn" : "offline";
    const text = !s ? "checking…" : av === "online" ? s.detail || "online" : av === "missing" ? "not installed"
      : av === "signed-out" ? "signed out" : s.detail || "unknown";
    const signIn = s?.installed && av !== "online" ? `<button data-login="${p}">Sign in</button>` : "";
    return `<span class="provider-pill ${cls}" title="${providerLabel(p)}: ${esc(text)}">${avatar(p)}
      <b>${providerLabel(p)}</b><span class="state"><span class="dot"></span><span class="txt">${esc(text)}</span></span>${signIn}</span>`;
  }).join("");
  $("providers").querySelectorAll("[data-login]").forEach((b) => (b.onclick = async () => {
    const r = await api(`/api/login/${b.dataset.login}`, { method: "POST" });
    alert(r.ok ? `${r.hint}\n\nWhen you're done, click the refresh button (top right).` : r.error);
  }));
}
async function loadStatus() {
  const list = await api("/api/status");
  state.status = Object.fromEntries(list.map((s) => [s.provider, s]));
  renderProviders(); renderCouncil(); renderPanel($("panel"));
}
async function loadModels(refresh = false) {
  state.models = await api(`/api/models${refresh ? "?refresh=true" : ""}`);
  for (const c of state.settings.councils) for (const m of [...c.members, c.orchestrator]) fixEffort(m);
  renderPanel($("panel")); renderCouncil();
}
$("refresh").onclick = async () => {
  $("refresh").classList.add("spin");
  try { await Promise.all([loadStatus(), loadModels(true)]); toast("Sign-in and models refreshed"); }
  finally { $("refresh").classList.remove("spin"); }
};

// ---------- views ----------
function showView(view) {
  state.view = view;
  document.querySelectorAll("[data-view]").forEach((x) => x.classList.toggle("on", x.dataset.view === view));
  $("councilView").classList.toggle("hidden", view !== "council");
  $("historyView").classList.toggle("hidden", view !== "history");
  $("usageView").classList.toggle("hidden", view !== "usage");
  if (view === "history") renderHistory($("historyView"), { onAskAgain: askAgain }).catch((e) => toast(e.message));
  if (view === "usage") renderUsage($("usageView")).catch((e) => toast(e.message));
  window.scrollTo({ top: 0 });
}
document.querySelectorAll("[data-view]").forEach((b) => (b.onclick = () => showView(b.dataset.view)));

function askAgain(s) {
  if (s.council?.id && state.settings.councils.some((c) => c.id === s.council.id)) {
    state.settings.active_council = s.council.id; save();
  }
  state.run = null;
  showView("council");
  renderPanel($("panel")); renderCouncil(); renderResults();
  $("question").value = s.question;
  $("question").focus();
  toast(`Loaded into ${council().name}. Press Convene to ask again.`);
}

// ---------- chamber ----------
const chamberHandlers = {
  onSelect(id) {
    state.selected = id;
    renderPanel($("panel")); renderCouncil();
    const card = document.querySelector(`.member[data-id="${id}"]`);
    if (mobile()) card?.scrollIntoView({ behavior: "smooth", block: "center" });
    else card?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    document.querySelector(`.answer[data-member="${id}"]`)?.animate(
      [{ boxShadow: "0 0 0 2px var(--gold)" }, { boxShadow: "0 0 0 0 transparent" }], { duration: 1200 });
  },
  onRename(id, name) {
    const m = council().members.find((x) => x.id === id);
    if (m) { m.name = name; save(); renderPanel($("panel")); renderCouncil(); }
  },
  onAdd() {
    const picker = $("addPicker"), wrap = $("chamberWrap").getBoundingClientRect(), a = chamber.addAnchor();
    picker.innerHTML = PROVIDERS.map((p) => `<button class="chip" data-p="${p}">${avatar(p)} ${providerLabel(p)}</button>`).join("");
    picker.classList.remove("hidden");
    const w = picker.offsetWidth || 300;
    picker.style.left = `${Math.max(8, Math.min(a.left - wrap.left + a.width / 2 - w / 2, wrap.width - w - 8))}px`;
    picker.style.top = `${Math.max(8, a.top - wrap.top - 52)}px`;
    picker.querySelectorAll("[data-p]").forEach((b) => (b.onclick = (e) => {
      e.stopPropagation(); picker.classList.add("hidden"); addMember(b.dataset.p);
      toast("Added. Click their name to rename them.");
    }));
  },
};
function webglWorks() {
  try { const c = document.createElement("canvas"); return !!(c.getContext("webgl2") || c.getContext("webgl")); } catch { return false; }
}
async function makeChamber() {
  if ((localStorage.getItem("llmc-chamber") || "3d") === "3d" && webglWorks()) {
    try {
      const { Chamber3D } = await import("./chamber3d.js");
      chamber = new Chamber3D($("chamber"), chamberHandlers);
    } catch (e) { console.warn("3D chamber unavailable, using the flat one:", e); $("chamber").innerHTML = ""; }
  }
  if (!chamber) chamber = new Chamber($("chamber"), chamberHandlers);
  $("chamberWrap").classList.toggle("is3d", chamber.constructor.name === "Chamber3D");
}
document.addEventListener("click", (e) => {
  if (!e.target.closest("#addPicker") && !e.target.closest(".add-chair") && !e.target.closest(".add3d") && !e.target.closest(".c3d")) $("addPicker").classList.add("hidden");
});

function caption() {
  const c = council(), run = state.run, info = MODE_INFO[c.mode] || MODE_INFO.ask;
  $("capName").textContent = c.name;
  let sub = `${info.title} · ${info.tagline}`;
  if (run) {
    const ms = Object.values(run.members), busy = ms.filter((m) => m.phase === "thinking").length;
    const step = run.steps?.[Math.min(run.step, run.steps.length - 1)] || "";
    if (run.busy && run.chair?.phase === "thinking") sub = `${run.chair.snapshot.name} is writing the ${run.mode === "vote" ? "final answer" : run.mode === "debate" ? "agreement" : "verdict"}`;
    else if (run.busy) sub = `${step}${run.steps.length > 1 ? ` (step ${run.step + 1} of ${run.steps.length})` : ""} · ${ms.length - busy} of ${ms.length} ready`;
    else sub = `Done${run.elapsed ? ` in ${run.elapsed}s` : ""}`;
  }
  $("capSub").textContent = sub;
}

const seated = () => council().members.filter((m) => m.enabled && isOnline(m.provider) && m.model);

function summary() {
  const c = council(), list = seated();
  const resting = c.members.filter((m) => !m.enabled).length;
  const offline = c.members.filter((m) => m.enabled && !isOnline(m.provider)).length;
  $("summary").innerHTML = list.length
    ? `${list.map((m) => { const ph = state.run?.members?.[m.id]?.phase || "";
        return `<span class="chip ${ph}" title="${esc(m.model)}${ph ? ` · ${ph}` : ""}">${avatar(m.provider)}${esc(m.name)}</span>`; }).join("")}
       ${c.mode !== "ask" ? `<span class="chip" style="border-color:var(--gold)">${avatar(c.orchestrator.provider)}${esc(c.orchestrator.name)} ${{ verdict: "sums up", debate: "closes the debate", vote: "writes the final answer" }[c.mode]}</span>` : ""}
       <span class="faint" title="Model calls this question will make">· ≈${(MODE_INFO[c.mode] || MODE_INFO.ask).calls(list.length, c)} calls</span>
       ${resting ? `<span class="faint">· ${resting} resting</span>` : ""}${offline ? `<span class="faint">· ${offline} offline</span>` : ""}`
    : `<span class="faint">No one can answer yet: add a member or switch one on.</span>`;
  $("convene").disabled = !list.length || !!state.run?.busy;
}

function renderCouncil() { chamber?.render(); caption(); summary(); }

// ---------- run ----------
const sessionId = () => `s-${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 6)}`;

function renderResults() { renderRun($("results"), state.run); }

async function convene() {
  const c = council(), question = $("question").value.trim();
  if (!question || state.run?.busy) return;
  const list = seated();
  if (!list.length) return;
  const started = performance.now();
  const run = newRun(c, question, list, sessionId());
  state.run = run;
  const update = () => { if (state.run === run) { renderResults(); renderCouncil(); } };
  update();
  if (mobile()) $("results").scrollIntoView({ behavior: "smooth" });
  try {
    await runFlow(run, c, {
      update, isCurrent: () => state.run === run,
      notify: (id) => chamber?.sendNote(id, THEMES[run.members[id].member.provider].ring),
    });
  } finally {
    run.busy = false;
    run.elapsed = ((performance.now() - started) / 1000).toFixed(1);
    update();
  }
}

$("convene").onclick = convene;
$("question").onkeydown = (e) => { if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) { e.preventDefault(); convene(); } };
$("editMembers").onclick = () => $("membersSection")?.scrollIntoView({ behavior: "smooth" });

// ---------- events from the panel ----------
subscribe((what) => {
  if (what === "council") renderCouncil();
  else if (what === "panel") { renderPanel($("panel")); renderCouncil(); }
  else if (what === "run") { renderResults(); renderCouncil(); }
  else if (what === "dirty" || what === "saved") {
    const n = $("savedNote");
    if (n) n.textContent = what === "dirty" ? "saving…" : "saved";
  }
});

// ---------- boot ----------
(async () => {
  state.settings = await api("/api/settings");
  $("webSearch").checked = !!state.settings.web_search;
  await makeChamber();
  if (migrateNames()) save();
  renderProviders(); renderPanel($("panel")); renderCouncil();
  await Promise.all([loadStatus(), loadModels()]);
})().catch((e) => { $("capSub").textContent = `Couldn't start: ${e.message}`; });
