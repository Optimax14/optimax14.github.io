// Fig. 2: symbolic Gaussian elimination on a k×k grid graph.
// Everything here is exact: eliminating a vertex connects all of its remaining
// neighbours (the "fill"); the count of new edges is the fill of the Cholesky factor.

export type Ordering = "natural" | "random" | "minimum-degree" | "nested-dissection";

export type Elimination = {
  k: number;
  n: number;
  order: number[]; // order[p] = vertex eliminated at step p
  pos: number[]; // pos[v] = step at which v is eliminated
  edges: [number, number][]; // original edges
  fill: { a: number; b: number; step: number }[]; // fill edge (a,b) created at step
  totalFill: number;
};

export function gridEdges(k: number): [number, number][] {
  const e: [number, number][] = [];
  for (let i = 0; i < k; i++)
    for (let j = 0; j < k; j++) {
      const v = i * k + j;
      if (j + 1 < k) e.push([v, v + 1]);
      if (i + 1 < k) e.push([v, v + k]);
    }
  return e;
}

function adjacency(n: number, edges: [number, number][]) {
  const adj = Array.from({ length: n }, () => new Set<number>());
  for (const [a, b] of edges) adj[a].add(b), adj[b].add(a);
  return adj;
}

function minimumDegree(n: number, edges: [number, number][]) {
  const g = adjacency(n, edges);
  const alive = new Set<number>(g.keys());
  const order: number[] = [];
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

function nestedDissection(k: number) {
  const order: number[] = [];
  const rec = (i0: number, i1: number, j0: number, j1: number) => {
    const h = i1 - i0,
      w = j1 - j0;
    if (h <= 0 || w <= 0) return;
    if (h * w <= 3) {
      for (let i = i0; i < i1; i++) for (let j = j0; j < j1; j++) order.push(i * k + j);
      return;
    }
    if (w >= h) {
      const m = j0 + Math.floor(w / 2);
      rec(i0, i1, j0, m);
      rec(i0, i1, m + 1, j1);
      for (let i = i0; i < i1; i++) order.push(i * k + m);
    } else {
      const m = i0 + Math.floor(h / 2);
      rec(i0, m, j0, j1);
      rec(m + 1, i1, j0, j1);
      for (let j = j0; j < j1; j++) order.push(m * k + j);
    }
  };
  rec(0, k, 0, k);
  return order;
}

function seededShuffle(n: number, seed = 11) {
  const a = [...Array(n).keys()];
  let s = seed;
  for (let i = n - 1; i > 0; i--) {
    s = (s * 16807) % 2147483647;
    const j = s % (i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

export function eliminate(k: number, ordering: Ordering): Elimination {
  const n = k * k;
  const edges = gridEdges(k);
  const order =
    ordering === "natural"
      ? [...Array(n).keys()]
      : ordering === "random"
        ? seededShuffle(n)
        : ordering === "minimum-degree"
          ? minimumDegree(n, edges)
          : nestedDissection(k);
  const pos = new Array(n);
  order.forEach((v, p) => (pos[v] = p));
  const g = adjacency(n, edges);
  const fill: Elimination["fill"] = [];
  for (let p = 0; p < n; p++) {
    const v = order[p];
    const later = [...g[v]].filter(u => pos[u] > p);
    for (let x = 0; x < later.length; x++)
      for (let y = x + 1; y < later.length; y++) {
        const a = later[x],
          b = later[y];
        if (!g[a].has(b)) {
          g[a].add(b);
          g[b].add(a);
          fill.push({ a, b, step: p });
        }
      }
  }
  return { k, n, order, pos, edges, fill, totalFill: fill.length };
}
