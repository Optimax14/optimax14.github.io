import { Pane, rgb } from "../pane";
import { C, PALETTE, type Demo } from "./types";
import { eliminate } from "@/lib/plates/elimination";

/* ───────────── nd gear: 2D nested dissection drawn in dots ───────────── */

export function gearDemo(): Demo {
  const GW = 170,
    GH = 92;
  const inside = (x: number, y: number) => {
    const cx = (x - GW / 2) / (GH / 2),
      cy = (y - GH / 2) / (GH / 2);
    const r = Math.hypot(cx, cy),
      t = Math.atan2(cy, cx);
    const tooth = Math.cos(t * 14) > 0.15 ? 1 : 0;
    const spoke = r > 0.42 && r < 0.66 && Math.cos(t * 5) > 0.55;
    return r < 0.82 + 0.13 * tooth && r > 0.22 && !spoke;
  };
  const idx = new Int32Array(GW * GH).fill(-1);
  const X: number[] = [],
    Y: number[] = [];
  for (let y = 0; y < GH; y++)
    for (let x = 0; x < GW; x++)
      if (inside(x, y)) {
        idx[y * GW + x] = X.length;
        X.push(x);
        Y.push(y);
      }
  const n = X.length;
  const nb = (v: number) => {
    const out: number[] = [];
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const x = X[v] + dx,
        y = Y[v] + dy;
      if (x >= 0 && y >= 0 && x < GW && y < GH && idx[y * GW + x] >= 0) out.push(idx[y * GW + x]);
    }
    return out;
  };
  const MAXD = 7;
  const sep = new Int16Array(n).fill(-1);
  const dom: Int32Array[] = Array.from({ length: MAXD + 1 }, (_, L) => new Int32Array(n).fill(L ? -1 : 1));
  const mark = new Int32Array(n),
    side = new Int8Array(n);
  let stamp = 0,
    levels = 0;
  const sepCount = new Array(MAXD + 1).fill(0);
  const rec = (ids: number[], depth: number, id: number) => {
    for (const v of ids) dom[depth][v] = id;
    if (ids.length < 160 || depth >= MAXD) return;
    levels = Math.max(levels, depth + 1);
    let x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9;
    for (const v of ids) (x0 = Math.min(x0, X[v])), (x1 = Math.max(x1, X[v])), (y0 = Math.min(y0, Y[v])), (y1 = Math.max(y1, Y[v]));
    const A0 = x1 - x0 >= y1 - y0 ? X : Y;
    const vals = ids.map(v => A0[v]).sort((a, b) => a - b);
    const m = vals[vals.length >> 1];
    stamp++;
    for (const v of ids) (mark[v] = stamp), (side[v] = A0[v] < m ? 0 : 1);
    const A: number[] = [],
      B: number[] = [];
    for (const v of ids) {
      if (side[v]) B.push(v);
      else if (nb(v).some(w => mark[w] === stamp && side[w])) (sep[v] = depth), sepCount[depth]++;
      else A.push(v);
    }
    rec(A, depth + 1, id * 2);
    rec(B, depth + 1, id * 2 + 1);
  };
  rec([...Array(n).keys()], 0, 1);
  for (let L = 1; L <= MAXD; L++) for (let v = 0; v < n; v++) if (dom[L][v] < 0) dom[L][v] = dom[L - 1][v];
  let level = 0,
    hold = 0,
    auto = true;
  const pct = (L: number) => (100 * sepCount.slice(0, L).reduce((a, b) => a + b, 0)) / n;
  const domCol = PALETTE.map(c => rgb(c, 0.8));
  return {
    rows: 30,
    keys: "←/→: level · r: replay · q: quit",
    status: () => `nd gear · ${n.toLocaleString()} vertices · level ${level}/${levels} · separators ${pct(level).toFixed(1)}%`,
    summary: () => `${levels} levels, ${pct(levels).toFixed(1)}% of vertices in separators. On the GPU, every block at a level is cut at once.`,
    onKey(k) {
      if (k === "ArrowRight") (level = Math.min(levels, level + 1)), (auto = false);
      else if (k === "ArrowLeft") (level = Math.max(0, level - 1)), (auto = false);
      else if (k === "r") (level = 0), (hold = 0), (auto = true);
      else return false;
      return true;
    },
    done: () => !auto || level >= levels,
    frame(p: Pane, dt: number) {
      if (auto) {
        hold += dt;
        if (hold > 0.85 && level < levels) level++, (hold = 0);
      }
      p.clear();
      const ox = Math.max(0, ((p.cols * 2 - GW) / 2) | 0) - 18,
        oy = ((p.rows * 4 - GH) / 2) | 0;
      for (let v = 0; v < n; v++) {
        const s = sep[v];
        const col = s >= 0 && s < level ? (s === level - 1 ? C.acc : "#6d675e") : domCol[dom[level][v] % PALETTE.length];
        p.dot(X[v] + ox, Y[v] + oy, col);
      }
      const tx = Math.min(p.cols - 26, ((ox + GW) >> 1) + 6);
      p.text(tx, 3, "nested dissection", C.acc);
      p.text(tx, 5, "cut the mesh in two,", C.dim);
      p.text(tx, 6, "recurse on each half,", C.dim);
      p.text(tx, 7, "number the cuts last.", C.dim);
      p.text(tx, 10, `level      ${level}/${levels}`, C.ink);
      p.text(tx, 11, `blocks     ${1 << level}`, C.ink);
      p.text(tx, 12, `separator  ${pct(level).toFixed(1)}%`, C.acc);
      const bar = 22,
        f = Math.round((pct(level) / Math.max(1, pct(levels))) * bar);
      p.text(tx, 13, "█".repeat(f) + "░".repeat(bar - f), C.acc);
      p.flush();
    },
  };
}

/* ───────────── spy: fill in two orderings, side by side ───────────── */

type Spy = { n: number; base: [number, number][]; fill: [number, number, number][]; total: number };
function spyOf(k: number, o: "natural" | "minimum-degree"): Spy {
  const e = eliminate(k, o);
  const base: [number, number][] = [];
  for (let i = 0; i < e.n; i++) base.push([i, i]);
  for (const [a, b] of e.edges) base.push([Math.max(e.pos[a], e.pos[b]), Math.min(e.pos[a], e.pos[b])]);
  const fill = e.fill.map(f => [Math.max(e.pos[f.a], e.pos[f.b]), Math.min(e.pos[f.a], e.pos[f.b]), f.step] as [number, number, number]);
  return { n: e.n, base, fill, total: e.totalFill };
}

export function spyDemo(mdFirst = true): Demo {
  const K = 10;
  const A = spyOf(K, "natural"),
    B = spyOf(K, "minimum-degree");
  let step = 0;
  const n = A.n;
  const draw = (p: Pane, s: Spy, ox: number, oy: number, label: string, hot: string, emph: boolean) => {
    p.text(ox, oy - 2, label, emph ? C.ink : C.dim);
    for (const [i, j] of s.base) p.dot(ox * 2 + j, oy * 4 + i, "#e9e4d8");
    let c = 0;
    for (const [i, j, st] of s.fill)
      if (st < step) {
        p.dot(ox * 2 + j, oy * 4 + i, hot);
        c++;
      }
    p.text(ox, oy + Math.ceil(n / 4) + 1, `fill ${String(c).padStart(4)}`, hot);
    p.text(ox + 10, oy + Math.ceil(n / 4) + 1, `/ ${s.total}`, C.dim);
  };
  return {
    rows: 31,
    keys: "space: replay · q: quit",
    status: () => `spy · 5-point Laplacian of a ${K}×${K} grid · column ${Math.min(step, n)}/${n} factored`,
    summary: () => `same matrix, same answer: ${A.total} fill entries in row order, ${B.total} with minimum degree.`,
    onKey(k) {
      if (k === " " || k === "r") return (step = 0), true;
      return false;
    },
    done: () => step >= n + 30,
    frame(p, dt) {
      step = Math.min(n + 30, step + dt * 26);
      p.clear();
      const w = Math.ceil(n / 2);
      const gap = 10;
      const ox = Math.max(1, ((p.cols - (2 * w + gap + 34)) / 2) | 0);
      draw(p, A, ox, 3, "row by row", "#7f9cff", !mdFirst);
      draw(p, B, ox + w + gap, 3, "minimum degree", C.acc, mdFirst);
      const tx = ox + 2 * w + gap + 4;
      p.text(tx, 4, "white   the matrix (lower half)", C.dim);
      p.text(tx, 5, "color   fill: entries the", C.dim);
      p.text(tx, 6, "        factorization creates", C.dim);
      const ratio = (A.total / B.total).toFixed(2);
      p.text(tx, 9, `${ratio}×`, C.acc);
      p.text(tx + ratio.length + 2, 9, "less fill, same matrix", C.ink);
      p.text(tx, 11, "fill costs memory and flops;", C.dim);
      p.text(tx, 12, "the order decides how much.", C.dim);
      p.flush();
    },
  };
}

/* ───────────── update: only the elimination-tree path changes ───────────── */

export function updateDemo(): Demo {
  const K = 10;
  const e = eliminate(K, "minimum-degree");
  const n = e.n;
  const col: Set<number>[] = Array.from({ length: n }, () => new Set());
  const put = (a: number, b: number) => col[Math.min(e.pos[a], e.pos[b])].add(Math.max(e.pos[a], e.pos[b]));
  e.edges.forEach(([a, b]) => put(a, b));
  e.fill.forEach(f => put(f.a, f.b));
  const parent = col.map(s => (s.size ? Math.min(...s) : -1));
  const pathFrom = (j: number) => {
    const p: number[] = [];
    for (; j >= 0; j = parent[j]) p.push(j);
    return p;
  };
  let path = pathFrom(7),
    t = 0,
    updates = 0,
    touched = 0;
  let geom = { ox: 0, oy: 0 };
  const start = (j: number) => {
    path = pathFrom(Math.max(0, Math.min(n - 1, j)));
    t = 0;
    updates++;
  };
  return {
    rows: 31,
    keys: "click a column: update there · space: random column · q: quit",
    status: () => `update · Cholesky factor of a ${K}×${K} grid · ${updates} updates · ${touched}/${n} columns touched by the last one`,
    summary: () => `each update touched only the columns on one path up the elimination tree; refactoring would redo all ${n}.`,
    onKey(k) {
      if (k === " ") return start((Math.random() * n * 0.8) | 0), true;
      return false;
    },
    onDown(x) {
      const j = Math.floor((x - geom.ox) * 2);
      if (j >= 0 && j < n) start(j);
    },
    frame(p, dt) {
      t += dt;
      const shown = Math.min(path.length, Math.floor(t * 9));
      touched = shown;
      const hot = new Set(path.slice(0, shown));
      p.clear();
      const w = Math.ceil(n / 2);
      const ox = Math.max(1, ((p.cols - (w + 46)) / 2) | 0),
        oy = 3;
      geom = { ox, oy };
      p.text(ox, 1, "L, the Cholesky factor", C.dim);
      for (let j = 0; j < n; j++) {
        const c = hot.has(j) ? C.acc : "#e9e4d8";
        p.dot(ox * 2 + j, oy * 4 + j, c);
        for (const i of col[j]) p.dot(ox * 2 + j, oy * 4 + i, hot.has(j) ? C.acc : "#8e887c");
      }
      const tx = ox + w + 5;
      p.text(tx, 3, "A changes in one place.", C.acc);
      p.text(tx, 5, "refactor     " + n + " columns", C.dim);
      p.text(tx, 6, "update       " + touched + " columns", C.acc);
      const bar = 30;
      p.text(tx, 8, "█".repeat(Math.round((bar * touched) / n)).padEnd(bar, "░"), C.acc);
      p.text(tx, 10, "the change can only reach the", C.dim);
      p.text(tx, 11, "columns on its path up the", C.dim);
      p.text(tx, 12, "elimination tree.", C.dim);
      // the path up the elimination tree, wrapped to the panel
      const width = Math.max(20, p.cols - tx - 2);
      let row = 15, cur = "path  ";
      for (const [k, j] of path.slice(0, shown).entries()) {
        const tok = (k ? " → " : "") + j;
        if (cur.length + tok.length > width) p.text(tx, row++, cur, "#ffb08a"), (cur = "      " + tok.replace(/^ → /, "→ "));
        else cur += tok;
      }
      p.text(tx, row, cur, "#ffb08a");
      p.text(tx, row + 3, "emendo does this in place on GPUs:", C.dim);
      p.text(tx, row + 4, "3.3× faster than cuDSS refactoring", C.ink);
      p.text(tx, row + 5, "(B200, sliding-window regression)", C.dim);
      p.text(ox, oy + Math.ceil(n / 4) + 1, "click any column ↑", C.dim);
      p.flush();
    },
  };
}

