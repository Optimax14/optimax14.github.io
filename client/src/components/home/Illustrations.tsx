import { useMemo } from "react";
import { eliminate } from "@/lib/plates/elimination";

// Computed illustrations for project tiles. Every picture here is drawn from
// a real computation (an elimination, a shortest-path tree), not decoration,
// except the formation, which is labelled as an illustration.

function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}

/** Cholesky factor of a grid Laplacian (nested dissection). A rank-one update
 *  starting at one column touches exactly the columns on its elimination-tree
 *  path; those are lit. */
export function CholeskyUpdateArt() {
  const { n, cells, path } = useMemo(() => {
    const e = eliminate(9, "nested-dissection");
    const n = e.n;
    const nz: boolean[][] = Array.from({ length: n }, () => Array(n).fill(false));
    const add = (a: number, b: number) => {
      const i = Math.max(e.pos[a], e.pos[b]),
        j = Math.min(e.pos[a], e.pos[b]);
      nz[i][j] = true;
    };
    e.edges.forEach(([a, b]) => add(a, b));
    e.fill.forEach(f => add(f.a, f.b));
    const parent = Array.from({ length: n }, (_, j) => {
      for (let i = j + 1; i < n; i++) if (nz[i][j]) return i;
      return -1;
    });
    const path = new Set<number>();
    for (let j = 2; j >= 0; j = parent[j]) path.add(j);
    const cells: [number, number][] = [];
    for (let i = 0; i < n; i++) {
      cells.push([i, i]);
      for (let j = 0; j < i; j++) if (nz[i][j]) cells.push([i, j]);
    }
    return { n, cells, path };
  }, []);
  const pad = 8;
  return (
    <svg viewBox={`${-pad} ${-pad} ${n + 2 * pad} ${n + 2 * pad}`} className="art art-chol" role="img" aria-label="Sparsity pattern of a Cholesky factor; the columns a rank-one update modifies are lit">
      {[...path].map(j => (
        <rect key={"c" + j} x={j - 0.15} y={j} width={1.3} height={n - j} className="art-band" />
      ))}
      {cells.map(([i, j]) => (
        <rect key={i + "," + j} x={j} y={i} width={0.94} height={0.94} className={path.has(j) ? "art-hot" : "art-cell"} />
      ))}
    </svg>
  );
}

/** Fill of a 12×12 grid Laplacian: row-by-row order (left) vs minimum degree (right).
 *  White = the matrix, color = fill created by factorization. */
export function FillCompareArt() {
  const panels = useMemo(
    () =>
      (["natural", "minimum-degree"] as const).map(o => {
        const e = eliminate(12, o);
        const orig: [number, number][] = [];
        const fill: [number, number][] = [];
        e.edges.forEach(([a, b]) => orig.push([e.pos[a], e.pos[b]]));
        e.fill.forEach(f => fill.push([e.pos[f.a], e.pos[f.b]]));
        return { n: e.n, orig, fill, total: e.totalFill };
      }),
    []
  );
  const n = panels[0].n;
  const W = n * 2 + 40;
  return (
    <svg viewBox={`-14 -26 ${W + 14} ${n + 40}`} className="art" role="img" aria-label={`Fill in a 12 by 12 grid factorization: ${panels[0].total} entries in row order, ${panels[1].total} with minimum degree`}>
      {panels.map((p, k) => (
        <g key={k} transform={`translate(${k * (n + 26)},0)`}>
          <text x={0} y={-9} className="art-label">
            {k ? "minimum degree" : "row by row"} · {p.total}
          </text>
          <rect x={-1} y={-1} width={n + 2} height={n + 2} className="art-frame" />
          {Array.from({ length: n }, (_, i) => (
            <rect key={"d" + i} x={i} y={i} width={1} height={1} className="art-cell" />
          ))}
          {p.fill.map(([a, b], i) => (
            <g key={"f" + i} className={k ? "art-hot" : "art-warm"}>
              <rect x={a} y={b} width={1} height={1} />
              <rect x={b} y={a} width={1} height={1} />
            </g>
          ))}
          {p.orig.map(([a, b], i) => (
            <g key={"o" + i} className="art-cell">
              <rect x={a} y={b} width={1} height={1} />
              <rect x={b} y={a} width={1} height={1} />
            </g>
          ))}
        </g>
      ))}
    </svg>
  );
}

/** Shortest-path tree (Dijkstra) on a random geometric graph. */
export function PathTreeArt() {
  const { pts, edges, tree, dist, max } = useMemo(() => {
    const r = rng(11);
    const N = 90;
    const pts = Array.from({ length: N }, () => [14 + r() * 292, 12 + r() * 176]);
    const edges: [number, number, number][] = [];
    for (let i = 0; i < N; i++)
      for (let j = i + 1; j < N; j++) {
        const d = Math.hypot(pts[i][0] - pts[j][0], pts[i][1] - pts[j][1]);
        if (d < 46) edges.push([i, j, d]);
      }
    const adj: [number, number][][] = Array.from({ length: N }, () => []);
    edges.forEach(([a, b, d]) => (adj[a].push([b, d]), adj[b].push([a, d])));
    const src = pts.reduce((best, p, i) => (Math.hypot(p[0] - 160, p[1] - 100) < Math.hypot(pts[best][0] - 160, pts[best][1] - 100) ? i : best), 0);
    const dist = Array(N).fill(Infinity),
      prev = Array(N).fill(-1),
      done = Array(N).fill(false);
    dist[src] = 0;
    for (let it = 0; it < N; it++) {
      let u = -1;
      for (let v = 0; v < N; v++) if (!done[v] && (u < 0 || dist[v] < dist[u])) u = v;
      if (u < 0 || dist[u] === Infinity) break;
      done[u] = true;
      for (const [v, w] of adj[u]) if (dist[u] + w < dist[v]) (dist[v] = dist[u] + w), (prev[v] = u);
    }
    const tree = prev.map((p, v) => [p, v]).filter(([p]) => p >= 0);
    const max = Math.max(...dist.filter(d => d < Infinity));
    return { pts, edges, tree, dist, max, src };
  }, []);
  return (
    <svg viewBox="0 0 320 200" className="art" role="img" aria-label="A shortest-path tree on a random geometric graph">
      {edges.map(([a, b], i) => (
        <line key={i} x1={pts[a][0]} y1={pts[a][1]} x2={pts[b][0]} y2={pts[b][1]} className="art-edge" />
      ))}
      {tree.map(([a, b], i) => (
        <line key={"t" + i} x1={pts[a][0]} y1={pts[a][1]} x2={pts[b][0]} y2={pts[b][1]} className="art-tree" style={{ opacity: 1 - (dist[b] / max) * 0.55 }} />
      ))}
      {pts.map((p, i) => (
        <circle key={i} cx={p[0]} cy={p[1]} r={dist[i] === 0 ? 4.5 : 2} className={dist[i] === 0 ? "art-src" : "art-node"} style={dist[i] ? { opacity: dist[i] === Infinity ? 0.3 : 1 - (dist[i] / max) * 0.6 } : undefined} />
      ))}
    </svg>
  );
}

/** 1,024 vehicles in a designed formation, colored by team. Illustration only. */
export function FormationArt() {
  const dots = useMemo(() => {
    const r = rng(7);
    const out: { x: number; y: number; t: number }[] = [];
    for (let i = 0; i < 1024; i++) {
      const t = i % 8;
      const ring = 1 + Math.floor(i / 128);
      const a = ((i % 128) / 128) * Math.PI * 2 + ring * 0.21;
      const rad = 10 + ring * 11 + (r() - 0.5) * 2.2;
      out.push({ x: 160 + Math.cos(a) * rad * 1.55, y: 100 + Math.sin(a) * rad * 0.8, t });
    }
    return out;
  }, []);
  return (
    <svg viewBox="0 0 320 200" className="art art-formation" role="img" aria-label="Illustration of 1,024 vehicles in a ring formation, colored by team">
      {dots.map((d, i) => (
        <circle key={i} cx={d.x} cy={d.y} r={1.5} className={"team t" + d.t} />
      ))}
    </svg>
  );
}

/** Nested dissection of a rectangular mesh: blocks colored, separators lit. */
export function NdArt() {
  const W = 48,
    H = 30;
  const cells = useMemo(() => {
    const out: { x: number; y: number; c: string }[] = [];
    const pal = ["#4f6fd8", "#3a8f8f", "#8a6bd1", "#c98f3c", "#4f9f6a", "#b5577a", "#6c7da3", "#a08b4f"];
    const rec = (x0: number, y0: number, w: number, h: number, depth: number, id: number) => {
      if (depth === 5 || w < 4 || h < 4) {
        for (let y = y0; y < y0 + h; y++) for (let x = x0; x < x0 + w; x++) out.push({ x, y, c: pal[id % pal.length] });
        return;
      }
      const sepC = depth === 0 ? "#ff8a3d" : depth === 1 ? "#ffb27d" : "#f2e9dc";
      if (w >= h) {
        const m = x0 + (w >> 1);
        for (let y = y0; y < y0 + h; y++) out.push({ x: m, y, c: sepC });
        rec(x0, y0, m - x0, h, depth + 1, id * 2);
        rec(m + 1, y0, x0 + w - m - 1, h, depth + 1, id * 2 + 1);
      } else {
        const m = y0 + (h >> 1);
        for (let x = x0; x < x0 + w; x++) out.push({ x, y: m, c: sepC });
        rec(x0, y0, w, m - y0, depth + 1, id * 2);
        rec(x0, m + 1, w, y0 + h - m - 1, depth + 1, id * 2 + 1);
      }
    };
    rec(0, 0, W, H, 0, 1);
    return out;
  }, []);
  return (
    <svg viewBox={`-2 -2 ${W + 4} ${H + 4}`} className="art" role="img" aria-label="Nested dissection of a mesh: blocks separated by cuts, the cuts numbered last">
      {cells.map((c, i) => (
        <circle key={i} cx={c.x + 0.5} cy={c.y + 0.5} r={0.36} fill={c.c} />
      ))}
    </svg>
  );
}

/** Layered control on a cellular sheaf: agents on a communication graph, each with a
 *  stalk (its local frame), pulled from scattered starts onto a hexagonal formation
 *  around a target. Dashed: unconstrained path; solid: the constrained one it flies. */
export function SheafArt() {
  const g = useMemo(() => {
    const r = rng(11);
    const cx = 214, cy = 100;
    const slots = [...Array(6)].map((_, i) => {
      const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
      return { a, end: { x: cx + Math.cos(a) * 58, y: cy + Math.sin(a) * 42 } };
    });
    // starts top-to-bottom go to slots top-to-bottom, so paths don't tangle
    const order = [...slots].sort((p, q) => p.end.y - q.end.y || p.end.x - q.end.x);
    const agents = order.map((sl, i) => {
      const start = { x: 26 + r() * 40, y: 28 + (i / 5) * 144 + (r() - 0.5) * 10 };
      const mid = { x: (start.x + sl.end.x) / 2, y: (start.y + sl.end.y) / 2 };
      return { start, end: sl.end, mid, a: sl.a };
    });
    const edges: [number, number][] = [];
    const idx = (sl: (typeof slots)[number]) => order.indexOf(sl);
    for (let i = 0; i < 6; i++) edges.push([idx(slots[i]), idx(slots[(i + 1) % 6])]);
    edges.push([idx(slots[0]), idx(slots[3])]);
    return { agents, edges, cx, cy };
  }, []);
  const { agents, edges, cx, cy } = g;
  const q = (p: { x: number; y: number }, m: { x: number; y: number }, e: { x: number; y: number }) =>
    `M${p.x},${p.y} Q${m.x},${m.y} ${e.x},${e.y}`;
  return (
    <svg viewBox="0 0 320 200" className="art art-sheaf" role="img" aria-label="Illustration: six agents with local frames move from scattered starts to a hexagonal formation, coordinated over a communication graph">
      {/* obstacle the constrained paths bend around */}
      <rect x="104" y="84" width="20" height="32" rx="3" className="sh-obst" />
      {agents.map((ag, i) => (
        <g key={i}>
          <path d={q(ag.start, { x: (ag.start.x + ag.end.x) / 2, y: (ag.start.y + ag.end.y) / 2 }, ag.end)} className="sh-free" />
          <path d={q(ag.start, { x: ag.mid.x, y: ag.mid.y < cy ? ag.mid.y - 26 : ag.mid.y + 26 }, ag.end)} className={"sh-path t" + i} />
          <circle cx={ag.start.x} cy={ag.start.y} r={2.4} className="sh-start" />
        </g>
      ))}
      {edges.map(([a, b], i) => (
        <line key={i} x1={agents[a].end.x} y1={agents[a].end.y} x2={agents[b].end.x} y2={agents[b].end.y} className="sh-edge" />
      ))}
      {agents.map((ag, i) => {
        const { x, y } = ag.end;
        const ux = Math.cos(ag.a) * 9, uy = Math.sin(ag.a) * 9;
        return (
          <g key={"n" + i}>
            {/* the stalk: a small local frame at each agent */}
            <line x1={x} y1={y} x2={x + ux} y2={y + uy} className="sh-stalk" />
            <line x1={x} y1={y} x2={x - uy * 0.7} y2={y + ux * 0.7} className="sh-stalk" />
            <circle cx={x} cy={y} r={4.6} className={"sh-node t" + i} />
          </g>
        );
      })}
      <circle cx={cx} cy={cy} r={3.2} className="sh-target" />
      <circle cx={cx} cy={cy} r={9} className="sh-target-ring" />
      <text x={cx + 13} y={cy + 4} className="sh-label">p</text>
    </svg>
  );
}
