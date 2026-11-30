// The council chamber: members seated at a curved bench under soft spotlights, the Chair at a
// lectern. Pure view: reads state, calls back on clicks. Seats are keyed so they glide when the
// council changes; their light, glow and badges follow the run (thinking -> done / error).
// Colours come from the chamber theme (CSS variables), so themes and light/dark need no JS.
import { DEFS, THEMES, markInner } from "./marks.js";
import { council, esc, isOnline, state } from "./store.js";

const NS = "http://www.w3.org/2000/svg";
const W = 1000, H = 560;
const CX = 500, CY = 520, RY = 300, RX = 460;          // the flattened arc the seats sit on
const DESK_BACK = -8, DESK_FRONT = 44, DESK_FACE = 20;  // bench edges (radius offsets), front height
const LECTERN = { x: 500, y: 548 };
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;

function layout(n) {
  // spread at most 130° so the empty "add" chair always fits at the end of the arc
  const step = n <= 1 ? 0 : Math.max(8, Math.min(34, 130 / (n - 1)));
  const span = step * Math.max(0, n - 1);
  const scale = n <= 5 ? 1 : Math.max(0.55, 1 - (n - 5) * 0.06);
  return { step, span, scale };
}
function onArc(deg, r = RY) {
  const a = (deg * Math.PI) / 180;
  return { x: CX + r * (RX / RY) * Math.sin(a), y: CY - r * Math.cos(a) };
}
const pts = (arr) => arr.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(" L");

function deskPath(span) {
  const pad = 13, from = -span / 2 - pad, to = span / 2 + pad, steps = 40;
  const back = [], front = [];
  for (let i = 0; i <= steps; i++) {
    const d = from + ((to - from) * i) / steps;
    back.push(onArc(d, RY + DESK_BACK));
    front.push(onArc(d, RY - DESK_FRONT));
  }
  return {
    top: `M${pts(back)} L${pts([...front].reverse())} Z`,
    face: `M${pts(front)} L${pts([...front].reverse().map((p) => ({ x: p.x, y: p.y + DESK_FACE })))} Z`,
    trim: `M${pts(front)}`,
    back: `M${pts(back)}`,
  };
}

// A head: soft glow, face disc with the provider mark, orbiting dots while thinking, status badge.
function headSVG(provider, cy) {
  const t = THEMES[provider];
  const ring = provider === "codex" ? "#0b0b0c" : t.ring;
  // positions live on plain outer <g>s: CSS animations on .head/.status set `transform`,
  // which would otherwise replace an SVG transform attribute on the same element
  return `<g transform="translate(0,${cy})"><g class="head">
    <circle class="glow" r="44" fill="url(#g-glow-${provider})"/>
    <circle class="sel-ring" r="31" fill="none" stroke="var(--gold)" stroke-width="1.6" stroke-dasharray="3 4"/>
    <circle r="24" fill="${t.head}"/>
    <circle r="24" fill="url(#g-headshade)"/>
    <circle r="24.2" fill="none" stroke="${ring}" stroke-width="1.6" stroke-opacity="${provider === "codex" ? .9 : .55}"/>
    ${markInner(provider, 0.92)}
    <g class="orbit"><g>
      <circle r="33" fill="none"/>
      <circle cx="0" cy="-33" r="3.4" fill="${t.ring}"/><circle cx="28.6" cy="16.5" r="2.6" fill="${t.ring}" opacity=".75"/><circle cx="-28.6" cy="16.5" r="1.9" fill="${t.ring}" opacity=".5"/>
    </g></g>
    <g transform="translate(19,-18)"><g class="status ok"><circle r="9" fill="#17a33a" stroke="var(--panel)" stroke-width="2"/><path d="M-4,0 l3,3 l5.5,-6" fill="none" stroke="#fff" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></g></g>
    <g transform="translate(19,-18)"><g class="status bad"><circle r="9" fill="#d23b3c" stroke="var(--panel)" stroke-width="2"/><path d="M0,-4.5 v4.5" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/><circle cy="4" r="1.4" fill="#fff"/></g></g>
  </g></g>`;
}

function seatSVG(m) {
  const t = THEMES[m.provider];
  const rim = m.provider === "codex" ? `stroke="${t.rim}" stroke-width="1.4"` : "";
  return `
    <path class="spot" d="M-16,-210 L16,-210 L78,26 L-78,26 Z" fill="url(#g-spot)"/>
    <ellipse class="spot" cx="0" cy="14" rx="74" ry="12" fill="var(--ch-light)" opacity=".35"/>
    <path class="ch-chair" d="M-40,6 V-92 Q-40,-114 -18,-116 H18 Q40,-114 40,-92 V6 Z" stroke-width="1.4"/>
    <path d="M-30,-6 V-88 Q-30,-104 -14,-105 H14 Q30,-104 30,-88 V-6" fill="none" stroke="var(--ch-chair-edge)" stroke-width="1.2" opacity=".5"/>
    <g class="figure">
      <path d="M-45,10 C-45,-18 -37,-38 -19,-45 C-10,-48.5 10,-48.5 19,-45 C37,-38 45,-18 45,10 Z" fill="url(#g-body-${m.provider})" ${rim}/>
      <path d="M-35,-14 C-33,-29 -26,-38 -14,-43" fill="none" stroke="#fff" stroke-opacity=".22" stroke-width="3" stroke-linecap="round"/>
      <path d="M-10,-46 Q0,-35 10,-46" fill="none" stroke="${m.provider === "codex" ? "#e9e9e6" : "rgba(255,255,255,.5)"}" stroke-width="1.8" stroke-linecap="round"/>
      <ellipse cx="0" cy="-47" rx="17" ry="3.5" fill="#000" opacity=".22"/>
      ${headSVG(m.provider, -76)}
    </g>
    <title></title>`;
}

// forearms + hands resting on the bench (drawn above the bench)
function armsSVG(m) {
  const t = THEMES[m.provider];
  const sleeve = m.provider === "codex" ? "#1c1c1e" : t.body[1];
  const edge = m.provider === "codex" ? `<path d="M-38,4 L-15,21 M38,4 L15,21" stroke="${t.rim}" stroke-width="13" stroke-linecap="round" opacity=".18"/>` : "";
  return `${edge}<path d="M-38,4 L-15,21 M38,4 L15,21" stroke="${sleeve}" stroke-width="11" stroke-linecap="round"/>
    <circle cx="-13" cy="22.5" r="5" fill="${t.head}"/><circle cx="13" cy="22.5" r="5" fill="${t.head}"/>`;
}

function chairSVG() {
  return `
    <path class="spot" d="M-20,-330 L20,-330 L96,8 L-96,8 Z" fill="url(#g-spot)"/>
    <ellipse cx="0" cy="2" rx="74" ry="10" fill="#000" opacity=".28"/>
    <g class="figure">
      <path class="robe" d="M-33,-118 C-44,-104 -46,-60 -52,0 L52,0 C46,-60 44,-104 33,-118 C22,-126 -22,-126 -33,-118 Z"/>
      <path d="M-27,-114 L24,-18" stroke="var(--ch-trim)" stroke-width="6" stroke-linecap="round" opacity=".85"/>
      <ellipse cx="0" cy="-121" rx="17" ry="3.5" fill="#000" opacity=".22"/>
      <g class="chair-head"></g>
    </g>
    <path d="M-62,-64 L62,-64 L48,0 L-48,0 Z" fill="url(#g-desk)" stroke="var(--ch-chair-edge)"/>
    <path d="M-68,-71 L68,-71 L62,-62 L-62,-62 Z" fill="url(#g-desk)" stroke="var(--ch-trim)" stroke-opacity=".5"/>
    <path d="M-40,-48 H40" class="ch-trim" stroke-width="1.4" opacity=".6"/>
    <g transform="translate(18,-78) rotate(-8)"><rect x="-15" y="-5" width="30" height="10" rx="2" fill="#f3ead8"/><path d="M-10,-1 h20 M-10,2.5 h14" stroke="#b9ab92" stroke-width="1"/></g>
    <title>The Chair</title>`;
}

function stars() {
  let s = "", seed = 7;
  const rnd = () => ((seed = (seed * 9301 + 49297) % 233280) / 233280);
  for (let i = 0; i < 70; i++) s += `<circle cx="${(rnd() * W).toFixed(0)}" cy="${(rnd() * 300).toFixed(0)}" r="${(rnd() * 1.3 + .3).toFixed(2)}" fill="#fff" opacity="${(rnd() * .6 + .2).toFixed(2)}"/>`;
  return s;
}

export class Chamber {
  constructor(root, { onSelect, onAdd, onRename }) {
    Object.assign(this, { root, onSelect, onAdd, onRename });
    this.seats = new Map();
    this.span = 0;
    const glows = Object.entries(THEMES).map(([p, t]) => `
      <radialGradient id="g-glow-${p}"><stop offset=".45" stop-color="${t.ring}" stop-opacity=".55"/><stop offset="1" stop-color="${t.ring}" stop-opacity="0"/></radialGradient>`).join("");
    root.innerHTML = `
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="The council chamber">
        <defs>${DEFS}${glows}
          <radialGradient id="g-headshade" cx="38%" cy="32%" r="75%"><stop offset=".55" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#000" stop-opacity=".16"/></radialGradient>
          <linearGradient id="g-spot" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="ch-light" stop-opacity="0"/><stop offset="1" class="ch-light" stop-opacity=".55"/></linearGradient>
          <radialGradient id="g-floor" cx="50%" cy="78%" r="60%"><stop offset="0" style="stop-color:var(--ch-floor)" stop-opacity=".8"/><stop offset="1" style="stop-color:var(--ch-floor)" stop-opacity="0"/></radialGradient>
          <radialGradient id="g-ambient" r="50%"><stop offset="0" class="ch-light" stop-opacity=".5"/><stop offset="1" class="ch-light" stop-opacity="0"/></radialGradient>
          <linearGradient id="g-desk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="ch-stop-desk1"/><stop offset="1" class="ch-stop-desk2"/></linearGradient>
          <linearGradient id="g-face" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="ch-stop-face1"/><stop offset="1" class="ch-stop-face2"/></linearGradient>
        </defs>
        <g class="ch-stars">${stars()}</g>
        <ellipse cx="500" cy="470" rx="480" ry="150" fill="url(#g-floor)"/>
        <ellipse cx="500" cy="230" rx="440" ry="200" fill="url(#g-ambient)" opacity=".25"/>
        <g><path class="ch-tier" stroke-opacity=".14" stroke-width="1.2"/><path class="ch-tier" stroke-opacity=".08" stroke-width="1.2"/><path class="ch-tier" stroke-opacity=".045" stroke-width="1.2"/></g>
        <g transform="translate(500,440)" opacity=".55">
          <ellipse class="ch-emblem" rx="190" ry="44" stroke-opacity=".35"/>
          <ellipse class="ch-emblem" rx="150" ry="34" stroke-opacity=".22" stroke-dasharray="2 6"/>
          <path class="ch-emblem-fill" d="M0,-14 C1,-4 4,-1 16,0 C4,1 1,4 0,14 C-1,4 -4,1 -16,0 C-4,-1 -1,-4 0,-14Z" opacity=".6" transform="scale(1,.5)"/>
        </g>
        <g class="seats-back"></g>
        <path class="desk-top" fill="url(#g-desk)"/>
        <path class="desk-back ch-trim" stroke-opacity=".25" stroke-width="1"/>
        <path class="desk-face" fill="url(#g-face)"/>
        <path class="desk-trim ch-trim" stroke-opacity=".5" stroke-width="1.5"/>
        <g class="arms"></g>
        <g class="plates"></g>
        <g class="add-chair" role="button" tabindex="0" aria-label="Add a member">
          <g class="ghost">
            <path d="M-40,6 V-92 Q-40,-114 -18,-116 H18 Q40,-114 40,-92 V6 Z" fill="var(--gold-soft)" stroke="var(--gold)" stroke-dasharray="5 5"/>
            <circle cx="0" cy="-60" r="20" fill="var(--gold-soft)" stroke="var(--gold)"/>
            <path d="M-8,-60 h16 M0,-68 v16" stroke="var(--gold)" stroke-width="2.4" stroke-linecap="round"/>
          </g>
          <title>Add a member</title>
        </g>
        <g class="chair-figure absent" transform="translate(${LECTERN.x},${LECTERN.y})">${chairSVG()}</g>
        <g class="fx"></g>
      </svg>`;
    this.svg = root.querySelector("svg");
    this.back = root.querySelector(".seats-back");
    this.armsLayer = root.querySelector(".arms");
    this.plates = root.querySelector(".plates");
    this.fx = root.querySelector(".fx");
    this.chair = root.querySelector(".chair-figure");
    this.add = root.querySelector(".add-chair");
    this.add.onclick = (e) => { e.stopPropagation(); this.onAdd(e); };
    this.add.onkeydown = (e) => { if (e.key === "Enter" || e.key === " ") this.onAdd(e); };
    this.chairProvider = null;
  }

  render() {
    const c = council();
    this.root.closest(".chamber").dataset.theme = c.theme || "walnut";
    const members = c.members;
    const { step, span, scale } = layout(members.length);
    this.animateDesk(span);

    const live = new Set();
    const placed = members.map((m, i) => {
      const deg = members.length === 1 ? 0 : -span / 2 + step * i;
      const p = onArc(deg);
      const k = scale * (1 + 0.05 * (1 - Math.cos((deg * Math.PI) / 180)));  // nearer seats a touch larger
      return { m, deg, p, k };
    }).sort((a, b) => a.p.y - b.p.y);

    for (const { m, p, k } of placed) {
      live.add(m.id);
      let g = this.seats.get(m.id);
      const transform = `translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${k.toFixed(3)})`;
      if (!g || g.dataset.provider !== m.provider) {
        g?.remove();
        g = document.createElementNS(NS, "g");
        g.dataset.provider = m.provider;
        g.innerHTML = seatSVG(m);
        g.style.setProperty("--to", transform);
        if (!reduceMotion && this.ready) g.classList.add("enter");
        g.addEventListener("animationend", (e) => { if (e.target === g) g.classList.remove("enter"); });
        g.onclick = (e) => { e.stopPropagation(); this.onSelect(m.id); };
        g.ondblclick = (e) => { e.stopPropagation(); this.startRename(m.id); };
        this.seats.set(m.id, g);
      }
      g.style.transform = transform;
      Object.assign(g.dataset, { x: p.x, y: p.y, k });
      const phase = state.run?.members?.[m.id]?.phase;
      g.setAttribute("class", ["seat", phase || "", !m.enabled ? "away" : "", !isOnline(m.provider) ? "offline" : "",
        state.selected === m.id ? "selected" : "", g.classList.contains("enter") ? "enter" : ""].join(" "));
      g.querySelector("title").textContent = `${m.name} — ${m.model}${m.effort ? ` · ${m.effort}` : ""}` +
        (!m.enabled ? " (resting)" : !isOnline(m.provider) ? " (provider offline)" : "") + "\nClick to edit · double-click to rename";
      this.back.appendChild(g);  // re-append keeps far-to-near order
    }
    for (const [id, g] of this.seats) {
      if (!live.has(id)) { this.seats.delete(id); g.classList.add("leave"); setTimeout(() => g.remove(), 380); }
    }

    // arms on the bench, and the two-line brass name plates on its front
    this.armsLayer.innerHTML = placed.map(({ m, p, k }) => `<g style="transform: translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px) scale(${k.toFixed(3)}); transition: transform .7s cubic-bezier(.2,.8,.2,1)"
      opacity="${m.enabled && isOnline(m.provider) ? 1 : .35}">${armsSVG(m)}</g>`).join("");
    this.plates.innerHTML = placed.map(({ m, deg, k }) => {
      const f = onArc(deg, RY - DESK_FRONT);
      const model = `${m.model}${m.effort ? ` · ${m.effort}` : ""}`;
      const s = Math.min(1, k + .05);
      const w = Math.max(76, Math.min(176, Math.max(m.name.length * 7.8, model.length * 6.1) + 22));
      return `<g class="plate" data-id="${m.id}" transform="translate(${f.x.toFixed(1)},${(f.y + 4).toFixed(1)}) scale(${s.toFixed(3)})" opacity="${m.enabled ? 1 : .5}" style="cursor:text">
        <rect class="ch-plate" x="${-w / 2}" y="-8" width="${w}" height="31" rx="4" ${state.selected === m.id ? 'stroke-opacity="1" stroke-width="1.6"' : ""}/>
        <text class="ch-plate-text" y="6" text-anchor="middle" font-size="11.5" font-family="Iowan Old Style, Palatino Linotype, Georgia, serif">${esc(m.name)}</text>
        <text class="ch-plate-sub" y="18" text-anchor="middle" font-size="9.5" font-family="Cascadia Mono, Consolas, monospace">${esc(model)}</text>
        <title>Double-click to rename ${esc(m.name)}</title>
      </g>`;
    }).join("");
    this.plates.querySelectorAll(".plate").forEach((pl) => {
      pl.onclick = (e) => { e.stopPropagation(); this.onSelect(pl.dataset.id); };
      pl.ondblclick = (e) => { e.stopPropagation(); this.startRename(pl.dataset.id); };
    });

    // the empty chair you click to add a member, at the next seat along
    const nextDeg = members.length ? Math.min(86, span / 2 + Math.max(step, 20)) : 0;
    const np = onArc(nextDeg);
    this.add.style.transform = `translate(${np.x}px, ${np.y}px) scale(${scale * (members.length ? 0.92 : 1.05)})`;
    this.add.style.display = members.length >= 16 ? "none" : "";
    this.ready = true;

    // the Chair (verdict mode only)
    const o = c.orchestrator;
    const chairPhase = state.run?.chair?.phase || null;
    this.chair.setAttribute("class", `chair-figure ${c.mode !== "ask" ? "" : "absent"} ${chairPhase || ""}`);
    if (this.chairProvider !== o.provider) {
      this.chairProvider = o.provider;
      this.chair.querySelector(".chair-head").innerHTML = headSVG(o.provider, -146);
      this.chair.querySelector(".robe").setAttribute("fill", `url(#g-body-${o.provider})`);
    }
    this.chair.querySelector("title").textContent = `${o.name} — ${o.model}${o.effort ? ` · ${o.effort}` : ""} (sums up the answers)`;
  }

  animateDesk(target) {
    cancelAnimationFrame(this.deskFrame);
    const from = this.span, start = performance.now(), dur = reduceMotion ? 1 : 650;
    const tiers = [...this.svg.querySelectorAll(".ch-tier")];
    const draw = (span) => {
      const d = deskPath(span);
      for (const k of ["top", "face", "trim", "back"]) this.svg.querySelector(`.desk-${k}`).setAttribute("d", d[k]);
      tiers.forEach((t, i) => {
        const arc = [];
        for (let a = -88; a <= 88; a += 4) arc.push(onArc(a, RY + 92 + i * 40));
        t.setAttribute("d", `M${pts(arc)}`);
      });
    };
    const tick = (now) => {
      const t = Math.min(1, (now - start) / dur), e = 1 - Math.pow(1 - t, 3);
      this.span = from + (target - from) * e;
      draw(this.span);
      if (t < 1) this.deskFrame = requestAnimationFrame(tick);
    };
    this.deskFrame = requestAnimationFrame(tick);
  }

  // Rename in place: an input appears over the member's name plate.
  startRename(id) {
    const plate = this.plates.querySelector(`.plate[data-id="${id}"]`);
    const m = council().members.find((x) => x.id === id);
    if (!plate || !m) return;
    const wrap = this.root.closest(".chamber").getBoundingClientRect(), r = plate.getBoundingClientRect();
    const box = document.createElement("div");
    box.className = "rename-box";
    box.style.left = `${r.left - wrap.left + r.width / 2}px`;
    box.style.top = `${r.top - wrap.top + r.height / 2}px`;
    box.innerHTML = `<input maxlength="40" aria-label="Rename member">`;
    const input = box.querySelector("input");
    input.value = m.name;
    this.root.closest(".chamber").append(box);
    input.focus(); input.select();
    let done = false;
    const finish = (save) => {
      if (done) return; done = true;
      const v = input.value.trim();
      box.remove();
      if (save && v && v !== m.name) this.onRename(id, v);
    };
    input.onkeydown = (e) => { if (e.key === "Enter") finish(true); if (e.key === "Escape") finish(false); };
    input.onblur = () => finish(true);
  }

  // A glowing note travels from a member to the Chair's lectern (verdict mode).
  sendNote(memberId, color = "#d9b56c") {
    const g = this.seats.get(memberId);
    if (!g || reduceMotion) return;
    const x0 = +g.dataset.x, y0 = +g.dataset.y - 76 * +g.dataset.k;
    const x1 = LECTERN.x + 14, y1 = LECTERN.y - 80;
    const cxp = (x0 + x1) / 2, cyp = Math.min(y0, y1) - 90;
    const dot = document.createElementNS(NS, "circle");
    dot.setAttribute("r", 5.5); dot.setAttribute("fill", color); dot.setAttribute("class", "note-dot"); dot.style.color = color;
    this.fx.appendChild(dot);
    const start = performance.now(), dur = 1100;
    const tick = (now) => {
      const t = Math.min(1, (now - start) / dur), e = t < .5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
      dot.setAttribute("cx", (1 - e) ** 2 * x0 + 2 * (1 - e) * e * cxp + e ** 2 * x1);
      dot.setAttribute("cy", (1 - e) ** 2 * y0 + 2 * (1 - e) * e * cyp + e ** 2 * y1);
      dot.setAttribute("opacity", t > .85 ? (1 - t) / .15 : 1);
      if (t < 1) requestAnimationFrame(tick); else dot.remove();
    };
    requestAnimationFrame(tick);
  }

  addAnchor() { return this.add.getBoundingClientRect(); }
}
