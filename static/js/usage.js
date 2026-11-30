// Usage page: plan meters, tokens per day, tokens by model, and every question you've asked.
import { CHART_ORDER, avatar } from "./marks.js";
import { api, chartColor, compact, esc, fmt, providerLabel, resetText } from "./store.js";

function tooltip(container) {
  const tip = document.createElement("div");
  tip.className = "tooltip";
  container.append(tip);
  return {
    show(html, x, y) {
      tip.innerHTML = html;
      tip.classList.add("show");
      const r = container.getBoundingClientRect(), w = tip.offsetWidth;
      tip.style.left = `${Math.min(Math.max(0, x - r.left + 12), r.width - w)}px`;
      tip.style.top = `${y - r.top - tip.offsetHeight - 10}px`;
    },
    hide() { tip.classList.remove("show"); },
  };
}
const legend = (providers) => `<div class="legend">${providers.map((p) =>
  `<span><i style="background:${chartColor(p)}"></i>${providerLabel(p)}</span>`).join("")}</div>`;
const niceMax = (v) => { if (v <= 0) return 1; const e = 10 ** Math.floor(Math.log10(v)); return Math.ceil(v / e) * e; };
const roundTop = (x, y, w, h, r) => (h <= 0 ? "" : `M${x},${y + h} V${y + Math.min(r, h)} Q${x},${y} ${x + Math.min(r, w / 2)},${y} H${x + w - Math.min(r, w / 2)} Q${x + w},${y} ${x + w},${y + Math.min(r, h)} V${y + h} Z`);
const roundRight = (x, y, w, h, r) => (w <= 0 ? "" : `M${x},${y} H${x + w - Math.min(r, w)} Q${x + w},${y} ${x + w},${y + Math.min(r, h / 2)} V${y + h - Math.min(r, h / 2)} Q${x + w},${y + h} ${x + w - Math.min(r, w)},${y + h} H${x} Z`);

function dailyChart(root, daily) {
  const providers = CHART_ORDER.filter((p) => daily.some((d) => d[p]));
  if (!daily.length) { root.innerHTML = `<div class="empty">No calls yet.</div>`; return; }
  const W = 640, H = 230, L = 46, B = 26, T = 10, plotH = H - B - T, plotW = W - L - 6;
  const max = niceMax(Math.max(...daily.map((d) => providers.reduce((s, p) => s + (d[p] || 0), 0))));
  const band = plotW / daily.length, bw = Math.min(24, band * 0.6);
  const y = (v) => T + plotH - (v / max) * plotH;
  const ticks = [0, max / 2, max];
  let bars = "";
  daily.forEach((d, i) => {
    const x = L + band * i + (band - bw) / 2;
    let base = 0;
    const segs = providers.filter((p) => d[p]);
    segs.forEach((p, j) => {
      const v = d[p], y1 = y(base + v), h = y(base) - y1 - (j ? 2 : 0);  // 2px surface gap between segments
      bars += j === segs.length - 1 ? `<path d="${roundTop(x, y1, bw, Math.max(0, h), 4)}" fill="${chartColor(p)}"/>`
                                    : `<rect x="${x}" y="${y1}" width="${bw}" height="${Math.max(0, h)}" fill="${chartColor(p)}"/>`;
      base += v;
    });
    bars += `<rect class="hit" data-i="${i}" x="${L + band * i}" y="${T}" width="${band}" height="${plotH}"/>`;
  });
  const every = Math.ceil(daily.length / 8);
  root.innerHTML = `${providers.length > 1 ? legend(providers) : ""}<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Tokens per day by provider">
    <g class="grid">${ticks.map((t) => `<line x1="${L}" x2="${W}" y1="${y(t)}" y2="${y(t)}"/>`).join("")}</g>
    ${ticks.map((t) => `<text x="${L - 8}" y="${y(t) + 4}" text-anchor="end">${compact(t)}</text>`).join("")}
    ${bars}
    ${daily.map((d, i) => (i % every ? "" : `<text x="${L + band * i + band / 2}" y="${H - 8}" text-anchor="middle">${d.date.slice(5)}</text>`)).join("")}
  </svg></div>`;
  const tip = tooltip(root.querySelector(".chart"));
  root.querySelectorAll(".hit").forEach((h) => {
    h.onmousemove = (e) => {
      const d = daily[+h.dataset.i];
      const total = providers.reduce((s, p) => s + (d[p] || 0), 0);
      tip.show(`<div class="t-title">${d.date}</div>${providers.filter((p) => d[p]).map((p) =>
        `<div class="t-row"><span><i style="background:${chartColor(p)}"></i>${providerLabel(p)}</span><b>${fmt(d[p])}</b></div>`).join("")}
        <div class="t-row"><span>Total</span><b>${fmt(total)}</b></div>`, e.clientX, e.clientY);
    };
    h.onmouseleave = () => tip.hide();
  });
}

function modelChart(root, models) {
  const rows = models.slice(0, 12);
  if (!rows.length) { root.innerHTML = `<div class="empty">No calls yet.</div>`; return; }
  const W = 640, rowH = 30, L = 200, R = 70, H = rows.length * rowH + 6;
  const max = Math.max(...rows.map((r) => r.total)) || 1;
  const providers = CHART_ORDER.filter((p) => rows.some((r) => r.provider === p));
  root.innerHTML = `${providers.length > 1 ? legend(providers) : ""}<div class="chart"><svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Tokens by model">
    ${rows.map((r, i) => {
      const y = i * rowH + 6, w = ((W - L - R) * r.total) / max;
      return `<text x="${L - 10}" y="${y + 14}" text-anchor="end">${esc(r.model.length > 28 ? r.model.slice(0, 27) + "…" : r.model)}</text>
        <path d="${roundRight(L, y + 3, Math.max(2, w), 16, 4)}" fill="${chartColor(r.provider)}"/>
        <text x="${L + Math.max(2, w) + 8}" y="${y + 15}">${compact(r.total)}</text>
        <rect class="hit" data-i="${i}" x="0" y="${y}" width="${W}" height="${rowH}"/>`;
    }).join("")}
  </svg></div>`;
  const tip = tooltip(root.querySelector(".chart"));
  root.querySelectorAll(".hit").forEach((h) => {
    h.onmousemove = (e) => {
      const r = rows[+h.dataset.i];
      tip.show(`<div class="t-title"><i style="background:${chartColor(r.provider)}"></i>${esc(r.model)}</div>
        <div class="t-row"><span>Calls</span><b>${fmt(r.calls)}${r.errors ? ` (${r.errors} failed)` : ""}</b></div>
        <div class="t-row"><span>In / out</span><b>${compact(r.input)} / ${compact(r.output)}</b></div>
        <div class="t-row"><span>Thinking</span><b>${compact(r.thinking)}</b></div>
        <div class="t-row"><span>Avg time</span><b>${r.avg_seconds}s</b></div>`, e.clientX, e.clientY);
    };
    h.onmouseleave = () => tip.hide();
  });
}

function meters(limits) {
  const rows = [];
  for (const p of ["claude", "codex", "gemini"]) {
    const v = limits[p];
    if (!v) {
      rows.push(`<div class="meter-row"><div class="who">${avatar(p)} ${providerLabel(p)}</div>
        <div class="faint" style="font-size:12.5px">${p === "gemini" ? "Gemini doesn't report plan usage" : "No reading yet. Send a message first."}</div><div></div></div>`);
      continue;
    }
    for (const l of v.limits) {
      const pct = Math.max(0, Math.min(100, l.used_percent || 0));
      const level = pct >= 90 ? "critical" : pct >= 70 ? "warning" : "";
      rows.push(`<div class="meter-row"><div class="who">${avatar(p)} ${providerLabel(p)} <span class="faint">${esc(l.name)}</span></div>
        <div class="meter ${level}" role="meter" aria-valuenow="${pct}" aria-valuemin="0" aria-valuemax="100" aria-label="${providerLabel(p)} ${l.name} usage"><div style="width:${pct}%"></div></div>
        <div class="val"><b>${pct}%</b> used${level ? ` · ${level === "critical" ? "nearly out" : "running high"}` : ""}<br><span class="faint">${l.resets_at ? `resets ${resetText(l.resets_at)}` : ""}</span></div></div>`);
    }
  }
  return rows.join("");
}

function sessions(list) {
  if (!list.length) return `<div class="empty">Questions you ask will appear here.</div>`;
  return list.map((s) => {
    const sum = s.calls.reduce((a, c) => a + (c.total || 0), 0) || 1;
    return `<div class="session">
      <div class="when">${esc(s.ts)}<br><span class="faint">${esc(s.council || "")}${s.mode === "verdict" ? " · verdict" : ""}</span></div>
      <div style="min-width:0"><div class="q" title="${esc(s.preview)}">${esc(s.preview || "(no text)")}</div>
        <div class="calls">${s.calls.map((c) => `<span class="chip" title="${esc(c.model)} · ${fmt(c.total)} tokens${c.ok ? "" : " · failed"}">${avatar(c.provider)}${esc(c.member || providerLabel(c.provider))}${c.role === "orchestrator" ? " (Chair)" : ""} · ${compact(c.total)}${c.ok ? "" : " ✗"}</span>`).join("")}</div>
        <div class="share" aria-hidden="true">${s.calls.map((c) => `<div style="width:${(100 * (c.total || 0)) / sum}%;background:${chartColor(c.provider)}"></div>`).join("")}</div>
      </div>
      <div class="total"><b>${compact(s.total)}</b><br><span class="faint">tokens</span></div>
    </div>`;
  }).join("");
}

export async function renderUsage(root) {
  root.innerHTML = `<div class="empty">Loading usage…</div>`;
  const s = await api("/api/stats");
  root.innerHTML = `
    <h1>Usage</h1>
    <div class="tiles">
      <div class="panel tile"><div class="label">Questions asked</div><div class="value">${fmt(s.totals.sessions)}</div></div>
      <div class="panel tile"><div class="label">Model calls</div><div class="value">${fmt(s.totals.calls)}</div></div>
      <div class="panel tile"><div class="label">Tokens used</div><div class="value">${compact(s.totals.tokens)}</div></div>
      <div class="panel tile"><div class="label">Failed calls</div><div class="value">${fmt(s.totals.errors)}</div></div>
    </div>
    <div class="panel card"><h3>Plan usage</h3><div class="sub">As last reported by each provider. This counts everything you use on the plan, not just this app.</div>
      <div class="meters">${meters(s.limits)}</div></div>
    <div class="usage-grid">
      <div class="panel card"><h3>Tokens per day</h3><div class="sub">Last 30 days with activity, by provider</div><div id="dailyChart"></div></div>
      <div class="panel card"><h3>Tokens by model</h3><div class="sub">Grouped by the model that actually answered</div><div id="modelChart"></div></div>
    </div>
    <div class="panel card"><h3>Every question</h3><div class="sub">Who answered, with how many tokens. Bar = each member's share.</div>
      <div class="sessions">${sessions(s.sessions)}</div></div>
    <details class="panel card"><summary style="cursor:pointer"><b>Per-model table</b> <span class="muted">(same data as the chart)</span></summary>
      <table class="data-table" style="margin-top:10px"><thead><tr><th>Provider</th><th>Model</th>
        ${["Calls", "Failed", "In", "Cached", "Out", "Thinking", "Total", "Avg s"].map((h) => `<th class="num">${h}</th>`).join("")}</tr></thead>
        <tbody>${s.models.map((r) => `<tr><td>${providerLabel(r.provider)}</td><td>${esc(r.model)}</td>
          ${["calls", "errors", "input", "cached", "output", "thinking", "total", "avg_seconds"].map((k) => `<td class="num">${fmt(r[k])}</td>`).join("")}</tr>`).join("")}</tbody>
      </table></details>`;
  dailyChart(root.querySelector("#dailyChart"), s.daily);
  modelChart(root.querySelector("#modelChart"), s.models);
}
