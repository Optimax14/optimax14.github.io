import { Pane, rgb, rotX, rotY, rotZ, sub, cross, norm, dot3, type Vec3, type RGB } from "../pane";
import { Scene } from "../render3d";
import { C, PALETTE, type Demo } from "./types";

// Nested dissection of a tube mesh around a trefoil knot, drawn in shaded ASCII.
// The dissection is real: recursive coordinate bisection with vertex separators
// on the mesh graph (each vertex is joined to its four grid neighbours).

const U = 420,
  V = 14,
  NV = U * V;

function buildMesh() {
  const curve = (t: number): Vec3 => [
    Math.sin(t) + 2 * Math.sin(2 * t),
    Math.cos(t) - 2 * Math.cos(2 * t),
    -Math.sin(3 * t),
  ];
  const pts: Vec3[] = new Array(NV);
  let n0: Vec3 = [0, 0, 1];
  for (let u = 0; u < U; u++) {
    const t = (u / U) * Math.PI * 2;
    const p = curve(t),
      q = curve(t + 1e-3);
    const T = norm(sub(q, p));
    // parallel transport of the normal keeps the tube from twisting
    let N = sub(n0, T.map(x => x * dot3(n0, T)) as Vec3);
    N = norm(N);
    n0 = N;
    const B = cross(T, N);
    for (let v = 0; v < V; v++) {
      const a = (v / V) * Math.PI * 2,
        r = 0.62;
      pts[u * V + v] = [
        p[0] + r * (Math.cos(a) * N[0] + Math.sin(a) * B[0]),
        p[1] + r * (Math.cos(a) * N[1] + Math.sin(a) * B[1]),
        p[2] + r * (Math.cos(a) * N[2] + Math.sin(a) * B[2]),
      ];
    }
  }
  return pts;
}

function neighbours(id: number) {
  const u = (id / V) | 0,
    v = id % V;
  return [((u + 1) % U) * V + v, ((u + U - 1) % U) * V + v, u * V + ((v + 1) % V), u * V + ((v + V - 1) % V)];
}

function dissect(pts: Vec3[], maxDepth: number) {
  const sepLevel = new Int16Array(NV).fill(-1);
  const dom: Int32Array[] = [new Int32Array(NV).fill(1)];
  for (let L = 1; L <= maxDepth; L++) dom.push(new Int32Array(NV).fill(-1));
  const mark = new Int32Array(NV),
    side = new Int8Array(NV);
  let stamp = 0,
    levels = 0;
  const sepCount: number[] = new Array(maxDepth + 1).fill(0);
  const rec = (ids: number[], depth: number, id: number) => {
    for (const v of ids) dom[depth][v] = id;
    if (ids.length < 160 || depth >= maxDepth) return;
    levels = Math.max(levels, depth + 1);
    const lo = [Infinity, Infinity, Infinity],
      hi = [-Infinity, -Infinity, -Infinity];
    for (const v of ids)
      for (let k = 0; k < 3; k++) {
        lo[k] = Math.min(lo[k], pts[v][k]);
        hi[k] = Math.max(hi[k], pts[v][k]);
      }
    const ax = [0, 1, 2].reduce((b, k) => (hi[k] - lo[k] > hi[b] - lo[b] ? k : b), 0);
    const vals = ids.map(v => pts[v][ax]).sort((a, b) => a - b);
    const m = vals[vals.length >> 1];
    stamp++;
    for (const v of ids) {
      mark[v] = stamp;
      side[v] = pts[v][ax] < m ? 0 : 1;
    }
    const A: number[] = [],
      B: number[] = [];
    for (const v of ids) {
      if (side[v] === 1) B.push(v);
      else if (neighbours(v).some(w => mark[w] === stamp && side[w] === 1)) {
        sepLevel[v] = depth;
        sepCount[depth]++;
      } else A.push(v);
    }
    rec(A, depth + 1, id * 2);
    rec(B, depth + 1, id * 2 + 1);
  };
  rec([...Array(NV).keys()], 0, 1);
  for (let L = 1; L <= maxDepth; L++) for (let v = 0; v < NV; v++) if (dom[L][v] < 0) dom[L][v] = dom[L - 1][v];
  return { sepLevel, dom, levels, sepCount };
}

const GRAY: RGB = [118, 112, 104];
const ACC: RGB = [255, 107, 44];

export function knotDemo(): Demo {
  const pts = buildMesh();
  const { sepLevel, dom, levels, sepCount } = dissect(pts, 5);
  let yaw = 0,
    pitch = 0,
    roll = 0,
    time = 0,
    zoom = 1,
    level = 0,
    hold = 0,
    spin = true,
    auto = true,
    dragging = false;
  const scene = new Scene();
  scene.cam.yaw = 0;
  scene.cam.pitch = 0;
  scene.cam.dist = 11;
  scene.cam.focal = 2.1;
  scene.cam.target = [0, 2, 0];
  scene.light = norm([-0.4, 0.6, -0.7]);
  scene.ambient = 0.3;
  PALETTE.forEach(c => scene.look(c));
  const SEP_NEW = scene.look(ACC, 0.7);
  const SEP_OLD = scene.look(GRAY);
  const sepPct = (L: number) => (100 * sepCount.slice(0, L).reduce((a, b) => a + b, 0)) / NV;

  return {
    rows: 40,
    fontSize: 10,
    keys: "drag: rotate · ←/→: level · space: spin · r: replay · q: quit",
    status() {
      return `nd knot · ${NV.toLocaleString()} vertices · level ${level}/${levels} · separators ${sepPct(level).toFixed(1)}% of vertices`;
    },
    onKey(k) {
      if (k === "ArrowRight") (level = Math.min(levels, level + 1)), (auto = false);
      else if (k === "ArrowLeft") (level = Math.max(0, level - 1)), (auto = false);
      else if (k === " ") spin = !spin;
      else if (k === "r") (level = 0), (hold = 0), (auto = true);
      else return false;
      return true;
    },
    onDown() {
      dragging = true;
    },
    onUp() {
      dragging = false;
    },
    onDrag(dx, dy) {
      yaw += dx * 0.012;
      pitch = Math.max(-1.4, Math.min(1.4, pitch + dy * 0.012));
    },
    onWheel(dy) {
      zoom = Math.max(0.6, Math.min(1.8, zoom * (dy > 0 ? 0.93 : 1.07)));
    },
    summary() {
      return `${levels} levels; ${sepPct(levels).toFixed(1)}% of the vertices ended up in separators. Every leaf factors on its own; separators are eliminated last.`;
    },
    frame(p: Pane, dt: number) {
      if (spin && !dragging) (roll += dt * 0.22), (time += dt);
      if (auto) {
        hold += dt;
        if (hold > 1.05 && level < levels) (level++, (hold = 0));
      }
      p.clear();
      const tree = 40;
      const W = p.cols - tree - 4;
      scene.cam.zoom = zoom;
      scene.begin(p, 0, W + 2, p.rows);
      const wp: Vec3[] = new Array(NV);
      const sp: Vec3[] = new Array(NV);
      for (let i = 0; i < NV; i++) {
        const r = rotX(rotY(rotZ(pts[i], roll), yaw + 0.25 * Math.sin(time * 0.7)), pitch - 0.12 + 0.12 * Math.sin(time * 0.5));
        wp[i] = [r[0], r[1] + 2, -r[2]];
        sp[i] = scene.cam.project(wp[i]);
      }
      for (let u = 0; u < U; u++)
        for (let v = 0; v < V; v++) {
          const a = u * V + v,
            b = ((u + 1) % U) * V + v,
            c = ((u + 1) % U) * V + ((v + 1) % V),
            d = u * V + ((v + 1) % V);
          const s = sepLevel[a];
          const tag = s >= 0 && s < level ? (s === level - 1 ? SEP_NEW : SEP_OLD) : dom[level][a] % PALETTE.length;
          scene.face([wp[a], wp[b], wp[c], wp[d]], [sp[a], sp[b], sp[c], sp[d]], tag);
        }
      scene.resolve(p, { fog: [scene.cam.dist - 1.5, scene.cam.dist + 4], x1: W + 2 });
      // partition tree, drawn the way a level-by-level ordering grows
      const tx = p.cols - tree - 1;
      p.text(tx, 2, "nested dissection · partition tree", C.acc);
      for (let L = 0; L <= levels; L++) {
        const y = 4 + L * 3;
        const parts = 1 << L;
        const w = tree / parts;
        for (let k = 0; k < parts; k++) {
          const x0 = Math.round(tx + k * w),
            x1 = Math.max(x0 + 1, Math.round(tx + (k + 1) * w) - 1);
          const c = L > level ? "#242328" : rgb(PALETTE[(parts + k) % PALETTE.length], L === level ? 1 : 0.45);
          for (let x = x0; x < x1; x++) p.put(x, y, "■", c);
          if (L < level) {
            const mid = Math.round((x0 + x1) / 2);
            p.put(mid, y + 1, "┴", C.faint);
          }
        }
      }
      const y0 = 5 + (levels + 1) * 3;
      p.text(tx, y0, `level       ${level}/${levels}`, C.ink);
      p.text(tx, y0 + 1, `blocks      ${1 << level}`, C.ink);
      p.text(tx, y0 + 2, `separators  ${sepPct(level).toFixed(1)}%`, C.acc);
      p.text(tx, y0 + 4, "each color factors on its own;", C.dim);
      p.text(tx, y0 + 5, "orange cuts are eliminated last", C.dim);
      p.text(1, 0, "trefoil knot · tube mesh · " + NV.toLocaleString() + " vertices", C.dim);
      p.flush();
    },
  };
}
