// The 3D council chamber (Three.js). Same interface as the flat Chamber in chamber.js:
//   render(), sendNote(id, color), startRename(id), addAnchor(), applyTheme()
// Members sit around the far side of a round table, facing it; the Chair stands at the head
// behind a lectern in verdict mode. Name plates are HTML labels (crisp on every screen).
// Colours come from the theme's CSS variables (--ch-*), read again on every theme change.
import * as THREE from "/static/vendor/three.module.min.js";
import { THEMES } from "./marks.js";
import { council, esc, isOnline, state } from "./store.js";

const TABLE_R = 2.35, SEAT_R = 3.2, TABLE_Y = 1.0, FIG = 1.14;   // FIG = figure scale
const ARC = 126;          // members sit within ±ARC degrees of the table's far side
const CHAIR_GAP = 34;     // verdict mode keeps the head of the table free for the Chair
const reduceMotion = matchMedia("(prefers-reduced-motion: reduce)").matches;
const deg = (d) => (d * Math.PI) / 180;
const css = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const ease = (t) => 1 - Math.pow(1 - t, 3);

const BODY = {
  claude: { color: "#d4784f", rough: .55, coat: .2, head: "#f4e9de" },
  codex:  { color: "#141416", rough: .28, coat: 1,  head: "#f5f5f3" },
  gemini: { color: "#4d8bf0", rough: .45, coat: .35, head: "#eef3fe" },
};

// ---------- textures drawn on canvases ----------
function canvasTex(size, draw) {
  const c = document.createElement("canvas");
  c.width = c.height = size;
  draw(c.getContext("2d"), size);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function markTexture(provider) {
  return canvasTex(256, (g, s) => {
    g.translate(s / 2, s / 2);
    g.scale(6.4, 6.4);
    if (provider === "claude") {
      g.strokeStyle = "#d9683f"; g.lineWidth = 3.4; g.lineCap = "round";
      for (let i = 0; i < 12; i++) {
        const a = deg(i * 30 - 90), r2 = i % 2 ? 10.5 : 13;
        g.beginPath(); g.moveTo(Math.cos(a) * 3.2, Math.sin(a) * 3.2); g.lineTo(Math.cos(a) * r2, Math.sin(a) * r2); g.stroke();
      }
    } else if (provider === "codex") {
      g.strokeStyle = "#111112"; g.lineWidth = 2.3;
      for (let i = 0; i < 6; i++) {
        g.save(); g.rotate(deg(i * 60));
        g.beginPath(); g.roundRect(-4.2, -13, 8.4, 15, 4.2); g.stroke(); g.restore();
      }
    } else {
      const gr = g.createLinearGradient(-14, -14, 14, 14);
      gr.addColorStop(0, "#4c8df6"); gr.addColorStop(.55, "#7b7ff0"); gr.addColorStop(1, "#c06fd8");
      g.fillStyle = gr;
      g.fill(new Path2D("M0,-14 C1.2,-4.5 4.5,-1.2 14,0 C4.5,1.2 1.2,4.5 0,14 C-1.2,4.5 -4.5,1.2 -14,0 C-4.5,-1.2 -1.2,-4.5 0,-14 Z"));
    }
  });
}
const badgeTexture = (ok) => canvasTex(128, (g, s) => {
  g.fillStyle = ok ? "#17a33a" : "#d23b3c";
  g.beginPath(); g.arc(s / 2, s / 2, s / 2 - 6, 0, Math.PI * 2); g.fill();
  g.strokeStyle = "#fff"; g.fillStyle = "#fff"; g.lineWidth = 11; g.lineCap = "round"; g.lineJoin = "round";
  if (ok) { g.beginPath(); g.moveTo(38, 66); g.lineTo(56, 84); g.lineTo(92, 46); g.stroke(); }
  else { g.beginPath(); g.moveTo(64, 34); g.lineTo(64, 72); g.stroke(); g.beginPath(); g.arc(64, 94, 7, 0, Math.PI * 2); g.fill(); }
});
const radialTexture = () => canvasTex(128, (g, s) => {
  const gr = g.createRadialGradient(s / 2, s / 2, 0, s / 2, s / 2, s / 2);
  gr.addColorStop(0, "rgba(255,255,255,1)"); gr.addColorStop(.45, "rgba(255,255,255,.35)"); gr.addColorStop(1, "rgba(255,255,255,0)");
  g.fillStyle = gr; g.fillRect(0, 0, s, s);
});
const beamTexture = () => canvasTex(64, (g, s) => {
  const gr = g.createLinearGradient(0, 0, 0, s);
  gr.addColorStop(0, "rgba(255,255,255,0)"); gr.addColorStop(1, "rgba(255,255,255,1)");
  g.fillStyle = gr; g.fillRect(0, 0, s, s);
});

// ---------- geometry shared by every seat ----------
const lathe = (pts, sx, sz) => {
  const g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), 56);
  g.scale(sx, 1, sz);
  return g;
};
const GEO = {
  torso: lathe([[0, 0], [.4, 0], [.41, .05], [.38, .2], [.33, .38], [.29, .52], [.25, .62], [.2, .7], [.13, .76], [.07, .79], [0, .8]], 1.18, .86),
  collar: new THREE.TorusGeometry(.1, .022, 12, 48),
  robe: lathe([[0, 0], [.44, 0], [.41, .4], [.35, .9], [.31, 1.18], [.34, 1.4], [.3, 1.55], [.16, 1.62], [0, 1.63]], 1.15, .85),
  neck: new THREE.CylinderGeometry(.075, .095, .14, 24),
  head: new THREE.SphereGeometry(.25, 48, 32),
  face: new THREE.SphereGeometry(.2525, 32, 24, Math.PI / 2 - .72, 1.44, Math.PI / 2 - .72, 1.44),  // curved front patch
  seat: new THREE.BoxGeometry(.8, .08, .74),
  leg: new THREE.CylinderGeometry(.028, .024, .62, 12),
  back: (() => {
    const s = new THREE.Shape(), w = .4, h = 1.2;
    s.moveTo(-w, 0); s.lineTo(-w, h - .28); s.quadraticCurveTo(-w, h, -w + .28, h); s.lineTo(w - .28, h);
    s.quadraticCurveTo(w, h, w, h - .28); s.lineTo(w, 0); s.lineTo(-w, 0);
    const g = new THREE.ExtrudeGeometry(s, { depth: .07, bevelEnabled: true, bevelThickness: .02, bevelSize: .02, bevelSegments: 3, curveSegments: 16 });
    g.translate(0, 0, -.035);
    return g;
  })(),
  halo: new THREE.TorusGeometry(.32, .01, 8, 72),
  orb: new THREE.SphereGeometry(.032, 16, 12),
  pool: new THREE.PlaneGeometry(1, 1),
  beam: new THREE.ConeGeometry(.95, 3.4, 40, 1, true),
  ring: new THREE.RingGeometry(.66, .7, 64),
};

export class Chamber3D {
  constructor(root, { onSelect, onAdd, onRename }) {
    Object.assign(this, { root, onSelect, onAdd, onRename });
    this.seats = new Map();
    this.notes = [];
    this.clock = new THREE.Clock();
    this.tex = { radial: radialTexture(), beam: beamTexture(), ok: badgeTexture(true), bad: badgeTexture(false),
                 marks: Object.fromEntries(Object.keys(BODY).map((p) => [p, markTexture(p)])) };

    root.innerHTML = `<canvas class="c3d" aria-label="The council chamber in 3D"></canvas><div class="labels3d"></div>`;
    this.canvas = root.querySelector("canvas");
    this.labels = root.querySelector(".labels3d");
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, alpha: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(30, 16 / 9, .1, 100);
    this.buildRoom();
    this.buildChair();
    this.buildGhost();
    this.applyTheme();

    this.raycaster = new THREE.Raycaster();
    this.pointer = new THREE.Vector2();
    this.canvas.addEventListener("click", (e) => this.pick(e, false));
    this.canvas.addEventListener("dblclick", (e) => this.pick(e, true));
    this.canvas.addEventListener("pointermove", (e) => this.hover(e));

    new ResizeObserver(() => this.resize()).observe(root);
    this.visible = true;
    new IntersectionObserver(([e]) => (this.visible = e.isIntersecting)).observe(root);
    this.resize();
    this.loop = this.loop.bind(this);
    requestAnimationFrame(this.loop);
  }

  // ---------- static scenery ----------
  buildRoom() {
    const s = this.scene;
    this.hemi = new THREE.HemisphereLight(0xffffff, 0x222222, 1.1);
    s.add(this.hemi);
    const key = new THREE.DirectionalLight(0xffffff, 2.2);
    key.position.set(3.5, 9, 6);
    key.castShadow = true;
    key.shadow.mapSize.set(2048, 2048);
    Object.assign(key.shadow.camera, { left: -7, right: 7, top: 7, bottom: -7, near: 1, far: 25 });
    key.shadow.bias = -.0004;
    key.shadow.normalBias = .02;
    s.add(key);
    this.key = key;
    this.lamp = new THREE.PointLight(0xffd28a, 14, 9, 1.6);   // warm lamp over the table
    this.lamp.position.set(0, 3.6, -.3);
    s.add(this.lamp);
    const rim = new THREE.DirectionalLight(0xffffff, .7);       // cool back light to separate figures
    rim.position.set(-4, 5, -7);
    s.add(rim);
    this.rim = rim;

    // floor that fades into the page background
    const fade = canvasTex(256, (g, n) => {
      const gr = g.createRadialGradient(n / 2, n / 2, n * .18, n / 2, n / 2, n / 2);
      gr.addColorStop(0, "#fff"); gr.addColorStop(1, "#000");
      g.fillStyle = gr; g.fillRect(0, 0, n, n);
    });
    fade.colorSpace = THREE.NoColorSpace;
    this.floorMat = new THREE.MeshStandardMaterial({ roughness: .92, alphaMap: fade, transparent: true });
    const floor = new THREE.Mesh(new THREE.CircleGeometry(15, 96), this.floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    s.add(floor);
    this.trimMat = new THREE.MeshStandardMaterial({ metalness: 1, roughness: .32 });
    this.inlayMat = new THREE.MeshBasicMaterial({ transparent: true, opacity: .35 });
    for (const [r, w] of [[4.3, .02]]) {
      const ring = new THREE.Mesh(new THREE.RingGeometry(r, r + w, 160), this.inlayMat);
      ring.rotation.x = -Math.PI / 2; ring.position.y = .004;
      s.add(ring);
    }

    // round table: top, edge band, gold inlay, pedestal
    this.woodMat = new THREE.MeshPhysicalMaterial({ roughness: .36, clearcoat: .7, clearcoatRoughness: .25 });
    this.woodDarkMat = new THREE.MeshStandardMaterial({ roughness: .5 });
    const top = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_R, TABLE_R, .09, 120), this.woodMat);
    top.position.y = TABLE_Y; top.castShadow = top.receiveShadow = true;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(TABLE_R + .012, TABLE_R - .05, .1, 120, 1, true), this.woodDarkMat);
    band.position.y = TABLE_Y - .05;
    const edge = new THREE.Mesh(new THREE.TorusGeometry(TABLE_R, .016, 10, 200), this.trimMat);
    edge.rotation.x = Math.PI / 2; edge.position.y = TABLE_Y + .045;
    const inlay = new THREE.Mesh(new THREE.TorusGeometry(TABLE_R * .78, .008, 6, 160), this.trimMat);
    inlay.rotation.x = Math.PI / 2; inlay.position.y = TABLE_Y + .046;
    const ped = new THREE.Mesh(new THREE.CylinderGeometry(.32, .62, TABLE_Y - .05, 48), this.woodDarkMat);
    ped.position.y = (TABLE_Y - .05) / 2; ped.castShadow = true;
    const foot = new THREE.Mesh(new THREE.CylinderGeometry(.95, 1.05, .06, 64), this.woodDarkMat);
    foot.position.y = .03; foot.receiveShadow = true;
    s.add(top, band, edge, inlay, ped, foot);

    // emblem in the middle of the table: a flat four-point star that glows while the council works
    const star = new THREE.Shape();
    star.moveTo(0, -.32);
    star.quadraticCurveTo(.04, -.04, .32, 0);
    star.quadraticCurveTo(.04, .04, 0, .32);
    star.quadraticCurveTo(-.04, .04, -.32, 0);
    star.quadraticCurveTo(-.04, -.04, 0, -.32);
    this.emblemMat = new THREE.MeshStandardMaterial({ metalness: .9, roughness: .3, emissiveIntensity: 0 });
    const emblem = new THREE.Mesh(new THREE.ShapeGeometry(star, 24), this.emblemMat);
    emblem.rotation.x = -Math.PI / 2; emblem.position.y = TABLE_Y + .047;
    const eRing = new THREE.Mesh(new THREE.TorusGeometry(.5, .008, 6, 96), this.trimMat);
    eRing.rotation.x = Math.PI / 2; eRing.position.y = TABLE_Y + .047;
    s.add(emblem, eRing);

    // chairs share one material so themes recolour them all at once
    this.chairMat = new THREE.MeshStandardMaterial({ roughness: .55 });

    // stars (Nebula)
    const pts = [];
    for (let i = 0; i < 500; i++) {
      const a = Math.random() * Math.PI * 2, y = 1.5 + Math.random() * 9, r = 14 + Math.random() * 6;
      pts.push(Math.cos(a) * r, y, Math.sin(a) * r - 4);
    }
    const sg = new THREE.BufferGeometry();
    sg.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    this.starMat = new THREE.PointsMaterial({ color: 0xffffff, size: .05, transparent: true, opacity: 0, depthWrite: false });
    s.add(new THREE.Points(sg, this.starMat));
  }

  makeChairMesh(mat = this.chairMat) {
    const g = new THREE.Group();
    const seat = new THREE.Mesh(GEO.seat, mat); seat.position.y = .62;
    const back = new THREE.Mesh(GEO.back, mat); back.position.set(0, .64, -.37); back.rotation.x = -.08;
    g.add(seat, back);
    for (const [x, z] of [[-.34, -.3], [.34, -.3], [-.34, .3], [.34, .3]]) {
      const l = new THREE.Mesh(GEO.leg, mat); l.position.set(x, .31, z); g.add(l);
    }
    g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
    return g;
  }

  // a figure: bust + head with curved provider face plate, halo/orbs (thinking), badges (done/error)
  makeFigure(provider, { standing = false } = {}) {
    const b = BODY[provider];
    const bodyMat = new THREE.MeshPhysicalMaterial({ color: b.color, roughness: b.rough, clearcoat: b.coat, clearcoatRoughness: .2, transparent: true });
    const headMat = new THREE.MeshPhysicalMaterial({ color: b.head, roughness: .32, clearcoat: .5, clearcoatRoughness: .15, transparent: true });
    const faceMat = new THREE.MeshBasicMaterial({ map: this.tex.marks[provider], transparent: true, depthWrite: false });
    const ringColor = new THREE.Color(THEMES[provider].ring === "#f2f2f0" ? "#e9e9e6" : THEMES[provider].ring);
    const g = new THREE.Group();
    const body = new THREE.Mesh(standing ? GEO.robe : GEO.torso, bodyMat);
    const top = standing ? 1.63 : .79;
    body.castShadow = true;
    const neck = new THREE.Mesh(GEO.neck, headMat); neck.position.y = top + .05;
    const collar = new THREE.Mesh(GEO.collar, this.trimMat); collar.rotation.x = Math.PI / 2; collar.position.y = top - .005;
    const head = new THREE.Group(); head.position.y = top + .33;
    const skull = new THREE.Mesh(GEO.head, headMat); skull.castShadow = true;
    const face = new THREE.Mesh(GEO.face, faceMat);
    head.add(skull, face);
    // thinking: a thin halo and three orbiting lights
    const fx = new THREE.Group(); fx.position.y = head.position.y;
    const haloMat = new THREE.MeshBasicMaterial({ color: ringColor, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const halo = new THREE.Mesh(GEO.halo, haloMat); halo.rotation.x = Math.PI / 2; halo.position.y = .34;
    const orbs = new THREE.Group();
    [1, .75, .55].forEach((k, i) => {
      const o = new THREE.Mesh(GEO.orb, haloMat); o.scale.setScalar(k);
      const a = (i * Math.PI * 2) / 3; o.position.set(Math.cos(a) * .4, 0, Math.sin(a) * .4); orbs.add(o);
    });
    orbs.rotation.x = .35;
    fx.add(halo, orbs);
    const ok = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.ok, transparent: true, depthTest: false }));
    const bad = new THREE.Sprite(new THREE.SpriteMaterial({ map: this.tex.bad, transparent: true, depthTest: false }));
    for (const s of [ok, bad]) { s.position.set(.3, head.position.y + .22, .05); s.scale.setScalar(0); s.renderOrder = 10; }
    g.add(body, neck, collar, head, fx, ok, bad);
    Object.assign(g.userData, { bodyMat, headMat, faceMat, haloMat, head, halo, orbs, ok, bad, base: { body: new THREE.Color(b.color), head: new THREE.Color(b.head) } });
    return g;
  }

  buildChair() {
    // the Chair (orchestrator) stands at the head of the table behind a lectern
    this.chairGroup = new THREE.Group();
    this.chairGroup.position.set(0, 0, -(TABLE_R + .95));
    this.chairGroup.userData.size = 1.08;
    this.lectern = new THREE.Group();
    const lt = new THREE.Mesh(new THREE.BoxGeometry(.9, 1.05, .42), this.woodMat);
    lt.position.y = .525; lt.castShadow = lt.receiveShadow = true;
    const lid = new THREE.Mesh(new THREE.BoxGeometry(1.0, .06, .55), this.woodDarkMat);
    lid.position.set(0, 1.08, .02); lid.rotation.x = .22;
    const lip = new THREE.Mesh(new THREE.BoxGeometry(.92, .025, .025), this.trimMat);
    lip.position.set(0, .8, .225);
    this.lectern.add(lt, lid, lip);
    this.lectern.position.z = .5;
    this.chairGroup.add(this.lectern);
    this.chairScale = 0;
    this.scene.add(this.chairGroup);
  }

  buildGhost() {
    // the empty chair you click to add a member
    this.ghostMat = new THREE.MeshStandardMaterial({ color: 0xd9b56c, transparent: true, opacity: .22, roughness: .6, depthWrite: false });
    this.ghost = this.makeChairMesh(this.ghostMat);
    this.ghost.traverse((o) => { if (o.isMesh) { o.castShadow = false; o.userData.ghost = true; } });
    this.scene.add(this.ghost);
    this.ghostBtn = document.createElement("button");
    this.ghostBtn.className = "add3d";
    this.ghostBtn.innerHTML = `<span>+</span> Add member`;
    this.ghostBtn.onclick = (e) => { e.stopPropagation(); this.onAdd(e); };
    this.labels.append(this.ghostBtn);
  }

  applyTheme() {
    const c = (n, f) => new THREE.Color(css(n) || f);
    const light = document.documentElement.dataset.mode === "light";
    this.floorMat.color = c("--ch-floor", "#2a2119");
    this.woodMat.color = c("--ch-desk-1", "#6a4e37");
    this.woodDarkMat.color = c("--ch-desk-2", "#3d2d20");
    this.trimMat.color = c("--ch-trim", "#d9b56c");
    this.inlayMat.color = c("--ch-trim", "#d9b56c");
    this.emblemMat.color = c("--ch-trim", "#d9b56c");
    this.emblemMat.emissive = c("--ch-trim", "#d9b56c");
    this.chairMat.color = c("--ch-chair", "#2f241c");
    this.ghostMat.color = c("--gold", "#d9b56c");
    this.lamp.color = c("--ch-light", "#ffd28a");
    this.hemi.color = c("--ch-light", "#ffffff").lerp(new THREE.Color(0xffffff), .5);
    this.hemi.groundColor = c("--ch-floor", "#222222");
    this.hemi.intensity = light ? 1.9 : 1.05;
    this.key.intensity = light ? 2.6 : 2.0;
    this.lamp.intensity = light ? 8 : 16;
    this.renderer.toneMappingExposure = light ? 1.05 : 1.0;
    this.starMat.opacity = parseFloat(css("--ch-stars") || "0") * .9;
    this.light = light;
  }

  // ---------- layout ----------
  angles(n, verdict) {
    if (!n) return [];
    if (!verdict) {
      if (n === 1) return [0];
      const step = Math.min(40, (2 * ARC) / (n - 1));
      const span = step * (n - 1);
      return Array.from({ length: n }, (_, i) => -span / 2 + step * i);
    }
    // verdict: leave the head of the table to the Chair; fill both sides evenly
    const usable = 2 * (ARC - CHAIR_GAP);
    const step = Math.min(40, usable / n);
    const used = step * n;
    return Array.from({ length: n }, (_, i) => {
      const t = (i + .5) * step + (usable - used) / 2;
      return t < usable / 2 ? -ARC + t : CHAIR_GAP + (t - usable / 2);
    });
  }

  seatPose(angleDeg) {
    const a = deg(angleDeg);
    return { x: SEAT_R * Math.sin(a), z: -SEAT_R * Math.cos(a) };
  }

  render() {
    const c = council();
    const verdict = c.mode !== "ask";   // the Chair closes verdict, debate and vote
    const members = c.members;
    const angles = this.angles(members.length, verdict);
    const live = new Set();
    members.forEach((m, i) => {
      live.add(m.id);
      let s = this.seats.get(m.id);
      if (!s || s.provider !== m.provider) {
        if (s) this.removeSeat(s, true);
        s = this.addSeat(m, angles[i]);
      }
      s.target = angles[i];
      s.member = m;
      s.phase = state.run?.members?.[m.id]?.phase || "";
      s.dim = !m.enabled || !isOnline(m.provider);
      s.selected = state.selected === m.id;
      s.label.innerHTML = `<b>${esc(m.name)}</b><small>${esc(m.model)}${m.effort ? ` · ${esc(m.effort)}` : ""}</small>`;
      s.label.classList.toggle("dim", s.dim);
      s.label.classList.toggle("selected", s.selected);
      s.label.title = `${m.name} — click to edit, double-click to rename`;
    });
    for (const [id, s] of this.seats) if (!live.has(id)) this.removeSeat(s);
    this.labels.classList.toggle("crowded", members.length > 7);

    // the empty chair goes one step past the last seat on the right
    const last = angles.length ? Math.max(...angles) : -14;
    this.ghostAngle = Math.min(ARC + 6, last + (angles.length > 1 ? Math.min(36, Math.abs(angles[1] - angles[0]) || 30) : 30));
    this.ghost.visible = members.length < 14;
    this.ghostBtn.style.display = this.ghost.visible ? "" : "none";

    // the Chair (verdict mode)
    const o = c.orchestrator;
    if (this.chairProvider !== o.provider) {
      if (this.chairFigure) this.chairGroup.remove(this.chairFigure);
      this.chairFigure = this.makeFigure(o.provider, { standing: true });
      this.chairFigure.traverse((x) => (x.userData.chair = true));
      this.chairGroup.add(this.chairFigure);
      this.chairProvider = o.provider;
    }
    this.chairVisible = verdict;
    this.chairPhase = state.run?.chair?.phase || "";
    if (!this.chairLabel) { this.chairLabel = document.createElement("div"); this.chairLabel.className = "label3d chair"; this.labels.append(this.chairLabel); }
    this.chairLabel.innerHTML = `<b>${esc(o.name)}</b><small>${esc(o.model)}${o.effort ? ` · ${esc(o.effort)}` : ""}</small>`;
    this.chairLabel.style.display = verdict ? "" : "none";
    this.busy = !!state.run?.busy;
  }

  addSeat(m, angle) {
    const chair = this.makeChairMesh();
    const figure = this.makeFigure(m.provider);
    figure.position.set(0, .64, -.06);
    figure.scale.setScalar(FIG);
    const group = new THREE.Group();
    group.add(chair, figure);
    // light: a pool on the floor, a pool on the table in front, and a beam while thinking
    const poolMat = new THREE.MeshBasicMaterial({ map: this.tex.radial, color: THEMES[m.provider].ring, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending });
    const floorPool = new THREE.Mesh(GEO.pool, poolMat); floorPool.rotation.x = -Math.PI / 2; floorPool.scale.setScalar(2); floorPool.position.y = .012;
    const tablePool = new THREE.Mesh(GEO.pool, poolMat); tablePool.rotation.x = -Math.PI / 2; tablePool.scale.setScalar(1.3); tablePool.position.set(0, TABLE_Y + .05 - .0, SEAT_R - TABLE_R + .55);
    const beamMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(css("--ch-light") || "#ffd28a"), alphaMap: this.tex.beam, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending });
    const beam = new THREE.Mesh(GEO.beam, beamMat); beam.position.y = 2.5;
    const ringMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(css("--gold") || "#d9b56c"), transparent: true, opacity: 0, depthWrite: false });
    const selRing = new THREE.Mesh(GEO.ring, ringMat); selRing.rotation.x = -Math.PI / 2; selRing.position.y = .015;
    group.add(floorPool, tablePool, beam, selRing);
    group.traverse((o) => (o.userData.memberId = m.id));
    this.scene.add(group);
    const label = document.createElement("div");
    label.className = "label3d";
    label.onclick = (e) => { e.stopPropagation(); this.onSelect(m.id); };
    label.ondblclick = (e) => { e.stopPropagation(); this.startRename(m.id); };
    this.labels.append(label);
    const s = { id: m.id, provider: m.provider, group, figure, poolMat, beamMat, ringMat, label,
                angle: this.ready ? angle : angle, target: angle, grow: this.ready && !reduceMotion ? 0 : 1, phase: "", phaseT: 0,
                seed: Math.random() * 10 };
    this.seats.set(m.id, s);
    return s;
  }

  removeSeat(s, instant = false) {
    this.seats.delete(s.id);
    s.label.remove();
    if (instant || reduceMotion) { this.scene.remove(s.group); return; }
    s.leaving = true;
    this.leaving = [...(this.leaving || []), s];
  }

  // ---------- animation ----------
  loop() {
    requestAnimationFrame(this.loop);
    if (!this.visible || document.hidden) return;
    const dt = Math.min(.05, this.clock.getDelta()), t = this.clock.elapsedTime;
    const k = 1 - Math.pow(.001, dt);   // smoothing factor, frame-rate independent

    for (const s of this.seats.values()) this.animateSeat(s, t, dt, k);
    this.leaving = (this.leaving || []).filter((s) => {
      s.grow -= dt * 3;
      s.group.scale.setScalar(Math.max(0, ease(Math.max(0, s.grow))));
      if (s.grow <= 0) { this.scene.remove(s.group); return false; }
      return true;
    });

    // ghost chair
    const gp = this.seatPose(this.ghostAngle ?? 30);
    this.ghost.position.set(gp.x, 0, gp.z);
    this.ghost.lookAt(0, 0, 0);
    this.ghost.scale.setScalar(.82);
    this.ghostMat.opacity = .1 + .05 * Math.sin(t * 2);

    // the Chair
    this.chairScale += ((this.chairVisible ? 1 : 0) - this.chairScale) * k * .8;
    this.chairGroup.visible = this.chairScale > .01;
    this.chairGroup.scale.setScalar(ease(this.chairScale) * 1.08);
    if (this.chairFigure) this.animateFigure(this.chairFigure, this.chairPhase, t, 3.3, k, false);

    // table emblem glows while the council is working
    const target = this.busy ? .5 + .35 * Math.sin(t * 3) : 0;
    this.emblemMat.emissiveIntensity += (target - this.emblemMat.emissiveIntensity) * k;

    this.updateNotes(dt);
    this.renderer.render(this.scene, this.camera);
    this.placeLabels();
    this.ready = true;
  }

  animateSeat(s, t, dt, k) {
    s.angle += (s.target - s.angle) * k * .9;
    s.grow = Math.min(1, s.grow + dt * 2.2);
    const p = this.seatPose(s.angle);
    s.group.position.set(p.x, 0, p.z);
    s.group.lookAt(0, 0, 0);
    s.group.scale.setScalar(ease(s.grow));
    this.animateFigure(s.figure, s.phase, t, s.seed, k, s.dim);
    // lights follow the member's state
    const thinking = s.phase === "thinking", done = s.phase === "done", error = s.phase === "error";
    const add = this.light ? .55 : 1;
    const poolTarget = (thinking ? .5 + .2 * Math.sin(t * 3 + s.seed) : done ? .32 : error ? .1 : s.selected ? .22 : .08) * add;
    s.poolMat.opacity += (poolTarget - s.poolMat.opacity) * k;
    s.beamMat.opacity += ((thinking ? (this.light ? .12 : .2) : 0) - s.beamMat.opacity) * k;
    s.ringMat.opacity += ((s.selected ? .9 : 0) - s.ringMat.opacity) * k;
  }

  animateFigure(fig, phase, t, seed, k, dim) {
    const u = fig.userData;
    // gentle idle: a slow look around and breathing; a small nod while thinking
    u.head.rotation.y = Math.sin(t * .35 + seed) * .12;
    u.head.rotation.x = phase === "thinking" ? Math.sin(t * 2.2 + seed) * .06 : Math.sin(t * .5 + seed) * .02;
    fig.children[0].scale.y = 1 + Math.sin(t * 1.1 + seed) * .006;
    const thinking = phase === "thinking" || phase === "waiting";
    u.haloMat.opacity += ((thinking ? (phase === "waiting" ? .35 : .9) : 0) - u.haloMat.opacity) * k;
    u.halo.rotation.z = t * .8;
    u.orbs.rotation.y = t * 2.4 + seed;
    u.orbs.visible = u.haloMat.opacity > .02;
    u.halo.visible = u.orbs.visible;
    const pop = (sprite, on) => { const v = sprite.scale.x + ((on ? .34 : 0) - sprite.scale.x) * k * 1.4; sprite.scale.setScalar(v); };
    pop(u.ok, phase === "done");
    pop(u.bad, phase === "error");
    // resting / offline members fade to grey
    const fade = dim ? 1 : 0;
    u.fade = (u.fade ?? fade) + (fade - (u.fade ?? fade)) * k;
    const grey = (c) => { const l = c.r * .3 + c.g * .59 + c.b * .11; return new THREE.Color(l, l, l); };
    u.bodyMat.color.copy(u.base.body).lerp(grey(u.base.body), u.fade);
    u.headMat.color.copy(u.base.head).lerp(grey(u.base.head), u.fade * .6);
    u.bodyMat.opacity = u.headMat.opacity = 1 - u.fade * .55;
    u.faceMat.opacity = 1 - u.fade * .6;
  }

  // HTML labels follow the 3D scene: plates on the table in front of each member
  placeLabels() {
    const w = this.canvas.clientWidth, h = this.canvas.clientHeight, v = new THREE.Vector3();
    const put = (el, x, y, z, hide) => {
      v.set(x, y, z).project(this.camera);
      el.style.transform = `translate(${((v.x + 1) / 2 * w).toFixed(1)}px, ${((1 - v.y) / 2 * h).toFixed(1)}px) translate(-50%, -50%)`;
      el.style.opacity = hide ? 0 : 1;
    };
    const hp = new THREE.Vector3();
    for (const s of this.seats.values()) {
      s.figure.userData.head.getWorldPosition(hp);
      put(s.label, hp.x, hp.y + .62, hp.z, s.grow < .5);
      s.label.style.zIndex = Math.round(100 - Math.cos(deg(s.angle)) * 50);
    }
    const ga = deg(this.ghostAngle ?? 30);
    put(this.ghostBtn, SEAT_R * Math.sin(ga), 1.25, -SEAT_R * Math.cos(ga), !this.ghost.visible);
    if (this.chairLabel && this.chairFigure) { this.chairFigure.userData.head.getWorldPosition(hp); put(this.chairLabel, hp.x, hp.y + .66, hp.z, this.chairScale < .5); }
  }

  resize() {
    const w = this.root.clientWidth;
    if (!w) return;
    const narrow = w < 640;
    const h = Math.round(w * (narrow ? .95 : .56));
    this.root.style.height = `${h}px`;
    this.renderer.setSize(w, h, false);
    this.canvas.style.width = `${w}px`; this.canvas.style.height = `${h}px`;
    this.camera.aspect = w / h;
    // pull the camera back on narrow screens so the whole table stays in frame
    // phones: a taller frame and a steeper, closer view so the table and members fill it
    if (narrow) this.camera.position.set(0, 6.3, 7.6); else this.camera.position.set(0, 4.6, 8.4);
    this.camera.fov = narrow ? 44 : 31;
    this.camera.lookAt(0, narrow ? .7 : 1.05, narrow ? -.6 : -1.05);
    this.camera.updateProjectionMatrix();
  }

  // ---------- interaction ----------
  hit(e) {
    const r = this.canvas.getBoundingClientRect();
    this.pointer.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
    this.raycaster.setFromCamera(this.pointer, this.camera);
    const targets = [...[...this.seats.values()].map((s) => s.group), this.ghost];
    const hits = this.raycaster.intersectObjects(targets, true).filter((h) => h.object.isMesh && h.object.material.opacity > .01 || h.object.userData.ghost);
    return hits[0]?.object.userData;
  }
  pick(e, dbl) {
    const u = this.hit(e);
    if (!u) return;
    if (u.ghost) { if (!dbl) this.onAdd(e); return; }
    if (u.memberId) dbl ? this.startRename(u.memberId) : this.onSelect(u.memberId);
  }
  hover(e) {
    if (this.hoverPending) return;
    this.hoverPending = true;
    requestAnimationFrame(() => {
      this.hoverPending = false;
      const u = this.hit(e);
      this.canvas.style.cursor = u && (u.ghost || u.memberId) ? "pointer" : "";
    });
  }

  startRename(id) {
    const s = this.seats.get(id);
    const m = council().members.find((x) => x.id === id);
    if (!s || !m) return;
    const wrap = this.root.closest(".chamber").getBoundingClientRect(), r = s.label.getBoundingClientRect();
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

  // a glowing note flies from a member to the Chair (verdict mode)
  sendNote(memberId, color = "#d9b56c") {
    const s = this.seats.get(memberId);
    if (!s || reduceMotion) return;
    const from = new THREE.Vector3(); s.figure.userData.head.getWorldPosition(from);
    const to = new THREE.Vector3(0, 2.1, -(SEAT_R - .2));
    const mid = from.clone().add(to).multiplyScalar(.5); mid.y += 1.4;
    const mat = new THREE.SpriteMaterial({ map: this.tex.radial, color, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending });
    const sp = new THREE.Sprite(mat); sp.scale.setScalar(.32);
    this.scene.add(sp);
    this.notes.push({ sp, from, mid, to, t: 0 });
  }
  updateNotes(dt) {
    this.notes = this.notes.filter((n) => {
      n.t += dt / 1.2;
      const e = n.t < .5 ? 2 * n.t * n.t : 1 - Math.pow(-2 * n.t + 2, 2) / 2, i = 1 - e;
      n.sp.position.set(
        i * i * n.from.x + 2 * i * e * n.mid.x + e * e * n.to.x,
        i * i * n.from.y + 2 * i * e * n.mid.y + e * e * n.to.y,
        i * i * n.from.z + 2 * i * e * n.mid.z + e * e * n.to.z);
      n.sp.material.opacity = n.t > .85 ? (1 - n.t) / .15 : 1;
      if (n.t >= 1) { this.scene.remove(n.sp); return false; }
      return true;
    });
  }

  addAnchor() { return this.ghostBtn.getBoundingClientRect(); }
}
