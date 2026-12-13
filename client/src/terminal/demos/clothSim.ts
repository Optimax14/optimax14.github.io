import { SparseCholesky, gridNestedDissection } from "../sparseChol";

// The cloth's physics, with no DOM and no drawing, so it can run in a Web Worker
// (cloth.worker.ts) while cloth.ts draws on the main thread. It talks only in
// plain messages: ClothMsg in, ClothSnap out.
//
// Cloth by projective dynamics (Bouaziz et al. 2014). Every step is implicit
// (backward Euler): a local step projects each spring to its rest length, and a
// global step solves
//     A x = (M/h²) y + Σ w_s S_sᵀ p_s + Σ_pins w (target),
//     A   = M/h² + Σ w_s (e_i − e_j)(e_i − e_j)ᵀ + Σ_pins w e_i e_iᵀ,
// the same A every iteration and every step. A is factored once (sparse Cholesky
// under a nested-dissection ordering); afterwards every pin, grab and torn spring
// changes A by a rank-one term, so the factor is updated or downdated in place
// along its elimination tree instead of refactored. Toggle `s` to an explicit
// mass-spring integrator with the same springs to see why the implicit step matters.

export const N = 48;
export const NV = N * N;
export const SIZE = 1.6;
export const SP = SIZE / (N - 1);
export const H = 1 / 60;
const MASS = 0.38 / NV; // a 0.38 kg sheet, ~150 g/m²
const G = 9.81;
const W_KIND = [80, 6, 0.4]; // structural, shear, bending (soft shear and bending let it fold)
const W_PIN = 1e4;
const W_GRAB = 600;
const TEAR = 2.3;
const ITERS = 8; // while someone is pulling at it
const ITERS_CALM = 4; // in a breeze nobody is touching: half the solves, the same look
export const Y0 = 1.12;
export const BALL_R = 0.42;
export const THICK = 0.018;
const WIND = [0, 2.6, 6.5];
export const WIND_NAME = ["off", "breeze", "gale"];
export const PIN_SETS = ["4 corners", "2 corners", "top edge", "none"] as const;
/** the keys the simulation answers to */
export const SIM_KEYS = new Set(["s", "p", "w", "b", "o", "t", "[", "]", " ", "r"]);

export const at = (r: number, c: number) => r * N + c;

export function pinsFor(s: number) {
  const set = new Set<number>();
  if (s === 0 || s === 1) set.add(at(0, 0)).add(at(0, N - 1));
  if (s === 0) set.add(at(N - 1, 0)).add(at(N - 1, N - 1));
  if (s === 2) for (let c = 0; c < N; c += 3) set.add(at(0, c)), set.add(at(0, N - 1));
  return set;
}

/** the triangles, two per grid square (vertex triples) */
export function clothTris() {
  const tri: number[] = [];
  for (let r = 0; r + 1 < N; r++)
    for (let c = 0; c + 1 < N; c++) {
      const a = at(r, c), b = at(r, c + 1), cc = at(r + 1, c + 1), d = at(r + 1, c);
      tri.push(a, b, cc, a, cc, d);
    }
  return Int32Array.from(tri);
}

export type ClothMsg =
  | { t: "step"; dt: number; busy: boolean; lvl: number }
  | { t: "snap" }
  | { t: "key"; k: string }
  | { t: "grab"; i: number; g: number[] }
  | { t: "aim"; g: number[] }
  | { t: "release"; cut: boolean }
  | { t: "cut"; i: number; rad: number };

export interface ClothStats {
  solver: "implicit" | "explicit";
  ordering: "nd" | "natural";
  pinSet: number;
  wind: number;
  paused: boolean;
  subs: number;
  diverged: boolean;
  divergeAt: number;
  hCrit: number;
  tFactor: number;
  tSolve: number;
  tStep: number;
  tExplicit: number;
  ups: number;
  downs: number;
  upMs: number;
  last: { what: string; k: number; ms: number };
  natNnz: number;
  nnzA: number;
  nnzL: number;
  stretchMean: number;
  stretchMax: number;
  lastIters: number;
  steps: number;
}

export interface ClothSnap {
  /** positions, 3 per particle */
  x: Float64Array;
  /** pinned particles: [i, tx, ty, tz] each */
  pins: Float64Array;
  /** which triangles still have all three edges (sent when it changed) */
  tri?: Uint8Array;
  /** factor columns touched by rank-one updates since the last snapshot */
  heat?: Int32Array;
  /** the factor's pattern, sent after each (re)factorization */
  spy?: { Lp: Int32Array; Li: Int32Array };
  ball: [number, number, number];
  grabbed: number;
  note?: string;
  st: ClothStats;
}

export function createClothSim() {
  // ── springs: structural, shear, bending ──
  const A0: number[] = [], B0: number[] = [], K0: number[] = [];
  const sH = new Int32Array(NV).fill(-1), sV = new Int32Array(NV).fill(-1), sD = new Int32Array(NV).fill(-1);
  const add = (a: number, b: number, k: number) => (A0.push(a), B0.push(b), K0.push(k), A0.length - 1);
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      if (c + 1 < N) sH[at(r, c)] = add(at(r, c), at(r, c + 1), 0);
      if (r + 1 < N) sV[at(r, c)] = add(at(r, c), at(r + 1, c), 0);
      if (r + 1 < N && c + 1 < N) sD[at(r, c)] = add(at(r, c), at(r + 1, c + 1), 1);
      if (r + 1 < N && c > 0) add(at(r, c), at(r + 1, c - 1), 1);
    }
  const bendOf: number[] = [];
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      if (c + 2 < N) add(at(r, c), at(r, c + 2), 2), bendOf.push(sH[at(r, c)], sH[at(r, c + 1)]);
      if (r + 2 < N) add(at(r, c), at(r + 2, c), 2), bendOf.push(sV[at(r, c)], sV[at(r + 1, c)]);
    }
  const sa = Int32Array.from(A0), sb = Int32Array.from(B0), kind = Int32Array.from(K0);
  const NS = sa.length;
  const firstBend = NS - bendOf.length / 2;
  const edges = new Int32Array(2 * NS);
  for (let e = 0; e < NS; e++) (edges[2 * e] = sa[e]), (edges[2 * e + 1] = sb[e]);
  const rest = new Float64Array(NS).map((_, e) => (kind[e] === 0 ? SP : kind[e] === 1 ? SP * Math.SQRT2 : 2 * SP));
  const wt = new Float64Array(NS);

  // triangles, two per grid square, each with the three springs along its edges
  const tri = clothTris();
  const triE: number[] = [];
  for (let r = 0; r + 1 < N; r++)
    for (let c = 0; c + 1 < N; c++) {
      const a = at(r, c), b = at(r, c + 1), d = at(r + 1, c);
      triE.push(sH[a], sV[b], sD[a], sD[a], sH[d], sV[a]);
    }
  const NT = tri.length / 3;
  const triAlive = new Uint8Array(NT);
  let triDirty = true;

  // ── state ──
  const x = new Float64Array(3 * NV), v = new Float64Array(3 * NV), x0 = new Float64Array(3 * NV);
  const y = new Float64Array(3 * NV), b = new Float64Array(3 * NV), anchor = new Float64Array(3 * NV);
  const diag = new Float64Array(NV);
  const pinned = new Uint8Array(NV), pinTarget = new Float64Array(3 * NV), pinFrom = new Float64Array(3 * NV);
  let pinT = 1;
  const contact = new Uint8Array(NV);
  const nrm = new Float64Array(3 * NV);
  const windF = new Float64Array(3 * NV);
  const ball: [number, number, number] = [0.12, 0.5, -0.08];

  let solver: "implicit" | "explicit" = "implicit";
  let ordering: "nd" | "natural" = "nd";
  let pinSet = 0, wind = 1, paused = false, ballMoves = false, tearOn = true;
  let simT = 0, acc = 0, steps = 0;
  let subs = 8, diverged = 0, divergeAt = 0;
  let hCrit = 0;
  // timings (ms, this browser)
  let tFactor = 0, tSolve = 0, tStep = 0, tExplicit = 0;
  let ups = 0, downs = 0, upMs = 0;
  let last = { what: "factored once", k: 0, ms: 0 };
  let natNnz = 0;
  let chol!: SparseCholesky;
  let spyDirty = true;
  const heat = new Uint8Array(NV);
  let heatAny = false;

  let grabbed = -1;
  let busy = false, lvl = 2, lastIters = ITERS;
  const grabT = [0, 0, 0];
  let note: string | undefined;

  const order = () => (ordering === "nd" ? gridNestedDissection(N, N) : Int32Array.from(Array(NV).keys()));

  const refactor = () => {
    const t = performance.now();
    chol = new SparseCholesky(NV, edges, order());
    chol.factor(diag, wt, edges);
    tFactor = performance.now() - t;
    heat.fill(0);
    heatAny = false;
    spyDirty = true;
  };

  /** A ← A ± alpha·v vᵀ (v = e_i or e_i − e_j), on the factor, in place */
  const rank1 = (i: number, j: number, alpha: number, sign: 1 | -1) => {
    const t = performance.now();
    chol.update(i, j, alpha, sign);
    upMs += performance.now() - t;
    for (const q of chol.lastPath) heat[q] = 1;
    heatAny = true;
    if (sign > 0) ups++;
    else downs++;
  };
  /** run a batch of rank-one changes and record it as the latest */
  const change = (what: string, fn: () => void) => {
    const t = performance.now(), r0 = ups + downs;
    fn();
    const k = ups + downs - r0;
    if (k) last = { what, k, ms: performance.now() - t };
  };

  const setPin = (i: number, on: boolean) => {
    if (!!pinned[i] === on) return;
    pinned[i] = on ? 1 : 0;
    diag[i] += on ? W_PIN : -W_PIN;
    rank1(i, -1, W_PIN, on ? 1 : -1);
    if (on) for (let k = 0; k < 3; k++) (pinFrom[3 * i + k] = x[3 * i + k]), (pinTarget[3 * i + k] = x[3 * i + k]);
  };
  const applyPins = () => {
    const want = pinsFor(pinSet);
    const k = [...want].filter(i => !pinned[i]).length + [...Array(NV).keys()].filter(i => pinned[i] && !want.has(i)).length;
    change("pins", () => {
      for (let i = 0; i < NV; i++) if (pinned[i] && !want.has(i)) setPin(i, false);
      for (const i of want) setPin(i, true);
    });
    if (k) pinT = 0; // pins glide to their anchors; only b changes, A is already right
  };

  const tear = (e: number) => {
    if (!wt[e]) return;
    rank1(sa[e], sb[e], wt[e], -1);
    wt[e] = 0;
  };
  const tearBends = () => {
    for (let e = firstBend; e < NS; e++) {
      if (!wt[e]) continue;
      const k = 2 * (e - firstBend);
      if (!wt[bendOf[k]] || !wt[bendOf[k + 1]]) tear(e);
    }
  };
  const updateTris = () => {
    for (let t = 0; t < NT; t++) triAlive[t] = wt[triE[3 * t]] && wt[triE[3 * t + 1]] && wt[triE[3 * t + 2]] ? 1 : 0;
    triDirty = true;
  };

  /** largest eigenvalue of M⁻¹K (power iteration): explicit Euler is stable only for h < 2/√λ */
  const stability = () => {
    let u = new Float64Array(NV).map(() => Math.random() - 0.5), lam = 0;
    for (let it = 0; it < 60; it++) {
      const o = new Float64Array(NV);
      for (let e = 0; e < NS; e++) {
        const w = wt[e];
        if (!w) continue;
        const d = w * (u[sa[e]] - u[sb[e]]);
        o[sa[e]] += d;
        o[sb[e]] -= d;
      }
      let nn = 0;
      for (let i = 0; i < NV; i++) nn += o[i] * o[i];
      nn = Math.sqrt(nn);
      lam = nn / MASS;
      for (let i = 0; i < NV; i++) o[i] /= nn || 1;
      u = o;
    }
    hCrit = 2 / Math.sqrt(lam);
  };

  const reset = () => {
    for (let r = 0; r < N; r++)
      for (let c = 0; c < N; c++) {
        const i = 3 * at(r, c);
        x[i] = -SIZE / 2 + c * SP;
        x[i + 1] = Y0 + (Math.random() - 0.5) * 0.002;
        x[i + 2] = -0.8 + r * SP;
      }
    anchor.set(x);
    v.fill(0);
    for (let e = 0; e < NS; e++) wt[e] = W_KIND[kind[e]];
    diag.fill(MASS / (H * H));
    pinned.fill(0);
    grabbed = -1;
    for (const i of pinsFor(pinSet)) {
      pinned[i] = 1;
      diag[i] += W_PIN;
      for (let k = 0; k < 3; k++) pinTarget[3 * i + k] = pinFrom[3 * i + k] = x[3 * i + k];
    }
    pinT = 1;
    refactor();
    natNnz = ordering === "natural" ? chol.nnzL : natNnz || new SparseCholesky(NV, edges, Int32Array.from(Array(NV).keys())).nnzL;
    ups = downs = 0;
    upMs = 0;
    last = { what: "factored once", k: 0, ms: tFactor };
    diverged = 0;
    simT = 0;
    steps = 0;
    updateTris();
    stability();
  };

  // ── forces ──
  const normals = () => {
    nrm.fill(0);
    for (let t = 0; t < NT; t++) {
      if (!triAlive[t]) continue;
      const a = 3 * tri[3 * t], bb = 3 * tri[3 * t + 1], c = 3 * tri[3 * t + 2];
      const ux = x[bb] - x[a], uy = x[bb + 1] - x[a + 1], uz = x[bb + 2] - x[a + 2];
      const vx = x[c] - x[a], vy = x[c + 1] - x[a + 1], vz = x[c + 2] - x[a + 2];
      // oriented so the gingham side starts face-up
      const nx = (uz * vy - uy * vz) / 6, ny = (ux * vz - uz * vx) / 6, nz = (uy * vx - ux * vy) / 6;
      for (const q of [a, bb, c]) (nrm[q] += nx), (nrm[q + 1] += ny), (nrm[q + 2] += nz);
    }
  };
  const windAt = (t: number) => {
    const s = WIND[wind];
    windF.fill(0);
    if (!s) return;
    const ang = 0.55 + 0.35 * Math.sin(0.21 * t);
    const gust = 0.7 + 0.3 * Math.sin(1.3 * t) + 0.18 * Math.sin(3.1 * t + 1);
    const dx = Math.cos(ang), dz = Math.sin(ang);
    for (let i = 0; i < NV; i++) {
      const o = 3 * i;
      const ax = nrm[o], ay = nrm[o + 1], az = nrm[o + 2];
      const A = Math.hypot(ax, ay, az);
      if (A < 1e-12) continue;
      const k = s * gust * (0.75 + 0.25 * Math.sin(2.1 * x[o] + 1.3 * x[o + 2] - 2.4 * t));
      const rx = dx * k - v[o], ry = 0.1 * k - v[o + 1], rz = dz * k - v[o + 2];
      const vn = (rx * ax + ry * ay + rz * az) / A;
      const f = 0.6 * vn * Math.abs(vn); // ½ρ C_d |v_n| v_n · area along the normal (|a| = area)
      windF[o] = f * ax;
      windF[o + 1] = f * ay;
      windF[o + 2] = f * az;
    }
  };
  const collide = (i: number) => {
    const o = 3 * i;
    let hit = 0;
    const dx = x[o] - ball[0], dy = x[o + 1] - ball[1], dz = x[o + 2] - ball[2];
    const d2 = dx * dx + dy * dy + dz * dz, R = BALL_R + THICK;
    if (d2 < R * R && d2 > 1e-18) {
      const d = Math.sqrt(d2);
      x[o] = ball[0] + (dx / d) * R;
      x[o + 1] = ball[1] + (dy / d) * R;
      x[o + 2] = ball[2] + (dz / d) * R;
      hit = 1;
    }
    if (x[o + 1] < THICK) (x[o + 1] = THICK), (hit = 2);
    contact[i] = hit;
  };
  const friction = () => {
    for (let i = 0; i < NV; i++) {
      const c = contact[i];
      if (!c) continue;
      const o = 3 * i;
      let nx = 0, ny = 1, nz = 0;
      if (c === 1) {
        const dx = x[o] - ball[0], dy = x[o + 1] - ball[1], dz = x[o + 2] - ball[2];
        const d = Math.hypot(dx, dy, dz) || 1;
        (nx = dx / d), (ny = dy / d), (nz = dz / d);
      }
      const vn = v[o] * nx + v[o + 1] * ny + v[o + 2] * nz;
      const tx = v[o] - vn * nx, ty = v[o + 1] - vn * ny, tz = v[o + 2] - vn * nz;
      const keep = c === 2 ? 0.55 : 0.8;
      const n = Math.max(0, vn);
      v[o] = tx * keep + n * nx;
      v[o + 1] = ty * keep + n * ny;
      v[o + 2] = tz * keep + n * nz;
    }
  };
  const ballAt = (t: number) => {
    if (ballMoves) (ball[0] = 0.12 + 0.45 * Math.sin(0.8 * t)), (ball[2] = -0.08 + 0.3 * Math.sin(0.53 * t));
  };
  const pinPos = () => {
    pinT = Math.min(1, pinT + H / 0.9);
    const k = pinT * pinT * (3 - 2 * pinT);
    for (let i = 0; i < NV; i++)
      if (pinned[i]) for (let q = 0; q < 3; q++) pinTarget[3 * i + q] = pinFrom[3 * i + q] + (anchor[3 * i + q] - pinFrom[3 * i + q]) * k;
  };

  let stretchMean = 0, stretchMax = 0;
  const measureStretch = () => {
    let sum = 0, mx = 0, cnt = 0;
    for (let e = 0; e < NS; e++) {
      if (kind[e] !== 0 || !wt[e]) continue;
      const p = 3 * sa[e], q = 3 * sb[e];
      const dx = x[p] - x[q], dy = x[p + 1] - x[q + 1], dz = x[p + 2] - x[q + 2];
      const st = Math.sqrt(dx * dx + dy * dy + dz * dz) / rest[e] - 1;
      sum += st;
      cnt++;
      if (st > mx) mx = st;
    }
    stretchMean = sum / Math.max(1, cnt);
    stretchMax = mx;
  };

  // ── one implicit step: projective dynamics with the prefactored A ──
  const stepPD = () => {
    const t0 = performance.now();
    simT += H;
    ballAt(simT);
    pinPos();
    normals();
    windAt(simT);
    const damp = Math.exp(-0.35 * H);
    const mh2 = MASS / (H * H);
    for (let i = 0; i < NV; i++) {
      const o = 3 * i;
      for (let k = 0; k < 3; k++) {
        const vk = v[o + k] * damp + H * ((k === 1 ? -G : 0) + windF[o + k] / MASS);
        y[o + k] = x[o + k] + H * vk;
        x0[o + k] = x[o + k];
        x[o + k] = y[o + k];
      }
    }
    let ts = 0;
    const hot = grabbed >= 0 || busy;
    const iters = lvl === 2 ? (hot ? ITERS : ITERS_CALM) : lvl === 1 ? (hot ? 6 : 3) : hot ? 4 : 2;
    lastIters = iters;
    for (let it = 0; it < iters; it++) {
      for (let i = 0; i < 3 * NV; i++) b[i] = mh2 * y[i];
      for (let i = 0; i < NV; i++)
        if (pinned[i]) for (let k = 0; k < 3; k++) b[3 * i + k] += W_PIN * pinTarget[3 * i + k];
      if (grabbed >= 0) for (let k = 0; k < 3; k++) b[3 * grabbed + k] += W_GRAB * grabT[k];
      // local step: each spring's nearest rest-length configuration
      for (let e = 0; e < NS; e++) {
        const w = wt[e];
        if (!w) continue;
        const p = 3 * sa[e], q = 3 * sb[e];
        const dx = x[p] - x[q], dy = x[p + 1] - x[q + 1], dz = x[p + 2] - x[q + 2];
        const s = (w * rest[e]) / (Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-12);
        b[p] += s * dx;
        b[p + 1] += s * dy;
        b[p + 2] += s * dz;
        b[q] -= s * dx;
        b[q + 1] -= s * dy;
        b[q + 2] -= s * dz;
      }
      // global step: two triangular solves with the factor of A
      const t1 = performance.now();
      chol.solve3(b);
      ts += performance.now() - t1;
      x.set(b);
      for (let i = 0; i < NV; i++) collide(i);
    }
    for (let i = 0; i < 3 * NV; i++) v[i] = (x[i] - x0[i]) / H;
    friction();
    // springs stretched past TEAR× their rest length break: each one a rank-one downdate
    if (tearOn) {
      let n = 0;
      const r0 = ups + downs, tt = performance.now();
      for (let e = 0; e < firstBend && n < 30; e++) {
        if (!wt[e]) continue;
        const p = 3 * sa[e], q = 3 * sb[e];
        const dx = x[p] - x[q], dy = x[p + 1] - x[q + 1], dz = x[p + 2] - x[q + 2], lim = TEAR * rest[e];
        if (dx * dx + dy * dy + dz * dz > lim * lim) tear(e), n++;
      }
      if (n) {
        tearBends();
        updateTris();
        last = { what: "tear", k: ups + downs - r0, ms: performance.now() - tt };
      }
    }
    measureStretch();
    tSolve = tSolve * 0.9 + (ts / iters) * 0.1;
    tStep = tStep * 0.9 + (performance.now() - t0) * 0.1;
    steps++;
  };

  // ── the baseline: explicit (symplectic Euler) mass-spring, same springs, `subs` substeps ──
  const f = new Float64Array(3 * NV), xKeep = new Float64Array(3 * NV);
  const stepExplicit = () => {
    const t0 = performance.now();
    xKeep.set(x);
    simT += H;
    ballAt(simT);
    pinPos();
    normals();
    windAt(simT);
    const hs = H / subs;
    for (let s = 0; s < subs; s++) {
      for (let i = 0; i < NV; i++) (f[3 * i] = windF[3 * i]), (f[3 * i + 1] = windF[3 * i + 1] - MASS * G), (f[3 * i + 2] = windF[3 * i + 2]);
      for (let e = 0; e < NS; e++) {
        const w = wt[e];
        if (!w) continue;
        const p = 3 * sa[e], q = 3 * sb[e];
        const dx = x[p] - x[q], dy = x[p + 1] - x[q + 1], dz = x[p + 2] - x[q + 2];
        const L = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1e-12;
        const k = (-w * (L - rest[e])) / L;
        f[p] += k * dx;
        f[p + 1] += k * dy;
        f[p + 2] += k * dz;
        f[q] -= k * dx;
        f[q + 1] -= k * dy;
        f[q + 2] -= k * dz;
      }
      const damp = Math.exp(-0.35 * hs);
      for (let i = 0; i < NV; i++) {
        const o = 3 * i;
        if (pinned[i] || i === grabbed) {
          const src = pinned[i] ? pinTarget : null;
          for (let k = 0; k < 3; k++) (x[o + k] = src ? src[o + k] : grabT[k]), (v[o + k] = 0);
          continue;
        }
        for (let k = 0; k < 3; k++) {
          v[o + k] = v[o + k] * damp + (hs * f[o + k]) / MASS;
          x[o + k] += hs * v[o + k];
        }
        collide(i);
      }
      friction();
    }
    measureStretch();
    // call it once a spring sits at 3.5× its rest length: from there it only blows up
    if (!(stretchMax < 2.5)) {
      // show the last frame that still looked like cloth, frozen, rather than the explosion
      diverged = performance.now();
      divergeAt = simT;
      x.set(xKeep);
      v.fill(0);
      measureStretch();
    }
    tExplicit = tExplicit * 0.9 + (performance.now() - t0) * 0.1;
    steps++;
  };

  const cutAt = (i: number, rad: number) => {
    const o = 3 * i;
    change("cut", () => {
      for (let e = 0; e < firstBend; e++) {
        if (!wt[e]) continue;
        const p = 3 * sa[e], q = 3 * sb[e];
        const mx = (x[p] + x[q]) / 2 - x[o], my = (x[p + 1] + x[q + 1]) / 2 - x[o + 1], mz = (x[p + 2] + x[q + 2]) / 2 - x[o + 2];
        if (mx * mx + my * my + mz * mz < rad * rad) tear(e);
      }
      tearBends();
    });
    updateTris();
  };
  const release = () => {
    if (grabbed >= 0) {
      const g = grabbed;
      change("release", () => {
        diag[g] -= W_GRAB;
        rank1(g, -1, W_GRAB, -1);
      });
    }
    grabbed = -1;
  };
  const say = (s: string) => (note = s);
  const k3 = (n: number) => (n >= 1e4 ? (n / 1000).toFixed(0) + "k" : n.toLocaleString("en-US"));

  const key = (k: string) => {
    if (k === "s") {
      release();
      solver = solver === "implicit" ? "explicit" : "implicit";
      diverged = 0;
      say(solver === "explicit" ? `explicit Euler, ${subs} substeps of ${((H / subs) * 1000).toFixed(2)} ms` : "implicit: projective dynamics");
    } else if (k === "p") {
      pinSet = (pinSet + 1) % PIN_SETS.length;
      applyPins();
      say(`pins: ${PIN_SETS[pinSet]}`);
    } else if (k === "w") (wind = (wind + 1) % WIND.length), say(`wind: ${WIND_NAME[wind]}`);
    else if (k === "b") (ballMoves = !ballMoves), say(ballMoves ? "ball moves" : "ball still");
    else if (k === "o") {
      ordering = ordering === "nd" ? "natural" : "nd";
      refactor();
      say(`refactored, ${ordering === "nd" ? "nested dissection" : "natural order"}: nnz(L) ${k3(chol.nnzL)}`);
    } else if (k === "t") (tearOn = !tearOn), say(tearOn ? "tearing on" : "tearing off");
    else if (k === "[" || k === "]") {
      subs = Math.max(1, Math.min(64, k === "]" ? subs * 2 : subs >> 1));
      if (solver === "explicit") reset();
      say(`explicit: ${subs} substeps`);
    } else if (k === " ") paused = !paused;
    else if (k === "r") reset(), say("reset: factored once");
  };

  const advance = (dt: number) => {
    if (paused || !(dt > 0)) return;
    if (diverged) {
      if (performance.now() - diverged > 1600) reset();
      return;
    }
    acc = Math.min(acc + dt, 1.5 * H); // at most one step a frame: slow machines slow the sim down, never spiral
    while (acc >= H * 0.999) {
      acc -= H;
      if (solver === "implicit") stepPD();
      else stepExplicit();
      if (diverged) break;
    }
  };

  /** the state the renderer needs; the arrays are fresh copies, safe to transfer */
  const snapshot = (): ClothSnap => {
    let np = 0;
    for (let i = 0; i < NV; i++) np += pinned[i];
    const pins = new Float64Array(4 * np);
    for (let i = 0, k = 0; i < NV; i++)
      if (pinned[i]) (pins[k++] = i), (pins[k++] = pinTarget[3 * i]), (pins[k++] = pinTarget[3 * i + 1]), (pins[k++] = pinTarget[3 * i + 2]);
    const s: ClothSnap = {
      x: x.slice(),
      pins,
      ball: [ball[0], ball[1], ball[2]],
      grabbed,
      st: {
        solver, ordering, pinSet, wind, paused, subs,
        diverged: !!diverged, divergeAt, hCrit,
        tFactor, tSolve, tStep, tExplicit,
        ups, downs, upMs, last: { ...last }, natNnz,
        nnzA: chol.nnzA, nnzL: chol.nnzL,
        stretchMean, stretchMax, lastIters, steps,
      },
    };
    if (triDirty) (s.tri = triAlive.slice()), (triDirty = false);
    if (spyDirty) (s.spy = { Lp: chol.Lp.slice(), Li: chol.Li.slice() }), (spyDirty = false);
    if (heatAny) {
      const h: number[] = [];
      for (let q = 0; q < NV; q++) if (heat[q]) h.push(q);
      s.heat = Int32Array.from(h);
      heat.fill(0);
      heatAny = false;
    }
    if (note !== undefined) (s.note = note), (note = undefined);
    return s;
  };

  /** handle one message; returns a snapshot when the message asks for one */
  const handle = (m: ClothMsg): ClothSnap | null => {
    switch (m.t) {
      case "step":
        busy = m.busy;
        lvl = m.lvl;
        advance(m.dt);
        return snapshot();
      case "snap":
        return snapshot();
      case "key":
        key(m.k);
        return null;
      case "grab": {
        const i = m.i;
        if (i < 0 || i >= NV) return null;
        if (grabbed >= 0) release();
        grabbed = i;
        (grabT[0] = m.g[0]), (grabT[1] = m.g[1]), (grabT[2] = m.g[2]);
        change("grab", () => {
          diag[i] += W_GRAB;
          rank1(i, -1, W_GRAB, 1);
        });
        return null;
      }
      case "aim":
        (grabT[0] = m.g[0]), (grabT[1] = m.g[1]), (grabT[2] = m.g[2]);
        return null;
      case "release": {
        const g = grabbed;
        release();
        if (m.cut && g >= 0) cutAt(g, 0.11), say("cut: every torn spring is a rank-one downdate");
        return null;
      }
      case "cut":
        if (m.i >= 0 && m.i < NV) cutAt(m.i, m.rad);
        return null;
    }
  };

  reset();
  return { handle };
}

/** the transferable buffers of a snapshot */
export function snapBuffers(s: ClothSnap): ArrayBuffer[] {
  const out = [s.x.buffer, s.pins.buffer] as ArrayBuffer[];
  if (s.tri) out.push(s.tri.buffer as ArrayBuffer);
  if (s.heat) out.push(s.heat.buffer as ArrayBuffer);
  if (s.spy) out.push(s.spy.Lp.buffer as ArrayBuffer, s.spy.Li.buffer as ArrayBuffer);
  return out;
}
