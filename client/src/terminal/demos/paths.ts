import { Pane } from "../pane";
import { C, type Demo } from "./types";

// Algebraic path problems as sparse elimination (PATHPACK, Fig. 1 of the paper).
// Gaussian elimination over a semiring factorizes the adjacency matrix A so that
// A* = U* L*: every best path climbs the upper factor's arcs, then descends the
// lower factor's. Eliminating a vertex adds shortcut arcs (fill) between its
// neighbours; each fill arc remembers its route through the pivot.

type Ring = { name: string; what: string; plus: (a: number, b: number) => number; times: (a: number, b: number) => number; zero: number; one: number; better: (a: number, b: number) => boolean };

const TROPICAL: Ring = {
  name: "tropical (min, +)",
  what: "shortest path",
  plus: Math.min,
  times: (a, b) => a + b,
  zero: Infinity,
  one: 0,
  better: (a, b) => a < b,
};
const BOTTLENECK: Ring = {
  name: "bottleneck (max, min)",
  what: "widest path",
  plus: Math.max,
  times: Math.min,
  zero: -Infinity,
  one: Infinity,
  better: (a, b) => a > b,
};

// a small road map: 12 junctions, 19 roads (x, y in [0, 1])
const XY: [number, number][] = [
  [0.03, 0.5], [0.2, 0.12], [0.18, 0.88], [0.36, 0.48], [0.47, 0.08], [0.47, 0.8],
  [0.63, 0.38], [0.7, 0.92], [0.8, 0.1], [0.84, 0.6], [0.98, 0.3], [0.98, 0.9],
];
const EDGES: [number, number][] = [
  [0, 1], [0, 2], [0, 3], [1, 3], [1, 4], [2, 5], [3, 5], [3, 6], [4, 6], [4, 8],
  [5, 7], [5, 6], [6, 9], [6, 8], [7, 9], [7, 11], [8, 10], [9, 10], [9, 11],
];
const N = XY.length;

const GOLD = "#e9c47a", BLUE = C.blue, GREEN = C.green;

export function pathsDemo(): Demo {
  let ring = TROPICAL;
  let ordering: "minimum degree" | "natural" = "minimum degree";
  let weights = EDGES.map(() => 1 + ((Math.random() * 9) | 0));
  // factor state, in elimination positions 0..N-1
  let perm: number[] = [], pos: number[] = [];
  let B: number[][] = [], via: number[][] = [], isFill: boolean[][] = [], fillAt: number[][] = [];
  let step = 0, clock = 0, fillCount = 0;
  let src = -1, dst = -1, auto = true, queryClock = 0;
  let route: number[] = [], factorArcs: [number, number, "U" | "L"][] = [], answer = NaN, check = NaN;
  let geom = { gx: 0, gy: 0, gw: 1, gh: 1 };

  const orderOf = (): number[] => {
    if (ordering === "natural") return [...Array(N).keys()];
    // greedy minimum degree on the elimination graph
    const adj = Array.from({ length: N }, () => new Set<number>());
    for (const [a, b] of EDGES) adj[a].add(b), adj[b].add(a);
    const left = new Set([...Array(N).keys()]), out: number[] = [];
    while (left.size) {
      let best = -1;
      for (const v of left) if (best < 0 || adj[v].size < adj[best].size || (adj[v].size === adj[best].size && v < best)) best = v;
      const nb = [...adj[best]];
      for (const a of nb) for (const b of nb) if (a !== b) adj[a].add(b);
      for (const a of nb) adj[a].delete(best);
      left.delete(best);
      out.push(best);
    }
    return out;
  };

  const reset = () => {
    perm = orderOf();
    pos = new Array(N);
    perm.forEach((v, i) => (pos[v] = i));
    B = Array.from({ length: N }, () => new Array(N).fill(ring.zero));
    via = Array.from({ length: N }, () => new Array(N).fill(-1));
    isFill = Array.from({ length: N }, () => new Array(N).fill(false));
    fillAt = Array.from({ length: N }, () => new Array(N).fill(-1));
    EDGES.forEach(([a, b], k) => {
      B[pos[a]][pos[b]] = B[pos[b]][pos[a]] = weights[k];
    });
    step = 0;
    clock = 0;
    fillCount = 0;
    route = [];
    factorArcs = [];
    answer = NaN;
  };

  /** eliminate pivot p (Algorithm 1, DenseGETRF): σ = A*pp = 1 here, then A_ik ← A_ik + A_ip A_pk */
  const eliminate = (p: number) => {
    for (let i = p + 1; i < N; i++) {
      if (B[i][p] === ring.zero) continue;
      for (let k = p + 1; k < N; k++) {
        if (i === k || B[p][k] === ring.zero) continue;
        const cand = ring.times(B[i][p], B[p][k]);
        if (ring.better(cand, B[i][k])) {
          if (B[i][k] === ring.zero) (isFill[i][k] = true), (fillAt[i][k] = p), fillCount++;
          B[i][k] = cand;
          via[i][k] = p;
        }
      }
    }
  };

  /** expand a factor arc into graph edges, through the pivots that made it */
  const expand = (i: number, k: number, out: number[]) => {
    const r = via[i][k];
    if (r < 0) out.push(perm[k]);
    else expand(i, r, out), expand(r, k, out);
  };

  /** row a of A* = e_a U* L*: climb U (arcs to later positions), then descend L */
  const query = (s: number, t: number) => {
    const a = pos[s], b = pos[t];
    const y = new Array(N).fill(ring.zero), yp = new Array(N).fill(-1);
    y[a] = ring.one;
    for (let j = a + 1; j < N; j++)
      for (let p = a; p < j; p++) {
        if (y[p] === ring.zero || B[p][j] === ring.zero) continue;
        const c = ring.times(y[p], B[p][j]);
        if (ring.better(c, y[j])) (y[j] = c), (yp[j] = p);
      }
    const z = y.slice(), zp = new Array(N).fill(-1);
    for (let j = N - 1; j >= 0; j--)
      for (let p = j + 1; p < N; p++) {
        if (z[p] === ring.zero || B[p][j] === ring.zero) continue;
        const c = ring.times(z[p], B[p][j]);
        if (ring.better(c, z[j])) (z[j] = c), (zp[j] = p);
      }
    // walk back: L arcs down to b, then U arcs up from a
    const arcs: [number, number, "U" | "L"][] = [];
    let j = b;
    while (zp[j] >= 0) arcs.unshift([zp[j], j, "L"]), (j = zp[j]);
    while (yp[j] >= 0) arcs.unshift([yp[j], j, "U"]), (j = yp[j]);
    const walk = [s];
    for (const [u, v] of arcs) expand(u, v, walk);
    factorArcs = arcs;
    route = walk;
    answer = z[b];
    // independent check: Bellman–Ford on the original graph
    const d = new Array(N).fill(ring.zero);
    d[s] = ring.one;
    for (let it = 0; it < N; it++)
      EDGES.forEach(([u, v], k) => {
        const w = weights[k];
        if (d[u] !== ring.zero && ring.better(ring.times(d[u], w), d[v])) d[v] = ring.times(d[u], w);
        if (d[v] !== ring.zero && ring.better(ring.times(d[v], w), d[u])) d[u] = ring.times(d[v], w);
      });
    check = d[t];
  };

  const randomQuery = () => {
    src = (Math.random() * N) | 0;
    do dst = (Math.random() * N) | 0;
    while (dst === src);
    query(src, dst);
  };

  reset();
  const done = () => step >= N;

  const fmt = (v: number) => (v === Infinity ? "∞" : v === -Infinity ? "-∞" : String(v));

  const line = (p: Pane, x0: number, y0: number, x1: number, y1: number, col: string, dash = false) => {
    const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0)) | 0;
    for (let k = 0; k <= n; k++) {
      if (dash && (k >> 1) % 2) continue;
      const x = x0 + ((x1 - x0) * k) / Math.max(1, n), y = y0 + ((y1 - y0) * k) / Math.max(1, n);
      // keep the line off the node labels
      if (Math.hypot((x - x0) / 2, (y - y0) / 4) < 2.2 || Math.hypot((x - x1) / 2, (y - y1) / 4) < 2.2) continue;
      p.dot(Math.round(x), Math.round(y), col);
    }
  };

  return {
    rows: 32,
    fontSize: 12,
    keys: "click two junctions: best path · s: semiring · o: ordering · n: new weights · space: refactor · q: quit",
    status() {
      const ph = done() ? `A* = U* L*, ${fillCount} fill` : `eliminating ${step}/${N} · ${fillCount} fill so far`;
      return `paths · ${N} vertices, ${EDGES.length} edges · ${ring.what} · ${ordering} order · ${ph}`;
    },
    summary: () => `${ordering} ordering made ${fillCount} fill arcs; after that, any ${ring.what} is one climb up U and one descent down L.`,
    onKey(k) {
      if (k === "s") ring = ring === TROPICAL ? BOTTLENECK : TROPICAL;
      else if (k === "o") ordering = ordering === "natural" ? "minimum degree" : "natural";
      else if (k === "n") weights = EDGES.map(() => 1 + ((Math.random() * 9) | 0));
      else if (k !== " " && k !== "r") return false;
      const keep = [src, dst];
      reset();
      [src, dst] = keep;
      return true;
    },
    onDown(x, y) {
      const { gx, gy, gw, gh } = geom;
      let best = -1, bd = 3;
      for (let v = 0; v < N; v++) {
        const d = Math.hypot((x - (gx + XY[v][0] * gw)) / 2, y - (gy + XY[v][1] * gh));
        if (d < bd) (bd = d), (best = v);
      }
      if (best < 0) return;
      auto = false;
      if (src < 0 || dst >= 0) (src = best), (dst = -1), (route = []), (factorArcs = []), (answer = NaN);
      else if (best !== src) {
        dst = best;
        if (!done()) while (step < N) eliminate(step++);
        query(src, dst);
      }
    },
    side() {
      const out: [string, string?][] = [
        ["PATHPACK · algebraic path problems", C.acc],
        ["all-pairs paths are the star A*"],
        ["of the adjacency matrix. Eliminate"],
        ["vertices like Gaussian elimination:"],
        ["A* = U* L*."],
        [""],
        [`semiring  ${ring.name}`, C.ink],
        [`          → ${ring.what}  (s)`],
        [`ordering  ${ordering}  (o)`, C.ink],
        [`fill      ${fillCount} new arcs`, C.acc],
        [""],
      ];
      if (!done()) {
        const v = perm[Math.min(step, N - 1)];
        out.push([`eliminating vertex ${v + 1}`, C.acc], ["its neighbours get shortcut arcs"], ["a_ik ← a_ik ⊕ a_ip ⊗ a_pk"]);
      } else if (src >= 0 && dst >= 0 && route.length) {
        const ok = answer === check;
        out.push(
          [`${ring.what} ${src + 1} → ${dst + 1}`, C.ink],
          [`  value   ${fmt(answer)}   ${ok ? "✓ matches Bellman–Ford" : "✗ mismatch"}`, ok ? GREEN : C.acc],
          ["  climb U, then descend L:"],
          ["  " + factorArcs.map(([u, v, s]) => `${s}:${perm[u] + 1}→${perm[v] + 1}`).join("  ").slice(0, 34) || "  (adjacent)", C.ink],
          [`  route   ${route.map(v => v + 1).join("-")}`.slice(0, 38), GREEN]
        );
      } else if (src >= 0) out.push([`from ${src + 1}: now click a target`, GREEN]);
      else out.push(["click two junctions", GREEN]);
      out.push(
        [""],
        ["matrix (elimination order)"],
        ["  U: upper factor, arcs up", GOLD],
        ["  L: lower factor, arcs down", BLUE],
        ["  fill: new arcs (dashed)", C.acc],
        [""],
        ["paper: 3.1× over ROME on a B200,"],
        ["95× over Fast-APSP on 8 GPUs."],
        ["this graph: 12 vertices, in JS."],
        ["weights are illustrative."]
      );
      return out;
    },
    frame(p, dt) {
      clock += dt;
      if (!done() && clock > 0.75) {
        clock = 0;
        eliminate(step++);
        if (done() && auto) randomQuery();
      }
      if (done() && auto) {
        queryClock += dt;
        if (queryClock > 3) (queryClock = 0), randomQuery();
      }
      if (done() && src >= 0 && dst >= 0 && !route.length) query(src, dst);

      p.clear();
      const sideCols = Math.ceil(270 / p.cw);
      const usable = p.cols - sideCols - 2;
      const cell = 4;
      const mw = N * cell + 4;
      const gw = Math.max(24, Math.min(64, usable - mw - 8));
      const gx = 3, gy = 3, gh = p.rows - 8;
      geom = { gx, gy, gw, gh };
      const mx = gx + gw + 8, my = 4;
      const pivot = done() ? -1 : step;
      const eliminated = (v: number) => pos[v] < step;
      const onRoute = new Set<string>();
      for (let k = 0; k + 1 < route.length; k++) onRoute.add(Math.min(route[k], route[k + 1]) + "," + Math.max(route[k], route[k + 1]));

      p.text(gx, 1, "graph G(A)", C.dim);
      p.text(mx, 1, "matrix A → U, L", C.dim);
      const at = (v: number): [number, number] => [(gx + XY[v][0] * gw) * 2 + 1, (gy + XY[v][1] * gh) * 4 + 2];
      // fill arcs: dashed shortcuts, labelled with their value
      for (let i = 0; i < N; i++)
        for (let k = i + 1; k < N; k++) {
          if (!isFill[i][k] && !isFill[k][i]) continue;
          const [a, b] = [perm[i], perm[k]];
          const [x0, y0] = at(a), [x1, y1] = at(b);
          const hot = route.length > 0 && factorArcs.some(([u, v]) => (u === i && v === k) || (u === k && v === i));
          line(p, x0, y0, x1, y1, hot ? GREEN : "rgba(255,107,44,0.75)", true);
        }
      EDGES.forEach(([a, b], k) => {
        const [x0, y0] = at(a), [x1, y1] = at(b);
        const hot = onRoute.has(Math.min(a, b) + "," + Math.max(a, b));
        line(p, x0, y0, x1, y1, hot ? GREEN : "#6d675e");
        const lx = Math.round((x0 + x1) / 4), ly = Math.round((y0 + y1) / 8);
        p.text(lx, ly, String(weights[k]), hot ? GREEN : C.dim);
      });
      for (let v = 0; v < N; v++) {
        const [x, y] = at(v);
        const label = `(${v + 1})`;
        const col =
          v === src || v === dst ? GREEN : pos[v] === pivot ? C.acc : eliminated(v) && !done() ? "#5a5650" : route.includes(v) ? GREEN : C.ink;
        p.text(Math.round(x / 2 - label.length / 2), Math.round((y - 2) / 4), label, col);
      }

      // the matrix in elimination order: row/column labels are vertex numbers
      for (let i = 0; i < N; i++) {
        const lab = String(perm[i] + 1).padStart(2);
        p.text(mx - 3, my + 1 + i, lab, i === pivot ? C.acc : C.dim);
        p.text(mx + i * cell + 1, my, lab, i === pivot ? C.acc : C.dim);
      }
      const usedArc = new Set(factorArcs.map(([u, v]) => u + "," + v));
      for (let i = 0; i < N; i++)
        for (let k = 0; k < N; k++) {
          const x = mx + k * cell, y = my + 1 + i;
          if (i === k) {
            p.text(x, y, "  ╲", "#3a3833");
            continue;
          }
          const v = B[i][k];
          if (v === ring.zero) {
            p.text(x, y, "  ·", "#3a3833");
            continue;
          }
          const factored = Math.min(i, k) < step;
          let col = isFill[i][k] ? C.acc : C.ink;
          if (factored && !isFill[i][k]) col = i < k ? GOLD : BLUE;
          if (!factored && (i === pivot || k === pivot)) col = C.accSoft;
          const s = fmt(v).padStart(3);
          p.text(x, y, s, usedArc.has(i + "," + k) ? GREEN : col);
          if (usedArc.has(i + "," + k)) p.text(x + 3, y, "◂", GREEN);
        }
      // pivot cross-hair
      if (pivot >= 0) {
        p.text(mx + pivot * cell, my + N + 1, "  ↑", C.acc);
        p.text(mx + N * cell, my + 1 + pivot, " ← pivot", C.acc);
      }
      const ly = my + N + 3;
      if (done()) {
        p.text(mx, ly, "A* = U* L*", C.ink);
        p.text(mx, ly + 1, "upper triangle: U, arcs up", GOLD);
        p.text(mx, ly + 2, "lower triangle: L, arcs down", BLUE);
        p.text(mx, ly + 3, "orange: fill, made by a pivot", C.acc);
      } else {
        p.text(mx, ly, `pivot ${perm[pivot] + 1}: for its neighbours i, k`, C.ink);
        p.text(mx, ly + 1, "a_ik ← a_ik ⊕ a_ip ⊗ a_pk", C.accSoft);
      }
      p.text(gx, p.rows - 2, done() ? "click two junctions →" : "eliminating… (space: restart)", GREEN);
      p.flush();
    },
  };
}
