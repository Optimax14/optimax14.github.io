import { flipLightness, rgb, type Pane, type RGB } from "../pane";
import { perfLevel } from "../../lib/perf";
import { Scene, sphere as sphereMesh, grid, T } from "../render3d";
import { SparseCholesky, gridNestedDissection } from "../sparseChol";
import { C, type Demo } from "./types";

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

const N = 48;
const NV = N * N;
const SIZE = 1.6;
const SP = SIZE / (N - 1);
const H = 1 / 60;
const MASS = 0.38 / NV; // a 0.38 kg sheet, ~150 g/m²
const G = 9.81;
const W_KIND = [80, 6, 0.4]; // structural, shear, bending (soft shear and bending let it fold)
const W_PIN = 1e4;
const W_GRAB = 600;
const TEAR = 2.3;
const ITERS = 8; // while someone is pulling at it
const ITERS_CALM = 4; // in a breeze nobody is touching: half the solves, the same look
const Y0 = 1.12;
const BALL_R = 0.42;
const THICK = 0.018;
const WIND = [0, 2.6, 6.5];
const WIND_NAME = ["off", "breeze", "gale"];
const PIN_SETS = ["4 corners", "2 corners", "top edge", "none"] as const;

const LIGHT = (() => {
  const l = [-0.7, 0.62, 0.42];
  const n = Math.hypot(l[0], l[1], l[2]);
  return [l[0] / n, l[1] / n, l[2] / n] as [number, number, number];
})();
const FILL = [0.55, 0.15, 0.6].map(v => v / Math.hypot(0.55, 0.15, 0.6));

// fabric: a vermilion gingham on the front, a denim-blue lining on the back
const FRONT: RGB[] = [
  [222, 70, 44],
  [240, 140, 100],
  [250, 226, 196],
];
const BACK: RGB = [92, 132, 196];
const BANDS = 6;

const at = (r: number, c: number) => r * N + c;

export function clothDemo(): Demo {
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
  const tri: number[] = [], triE: number[] = [];
  for (let r = 0; r + 1 < N; r++)
    for (let c = 0; c + 1 < N; c++) {
      const a = at(r, c), b = at(r, c + 1), cc = at(r + 1, c + 1), d = at(r + 1, c);
      tri.push(a, b, cc, a, cc, d);
      triE.push(sH[a], sV[b], sD[a], sD[a], sH[d], sV[a]);
    }
  const NT = tri.length / 3;
  const triAlive = new Uint8Array(NT);

  // ── state ──
  const x = new Float64Array(3 * NV), v = new Float64Array(3 * NV), x0 = new Float64Array(3 * NV);
  const y = new Float64Array(3 * NV), b = new Float64Array(3 * NV), anchor = new Float64Array(3 * NV);
  const diag = new Float64Array(NV);
  const pinned = new Uint8Array(NV), pinTarget = new Float64Array(3 * NV), pinFrom = new Float64Array(3 * NV);
  let pinT = 1;
  const contact = new Uint8Array(NV);
  const nrm = new Float64Array(3 * NV), tcount = new Uint8Array(NV);
  const windF = new Float64Array(3 * NV);
  const ball = [0.12, 0.5, -0.08];

  let solver: "implicit" | "explicit" = "implicit";
  let ordering: "nd" | "natural" = "nd";
  let pinSet = 0, wind = 1, paused = false, ballMoves = false, tearOn = true;
  let simT = 0, acc = 0, steps = 0;
  let subs = 8, diverged = 0, divergeAt = 0;
  let hCrit = 0;
  // timings (ms, this browser)
  let tFactor = 0, tSolve = 0, tStep = 0, tExplicit = 0, fps = 60, frameMs = 16.7;
  let ups = 0, downs = 0, upMs = 0, tears = 0;
  let last = { what: "factored once", k: 0, ms: 0 };
  let natNnz = 0;
  let chol!: SparseCholesky;
  let colHeat = new Float32Array(NV);
  let spyOcc: Uint8Array | null = null, spyG = 0;

  // grab / cut / orbit
  let mode: "none" | "grab" | "orbit" | "slash" = "none";
  let grabbed = -1, grabDepth = 0, moved = 0;
  let touchedAt = 0, lastIters = ITERS;
  const grabT = [0, 0, 0];
  let note = "";
  let noteT = 0;

  const order = () => (ordering === "nd" ? gridNestedDissection(N, N) : Int32Array.from(Array(NV).keys()));

  const refactor = () => {
    const t = performance.now();
    chol = new SparseCholesky(NV, edges, order());
    chol.factor(diag, wt, edges);
    tFactor = performance.now() - t;
    colHeat = new Float32Array(NV);
    spyOcc = null;
  };

  /** A ← A ± alpha·v vᵀ (v = e_i or e_i − e_j), on the factor, in place */
  const rank1 = (i: number, j: number, alpha: number, sign: 1 | -1) => {
    const t = performance.now();
    chol.update(i, j, alpha, sign);
    upMs += performance.now() - t;
    for (const q of chol.lastPath) colHeat[q] = 1;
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
  const pinsFor = (s: number) => {
    const set = new Set<number>();
    if (s === 0 || s === 1) set.add(at(0, 0)).add(at(0, N - 1));
    if (s === 0) set.add(at(N - 1, 0)).add(at(N - 1, N - 1));
    if (s === 2) for (let c = 0; c < N; c += 3) set.add(at(0, c)), set.add(at(0, N - 1));
    return set;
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
    tears++;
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
    mode = "none";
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
    tears = 0;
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
    tcount.fill(0);
    for (let t = 0; t < NT; t++) {
      if (!triAlive[t]) continue;
      const a = 3 * tri[3 * t], bb = 3 * tri[3 * t + 1], c = 3 * tri[3 * t + 2];
      const ux = x[bb] - x[a], uy = x[bb + 1] - x[a + 1], uz = x[bb + 2] - x[a + 2];
      const vx = x[c] - x[a], vy = x[c + 1] - x[a + 1], vz = x[c + 2] - x[a + 2];
      // oriented so the gingham side starts face-up
      const nx = (uz * vy - uy * vz) / 6, ny = (ux * vz - uz * vx) / 6, nz = (uy * vx - ux * vy) / 6;
      for (const q of [a, bb, c]) (nrm[q] += nx), (nrm[q + 1] += ny), (nrm[q + 2] += nz), tcount[q / 3]++;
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
    const busy = grabbed >= 0 || performance.now() - touchedAt < 3000;
    const lvl = perfLevel();
    const iters = lvl === 2 ? (busy ? ITERS : ITERS_CALM) : lvl === 1 ? (busy ? 6 : 3) : busy ? 4 : 2;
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

  // ── rendering ──
  const scene = new Scene();
  const cam = scene.cam;
  cam.dist = 4.6;
  cam.focal = 2.4;
  cam.pitch = 0.62;
  cam.yaw = Math.PI - 0.55;
  cam.zoom = 1.7;
  cam.target = [0, 0.55, 0];
  scene.light = LIGHT;
  scene.ambient = 0.16;
  const lookBall = scene.look([86, 176, 160]); // a teal ball: apart from the vermilion, cream and denim
  const looks: number[] = []; // [side][pattern][band]
  const mix = (a: RGB, c: RGB, t: number): RGB => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t];
  for (let s = 0; s < 2; s++)
    for (let pt = 0; pt < 3; pt++) {
      const base = s ? BACK : FRONT[pt];
      const shade = mix(base, [46, 52, 92], 0.45);
      for (let k = 0; k < BANDS; k++) looks.push(scene.look(mix(shade, base, k / (BANDS - 1))));
    }
  const ballMesh = sphereMesh(BALL_R, 30, 18);
  const SX = new Float64Array(3 * NV);
  const lumF = new Float32Array(NV), lumB = new Float32Array(NV);
  const shadowCol = "rgb(58,56,52)";

  const shade = () => {
    const E = cam.eye();
    for (let i = 0; i < NV; i++) {
      const o = 3 * i;
      let nx = nrm[o], ny = nrm[o + 1], nz = nrm[o + 2];
      const nl = Math.hypot(nx, ny, nz);
      if (nl < 1e-12) {
        lumF[i] = lumB[i] = 0.5;
        continue;
      }
      (nx /= nl), (ny /= nl), (nz /= nl);
      let vx = E[0] - x[o], vy = E[1] - x[o + 1], vz = E[2] - x[o + 2];
      const vl = Math.hypot(vx, vy, vz) || 1;
      (vx /= vl), (vy /= vl), (vz /= vl);
      // concavity from the umbrella Laplacian: folds' valleys go dark, ridges catch light
      const r = (i / N) | 0, c = i - r * N;
      let mx = 0, my = 0, mz = 0, cnt = 0;
      for (const [dr, dc] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
        const rr = r + dr, c2 = c + dc;
        if (rr < 0 || rr >= N || c2 < 0 || c2 >= N) continue;
        const q = 3 * at(rr, c2);
        (mx += x[q]), (my += x[q + 1]), (mz += x[q + 2]), cnt++;
      }
      const conc = cnt ? ((mx / cnt - x[o]) * nx + (my / cnt - x[o + 1]) * ny + (mz / cnt - x[o + 2]) * nz) / SP : 0;
      const hx = LIGHT[0] + vx, hy = LIGHT[1] + vy, hz = LIGHT[2] + vz;
      const hl = Math.hypot(hx, hy, hz) || 1;
      for (let s = 0; s < 2; s++) {
        const sg = s ? -1 : 1;
        const ndl = sg * (nx * LIGHT[0] + ny * LIGHT[1] + nz * LIGHT[2]);
        const diff = Math.max(0, ndl);
        const fill = Math.max(0, sg * (nx * FILL[0] + ny * FILL[1] + nz * FILL[2])) * 0.22;
        const ndv = Math.abs(nx * vx + ny * vy + nz * vz);
        const sheen = (1 - ndv) ** 3 * 0.28;
        const spec = Math.max(0, (sg * (nx * hx + ny * hy + nz * hz)) / hl) ** 28 * 0.3;
        const fold = Math.max(-0.25, Math.min(1, sg * conc * 3.2));
        const ao = 1 - 0.55 * Math.max(0, fold) + 0.12 * Math.max(0, -fold);
        const l = (0.1 + 0.85 * diff + fill + sheen + spec) * ao;
        if (s) lumB[i] = Math.min(1, l);
        else lumF[i] = Math.min(1, l);
      }
    }
  };

  const rasterCloth = (x1: number) => {
    const R = scene.r!, cols = R.pane.cols, rows = R.pane.rows;
    const depth = R.depth, lumBuf = R.lum, tag = R.tag;
    const E = cam.eye();
    for (let t = 0; t < NT; t++) {
      if (!triAlive[t]) continue;
      const ia = tri[3 * t], ib = tri[3 * t + 1], ic = tri[3 * t + 2];
      const a = 3 * ia, bb = 3 * ib, c = 3 * ic;
      const ax = SX[a], ay = SX[a + 1], az = SX[a + 2], bx = SX[bb], by = SX[bb + 1], bz = SX[bb + 2], cx = SX[c], cy = SX[c + 1], cz = SX[c + 2];
      const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))), maxX = Math.min(x1 - 1, Math.ceil(Math.max(ax, bx, cx)));
      const minY = Math.max(0, Math.floor(Math.min(ay, by, cy))), maxY = Math.min(rows - 1, Math.ceil(Math.max(ay, by, cy)));
      if (minX > maxX || minY > maxY || maxX - minX > cols / 2 || maxY - minY > rows / 2) continue;
      const den = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
      if (Math.abs(den) < 1e-9) continue;
      // which side faces the eye
      const ux = x[bb] - x[a], uy = x[bb + 1] - x[a + 1], uz = x[bb + 2] - x[a + 2];
      const vx = x[c] - x[a], vy = x[c + 1] - x[a + 1], vz = x[c + 2] - x[a + 2];
      const gx = uz * vy - uy * vz, gy = ux * vz - uz * vx, gz = uy * vx - ux * vy;
      const back = gx * (E[0] - x[a]) + gy * (E[1] - x[a + 1]) + gz * (E[2] - x[a + 2]) < 0;
      const L = back ? lumB : lumF;
      const la = L[ia], lb = L[ib], lc = L[ic];
      const ra = (ia / N) | 0, rb = (ib / N) | 0, rc = (ic / N) | 0;
      const ca = ia - ra * N, cb = ib - rb * N, ccc = ic - rc * N;
      const inv = 1 / den;
      for (let py = minY; py <= maxY; py++) {
        const yy = py + 0.5;
        for (let px = minX; px <= maxX; px++) {
          const xx = px + 0.5;
          const w0 = ((by - cy) * (xx - cx) + (cx - bx) * (yy - cy)) * inv;
          if (w0 < -0.04) continue;
          const w1 = ((cy - ay) * (xx - cx) + (ax - cx) * (yy - cy)) * inv;
          if (w1 < -0.04) continue;
          const w2 = 1 - w0 - w1;
          if (w2 < -0.04) continue;
          const z = w0 * az + w1 * bz + w2 * cz;
          const i = py * cols + px;
          if (z >= depth[i]) continue;
          depth[i] = z;
          let l = Math.max(0, Math.min(1, w0 * la + w1 * lb + w2 * lc));
          let pat = 0;
          if (!back) {
            // gingham: woven bands every 8 threads; the pale bands also read lighter in glyph weight
            const rr = w0 * ra + w1 * rb + w2 * rc, cc2 = w0 * ca + w1 * cb + w2 * ccc;
            pat = ((rr + 0.5) % 8 < 3 ? 1 : 0) + ((cc2 + 0.5) % 8 < 3 ? 1 : 0);
            l = Math.min(1, l * (0.88 + 0.12 * pat));
          }
          lumBuf[i] = l;
          tag[i] = looks[((back ? 1 : 0) * 3 + pat) * BANDS + Math.min(BANDS - 1, (l * BANDS) | 0)];
        }
      }
    }
  };

  /** a world triangle's shadow on the floor, along the light, as dim glyphs */
  const shadowTri = (ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, x1: number) => {
    const k = 1 / LIGHT[1];
    const P = shadowP;
    cam.projectInto(ax - LIGHT[0] * ay * k, 0.002, az - LIGHT[2] * ay * k, P, 0);
    cam.projectInto(bx - LIGHT[0] * by * k, 0.002, bz - LIGHT[2] * by * k, P, 3);
    cam.projectInto(cx - LIGHT[0] * cy * k, 0.002, cz - LIGHT[2] * cy * k, P, 6);
    const R = scene.r!, cols = R.pane.cols, rows = R.pane.rows;
    const minX = Math.max(0, Math.floor(Math.min(P[0], P[3], P[6]))), maxX = Math.min(x1 - 1, Math.ceil(Math.max(P[0], P[3], P[6])));
    const minY = Math.max(0, Math.floor(Math.min(P[1], P[4], P[7]))), maxY = Math.min(rows - 1, Math.ceil(Math.max(P[1], P[4], P[7])));
    if (minX > maxX || minY > maxY || maxX - minX > cols / 2) return;
    const den = (P[4] - P[7]) * (P[0] - P[6]) + (P[6] - P[3]) * (P[1] - P[7]);
    if (Math.abs(den) < 1e-9) return;
    for (let py = minY; py <= maxY; py++)
      for (let px = minX; px <= maxX; px++) {
        const xx = px + 0.5, yy = py + 0.5;
        const w0 = ((P[4] - P[7]) * (xx - P[6]) + (P[6] - P[3]) * (yy - P[7])) / den;
        const w1 = ((P[7] - P[1]) * (xx - P[6]) + (P[0] - P[6]) * (yy - P[7])) / den;
        if (w0 < 0 || w1 < 0 || w0 + w1 > 1) continue;
        const z = w0 * P[2] + w1 * P[5] + (1 - w0 - w1) * P[8] + 0.01; // behind anything resting on the floor
        const i = py * cols + px;
        if (z < R.depth[i]) {
          R.depth[i] = z;
          R.tag[i] = -2;
          scene.gch[i] = (px + py) & 1 ? "." : " ";
          scene.gcol[i] = shadowCol;
        }
      }
  };
  const shadowP = new Float64Array(9);

  const drawSpy = (p: Pane, x0: number, y0: number, w: number, h: number) => {
    const G = Math.min(2 * w, 4 * h);
    if (!spyOcc || spyG !== G) {
      spyG = G;
      spyOcc = new Uint8Array(G * G);
      const { Lp, Li } = chol;
      for (let j = 0; j < NV; j++) {
        const gc = ((j * G) / NV) | 0;
        for (let q = Lp[j]; q < Lp[j + 1]; q++) spyOcc[(((Li[q] * G) / NV) | 0) * G + gc] = 1;
      }
    }
    const heat = new Float32Array(G);
    for (let j = 0; j < NV; j++) {
      const g = ((j * G) / NV) | 0;
      if (colHeat[j] > heat[g]) heat[g] = colHeat[j];
    }
    for (let gy = 0; gy < G; gy++)
      for (let gx = 0; gx <= gy; gx++) {
        if (!spyOcc[gy * G + gx]) continue;
        const hh = heat[gx];
        p.dot(2 * x0 + gx, 4 * y0 + gy, hh > 0.05 ? rgb([255, 107, 44], 0.45 + 0.6 * hh) : "#6f6a61");
      }
  };

  // On paper the pane flips every color's lightness, which turns the lit vermilion into pink.
  // For the cloth, hand it pre-flipped inks instead, so it prints as a saturated fabric whose
  // glyph weight still carries the shading.
  const lightTheme = () => {
    const d = document.documentElement.dataset;
    return d.theme === "light" && d.mode === "terminal";
  };
  const PAPER: RGB[] = [[196, 52, 28], [204, 104, 64], [150, 112, 72], [48, 92, 168]];
  const inkCache = new Map<number, string>();
  const ink = (k: number, l: number) => {
    const q = Math.round(l * 8), key = k * 16 + q;
    let c = inkCache.get(key);
    if (!c) inkCache.set(key, (c = flipLightness(rgb(PAPER[k], 1.12 - 0.4 * (q / 8)))));
    return c;
  };
  const inkOnPaper = (p: Pane, x1: number) => {
    const R = scene.r!, cols = p.cols, lo = looks[0], hi = looks[looks.length - 1];
    for (let y = 0; y < p.rows; y++)
      for (let xx = 0; xx < x1; xx++) {
        const i = y * cols + xx, t = R.tag[i];
        if (t < lo || t > hi || p.chars[i] === " ") continue;
        const k = ((t - lo) / BANDS) | 0; // side*3 + pattern
        p.colors[i] = ink(k >= 3 ? 3 : k, R.lum[i]);
      }
  };

  const pick = (sx: number, sy: number, p: Pane) => {
    let best = -1, bz = Infinity;
    const rpx = 12;
    for (let i = 0; i < NV; i++) {
      if (!tcount[i]) continue;
      const dx = (SX[3 * i] - sx) * p.cw, dy = (SX[3 * i + 1] - sy) * p.ch;
      if (dx * dx + dy * dy > rpx * rpx) continue;
      if (SX[3 * i + 2] < bz) (bz = SX[3 * i + 2]), (best = i);
    }
    return best;
  };
  /** screen cell + camera depth → world point (inverse of Camera.project) */
  const unproject = (sx: number, sy: number, z: number) => {
    const f = (cam.focal * cam.scale) / Math.max(0.1, z);
    const X = ((sx - cam.cx) * cam.aspect) / f, Y = (cam.cy - sy) / f;
    const cp = Math.cos(cam.pitch), sp = Math.sin(cam.pitch), cy = Math.cos(cam.yaw), sy2 = Math.sin(cam.yaw);
    const dy = cp * Y - sp * (z - cam.dist), zp = sp * Y + cp * (z - cam.dist);
    const dx = cy * X + sy2 * zp, dz = -sy2 * X + cy * zp;
    return [cam.target[0] + dx, cam.target[1] + dy, cam.target[2] + dz];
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
  const say = (s: string) => ((note = s), (noteT = 2.5));

  reset();

  const k3 = (n: number) => (n >= 1e4 ? (n / 1000).toFixed(0) + "k" : n.toLocaleString("en-US"));
  const ms = (t: number) => (t < 0.1 ? t.toFixed(3) : t < 10 ? t.toFixed(2) : t.toFixed(1));

  return {
    rows: 58,
    fontSize: 7,
    keys: "drag: grab · click: cut · right-drag: slash · s: solver · p: pins · w: wind · b: ball · o: ordering · [ ]: substeps · t: tearing · space · r · q",
    status() {
      const sv = solver === "implicit" ? `implicit PD, ${lastIters} iters, step ${ms(tStep)} ms` : `explicit, ${subs} substeps${diverged ? " · DIVERGED" : `, step ${ms(tExplicit)} ms`}`;
      return `cloth · ${N}×${N} · ${sv} · ${PIN_SETS[pinSet]} · wind ${WIND_NAME[wind]} · ${fps.toFixed(0)} fps${paused ? " · paused" : ""}`;
    },
    side() {
      const imp = solver === "implicit";
      const need = Math.ceil((H / hCrit) - 1e-9);
      const lines: [string, string?][] = [
        [imp ? "cloth · implicit (projective dynamics)" : "cloth · explicit (symplectic Euler)", imp ? C.acc : "#e0a040"],
        [`${N}×${N} particles · ${k3(NS)} springs · h ${(H * 1000).toFixed(1)} ms`],
        [`stretch  mean ${(stretchMean * 100).toFixed(1)}%  max ${(stretchMax * 100).toFixed(0)}%`],
        [noteT > 0 ? "› " + note.slice(0, 36) : imp ? `› every step solves A x = b, ${lastIters}×` : "› no solve, but tiny steps", C.ink],
        [""],
        [`A        n ${NV.toLocaleString("en-US")}, nnz ${k3(chol.nnzA)}, 3 rhs`],
        [`ordering ${ordering === "nd" ? "nested dissection" : "natural (banded)"}  (o)`, C.ink],
        [`nnz(L)   ${k3(chol.nnzL)}${ordering === "nd" ? `   natural ${k3(natNnz)}` : ""}`, C.ink],
        [`factor   ${ms(tFactor)} ms, once`],
        [`solve    ${ms(tSolve)} ms × ${lastIters} per step`, imp ? C.green : C.dim],
        [""],
        ["pins, grabs, tears: rank-one, in place", C.ink],
        [`${ups} updates · ${downs} downdates · ${ms(upMs)} ms`, C.blue],
        [last.k ? `last ${last.what}: ${last.k} × rank-1 in ${ms(last.ms)} ms` : `last: ${last.what}`, C.blue],
        [`refactor instead: ${ms(tFactor)} ms each`],
        [""],
        [imp ? "explicit baseline (s)" : `explicit: ${subs} substeps  ([ ])`, imp ? C.ink : "#e0a040"],
        [`stable if h < ~${(hCrit * 1000).toFixed(2)} ms → ≥ ${need} substeps`, imp ? undefined : subs >= need ? C.green : "#e0a040"],
        [imp ? `implicit: 1 step of ${(H * 1000).toFixed(1)} ms` : diverged ? `diverged at t = ${divergeAt.toFixed(2)} s` : `step ${ms(tExplicit)} ms`, imp ? C.green : diverged ? "#e0a040" : C.ink],
        ["timings: this browser (JS, CPU);"],
        ["emendo does these updates on GPUs."],
      ];
      return lines;
    },
    onKey(k) {
      touchedAt = performance.now();
      if (k === "s") {
        release();
        solver = solver === "implicit" ? "explicit" : "implicit";
        diverged = 0;
        say(solver === "explicit" ? `explicit Euler, ${subs} substeps of ${(H / subs * 1000).toFixed(2)} ms` : "implicit: projective dynamics");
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
      else return false;
      return true;
    },
    onDown(sx, sy, p, button) {
      touchedAt = performance.now();
      moved = 0;
      if (button === 2) {
        mode = "slash";
        const i = pick(sx, sy, p);
        if (i >= 0) cutAt(i, 0.06);
        return;
      }
      const i = pick(sx, sy, p);
      if (i < 0) {
        mode = "orbit";
        return;
      }
      mode = "grab";
      grabbed = i;
      grabDepth = SX[3 * i + 2];
      grabT[0] = x[3 * i];
      grabT[1] = x[3 * i + 1];
      grabT[2] = x[3 * i + 2];
      change("grab", () => {
        diag[i] += W_GRAB;
        rank1(i, -1, W_GRAB, 1);
      });
    },
    onDrag(dx, dy, sx, sy, p) {
      touchedAt = performance.now();
      moved += Math.abs(dx) + Math.abs(dy);
      if (mode === "orbit") {
        cam.yaw -= dx * 0.008;
        cam.pitch = Math.max(0.02, Math.min(1.3, cam.pitch + dy * 0.006));
      } else if (mode === "grab" && moved > 3) {
        const w = unproject(sx, sy, grabDepth);
        (grabT[0] = w[0]), (grabT[1] = Math.max(THICK, w[1])), (grabT[2] = w[2]);
      } else if (mode === "slash") {
        const i = pick(sx, sy, p);
        if (i >= 0) cutAt(i, 0.05);
      }
    },
    onUp() {
      if (mode === "grab") {
        const g = grabbed;
        release();
        if (moved <= 3 && g >= 0) cutAt(g, 0.11), say("cut: every torn spring is a rank-one downdate");
      }
      mode = "none";
    },
    onWheel(dy) {
      cam.zoom = Math.max(0.7, Math.min(3, cam.zoom * (dy > 0 ? 0.93 : 1.07)));
    },
    summary() {
      return `cloth: ${steps} implicit steps on one factorization; ${ups + downs} rank-one updates in place (${ms(upMs)} ms in all), against ${ms(tFactor)} ms per refactorization.`;
    },
    frame(p, dt) {
      if (dt > 0) {
        frameMs = frameMs * 0.92 + dt * 1000 * 0.08;
        fps = 1000 / frameMs;
      }
      if (!paused && dt > 0) {
        if (diverged) {
          if (performance.now() - diverged > 1600) reset();
        } else {
          acc = Math.min(acc + dt, 1.5 * H); // at most one step a frame: slow machines slow the sim down, never spiral
          while (acc >= H * 0.999) {
            acc -= H;
            if (solver === "implicit") stepPD();
            else stepExplicit();
            if (diverged) break;
          }
        }
      }
      noteT = Math.max(0, noteT - dt);
      for (let j = 0; j < NV; j++) if (colHeat[j] > 0) colHeat[j] = Math.max(0, colHeat[j] - dt * 0.8);

      p.clear();
      const sideCols = Math.ceil(285 / p.cw);
      const viewW = p.cols - sideCols;
      scene.begin(p, 0, viewW, p.rows);
      normals();
      for (let i = 0; i < NV; i++) cam.projectInto(x[3 * i], x[3 * i + 1], x[3 * i + 2], SX, 3 * i);
      shade();
      // floor, shadows, ball, cloth
      grid(scene, [0, 0, -0.2], 1.9, 0.2, [150, 146, 138]);
      if (!diverged)
        for (let t = 0; t < NT; t++) {
          if (!triAlive[t]) continue;
          const a = 3 * tri[3 * t], bb = 3 * tri[3 * t + 1], c = 3 * tri[3 * t + 2];
          shadowTri(x[a], x[a + 1], x[a + 2], x[bb], x[bb + 1], x[bb + 2], x[c], x[c + 1], x[c + 2], viewW);
        }
      const bv = ballMesh.v;
      for (const fc of ballMesh.f)
        for (let k = 1; k + 1 < fc.length; k++) {
          const A = bv[fc[0]], B = bv[fc[k]], Cc = bv[fc[k + 1]];
          shadowTri(A[0] + ball[0], A[1] + ball[1], A[2] + ball[2], B[0] + ball[0], B[1] + ball[1], B[2] + ball[2], Cc[0] + ball[0], Cc[1] + ball[1], Cc[2] + ball[2], viewW);
        }
      scene.mesh(ballMesh, T(ball[0], ball[1], ball[2]), lookBall);
      rasterCloth(viewW);
      // loose particles (torn free) as specks
      for (let i = 0; i < NV; i++) if (!tcount[i]) scene.glyphS([SX[3 * i], SX[3 * i + 1], SX[3 * i + 2]], "·", rgb(FRONT[0], 0.9), 0.01);
      let nPins = 0;
      for (let i = 0; i < NV; i++) nPins += pinned[i];
      for (let i = 0; i < NV; i++)
        if (pinned[i]) {
          const o = 3 * i;
          scene.glyph([pinTarget[o], pinTarget[o + 1], pinTarget[o + 2]], "o", C.acc, 0.05);
          if (nPins <= 4) scene.line([pinTarget[o], pinTarget[o + 1] + 0.02, pinTarget[o + 2]], [pinTarget[o], pinTarget[o + 1] + 0.16, pinTarget[o + 2]], "|", "#8b857a", 0.04);
        }
      if (grabbed >= 0) {
        const o = 3 * grabbed;
        scene.line([x[o], x[o + 1], x[o + 2]], [grabT[0], grabT[1], grabT[2]], "·", C.green, 0.08);
        scene.glyph([grabT[0], grabT[1], grabT[2]], "+", C.green, 0.1);
      }
      scene.resolve(p, { fog: [cam.dist - 0.5, cam.dist + 4], edgeK: 0.1, x1: viewW });
      if (lightTheme()) inkOnPaper(p, viewW);
      if (diverged) {
        const msg = ` explicit Euler diverged: h/${subs} = ${(H / subs * 1000).toFixed(2)} ms > ${(hCrit * 1000).toFixed(2)} ms · resetting `;
        p.text(Math.max(0, Math.round(viewW / 2 - msg.length / 2)), 2, msg, "#ff8a5c");
      }

      // the factor's sparsity, columns touched by the latest update lit up
      // square in pixels: a column holds 2 dots of cw/2, a row 4 dots of ch/4
      const sh = Math.max(8, Math.min(16, Math.floor((p.rows * p.ch - 470) / p.ch) - 2));
      const sw = Math.round((sh * p.ch) / p.cw);
      const sx0 = viewW + 4, sy0 = p.rows - sh - 2;
      if (sw < sideCols - 4) {
        drawSpy(p, sx0, sy0, sw, sh);
        p.text(sx0, sy0 + sh + 1, `L (${ordering === "nd" ? "ND" : "natural"}), nnz ${k3(chol.nnzL)}`, C.dim);
      }
      p.flush();
    },
  };
}
