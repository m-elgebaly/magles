// Provider themes and their "head" marks. The marks are simple original shapes that evoke
// each provider (starburst / knot / sparkle), not official logos. To use real artwork later,
// drop an SVG in static/img/<provider>.svg and set `image` below.
export const THEMES = {
  claude: { label: "Claude", vendor: "Anthropic", body: ["#e48a63", "#b4552f"], head: "#f6ece3",
            mark: "#d9683f", ring: "#e07a4f", chart: "var(--claude-chart)", soft: "var(--claude-soft)",
            accent: "var(--claude)", image: null },
  codex:  { label: "ChatGPT", vendor: "OpenAI", body: ["#2a2a2c", "#0b0b0c"], head: "#f4f4f2",
            mark: "#111112", ring: "#f2f2f0", chart: "var(--codex-chart)", soft: "var(--codex-soft)",
            accent: "var(--codex)", image: null, rim: "#e9e9e6" },
  gemini: { label: "Gemini", vendor: "Google", body: ["#5b98f7", "#2a5fd0"], head: "#eef3fe",
            mark: "url(#g-gemini-mark)", ring: "#4c8df6", chart: "var(--gemini-chart)", soft: "var(--gemini-soft)",
            accent: "var(--gemini)", image: null },
};
// fixed categorical order for charts (validated: blue, orange, aqua on the dark surface)
export const CHART_ORDER = ["gemini", "claude", "codex"];

// Shared <defs> (gradients) - inserted once per page.
export const DEFS = `
  <linearGradient id="g-gemini-mark" x1="0" y1="0" x2="1" y2="1">
    <stop offset="0" stop-color="#4c8df6"/><stop offset=".55" stop-color="#7b7ff0"/><stop offset="1" stop-color="#c06fd8"/>
  </linearGradient>
  ${Object.entries(THEMES).map(([id, t]) => `
  <linearGradient id="g-body-${id}" x1="0" y1="0" x2="0" y2="1">
    <stop offset="0" stop-color="${t.body[0]}"/><stop offset="1" stop-color="${t.body[1]}"/>
  </linearGradient>`).join("")}`;

// Mark paths drawn in a 40x40 box centred on 0,0 (fits a head of r=20).
function claudePath(color) {
  // twelve rounded rays of uneven length - a warm starburst
  const rays = [];
  for (let i = 0; i < 12; i++) {
    const a = (i * 30 - 90) * Math.PI / 180;
    const r1 = 3.2, r2 = i % 2 ? 10.5 : 13;
    rays.push(`<line x1="${(Math.cos(a) * r1).toFixed(2)}" y1="${(Math.sin(a) * r1).toFixed(2)}"
      x2="${(Math.cos(a) * r2).toFixed(2)}" y2="${(Math.sin(a) * r2).toFixed(2)}"/>`);
  }
  return `<g stroke="${color}" stroke-width="3.4" stroke-linecap="round">${rays.join("")}</g>`;
}
function codexPath(color) {
  // six interlocking rounded petals - a knot
  const petals = [];
  for (let i = 0; i < 6; i++) {
    petals.push(`<rect x="-4.2" y="-13" width="8.4" height="15" rx="4.2" transform="rotate(${i * 60})"/>`);
  }
  return `<g fill="none" stroke="${color}" stroke-width="2.3">${petals.join("")}</g>`;
}
function geminiPath(color) {
  // four-point sparkle with curved sides
  return `<path fill="${color}" d="M0,-14 C1.2,-4.5 4.5,-1.2 14,0 C4.5,1.2 1.2,4.5 0,14 C-1.2,4.5 -4.5,1.2 -14,0 C-4.5,-1.2 -1.2,-4.5 0,-14 Z"/>`;
}
const PATHS = { claude: claudePath, codex: codexPath, gemini: geminiPath };

// Inner mark only (for placing inside a figure's head in the chamber SVG).
export function markInner(provider, scale = 1, color) {
  const t = THEMES[provider];
  if (t.image) return `<image href="${t.image}" x="${-14 * scale}" y="${-14 * scale}" width="${28 * scale}" height="${28 * scale}"/>`;
  return `<g transform="scale(${scale})">${PATHS[provider](color || t.mark)}</g>`;
}

// Stand-alone round avatar (head + mark), used in pills, cards and lists.
export function avatar(provider, cls = "mark") {
  const t = THEMES[provider] || THEMES.claude;
  // gradients come from the one shared <defs> block that main.js puts at the top of the page
  return `<svg class="${cls}" viewBox="-22 -22 44 44" aria-hidden="true">
    <circle r="21" fill="${t.head}" stroke="${provider === "codex" ? "#0b0b0c" : "rgba(0,0,0,.12)"}" stroke-width="${provider === "codex" ? 1.5 : 1}"/>
    ${markInner(provider, 0.95)}
  </svg>`;
}

export function el(html) {
  const t = document.createElement("template");
  t.innerHTML = html.trim();
  return t.content.firstElementChild;
}
