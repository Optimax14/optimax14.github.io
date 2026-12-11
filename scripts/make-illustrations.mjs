// Generates the two illustrative SVGs used on the site. Both are computed, not
// drawn by hand, and neither reproduces manuscript data:
//  - sparsity.svg: symbolic Cholesky fill of a 2-D grid Laplacian under the
//    natural ordering versus a greedy minimum-degree ordering.
//  - formation.svg: a schematic large fleet partitioned into teams.
// Run: node scripts/make-illustrations.mjs
import { writeFileSync } from "node:fs";

const INK = "#14171c";
const ACCENT = "#c2410c";
const MUTED = "#b9bcc2";
const PAPER = "#ffffff";

// ---------- sparsity ----------
const k = 11; // grid side; n = 121
const n = k * k;
const adj = Array.from({ length: n }, () => new Set());
const id = (i, j) => i * k + j;
for (let i = 0; i < k; i++)
  for (let j = 0; j < k; j++) {
    if (i + 1 < k) adj[id(i, j)].add(id(i + 1, j)), adj[id(i + 1, j)].add(id(i, j));
    if (j + 1 < k) adj[id(i, j)].add(id(i, j + 1)), adj[id(i, j + 1)].add(id(i, j));
  }

function minimumDegreeOrder() {
  const g = adj.map(s => new Set(s));
  const alive = new Set(g.keys());
  const order = [];
  while (alive.size) {
    let best = -1;
    for (const v of alive) if (best < 0 || g[v].size < g[best].size) best = v;
    const nb = [...g[best]];
    for (const a of nb) {
      g[a].delete(best);
      for (const b of nb) if (a !== b) g[a].add(b);
    }
    alive.delete(best);
    order.push(best);
  }
  return order;
}

// Symbolic factorization: returns pattern of L (lower, including diagonal) and fill flags.
function symbolic(order) {
  const pos = new Array(n);
  order.forEach((v, p) => (pos[v] = p));
  const g = Array.from({ length: n }, () => new Set());
  const original = new Set();
  for (let v = 0; v < n; v++)
    for (const w of adj[v]) {
      g[pos[v]].add(pos[w]);
      original.add(pos[v] * n + pos[w]);
    }
  const entries = [];
  for (let p = 0; p < n; p++) {
    const higher = [...g[p]].filter(q => q > p);
    for (const q of higher) entries.push([q, p, !original.has(q * n + p)]);
    for (const a of higher) for (const b of higher) if (a !== b) g[a].add(b);
  }
  return entries;
}

function matrixPanel(entries, x0, size, label, count) {
  const cell = size / n;
  const ink = [], fill = [];
  for (let i = 0; i < n; i++) ink.push(`M${i} ${i}h1v1h-1z`);
  for (const [r, c, isFill] of entries)
    for (const [a, b] of [[r, c], [c, r]])
      (isFill ? fill : ink).push(`M${b} ${a}h1v1h-1z`);
  let out = `<rect x="${x0}" y="40" width="${size}" height="${size}" fill="${PAPER}" stroke="${MUTED}" stroke-width="1"/>`;
  out += `<g transform="translate(${x0} 40) scale(${cell.toFixed(4)})" shape-rendering="crispEdges"><path fill="${INK}" d="${ink.join("")}"/><path fill="${ACCENT}" d="${fill.join("")}"/></g>`;
  out += `<text x="${x0}" y="26" font-family="ui-monospace,Menlo,monospace" font-size="13" fill="${INK}">${label}</text>`;
  out += `<text x="${x0 + size}" y="26" text-anchor="end" font-family="ui-monospace,Menlo,monospace" font-size="13" fill="${ACCENT}">${count} fill entries</text>`;
  return out;
}

const natural = symbolic([...Array(n).keys()]);
const md = symbolic(minimumDegreeOrder());
const fillCount = e => e.filter(x => x[2]).length;
const size = 330;
const svgSparsity = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 760 400" width="760" height="400" role="img" aria-label="Cholesky fill of a grid Laplacian under natural and minimum-degree orderings">
<rect width="760" height="400" fill="#f7f6f2"/>
${matrixPanel(natural, 30, size, "natural ordering", fillCount(natural))}
${matrixPanel(md, 400, size, "minimum-degree ordering", fillCount(md))}
<text x="30" y="392" font-family="ui-monospace,Menlo,monospace" font-size="11" fill="#5b6370">11×11 grid Laplacian · black: nonzeros · orange: fill created by factorization</text>
</svg>`;
writeFileSync("client/public/media/sparsity.svg", svgSparsity);
console.log("sparsity fill: natural", fillCount(natural), "min-degree", fillCount(md));

// ---------- formation ----------
let seed = 7;
const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const W = 760, H = 400;
let svgFormation = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Schematic of a large fleet grouped into teams that share a reduced plan">
<rect width="${W}" height="${H}" fill="#f7f6f2"/>`;
const teams = [];
const cols = 8, rows = 4;
for (let r = 0; r < rows; r++)
  for (let c = 0; c < cols; c++) {
    const cx = 70 + c * 88 + (r % 2) * 22;
    const cy = 70 + r * 82;
    teams.push([cx, cy]);
  }
// links between neighbouring team leaders (the reduced problem)
for (let a = 0; a < teams.length; a++)
  for (let b = a + 1; b < teams.length; b++) {
    const d = Math.hypot(teams[a][0] - teams[b][0], teams[a][1] - teams[b][1]);
    if (d < 100)
      svgFormation += `<line x1="${teams[a][0]}" y1="${teams[a][1]}" x2="${teams[b][0]}" y2="${teams[b][1]}" stroke="${ACCENT}" stroke-width="1.4" stroke-opacity="0.55"/>`;
  }
for (const [cx, cy] of teams) {
  svgFormation += `<circle cx="${cx}" cy="${cy}" r="30" fill="none" stroke="${MUTED}" stroke-dasharray="2 3"/>`;
  for (let i = 0; i < 32; i++) {
    const a = rand() * Math.PI * 2, rr = 6 + rand() * 20;
    svgFormation += `<circle cx="${(cx + Math.cos(a) * rr).toFixed(1)}" cy="${(cy + Math.sin(a) * rr).toFixed(1)}" r="1.7" fill="${INK}"/>`;
  }
  svgFormation += `<circle cx="${cx}" cy="${cy}" r="4.5" fill="${ACCENT}" stroke="${PAPER}" stroke-width="1.5"/>`;
}
svgFormation += `<text x="30" y="392" font-family="ui-monospace,Menlo,monospace" font-size="11" fill="#5b6370">Schematic · 1,024 vehicles · 32 teams · plan over teams, certify for the fleet</text></svg>`;
writeFileSync("client/public/media/formation.svg", svgFormation);
