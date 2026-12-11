import { rgb } from "../pane";
import { C, type Demo } from "./types";

// IntelX-style exploration (Dosi, Kadosh, Xiang). A 2D laser scan (220° field of
// view, a 360° turn at spawn) fills an occupancy grid. Around the robot, a local
// coverage-gain map says how much new area each reachable cell would reveal; IntelX
// predicts it with a U-Net, here it is the label that network is trained on,
// computed from the true floor plan. The high-gain region splits into components
// (the branches at a junction); the robot commits to the component with the LEAST
// total gain first, so small side branches are finished before it leaves them.
// When no component has gain left, it falls back to the nearest frontier centroid.

const W = 60, H = 32;
const UNKNOWN = 0, FREE = 1, WALL = 2;
const RANGE = 9, FOV = (220 * Math.PI) / 180, RAYS = 110;
const LOCAL = 9, GAIN_R = 6;

function makePlan(): Uint8Array {
  const g = new Uint8Array(W * H).fill(1);
  for (let x = 0; x < W; x++) (g[x] = 0), (g[(H - 1) * W + x] = 0);
  for (let y = 0; y < H; y++) (g[y * W] = 0), (g[y * W + W - 1] = 0);
  const split = (x0: number, y0: number, x1: number, y1: number, depth: number) => {
    const w = x1 - x0, h = y1 - y0;
    if (depth > 4 || (w < 14 && h < 10)) return;
    if (w > h * 1.4 || (w >= h && Math.random() < 0.6)) {
      const x = x0 + 5 + Math.floor(Math.random() * (w - 10));
      const door = y0 + 1 + Math.floor(Math.random() * (h - 4));
      for (let y = y0; y <= y1; y++) if (y < door || y > door + 2) g[y * W + x] = 0;
      split(x0, y0, x, y1, depth + 1);
      split(x, y0, x1, y1, depth + 1);
    } else {
      const y = y0 + 4 + Math.floor(Math.random() * (h - 8));
      const door = x0 + 1 + Math.floor(Math.random() * (w - 4));
      for (let x = x0; x <= x1; x++) if (x < door || x > door + 2) g[y * W + x] = 0;
      split(x0, y0, x1, y, depth + 1);
      split(x0, y, x1, y1, depth + 1);
    }
  };
  split(0, 0, W - 1, H - 1, 0);
  for (let k = 0; k < 9; k++) {
    const x = 3 + Math.floor(Math.random() * (W - 7)), y = 3 + Math.floor(Math.random() * (H - 7));
    const ok = [0, 1].every(a => [0, 1].every(b => g[(y + b) * W + x + a]));
    if (ok) for (const a of [0, 1]) for (const b of [0, 1]) g[(y + b) * W + x + a] = 0;
  }
  return g;
}

type Comp = { cells: number[]; total: number; goal: number; cx: number; cy: number };

export function exploreDemo(): Demo {
  let plan = makePlan(), map = new Uint8Array(W * H);
  let rx = 0, ry = 0, heading = 0, spin = 0, path: number[] = [], travelled = 0, done = 0, paused = false, showHeat = true;
  let gain = new Float32Array(W * H), maxGain = 0, comps: Comp[] = [], chosen = -1, mode: "spawn" | "intelx" | "frontier" = "spawn";
  let frontiers: [number, number][] = [], curve: number[] = [], decisions = 0, fallbacks = 0, lastPick = "";
  const lit = new Uint8Array(W * H);

  const reset = () => {
    plan = makePlan();
    map = new Uint8Array(W * H);
    for (;;) {
      const x = 3 + Math.floor(Math.random() * (W - 6)), y = 3 + Math.floor(Math.random() * (H - 6));
      if ([-1, 0, 1].every(a => [-1, 0, 1].every(b => plan[(y + b) * W + x + a]))) {
        (rx = x + 0.5), (ry = y + 0.5);
        break;
      }
    }
    heading = Math.random() * 6.28;
    spin = Math.PI * 2;
    mode = "spawn";
    path = [];
    travelled = 0;
    done = 0;
    comps = [];
    chosen = -1;
    frontiers = [];
    curve = [];
    decisions = 0;
    fallbacks = 0;
    gain.fill(0);
    maxGain = 0;
  };
  reset();

  const scan = () => {
    lit.fill(0);
    for (let k = 0; k < RAYS; k++) {
      const a = heading - FOV / 2 + (k / (RAYS - 1)) * FOV;
      const dx = Math.cos(a), dy = Math.sin(a);
      for (let s = 0; s < RANGE; s += 0.3) {
        const x = Math.floor(rx + dx * s), y = Math.floor(ry + dy * s);
        if (x < 0 || y < 0 || x >= W || y >= H) break;
        const i = y * W + x;
        lit[i] = 1;
        if (!plan[i]) {
          map[i] = WALL;
          break;
        }
        if (map[i] === UNKNOWN) map[i] = FREE;
      }
    }
  };
  const coverage = () => {
    let f = 0, all = 0;
    for (let i = 0; i < W * H; i++) if (plan[i]) all++, map[i] === FREE && f++;
    return f / all;
  };
  const isFrontier = (i: number) => {
    if (map[i] !== FREE) return false;
    const x = i % W, y = (i / W) | 0;
    return (x > 0 && map[i - 1] === UNKNOWN) || (x < W - 1 && map[i + 1] === UNKNOWN) || (y > 0 && map[i - W] === UNKNOWN) || (y < H - 1 && map[i + W] === UNKNOWN);
  };
  /** BFS over known free cells from the robot */
  const bfs = () => {
    const start = Math.floor(ry) * W + Math.floor(rx);
    const prev = new Int32Array(W * H).fill(-2), dist = new Int32Array(W * H).fill(-1);
    prev[start] = -1;
    dist[start] = 0;
    const q = [start];
    for (let h = 0; h < q.length; h++) {
      const i = q[h], x = i % W, y = (i / W) | 0;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const j = ny * W + nx;
        if (prev[j] !== -2 || map[j] !== FREE) continue;
        prev[j] = i;
        dist[j] = dist[i] + 1;
        q.push(j);
      }
    }
    return { prev, dist, start };
  };
  const pathTo = (prev: Int32Array, start: number, goal: number) => {
    const out: number[] = [];
    for (let i = goal; i >= 0 && i !== start; i = prev[i]) out.unshift(i);
    return out;
  };

  /** the coverage-gain label: unknown cells a 360° scan from each local cell would reveal */
  const gainField = (dist: Int32Array) => {
    gain = new Float32Array(W * H);
    maxGain = 0;
    const seen = new Int32Array(W * H);
    let stamp = 0;
    for (let y = Math.max(0, Math.floor(ry) - LOCAL); y <= Math.min(H - 1, Math.floor(ry) + LOCAL); y++)
      for (let x = Math.max(0, Math.floor(rx) - LOCAL); x <= Math.min(W - 1, Math.floor(rx) + LOCAL); x++) {
        const i = y * W + x;
        if (map[i] !== FREE || dist[i] < 0 || Math.hypot(x + 0.5 - rx, y + 0.5 - ry) > LOCAL) continue;
        stamp++;
        let g = 0;
        for (let k = 0; k < 48; k++) {
          const a = (k / 48) * Math.PI * 2, dx = Math.cos(a), dy = Math.sin(a);
          for (let s = 0.5; s < GAIN_R; s += 0.4) {
            const cx = Math.floor(x + 0.5 + dx * s), cy = Math.floor(y + 0.5 + dy * s);
            if (cx < 0 || cy < 0 || cx >= W || cy >= H) break;
            const j = cy * W + cx;
            if (seen[j] !== stamp) {
              seen[j] = stamp;
              if (map[j] === UNKNOWN) g++;
            }
            if (!plan[j]) break;
          }
        }
        gain[i] = g;
        maxGain = Math.max(maxGain, g);
      }
  };

  /** components of the high-gain region, away from the robot: the branches */
  const components = () => {
    comps = [];
    if (maxGain < 4) return;
    const thr = 0.4 * maxGain;
    const mark = new Int32Array(W * H).fill(-1);
    for (let i = 0; i < W * H; i++) {
      if (gain[i] < thr || mark[i] >= 0) continue;
      if (Math.hypot((i % W) + 0.5 - rx, ((i / W) | 0) + 0.5 - ry) < 1.8) continue;
      const cells: number[] = [];
      const st = [i];
      mark[i] = comps.length;
      while (st.length) {
        const c = st.pop()!;
        cells.push(c);
        const x = c % W, y = (c / W) | 0;
        for (let a = -1; a <= 1; a++)
          for (let b = -1; b <= 1; b++) {
            const nx = x + a, ny = y + b;
            if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
            const j = ny * W + nx;
            if (mark[j] >= 0 || gain[j] < thr || Math.hypot(nx + 0.5 - rx, ny + 0.5 - ry) < 1.8) continue;
            mark[j] = comps.length;
            st.push(j);
          }
      }
      let total = 0, cx = 0, cy = 0;
      for (const c of cells) (total += gain[c]), (cx += ((c % W) + 0.5) * gain[c]), (cy += (((c / W) | 0) + 0.5) * gain[c]);
      cx /= total;
      cy /= total;
      let goal = cells[0];
      for (const c of cells) if (Math.hypot((c % W) + 0.5 - cx, ((c / W) | 0) + 0.5 - cy) < Math.hypot((goal % W) + 0.5 - cx, ((goal / W) | 0) + 0.5 - cy)) goal = c;
      comps.push({ cells, total, goal, cx, cy });
    }
    comps.sort((a, b) => a.total - b.total);
  };

  const decide = () => {
    const { prev, dist, start } = bfs();
    gainField(dist);
    components();
    decisions++;
    if (comps.length) {
      mode = "intelx";
      chosen = 0; // the weakest branch: least total predicted gain
      path = pathTo(prev, start, comps[0].goal);
      lastPick = comps.length > 1 ? `junction: ${comps.length} branches → weakest first` : "one component → its centroid";
      frontiers = [];
      return;
    }
    // stall: frontier centroids as the fallback
    chosen = -1;
    const mark = new Uint8Array(W * H);
    frontiers = [];
    let best = -1, bestD = Infinity;
    for (let i = 0; i < W * H; i++) {
      if (mark[i] || !isFrontier(i) || dist[i] < 0) continue;
      const cl: number[] = [], st = [i];
      mark[i] = 1;
      while (st.length) {
        const c = st.pop()!;
        cl.push(c);
        const x = c % W, y = (c / W) | 0;
        for (const j of [c - 1, c + 1, c - W, c + W, c - W - 1, c - W + 1, c + W - 1, c + W + 1]) {
          if (j < 0 || j >= W * H || mark[j] || Math.abs((j % W) - x) > 1 || Math.abs(((j / W) | 0) - y) > 1 || !isFrontier(j)) continue;
          mark[j] = 1;
          st.push(j);
        }
      }
      if (cl.length < 2) continue;
      const mx = cl.reduce((a, c) => a + (c % W), 0) / cl.length, my = cl.reduce((a, c) => a + ((c / W) | 0), 0) / cl.length;
      let g = cl[0];
      for (const c of cl) if (Math.hypot((c % W) - mx, ((c / W) | 0) - my) < Math.hypot((g % W) - mx, ((g / W) | 0) - my)) g = c;
      frontiers.push([g % W, (g / W) | 0]);
      if (dist[g] > 0 && dist[g] < bestD) (bestD = dist[g]), (best = g);
    }
    if (best >= 0) {
      mode = "frontier";
      fallbacks++;
      path = pathTo(prev, start, best);
      lastPick = "no local gain → nearest frontier";
    } else {
      path = [];
      done = 0.01;
      lastPick = "everything mapped";
    }
  };

  scan();
  const step = (dt: number) => {
    if (done > 0) {
      done += dt;
      if (done > 4) reset(), scan();
      return;
    }
    if (spin > 0) {
      const d = Math.min(spin, dt * 3.2);
      heading += d;
      spin -= d;
      scan();
      if (spin <= 0) decide();
      return;
    }
    if (!path.length) {
      decide();
      if (!path.length) return;
    }
    let budget = dt * 3.6;
    while (budget > 0 && path.length) {
      const c = path[0];
      const tx = (c % W) + 0.5, ty = ((c / W) | 0) + 0.5;
      const dx = tx - rx, dy = ty - ry, d = Math.hypot(dx, dy);
      if (d > 1e-6) {
        let dh = Math.atan2(dy, dx) - heading;
        dh = Math.atan2(Math.sin(dh), Math.cos(dh));
        heading += dh * Math.min(1, dt * 7);
      }
      if (d <= budget) {
        (rx = tx), (ry = ty), (budget -= d), (travelled += d);
        path.shift();
      } else {
        (rx += (dx / d) * budget), (ry += (dy / d) * budget), (travelled += budget), (budget = 0);
      }
    }
    scan();
    if (!path.length) decide();
    curve.push(coverage());
    if (curve.length > 400) curve.splice(0, curve.length - 400);
  };

  const heat = (g: number): string => {
    const t = Math.min(1, g / Math.max(1, maxGain));
    return rgb([70 + 120 * t, 40 + 50 * t, 110 + 40 * t]);
  };
  const COMP_RGB: [number, number, number][] = [[166, 217, 155], [143, 176, 255], [233, 196, 122], [214, 163, 232], [126, 214, 214]];
  const COMP = COMP_RGB.map(c => rgb(c));

  return {
    rows: 34,
    fontSize: 10,
    keys: "h: heat on/off · r: new building · space: pause · q: quit",
    status() {
      return `explore · ${(100 * coverage()).toFixed(0)}% mapped · ${travelled.toFixed(0)} cells driven · ${mode === "frontier" ? "frontier fallback" : mode === "spawn" ? "360° turn at spawn" : "coverage-gain branches"}`;
    },
    summary: () => `mapped ${(100 * coverage()).toFixed(0)}% in ${travelled.toFixed(0)} cells of driving: ${decisions} decisions, ${fallbacks} frontier fallbacks.`,
    onKey(k) {
      if (k === "r") return reset(), scan(), true;
      if (k === "h") return (showHeat = !showHeat), true;
      if (k === " ") return (paused = !paused), true;
      return false;
    },
    side() {
      const bars = "▁▂▃▄▅▆▇█";
      const pts = curve.filter((_, i) => i % Math.max(1, Math.ceil(curve.length / 30)) === 0);
      const spark = pts.map(v => bars[Math.min(7, Math.floor(v * 8))]).join("");
      const out: [string, string?][] = [
        ["IntelX · coverage-gain exploration", C.acc],
        ["laser 220° FOV · occupancy grid"],
        [""],
        ["local map → coverage gain (heat)"],
        ["→ components (branches) → goal"],
        [""],
        [`mode  ${mode === "intelx" ? "IntelX policy" : mode === "frontier" ? "frontier centroid fallback" : "360° turn at spawn"}`, mode === "frontier" ? C.acc : C.ink],
        [lastPick, C.dim],
        [""],
      ];
      if (comps.length) {
        out.push(["branches, by total gain Σ Ĥ"]);
        comps.slice(0, 5).forEach((c, k) => out.push([`${k === chosen ? "▸" : " "} ${k + 1}  Σ ${String(Math.round(c.total)).padStart(5)}  ${k === chosen ? "← weakest: go" : ""}`, COMP[k % COMP.length]]));
        out.push([""]);
      } else if (mode === "frontier") out.push([`frontier centroids ✕ ${frontiers.length}`, C.acc], [""]);
      out.push(
        [`coverage ${(100 * coverage()).toFixed(1)}% vs path length`, C.ink],
        [" " + (spark || "▁"), C.acc],
        [""],
        ["heat: the label the U-Net learns,"],
        ["from the true plan (illustrative)."],
        ["weakest branch first: finish the"],
        ["small side before leaving it."]
      );
      return out;
    },
    frame(p, dt) {
      if (!paused) step(dt);
      p.clear();
      const sideCols = Math.ceil(275 / p.cw);
      const ox = Math.max(0, Math.floor((p.cols - sideCols - W * 2) / 2)), oy = 1;
      const onPath = new Set(path);
      const compOf = new Map<number, number>();
      comps.forEach((c, k) => c.cells.forEach(i => compOf.set(i, k)));
      const fr = new Set(frontiers.map(([x, y]) => y * W + x));
      for (let y = 0; y < H; y++)
        for (let x = 0; x < W; x++) {
          const i = y * W + x, X = ox + x * 2, Y = oy + y;
          if (map[i] === WALL) {
            p.text(X, Y, "██", lit[i] ? "#f1ebdf" : "#b9b2a4");
            continue;
          }
          if (map[i] !== FREE) {
            if ((x + y) % 2 === 0) p.text(X, Y, " ·", "#2a2930");
            continue;
          }
          const k = compOf.get(i);
          if (showHeat && k !== undefined) p.text(X, Y, "██", rgb(COMP_RGB[k % COMP_RGB.length], 0.45 + 0.55 * (gain[i] / Math.max(1, maxGain))));
          else if (showHeat && gain[i] > 0) p.text(X, Y, "██", heat(gain[i]));
          else p.text(X, Y, "██", lit[i] ? "#3a4256" : "#262a33");
          if (fr.has(i)) p.text(X, Y, "✕ ", C.acc);
          else if (onPath.has(i)) p.text(X, Y, "• ", C.green);
          else if (mode === "frontier" && isFrontier(i)) p.text(X, Y, "+ ", "rgba(255,107,44,0.8)");
        }
      // branch labels and the chosen goal
      comps.forEach((c, k) => {
        const gx = c.goal % W, gy = (c.goal / W) | 0;
        p.text(ox + gx * 2, oy + gy, k === chosen ? "◆" + (k + 1) : (k + 1) + " ", k === chosen ? C.ink : "#0f0f11");
      });
      // the robot and its heading
      const ARROWS = "→↘↓↙←↖↑↗";
      const hx = ox + Math.floor(rx) * 2, hy = oy + Math.floor(ry);
      const ai = ((Math.round(heading / (Math.PI / 4)) % 8) + 8) % 8;
      p.text(hx, hy, "◉" + ARROWS[ai], "#ff8a4c");
      if (done > 0) p.text(ox, oy + H, "everything reachable is mapped · new building in a moment…", C.green);
      p.flush();
    },
  };
}
