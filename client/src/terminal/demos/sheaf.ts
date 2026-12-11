import { C, PALETTE, type Demo } from "./types";
import { rgb } from "../pane";

// Coordination on a cellular sheaf (Kadosh, Samuelson, Fairbanks). Each agent's
// vertex stalk is R² in its own rotated frame; restriction maps rotate it into the
// edge's frame and subtract the formation offset. The fleet's reference is the
// µ-constrained harmonic extension of the target: minimize the Dirichlet energy
// ½‖δq + δp‖² plus µ·(log barrier of one supporting halfspace per obstacle),
// solved by Newton steps on H = L_A + µ∇²φ (a sparse Cholesky, distributable along
// its elimination tree). Toggle to sheaf diffusion with the same round budget to
// see why direct beats iterative.

const N = 8;
const EDGES: [number, number][] = [
  [0, 1], [1, 2], [2, 3], [3, 4], [4, 5], [5, 6], [6, 7], [7, 0], [0, 4], [2, 6],
];
const RAD = 1.2, MARGIN = 0.12, MU = 1e-3;

type V2 = [number, number];

export function sheafDemo(): Demo {
  const theta = [...Array(N)].map(() => Math.random() * Math.PI * 2);
  const slot: V2[] = [...Array(N)].map((_, i) => {
    const a = (i / N) * Math.PI * 2 + Math.PI / 2;
    return [RAD * Math.cos(a), RAD * Math.sin(a)];
  });
  let WW = 12, HH = 6;
  const obstacles: { c: V2; r: number }[] = [];
  const place = () => {
    obstacles.length = 0;
    // on the escort ring, off the target's own path (as in the paper's Fig. 2)
    obstacles.push({ c: [WW * 0.32, HH / 2 - RAD * 0.95], r: 0.42 }, { c: [WW * 0.55, HH / 2 + RAD], r: 0.5 }, { c: [WW * 0.77, HH / 2 - RAD * 0.85], r: 0.38 });
  };
  place();
  let target: V2 = [WW * 0.15, HH * 0.5];
  // agent states in their own frames: q_i, world x_i = R(θ_i) q_i
  const q = new Float64Array(2 * N);
  const rot = (i: number, v: V2): V2 => {
    const c = Math.cos(theta[i]), s = Math.sin(theta[i]);
    return [c * v[0] - s * v[1], s * v[0] + c * v[1]];
  };
  const unrot = (i: number, v: V2): V2 => {
    const c = Math.cos(theta[i]), s = Math.sin(theta[i]);
    return [c * v[0] + s * v[1], -s * v[0] + c * v[1]];
  };
  const world = (i: number, qq = q): V2 => rot(i, [qq[2 * i], qq[2 * i + 1]]);
  const setWorld = (i: number, x: V2) => {
    const l = unrot(i, x);
    q[2 * i] = l[0];
    q[2 * i + 1] = l[1];
  };
  // vehicles: a two-stage filter ε ẇ = q* − w, ε ṙ = w − r (Eq. 7), then the vehicle sits on r
  const w: V2[] = [], r: V2[] = [], trail: V2[][] = [];
  const reset = () => {
    for (let i = 0; i < N; i++) {
      const x: V2 = [target[0] + slot[i][0] * 1.6 + (Math.random() - 0.5) * 0.6, target[1] + slot[i][1] * 1.3];
      setWorld(i, x);
      w[i] = [...x];
      r[i] = [...x];
      trail[i] = [];
    }
  };
  reset();

  // halfspaces n·x ≥ b per agent, re-linearized at the start of every control step
  let hs: { i: number; n: V2; b: number }[] = [];
  const linearize = () => {
    hs = [];
    for (let i = 0; i < N; i++) {
      const x = world(i);
      for (const o of obstacles) {
        const d: V2 = [x[0] - o.c[0], x[1] - o.c[1]];
        const L = Math.hypot(d[0], d[1]) || 1;
        if (L > o.r + MARGIN + 1.6) continue;
        const n: V2 = [d[0] / L, d[1] / L];
        hs.push({ i, n, b: n[0] * o.c[0] + n[1] * o.c[1] + o.r + MARGIN });
      }
    }
  };

  // energy pieces, all in world coordinates per agent (the rotation is applied blockwise)
  const edgeRes = (qq: Float64Array, i: number, j: number): V2 => {
    const xi = world(i, qq), xj = world(j, qq);
    return [xj[0] - slot[j][0] - (xi[0] - slot[i][0]), xj[1] - slot[j][1] - (xi[1] - slot[i][1])];
  };
  const targetRes = (qq: Float64Array): V2 => {
    const x0 = world(0, qq);
    return [x0[0] - slot[0][0] - target[0], x0[1] - slot[0][1] - target[1]];
  };
  const objective = (qq: Float64Array, mu: number) => {
    let e = 0;
    for (const [i, j] of EDGES) {
      const d = edgeRes(qq, i, j);
      e += 0.5 * (d[0] * d[0] + d[1] * d[1]);
    }
    const t = targetRes(qq);
    e += 0.5 * (t[0] * t[0] + t[1] * t[1]);
    for (const h of hs) {
      const x = world(h.i, qq);
      const s = h.n[0] * x[0] + h.n[1] * x[1] - h.b;
      if (s <= 0) return Infinity;
      e -= mu * Math.log(s);
    }
    return e;
  };
  /** gradient in the agents' own frames: g_i = R_iᵀ (world gradient) */
  const gradient = (qq: Float64Array, mu: number) => {
    const gw = new Float64Array(2 * N);
    for (const [i, j] of EDGES) {
      const d = edgeRes(qq, i, j);
      gw[2 * j] += d[0]; gw[2 * j + 1] += d[1];
      gw[2 * i] -= d[0]; gw[2 * i + 1] -= d[1];
    }
    const t = targetRes(qq);
    gw[0] += t[0]; gw[1] += t[1];
    for (const h of hs) {
      const x = world(h.i, qq);
      const s = h.n[0] * x[0] + h.n[1] * x[1] - h.b;
      gw[2 * h.i] -= (mu * h.n[0]) / s;
      gw[2 * h.i + 1] -= (mu * h.n[1]) / s;
    }
    const g = new Float64Array(2 * N);
    for (let i = 0; i < N; i++) {
      const l = unrot(i, [gw[2 * i], gw[2 * i + 1]]);
      g[2 * i] = l[0]; g[2 * i + 1] = l[1];
    }
    return g;
  };
  /** Newton matrix H = L_A + µ∇²φ, assembled in local frames: blocks R_iᵀ(·)R_j */
  const hessian = (qq: Float64Array, mu: number) => {
    const n = 2 * N;
    const H = new Float64Array(n * n);
    const addBlock = (i: number, j: number, Mw: [number, number, number, number]) => {
      // R_iᵀ M R_j
      const ci = Math.cos(theta[i]), si = Math.sin(theta[i]), cj = Math.cos(theta[j]), sj = Math.sin(theta[j]);
      const Ri = [ci, -si, si, ci], Rj = [cj, -sj, sj, cj];
      const MR = [Mw[0] * Rj[0] + Mw[1] * Rj[2], Mw[0] * Rj[1] + Mw[1] * Rj[3], Mw[2] * Rj[0] + Mw[3] * Rj[2], Mw[2] * Rj[1] + Mw[3] * Rj[3]];
      const B = [Ri[0] * MR[0] + Ri[2] * MR[2], Ri[0] * MR[1] + Ri[2] * MR[3], Ri[1] * MR[0] + Ri[3] * MR[2], Ri[1] * MR[1] + Ri[3] * MR[3]];
      H[2 * i * n + 2 * j] += B[0]; H[2 * i * n + 2 * j + 1] += B[1];
      H[(2 * i + 1) * n + 2 * j] += B[2]; H[(2 * i + 1) * n + 2 * j + 1] += B[3];
    };
    for (const [i, j] of EDGES) {
      addBlock(i, i, [1, 0, 0, 1]); addBlock(j, j, [1, 0, 0, 1]);
      addBlock(i, j, [-1, 0, 0, -1]); addBlock(j, i, [-1, 0, 0, -1]);
    }
    addBlock(0, 0, [1, 0, 0, 1]);
    for (const h of hs) {
      const x = world(h.i, qq);
      const s = h.n[0] * x[0] + h.n[1] * x[1] - h.b;
      const k = mu / (s * s);
      addBlock(h.i, h.i, [k * h.n[0] * h.n[0], k * h.n[0] * h.n[1], k * h.n[1] * h.n[0], k * h.n[1] * h.n[1]]);
    }
    return H;
  };
  const cholSolve = (H: Float64Array, g: Float64Array) => {
    const n = g.length, L = new Float64Array(n * n);
    for (let j = 0; j < n; j++) {
      let d = H[j * n + j];
      for (let k = 0; k < j; k++) d -= L[j * n + k] ** 2;
      d = Math.sqrt(Math.max(d, 1e-14));
      L[j * n + j] = d;
      for (let i = j + 1; i < n; i++) {
        let s = H[i * n + j];
        for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
        L[i * n + j] = s / d;
      }
    }
    const y = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let s = g[i];
      for (let k = 0; k < i; k++) s -= L[i * n + k] * y[k];
      y[i] = s / L[i * n + i];
    }
    for (let i = n - 1; i >= 0; i--) {
      let s = y[i];
      for (let k = i + 1; k < n; k++) s -= L[k * n + i] * y[k];
      y[i] = s / L[i * n + i];
    }
    return y;
  };
  const norm = (g: Float64Array) => Math.sqrt(g.reduce((a, b) => a + b * b, 0));

  // elimination-tree height of the agent graph under minimum degree: rounds per sweep
  const treeHeight = (() => {
    const adj = Array.from({ length: N }, () => new Set<number>());
    for (const [a, b] of EDGES) adj[a].add(b), adj[b].add(a);
    const left = new Set([...Array(N).keys()]), order: number[] = [], parent = new Array(N).fill(-1);
    const nbAt: number[][] = [];
    while (left.size) {
      let v = -1;
      for (const u of left) if (v < 0 || adj[u].size < adj[v].size) v = u;
      const nb = [...adj[v]];
      nbAt[v] = nb;
      for (const a of nb) for (const b of nb) if (a !== b) adj[a].add(b);
      for (const a of nb) adj[a].delete(v);
      left.delete(v);
      order.push(v);
    }
    const posOf = new Array(N);
    order.forEach((v, i) => (posOf[v] = i));
    for (const v of order) if (nbAt[v].length) parent[v] = nbAt[v].reduce((a, b) => (posOf[a] < posOf[b] ? a : b));
    let h = 0;
    for (let v = 0; v < N; v++) {
      let d = 1;
      for (let u = v; parent[u] >= 0; u = parent[u]) d++;
      h = Math.max(h, d);
    }
    return h;
  })();
  const ROUNDS_PER_NEWTON = 3 * treeHeight; // factor up the tree, then a forward and a backward sweep

  let mode: "direct" | "diffusion" = "direct";
  let history: number[] = [], lastRounds = 0, ctrl = 0, time = 0, paused = false, dragging = false, showFree = true, auto = true;
  let residual = 1, energy = 0;
  // unconstrained harmonic extension q* = Ext p (no barrier), for the ghost formation
  let free: V2[] = [];

  const controlStep = () => {
    linearize();
    history = [];
    let rounds = 0;
    if (mode === "direct") {
      for (let it = 0; it < 8; it++) {
        const g = gradient(q, MU);
        const res = norm(g);
        history.push(res);
        if (res < 1e-9) break;
        const dq = cholSolve(hessian(q, MU), g);
        // fraction to the boundary, then backtracking on the barrier objective
        let a = 1;
        const f0 = objective(q, MU);
        const trial = new Float64Array(2 * N);
        for (let k = 0; k < 30; k++) {
          for (let m = 0; m < 2 * N; m++) trial[m] = q[m] - a * dq[m];
          if (objective(trial, MU) <= f0) break;
          a *= 0.5;
        }
        q.set(trial);
        rounds += ROUNDS_PER_NEWTON;
      }
    } else {
      // sheaf diffusion: one neighbour exchange per round, same round budget as ~3 Newton steps
      const budget = 3 * ROUNDS_PER_NEWTON;
      for (let k = 0; k < budget; k++) {
        const g = gradient(q, MU);
        if (k % 3 === 0) history.push(norm(g));
        const trial = new Float64Array(2 * N);
        let a = 0.2;
        for (let t = 0; t < 12; t++) {
          for (let m = 0; m < 2 * N; m++) trial[m] = q[m] - a * g[m];
          if (Number.isFinite(objective(trial, MU))) break;
          a *= 0.5;
        }
        q.set(trial);
        rounds++;
      }
      history.push(norm(gradient(q, MU)));
    }
    residual = history[history.length - 1];
    lastRounds = rounds;
    energy = objective(q, 0);
    // the unconstrained extension, solved directly (no barrier): L_A x = b in world coordinates
    const save = hs;
    hs = [];
    const z = new Float64Array(2 * N);
    const sol = cholSolve(hessian(z, 0), gradient(z, 0));
    hs = save;
    free = [...Array(N)].map((_, i) => rot(i, [-sol[2 * i], -sol[2 * i + 1]]));
  };

  const clearance = (pts: V2[]) => {
    let m = Infinity;
    for (const x of pts) for (const o of obstacles) m = Math.min(m, Math.hypot(x[0] - o.c[0], x[1] - o.c[1]) - o.r);
    return m;
  };

  let geom = { ox: 0, oy: 0, S: 1 };
  const toWorld = (cx: number, cy: number): V2 => [(cx * 2 - geom.ox) / geom.S, (cy * 4 - geom.oy) / geom.S];

  return {
    rows: 40,
    fontSize: 10,
    keys: "drag: move the target · d: direct / diffusion · u: unconstrained ghost · space: pause · r: reset · q: quit",
    status() {
      return `sheaf · ${N} agents, R² stalks in their own frames · ${mode === "direct" ? "direct IPM" : "sheaf diffusion"} · residual ${residual.toExponential(1)}`;
    },
    summary: () => `the direct solve held a residual near ${residual.toExponential(0)} on ${ROUNDS_PER_NEWTON} rounds per Newton step (tree height ${treeHeight}).`,
    onKey(k) {
      if (k === "d") mode = mode === "direct" ? "diffusion" : "direct";
      else if (k === "u") showFree = !showFree;
      else if (k === " ") paused = !paused;
      else if (k === "r") reset();
      else return false;
      return true;
    },
    onDown(x, y) {
      dragging = true;
      auto = false;
      const p = toWorld(x, y);
      target = [Math.max(0.3, Math.min(WW - 0.3, p[0])), Math.max(0.3, Math.min(HH - 0.3, p[1]))];
    },
    onDrag(_dx, _dy, x, y) {
      const p = toWorld(x, y);
      target = [Math.max(0.3, Math.min(WW - 0.3, p[0])), Math.max(0.3, Math.min(HH - 0.3, p[1]))];
    },
    onUp() {
      dragging = false;
    },
    side() {
      const seq = (mode === "direct" ? history : history.filter((_, k) => k % 3 === 0 || k === history.length - 1)).slice(0, 6);
      const spark = seq.map(v => v.toExponential(0)).join(" → ");
      const cr = clearance([...Array(N)].map((_, i) => world(i)));
      const cf = clearance(free);
      return [
        ["cellular sheaf coordination", C.acc],
        ["each agent keeps its own frame:"],
        ["stalk F(v) = R², restriction maps"],
        ["rotate into the edge and subtract"],
        ["the formation offset."],
        [""],
        ["reference = constrained harmonic", C.ink],
        ["extension of the target", C.ink],
        ["min ½‖δq + δp‖² + µ φ(q), µ = 1e-3"],
        ["φ: log barrier, one halfspace per"],
        ["nearby pillar, margin 0.12"],
        [""],
        [`solver  ${mode === "direct" ? "Newton, sparse Cholesky" : "sheaf diffusion"}  (d)`, mode === "direct" ? C.green : C.acc],
        [`residual per ${mode === "direct" ? "Newton step" : "3 rounds"}, this step`],
        [" " + spark.slice(0, 34), mode === "direct" ? C.green : C.acc],
        [` ${lastRounds} message rounds per 50 ms step`, C.ink],
        [`per Newton: 3 × tree height ${treeHeight} = ${ROUNDS_PER_NEWTON}`],
        [`a coordinator's gather: 2n = ${2 * N}`],
        [""],
        [`clearance  constrained   ${cr.toFixed(2)}`, cr > 0 ? C.green : C.acc],
        [`           unconstrained ${cf.toFixed(2)}`, cf > 0 ? C.dim : C.acc],
        [`Dirichlet energy ${energy.toFixed(3)}`],
        [""],
        ["paper: 6 quadrotors on SE(3);"],
        ["at 571 agents a warm re-solve is"],
        ["26× Chebyshev, 727× Richardson."],
        ["here: 2D points; illustrative."],
      ];
    },
    frame(p, dt) {
      if (!paused) time += dt;
      // world layout: fit a WW × HH field into the canvas left of the side panel
      const sideCols = Math.ceil(275 / p.cw);
      const dw = (p.cols - sideCols - 2) * 2, dh = p.rows * 4;
      const S = Math.min(dw / 12, dh / 5.4);
      const nW = dw / S, nH = dh / S;
      if (Math.abs(nW - WW) > 1e-6 || Math.abs(nH - HH) > 1e-6) {
        const sx = nW / WW, sy = nH / HH;
        WW = nW;
        HH = nH;
        place();
        target = [target[0] * sx, target[1] * sy];
      }
      geom = { ox: 2, oy: 0, S };
      if (auto && !paused && !dragging) {
        const t = time * 0.16;
        target = [WW * (0.5 + 0.4 * Math.sin(t)), HH * (0.5 + 0.05 * Math.sin(2 * t + 0.6))];
      }
      ctrl += dt;
      if (ctrl > 0.05 || free.length === 0) {
        ctrl = 0;
        controlStep();
      }
      const eps = 0.25;
      for (let i = 0; i < N; i++) {
        const qs = world(i);
        const k = Math.min(1, dt / eps);
        w[i] = [w[i][0] + (qs[0] - w[i][0]) * k, w[i][1] + (qs[1] - w[i][1]) * k];
        r[i] = [r[i][0] + (w[i][0] - r[i][0]) * k, r[i][1] + (w[i][1] - r[i][1]) * k];
        trail[i].push([...r[i]]);
        if (trail[i].length > 40) trail[i].shift();
      }

      p.clear();
      const D = (x: V2): V2 => [geom.ox + x[0] * S, geom.oy + x[1] * S];
      const dot = (x: V2, c: string) => {
        const [a, b] = D(x);
        if (a < dw) p.dot(Math.round(a), Math.round(b), c);
      };
      const seg = (a: V2, b: V2, c: string, step = 1, skip = 0) => {
        const [x0, y0] = D(a), [x1, y1] = D(b);
        const n = Math.max(1, Math.hypot(x1 - x0, y1 - y0) | 0);
        for (let k = skip; k <= n - skip; k += step) if (x0 + ((x1 - x0) * k) / n < dw) p.dot(Math.round(x0 + ((x1 - x0) * k) / n), Math.round(y0 + ((y1 - y0) * k) / n), c);
      };
      // a faint floor grid
      for (let gx = 0; gx <= WW; gx += 1) for (let gy = 0; gy <= HH; gy += 0.25) dot([gx, gy], "#26252a");
      // obstacles: filled pillars and their inflated margin
      for (const o of obstacles) {
        const [cx, cy] = D(o.c), R = o.r * S;
        for (let y = -R; y <= R; y++) for (let x = -R; x <= R; x++) if (x * x + y * y <= R * R) p.dot(Math.round(cx + x), Math.round(cy + y), "#5c5852");
        const Rm = (o.r + MARGIN) * S;
        for (let a = 0; a < 6.283; a += 1.4 / Rm) p.dot(Math.round(cx + Rm * Math.cos(a)), Math.round(cy + Rm * Math.sin(a)), "#4f4b45");
      }
      const x = [...Array(N)].map((_, i) => world(i));
      // the unconstrained harmonic extension: dashed ghost
      if (showFree)
        for (const [i, j] of EDGES) seg(free[i], free[j], "#5d5952", 3);
      if (showFree)
        for (let i = 0; i < N; i++) {
          const inside = obstacles.some(o => Math.hypot(free[i][0] - o.c[0], free[i][1] - o.c[1]) < o.r);
          const [a, b] = D(free[i]);
          p.text(Math.round(a / 2), Math.round(b / 4), "◌", inside ? C.acc : "#6d675e");
        }
      // communication graph: colored by edge disagreement
      for (const [i, j] of EDGES) {
        const d = edgeRes(q, i, j), m = Math.min(1, Math.hypot(d[0], d[1]) / 0.6);
        seg(x[i], x[j], rgb([166 + 89 * m, 217 - 110 * m, 155 - 111 * m], 0.75), 2, 3);
      }
      seg(x[0], target, C.acc, 2, 3);
      // trails and vehicles
      for (let i = 0; i < N; i++) {
        const col = PALETTE[i % PALETTE.length];
        const tr = trail[i];
        for (let k = 0; k < tr.length; k += 2) dot(tr[k], rgb(col, 0.15 + (0.45 * k) / tr.length));
        // the agent's own frame: x axis bright, y axis dim
        const ex = rot(i, [0.32, 0]), ey = rot(i, [0, 0.2]);
        seg(x[i], [x[i][0] + ex[0], x[i][1] + ex[1]], rgb(col), 1, 2);
        seg(x[i], [x[i][0] + ey[0], x[i][1] + ey[1]], rgb(col, 0.5), 1, 2);
        const [vx, vy] = D(r[i]);
        for (const [a, b] of [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, -1], [1, -1], [-1, 1]]) p.dot(Math.round(vx + a), Math.round(vy + b), rgb(col, 1.1));
        const [ax, ay] = D(x[i]);
        p.text(Math.round(ax / 2) + 1, Math.round(ay / 4) - 1, String(i + 1), rgb(col));
      }
      const [tx, ty] = D(target);
      for (let k = -5; k <= 5; k++) for (const [a, b] of [[k, 0], [0, k], [k, k], [k, -k]]) if (Math.abs(k) > 1) p.dot(Math.round(tx + a * (Math.abs(a) === Math.abs(b) ? 0.6 : 1)), Math.round(ty + b * (Math.abs(a) === Math.abs(b) ? 0.6 : 1)), C.acc);
      p.text(Math.round(tx / 2) + 2, Math.round(ty / 4) - 1, "target", C.acc);
      p.text(1, p.rows - 2, auto ? "drag the target through the pillars" : "drag the target · r: reset · d: diffusion", C.green);
      p.text(1, 0, "◌ unconstrained Ext p   ● vehicles   ─ edges by disagreement", C.dim);
      p.flush();
    },
  };
}
