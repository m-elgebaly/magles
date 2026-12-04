// App state, API calls, saving, and small helpers shared by every view.
import { NAME_POOL, REPLY_STYLES } from "./personas.js";

export const PROVIDERS = ["claude", "codex", "gemini"];
const ALL_EFFORTS = ["low", "medium", "high", "xhigh", "max"];

export const state = {
  settings: null,          // {councils, active_council, extra_models}
  models: {},              // provider -> {source, error, models:[{id,label,efforts,default_effort,requires_effort}]}
  status: {},              // provider -> {installed, signed_in, subscription, detail, label}
  selected: null,          // member id being edited
  run: null,               // the current/last run: {question, mode, members:{id:{phase,result}}, chair:{phase,result}}
  view: "council",         // council | history | usage
};

const listeners = new Set();
export const subscribe = (fn) => listeners.add(fn);
export const emit = (what) => listeners.forEach((fn) => fn(what));

export async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { "content-type": "application/json", "x-llmc": "1" } });
  const body = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(body.detail?.[0]?.msg || body.detail || body.error || r.statusText);
  return body;
}

// ---------- councils ----------
export const council = () =>
  state.settings.councils.find((c) => c.id === state.settings.active_council) || state.settings.councils[0];

export const uid = (p) => `${p}-${Math.random().toString(16).slice(2, 10)}`;
const DEFAULT_NAMES = { claude: "Claude", codex: "ChatGPT", gemini: "Gemini" };

// First member of a provider is called after it; later ones get a human name from the pool.
export function freshName(c, provider) {
  const used = new Set(c.members.map((m) => m.name.toLowerCase()));
  if (!used.has(DEFAULT_NAMES[provider].toLowerCase())) return DEFAULT_NAMES[provider];
  return NAME_POOL.find((n) => !used.has(n.toLowerCase())) || `${DEFAULT_NAMES[provider]} ${c.members.length + 1}`;
}

// Old default names like "GPT 2" look like model names: give them human names once.
export function migrateNames() {
  let changed = false;
  for (const c of state.settings.councils) {
    for (const m of c.members) {
      if (m.name === "GPT") { m.name = "ChatGPT"; changed = true; }
      if (/^(GPT|ChatGPT|Claude|Gemini)\s+\d+$/.test(m.name)) {
        const used = new Set(c.members.map((x) => x.name.toLowerCase()));
        m.name = NAME_POOL.find((n) => !used.has(n.toLowerCase())) || m.name;
        changed = true;
      }
    }
  }
  return changed;
}

// The prompt a member actually receives: its own (or the shared) prompt, plus the reply style.
export function effectivePrompt(c, m) {
  const base = c.prompt_mode === "individual" ? ((m.system_prompt || "").trim() || c.system_prompt) : c.system_prompt;
  const style = REPLY_STYLES.find((s) => s.id === c.reply_style)?.text;
  return style ? `${base.trim()}\n\n${style}` : base;
}

// Provider colours for charts follow light/dark mode (validated palettes in app.css).
export const chartColor = (p) =>
  getComputedStyle(document.documentElement).getPropertyValue(`--${p}-chart`).trim() || "#888";

export function defaultModel(provider) {
  const list = state.models[provider]?.models || [];
  const preferred = { claude: "sonnet", codex: "gpt-5.6-terra", gemini: "gemini-3.8-flash" }[provider];
  return (list.find((m) => m.id === preferred) || list[0])?.id || preferred;
}

export function newMember(provider, c = council()) {
  const model = defaultModel(provider);
  return { id: uid("m"), name: freshName(c, provider), provider, model,
           effort: modelInfo(provider, model)?.default_effort || "", enabled: true, persona: "", system_prompt: "" };
}

export function newCouncil(name) {
  return { id: uid("c"), name, mode: "ask", theme: "walnut", reply_style: "", prompt_mode: "shared", persona: "",
           system_prompt: "You are a helpful assistant.", members: [],
           orchestrator: { name: "The Chair", provider: "claude", model: "opus", effort: "medium" } };
}

// Debounced save of everything the user edits.
let saveTimer = null;
export function save() {
  emit("dirty");
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const extra = Object.fromEntries(PROVIDERS.map((p) => [p, new Set(state.settings.extra_models?.[p] || [])]));
    for (const c of state.settings.councils) {
      for (const m of [...c.members, { ...c.orchestrator }]) {
        if (m.model && !modelInfo(m.provider, m.model)) extra[m.provider].add(m.model);  // remember custom ids
      }
    }
    state.settings.extra_models = Object.fromEntries(Object.entries(extra).map(([k, v]) => [k, [...v]]));
    await api("/api/settings", { method: "PUT", body: JSON.stringify(state.settings) });
    emit("saved");
  }, 450);
}

// ---------- models & efforts ----------
export const modelInfo = (provider, id) => (state.models[provider]?.models || []).find((m) => m.id === id);

export function effortChoices(provider, modelId) {
  const info = modelInfo(provider, modelId);
  const efforts = info?.efforts ?? ALL_EFFORTS;
  // Gemini models only exist as "<model>-<effort>", so they have no "model default"
  const withDefault = !info?.requires_effort && efforts.length > 0;
  return { efforts, withDefault, fallback: info?.requires_effort ? (info.default_effort || efforts[0]) : "" };
}

export function fixEffort(member) {
  const { efforts, fallback } = effortChoices(member.provider, member.model);
  if (!efforts.includes(member.effort)) member.effort = fallback;
}

// ---------- provider availability ----------
export const providerLabel = (p) => ({ claude: "Claude", codex: "ChatGPT", gemini: "Gemini" }[p] || p);
export function availability(provider) {
  const s = state.status[provider];
  if (!s) return "unknown";
  if (!s.installed) return "missing";
  if (s.signed_in === false) return "signed-out";
  if (s.signed_in && s.subscription) return "online";
  return "warn";
}
export const isOnline = (p) => ["online", "warn", "unknown"].includes(availability(p));

// ---------- did the provider answer with the model we asked for? ----------
const CLAUDE_ALIASES = ["fable", "opus", "sonnet", "haiku"];
export function verifyModel(provider, model, effort, reported, reportedEffort) {
  if (!reported) return { state: "unverified", note: "This CLI didn't report which model answered." };
  let expected = model, ok;
  if (reported === model) ok = true;
  else if (provider === "claude" && CLAUDE_ALIASES.includes(model)) {
    ok = reported.includes(`-${model}-`) || reported.startsWith(`claude-${model}`);
    expected = `latest ${model}`;
  } else if (provider === "gemini") {
    expected = effort && !model.endsWith(`-${effort}`) ? `${model}-${effort}` : model;
    ok = reported === expected;
  } else {
    ok = reported === model || reported.startsWith(`${model}-20`);  // allow dated snapshots
  }
  const effortOk = !reportedEffort || !effort || reportedEffort === effort;
  if (!ok) return { state: "mismatch", note: `You asked for ${expected}, but ${reported} answered.` };
  if (!effortOk) return { state: "mismatch", note: `You asked for effort "${effort}", but it ran at "${reportedEffort}".` };
  return { state: "match", note: `Confirmed by the provider: ${reported}${reportedEffort ? ` at ${reportedEffort} effort` : ""}.` };
}

// ---------- formatting ----------
export const fmt = (n) => (n == null ? "—" : Number(n).toLocaleString());
export const compact = (n) => (n == null ? "—" : n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : `${n}`);
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
export function resetText(epoch) {
  if (!epoch) return "";
  const d = new Date(epoch * 1000);
  const sameDay = d.toDateString() === new Date().toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
                 : d.toLocaleDateString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
}

// Tiny, safe markdown: escape first, then add paragraphs, lists, code, bold/italic, headings.
export function markdown(src) {
  const blocks = [];
  let text = esc(src || "").replace(/```(\w*)\n?([\s\S]*?)```/g, (_, lang, code) => {
    blocks.push(`<pre><code>${code.replace(/\n$/, "")}</code></pre>`);
    return `\u0000${blocks.length - 1}\u0000`;
  });
  // Links: [text](https://…) and bare https://… addresses. The text is already HTML-escaped, so a
  // URL can't break out of the href; only http(s) is linked. Links are parked in placeholders so
  // the bold/italic rules below can't touch the URLs.
  const inline = (s) => {
    const links = [];
    const park = (html) => `\u0001${links.push(html) - 1}\u0001`;
    const a = (url, label) => park(`<a href="${url}" title="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`);
    return s.replace(/`([^`]+)`/g, (_, code) => park(`<code>${code}</code>`))
      .replace(/\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)/g, (_, label, url) => a(url, label))
      .replace(/(^|[\s(])(https?:\/\/[^\s<]*[^\s<.,;:!?)'*])/g, (_, pre, url) => pre + a(url, url))
      .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>").replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
      .replace(/\u0001(\d+)\u0001/g, (_, i) => links[i]);
  };
  const out = [];
  for (const chunk of text.split(/\n{2,}/)) {
    const lines = chunk.split("\n");
    if (/^\u0000\d+\u0000$/.test(chunk.trim())) out.push(chunk.trim());
    else if (lines.every((l) => /^\s*[-*•] /.test(l))) out.push(`<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*•] /, ""))}</li>`).join("")}</ul>`);
    else if (lines.every((l) => /^\s*\d+[.)] /.test(l))) out.push(`<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)] /, ""))}</li>`).join("")}</ol>`);
    else if (/^#{1,4} /.test(chunk)) out.push(`<h4>${inline(chunk.replace(/^#{1,4} /, ""))}</h4>`);
    else if (/^&gt; /.test(chunk)) out.push(`<blockquote>${inline(chunk.replace(/^&gt; /gm, ""))}</blockquote>`);
    else out.push(`<p>${inline(chunk).replace(/\n/g, "<br>")}</p>`);
  }
  return out.join("").replace(/\u0000(\d+)\u0000/g, (_, i) => blocks[i]);
}
