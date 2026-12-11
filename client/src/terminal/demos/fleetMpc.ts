import { rgb, type RGB, type Vec3 } from "../pane";
import { Scene, grid } from "../render3d";
import { C, PALETTE, type Demo } from "./types";

// Exact and certified team reduction for formation MPC (Kadosh, Samuelson, Fairbanks).
// A fleet of drones and cars runs a real (small) condensed MPC: horizon 8 at h = 0.2 s,
// tracking a shared moving reference with a displacement formation cost of weight
// 1/distance on the sensing graph. Color refinement finds the coarsest almost-equitable
// teams; the team program has one vehicle per team and members copy its input, plus a
// local LQR feedback toward formation (Algorithm 1). The certificate η = Σ_c ½ g_cᵀ H_S,c⁻¹ g_c
// bounds the gap without the centralized plan; s splits the team of largest η_c.

const H = 0.2, NH = 8;
const ND = 72, NC = 24, NV = ND + NC; // drones, cars
type Kind = 0 | 1; // 0 drone, 1 car
const KIND: Kind[] = [...Array(NV)].map((_, i) => (i < ND ? 0 : 1));
const BETA = 0.3, RW = [0.1, 0.2];

type V2 = [number, number];

/* ───────── per-type condensed model, one axis: p_k = F x0 + G u ───────── */
function model(kind: Kind) {
  const A = kind === 0 ? [1, H, 0, 1] : (() => {
    const e = Math.exp(-BETA * H);
    return [1, (1 - e) / BETA, 0, e];
  })();
  const B = kind === 0 ? [(H * H) / 2, H] : (() => {
    const e = Math.exp(-BETA * H);
    return [H / BETA - (1 - e) / (BETA * BETA), (1 - e) / BETA];
  })();
  const F = new Float64Array(NH * 2), G = new Float64Array(NH * NH);
  // A^k
  let M = [1, 0, 0, 1];
  const mul = (X: number[], Y: number[]) => [X[0] * Y[0] + X[1] * Y[2], X[0] * Y[1] + X[1] * Y[3], X[2] * Y[0] + X[3] * Y[2], X[2] * Y[1] + X[3] * Y[3]];
  const pows: number[][] = [];
  for (let k = 0; k <= NH; k++) pows.push(M), (M = mul(M, A));
  for (let k = 1; k <= NH; k++) {
    F[(k - 1) * 2] = pows[k][0];
    F[(k - 1) * 2 + 1] = pows[k][1];
    for (let s = 0; s < k; s++) {
      const P = pows[k - 1 - s];
      G[(k - 1) * NH + s] = P[0] * B[0] + P[1] * B[1];
    }
  }
  // discrete LQR for the local feedback K (Q = diag(1, 0.2), R = type weight)
  let P = [1, 0, 0, 1];
  let K = [0, 0];
  const R = RW[kind];
  for (let it = 0; it < 400; it++) {
    const BtP = [B[0] * P[0] + B[1] * P[2], B[0] * P[1] + B[1] * P[3]];
    const s = R + BtP[0] * B[0] + BtP[1] * B[1];
    const BtPA = [BtP[0] * A[0] + BtP[1] * A[2], BtP[0] * A[1] + BtP[1] * A[3]];
    K = [BtPA[0] / s, BtPA[1] / s];
    const Acl = [A[0] - B[0] * K[0], A[1] - B[0] * K[1], A[2] - B[1] * K[0], A[3] - B[1] * K[1]];
    const AtPA = mul(mul([Acl[0], Acl[2], Acl[1], Acl[3]], P), Acl);
    P = [1 + AtPA[0] + R * K[0] * K[0], AtPA[1] + R * K[0] * K[1], AtPA[2] + R * K[1] * K[0], 0.2 + AtPA[3] + R * K[1] * K[1]];
  }
  return { F, G, K, R };
}
const MODELS = [model(0), model(1)];

/* ───────── a program over "entities" (vehicles or teams), one axis ───────── */
type Prog = { n: number; kind: Kind[]; m: number[]; adj: [number, number][][] };

function positions(pr: Prog, u: Float64Array, x0: Float64Array | null, out: Float64Array) {
  for (let e = 0; e < pr.n; e++) {
    const { F, G } = MODELS[pr.kind[e]];
    for (let k = 0; k < NH; k++) {
      let s = x0 ? F[k * 2] * x0[2 * e] + F[k * 2 + 1] * x0[2 * e + 1] : 0;
      for (let j = 0; j <= k; j++) s += G[k * NH + j] * u[e * NH + j];
      out[e * NH + k] = s;
    }
  }
}
/** ∇V(u); with x0 = null and c = null this is the Hessian product */
function grad(pr: Prog, u: Float64Array, x0: Float64Array | null, c: Float64Array | null, out: Float64Array, P: Float64Array) {
  positions(pr, u, x0, P);
  const r = new Float64Array(NH);
  for (let e = 0; e < pr.n; e++) {
    const { G, R } = MODELS[pr.kind[e]];
    const m = pr.m[e];
    for (let k = 0; k < NH; k++) {
      let s = m * (P[e * NH + k] - (c ? c[k] : 0));
      for (const [f, w] of pr.adj[e]) s += w * (P[e * NH + k] - P[f * NH + k]);
      r[k] = s;
    }
    for (let j = 0; j < NH; j++) {
      let s = m * R * u[e * NH + j];
      for (let k = j; k < NH; k++) s += G[k * NH + j] * r[k];
      out[e * NH + j] = s;
    }
  }
}
function value(pr: Prog, u: Float64Array, x0: Float64Array, c: Float64Array) {
  const P = new Float64Array(pr.n * NH);
  positions(pr, u, x0, P);
  let v = 0;
  for (let e = 0; e < pr.n; e++) {
    const m = pr.m[e], R = MODELS[pr.kind[e]].R;
    for (let k = 0; k < NH; k++) {
      v += 0.5 * m * ((P[e * NH + k] - c[k]) ** 2 + R * u[e * NH + k] ** 2);
      for (const [f, w] of pr.adj[e]) if (f > e) v += 0.5 * w * (P[e * NH + k] - P[f * NH + k]) ** 2;
    }
  }
  return v;
}
/** conjugate gradients on H u = b */
function cg(pr: Prog, b: Float64Array) {
  const n = b.length, x = new Float64Array(n), r = b.slice(), p = b.slice(), Ap = new Float64Array(n), tmp = new Float64Array(n);
  let rr = r.reduce((a, v) => a + v * v, 0);
  const tol = rr * 1e-22 + 1e-30;
  for (let it = 0; it < 400 && rr > tol; it++) {
    grad(pr, p, null, null, Ap, tmp);
    let pAp = 0;
    for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
    const a = rr / pAp;
    let rr2 = 0;
    for (let i = 0; i < n; i++) (x[i] += a * p[i]), (r[i] -= a * Ap[i]), (rr2 += r[i] * r[i]);
    const beta = rr2 / rr;
    rr = rr2;
    for (let i = 0; i < n; i++) p[i] = r[i] + beta * p[i];
  }
  return x;
}
function solve(pr: Prog, x0: Float64Array, c: Float64Array) {
  const g0 = new Float64Array(pr.n * NH), P = new Float64Array(pr.n * NH);
  grad(pr, new Float64Array(pr.n * NH), x0, c, g0, P);
  for (let i = 0; i < g0.length; i++) g0[i] = -g0[i];
  return cg(pr, g0);
}

/* ───────── formations: designed to admit exact teams ───────── */
type Formation = { name: string; slots: V2[]; radius: number };
const ring = (n: number, r: number, off = 0): V2[] => [...Array(n)].map((_, i) => [r * Math.cos((2 * Math.PI * i) / n + off), r * Math.sin((2 * Math.PI * i) / n + off)]);
const FORMATIONS: Formation[] = [
  { name: "ring stack", slots: [...ring(24, 3.0), ...ring(24, 4.1), ...ring(24, 5.2), ...ring(24, 6.4)], radius: 1.45 },
  { name: "escort", slots: [...ring(24, 4.1), ...ring(24, 5.3), ...ring(24, 6.5), ...ring(24, 2.7)], radius: 1.9 },
  {
    name: "rosette",
    slots: [...[...Array(ND)].map((_, i): V2 => {
      const spoke = i % 12, k = (i / 12) | 0, a = (spoke / 12) * Math.PI * 2, r = 1.6 + k * 0.85;
      return [r * Math.cos(a), r * Math.sin(a)];
    }), ...ring(NC, 6.6, Math.PI / 24)],
    radius: 1.3,
  },
  {
    name: "lattice",
    slots: [...[...Array(ND)].map((_, i): V2 => [((i % 12) - 5.5) * 1.25, (((i / 12) | 0) - 2.5) * 1.25]), ...[...Array(NC)].map((_, i): V2 => [((i % 12) - 5.5) * 1.25, i < 12 ? -4.4 : 4.4])],
    radius: 1.8,
  },
];

function sensingGraph(slots: V2[], radius: number) {
  const adj: [number, number][][] = slots.map(() => []);
  for (let i = 0; i < NV; i++)
    for (let j = i + 1; j < NV; j++) {
      const d = Math.hypot(slots[i][0] - slots[j][0], slots[i][1] - slots[j][1]);
      if (d < radius) {
        const w = 1 / d;
        adj[i].push([j, w]);
        adj[j].push([i, w]);
      }
    }
  return adj;
}

/** coarsest almost equitable partition refining the vehicle types (color refinement on weighted degrees) */
function colorRefine(adj: [number, number][][]) {
  let col = KIND.map(k => k as number);
  for (let round = 0; round < NV; round++) {
    const sig = col.map((c, i) => {
      const into = new Map<number, number>();
      for (const [j, w] of adj[i]) if (col[j] !== c) into.set(col[j], (into.get(col[j]) ?? 0) + w);
      return c + "|" + [...into.entries()].sort((a, b) => a[0] - b[0]).map(([k, v]) => k + ":" + v.toFixed(6)).join(",");
    });
    const ids = new Map<string, number>();
    const next = sig.map(s => (ids.has(s) ? ids.get(s)! : (ids.set(s, ids.size), ids.size - 1)));
    const before = new Set(col).size;
    col = next;
    if (ids.size === before) break;
  }
  return col;
}

function kmeansTeams(slots: V2[], perKind: [number, number]) {
  const col = new Array(NV).fill(0);
  let base = 0;
  for (const kind of [0, 1] as Kind[]) {
    const ids = [...Array(NV).keys()].filter(i => KIND[i] === kind);
    const k = perKind[kind];
    let cent = ids.filter((_, t) => t % Math.floor(ids.length / k) === 0).slice(0, k).map(i => [...slots[i]] as V2);
    for (let it = 0; it < 20; it++) {
      for (const i of ids) {
        let b = 0, bd = Infinity;
        cent.forEach((c, t) => {
          const d = (slots[i][0] - c[0]) ** 2 + (slots[i][1] - c[1]) ** 2;
          if (d < bd) (bd = d), (b = t);
        });
        col[i] = base + b;
      }
      cent = cent.map((c, t) => {
        const m = ids.filter(i => col[i] === base + t);
        return m.length ? [m.reduce((a, i) => a + slots[i][0], 0) / m.length, m.reduce((a, i) => a + slots[i][1], 0) / m.length] : c;
      });
    }
    base += k;
  }
  return col;
}

const teamColor = (c: number): RGB => {
  if (c < PALETTE.length) return PALETTE[c];
  const h = (c * 0.618034) % 1, s = 0.55, l = 0.7;
  const f = (n: number) => {
    const k = (n + h * 12) % 12;
    return 255 * (l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1)));
  };
  return [f(0), f(8), f(4)];
};

export function fleetMpcDemo(): Demo {
  let form = 0, irregular = false, autoRefine = false;
  let slots: V2[] = [], adj: [number, number][][] = [], team: number[] = [], nTeams = 0, crTeams = 0;
  // vehicle state: deviation from slot (δ) and velocity, per axis
  const pos: V2[] = [...Array(NV)].map(() => [(Math.random() - 0.5) * 20, (Math.random() - 0.5) * 12]);
  const vel: V2[] = [...Array(NV)].map(() => [0, 0]);
  const u: V2[] = [...Array(NV)].map(() => [0, 0]);
  let center: V2 = [0, 0], dragCenter: V2 | null = null, time = 0, sample = 0;
  let eta = 0, etaC: number[] = [], W = 1, gap = NaN, tTeam = 0, tFleet = 0, splits = 0, note = "";
  let steps: Float64Array[] = []; // per vehicle: −(H_S⁻¹ g)_i over both axes, for 2-means splitting
  let worldW = 30, worldH = 18;

  const setFormation = () => {
    const f = FORMATIONS[form];
    slots = f.slots.map(s => (irregular ? [s[0] + (Math.random() - 0.5) * 0.7, s[1] + (Math.random() - 0.5) * 0.7] : [...s]) as V2);
    adj = sensingGraph(slots, f.radius);
    const cr = colorRefine(adj);
    crTeams = new Set(cr).size;
    if (crTeams > 24) {
      team = kmeansTeams(slots, [4, 2]);
      note = `refinement: ${crTeams} teams → k-means`;
    } else {
      team = cr;
      note = `color refinement: ${crTeams} teams`;
    }
    nTeams = new Set(team).size;
    splits = 0;
  };
  setFormation();

  const centerAt = (t: number): V2 => (dragCenter ? dragCenter : [worldW * 0.2 * Math.sin(t * 0.12), worldH * 0.1 * Math.sin(t * 0.24)]);

  /** one MPC sample: team program, lift, certificate, centralized comparison */
  const plan = () => {
    const members: number[][] = [...Array(nTeams)].map(() => []);
    team.forEach((c, i) => members[c].push(i));
    const tKind = members.map(m => KIND[m[0]]);
    // quotient graph: edge weights summed between teams, edges inside teams dropped
    const qa = new Map<string, number>();
    for (let i = 0; i < NV; i++) for (const [j, w] of adj[i]) if (team[i] < team[j]) qa.set(team[i] + "," + team[j], (qa.get(team[i] + "," + team[j]) ?? 0) + w);
    const tAdj: [number, number][][] = members.map(() => []);
    for (const [k, w] of qa) {
      const [a, b] = k.split(",").map(Number);
      tAdj[a].push([b, w]);
      tAdj[b].push([a, w]);
    }
    const teamProg: Prog = { n: nTeams, kind: tKind, m: members.map(m => m.length), adj: tAdj };
    const fleetProg: Prog = { n: NV, kind: KIND, m: new Array(NV).fill(1), adj };
    let e = 0;
    const ec = new Array(nTeams).fill(0);
    let Wv = 0, V0 = 0;
    steps = [...Array(NV)].map(() => new Float64Array(2 * NH));
    let tt = 0, tf = 0;
    for (let ax = 0; ax < 2; ax++) {
      const c = new Float64Array(NH);
      for (let k = 0; k < NH; k++) c[k] = centerAt(time + (k + 1) * H)[ax];
      // x̃: the nearest states in formation, each member's deviation replaced by its team mean (Eq. 7)
      const xt = new Float64Array(2 * nTeams);
      members.forEach((m, t) => {
        for (const i of m) (xt[2 * t] += pos[i][ax] - slots[i][ax]), (xt[2 * t + 1] += vel[i][ax]);
        xt[2 * t] /= m.length;
        xt[2 * t + 1] /= m.length;
      });
      const t0 = performance.now();
      const v = solve(teamProg, xt, c);
      tt += performance.now() - t0;
      // members copy the team input, plus local feedback toward formation
      const xf = new Float64Array(2 * NV), uh = new Float64Array(NV * NH);
      for (let i = 0; i < NV; i++) {
        const t = team[i];
        xf[2 * i] = xt[2 * t];
        xf[2 * i + 1] = xt[2 * t + 1];
        for (let k = 0; k < NH; k++) uh[i * NH + k] = v[t * NH + k];
        const K = MODELS[KIND[i]].K;
        const ep = pos[i][ax] - slots[i][ax] - xt[2 * t], ev = vel[i][ax] - xt[2 * t + 1];
        u[i][ax] = v[t * NH] - K[0] * ep - K[1] * ev;
      }
      // certificate (Lemma 1): g = ∇V at the lifted plan, η_c = ½ g_cᵀ H_S,c⁻¹ g_c
      const g = new Float64Array(NV * NH), P = new Float64Array(NV * NH);
      grad(fleetProg, uh, xf, c, g, P);
      members.forEach((m, t) => {
        const local = new Map(m.map((i, k) => [i, k]));
        const sub: Prog = {
          n: m.length,
          kind: m.map(i => KIND[i]),
          m: m.map(() => 1),
          adj: m.map(i => adj[i].filter(([j]) => local.has(j)).map(([j, w]) => [local.get(j)!, w] as [number, number])),
        };
        const gc = new Float64Array(m.length * NH);
        m.forEach((i, k) => gc.set(g.subarray(i * NH, i * NH + NH), k * NH));
        const y = cg(sub, gc);
        let s = 0;
        for (let k = 0; k < gc.length; k++) s += gc[k] * y[k];
        ec[t] += 0.5 * s;
        m.forEach((i, k) => steps[i].set(y.subarray(k * NH, k * NH + NH), ax * NH));
      });
      Wv += value(fleetProg, uh, xf, c);
      // the centralized plan, only to show the true gap next to the certificate
      const t1 = performance.now();
      const u0 = solve(fleetProg, xf, c);
      tf += performance.now() - t1;
      V0 += value(fleetProg, u0, xf, c);
    }
    for (const x of ec) e += x;
    eta = Math.max(0, e);
    etaC = ec;
    W = Wv;
    gap = Math.max(0, Wv - V0);
    tTeam = tTeam ? tTeam * 0.8 + tt * 0.2 : tt;
    tFleet = tFleet ? tFleet * 0.8 + tf * 0.2 : tf;
  };

  /** split the team of largest η_c in two, by 2-means of its members' steps */
  const split = () => {
    let best = -1;
    etaC.forEach((v, t) => {
      if (best < 0 || v > etaC[best]) best = t;
    });
    const m = team.map((t, i) => (t === best ? i : -1)).filter(i => i >= 0);
    if (best < 0 || m.length < 2 || etaC[best] < 1e-9 * Math.max(1, W)) {
      note = "every certificate is ≈ 0: nothing to split";
      return;
    }
    const d = (a: Float64Array, b: Float64Array) => a.reduce((s, v, k) => s + (v - b[k]) ** 2, 0);
    let A = steps[m[0]], B = steps[m[0]];
    for (const i of m) if (d(steps[i], A) > d(B, A)) B = steps[i];
    for (const i of m) if (d(steps[i], B) > d(A, B)) A = steps[i];
    let side = m.map(i => d(steps[i], A) <= d(steps[i], B));
    for (let it = 0; it < 10; it++) {
      const mean = (s: boolean) => {
        const ids = m.filter((_, k) => side[k] === s);
        const o = new Float64Array(2 * NH);
        for (const i of ids) for (let k = 0; k < o.length; k++) o[k] += steps[i][k] / ids.length;
        return o;
      };
      A = mean(true);
      B = mean(false);
      side = m.map(i => d(steps[i], A) <= d(steps[i], B));
    }
    if (side.every(Boolean) || !side.some(Boolean)) side = m.map((_, k) => k < m.length / 2);
    m.forEach((i, k) => {
      if (!side[k]) team[i] = nTeams;
    });
    nTeams++;
    splits++;
    note = `split team ${best + 1}: ${side.filter(Boolean).length} + ${side.filter(x => !x).length} vehicles`;
    plan();
  };

  // 3D view: formation coordinates on the floor (x, z), drones at altitude, cars on the ground
  const scene = new Scene();
  const cam = scene.cam;
  cam.pitch = 0.62;
  cam.dist = 11;
  cam.yaw = 0.5;
  const K3 = 0.62, ALT = 2.4;
  let spin = true, top = false;
  // drones fly the three inner rings as a stack of altitudes; cars drive the outer ring
  const alt = (i: number) => (KIND[i] === 0 ? ALT - 0.9 + 0.75 * ((i / 24) | 0) + 0.08 * Math.sin(time * 1.7 + i) : 0);
  const to3 = (x: V2, i = -1): Vec3 => [x[0] * K3, i >= 0 ? alt(i) : 0, x[1] * K3];
  const trail: Vec3[][] = [...Array(NV)].map(() => []);
  const toWorld = (cx: number, cy: number): V2 | null => {
    const w = cam.pick(cx, cy, 0);
    if (!w) return null;
    const lim = (v: number, m: number) => Math.max(-m, Math.min(m, v));
    return [lim(w[0] / K3, 7), lim(w[2] / K3, 5)];
  };

  return {
    rows: 40,
    fontSize: 10,
    keys: "drag: move the reference · ←/→: orbit · v: 3D / top · space: spin · s: split largest-η team · p: irregular · f: formation · a: auto-refine · q: quit",
    status() {
      return `fleet · ${ND} drones + ${NC} cars · ${FORMATIONS[form].name}${irregular ? " (irregular)" : ""} · ${nTeams} teams · η/W ${(eta / Math.max(W, 1e-12)).toExponential(1)}`;
    },
    summary: () => `${NV} vehicles planned as ${nTeams} teams; certificate η/W = ${(eta / Math.max(W, 1e-12)).toExponential(1)}${splits ? ` after ${splits} splits` : ""}.`,
    onKey(k) {
      if (k === "s") split();
      else if (k === "p") (irregular = !irregular), setFormation(), plan();
      else if (k === "f" || k === "n") (form = (form + 1) % FORMATIONS.length), setFormation(), plan();
      else if (k === "a") (autoRefine = !autoRefine), (note = autoRefine ? "auto-refine: split while η > 0.02·W + δ" : "auto-refine off");
      else if (k === "ArrowLeft") (cam.yaw -= 0.25), (spin = false);
      else if (k === "ArrowRight") (cam.yaw += 0.25), (spin = false);
      else if (k === "v") top = !top;
      else if (k === " ") spin = !spin;
      else return false;
      return true;
    },
    onDown(x, y) {
      dragCenter = toWorld(x, y) ?? dragCenter;
    },
    onDrag(_dx, _dy, x, y) {
      dragCenter = toWorld(x, y) ?? dragCenter;
    },
    onWheel(dy) {
      cam.dist = Math.max(7, Math.min(20, cam.dist * (1 + dy * 0.001)));
    },
    side() {
      const share = etaC.map((v, t) => [v, t] as [number, number]).sort((a, b) => b[0] - a[0]).slice(0, 4);
      const rel = eta / Math.max(W, 1e-12);
      const exact = rel < 1e-8;
      const vars = (n: number) => `${n * NH * 2}`;
      return [
        ["team reduction for formation MPC", C.acc],
        [`${ND} drones ○ + ${NC} cars ■`],
        ["sensing graph, edge weight 1/d"],
        [""],
        [note.slice(0, 35), C.ink],
        [`${nTeams} teams${splits ? ` (${splits} splits)` : ""}, one vehicle each`],
        [`vars   ${vars(nTeams).padStart(5)}  vs fleet ${vars(NV)}`],
        [`solve  ${tTeam.toFixed(2).padStart(5)} ms vs fleet ${tFleet.toFixed(1)} ms`, C.green],
        [`       ${(tFleet / Math.max(tTeam, 1e-3)).toFixed(0)}× here (this browser)`],
        [""],
        ["certificate, from the team solve"],
        [`η/W   ${exact ? "0 (exact teams)" : rel.toExponential(2)}`, exact ? C.green : C.acc],
        [`γ/W   ${exact ? "0" : (gap / Math.max(W, 1e-12)).toExponential(2)}  true gap`],
        ...(exact ? [["almost equitable: nothing lost"] as [string]] : [[`η/γ   ${(eta / Math.max(gap, 1e-15)).toFixed(2)}  (never below 1)`] as [string]]),
        ...(exact ? [] : [["largest η_c  (s splits it)"] as [string]]),
        ...(exact ? [] : share).map(([v, t]) => [`  team ${String(t + 1).padStart(2)}  ${"█".repeat(Math.max(0, Math.min(16, Math.round((16 * v) / Math.max(eta, 1e-15)))))}`, rgb(teamColor(t))] as [string, string]),
        [""],
        ["paper: 1,024 vehicles, 17–677×;"],
        ["η median 1.86× the true gap."],
        ["here: no input limits, h = 0.2 s,"],
        ["horizon 8; illustrative."],
      ];
    },
    frame(p, dt) {
      time += dt;
      const sideCols = Math.ceil(285 / p.cw);
      sample += dt;
      if (sample >= H || !etaC.length) {
        sample = 0;
        plan();
        if (autoRefine) for (let k = 0; k < 4 && eta > 0.02 * W + 1e-6; k++) split();
      }
      // continuous-time vehicles with the held input (drag on cars)
      for (let i = 0; i < NV; i++)
        for (let ax = 0; ax < 2; ax++) {
          const a = u[i][ax] - (KIND[i] ? BETA * vel[i][ax] : 0);
          vel[i][ax] += a * dt;
          pos[i][ax] += vel[i][ax] * dt;
        }
      center = centerAt(time);

      p.clear();
      if (spin) cam.yaw += dt * 0.08;
      cam.pitch += ((top ? 1.45 : 0.62) - cam.pitch) * Math.min(1, dt * 4);
      scene.begin(p, 0, p.cols - sideCols - 1, p.rows);
      grid(scene, [0, 0, 0], 9, 1.5, [150, 146, 138]);
      // sensing graph, between the vehicles as they move
      for (let i = 0; i < NV; i++)
        for (const [j] of adj[i]) {
          if (j < i) continue;
          if (team[i] !== team[j] || KIND[i] !== KIND[j] || Math.abs(alt(i) - alt(j)) > 0.3) continue;
          scene.line(to3(pos[i], i), to3(pos[j], j), "·", rgb(teamColor(team[i]), 0.22), -0.05);
        }
      // the shared reference on the floor
      const c3 = to3(center);
      scene.line([c3[0] - 0.45, 0, c3[2]], [c3[0] + 0.45, 0, c3[2]], "-", C.acc, 0.1);
      scene.line([c3[0], 0, c3[2] - 0.45], [c3[0], 0, c3[2] + 0.45], "|", C.acc, 0.1);
      scene.glyph(c3, "+", C.acc, 0.12);
      for (let i = 0; i < NV; i++) {
        const v = to3(pos[i], i);
        const tc = teamColor(team[i]);
        const tr = trail[i];
        tr.push(v);
        if (tr.length > 14) tr.shift();
        for (let k = 0; k < tr.length - 1; k += 2) scene.glyph(tr[k], "·", rgb(tc, 0.12 + (0.4 * k) / tr.length), -0.01);
        if (KIND[i] === 1) {
          scene.glyph(v, "■", rgb(tc, 1.05), 0.3);
          continue;
        }
        scene.glyph([v[0], 0, v[2]], ".", "#3b3934", -0.03); // shadow on the floor
        const s3 = cam.project(v);
        const near = Math.max(0, Math.min(1, (cam.dist + 4 - s3[2]) / 8));
        const ch = near > 0.75 ? "@" : near > 0.5 ? "O" : near > 0.25 ? "o" : "°";
        scene.glyphS([s3[0], s3[1], s3[2] - 0.3], ch, rgb(tc, 0.55 + 0.6 * near));
        // rotor arms, when close enough to see them
        if (near > 0.45) {
          scene.glyphS([s3[0] - 1, s3[1], s3[2] - 0.29], "-", rgb(tc, 0.45 + 0.4 * near));
          scene.glyphS([s3[0] + 1, s3[1], s3[2] - 0.29], "-", rgb(tc, 0.45 + 0.4 * near));
        }
      }
      scene.resolve(p, { edges: false, x1: p.cols - sideCols - 1 });
      p.text(1, 0, `${FORMATIONS[form].name}${irregular ? " · irregular (perturbed slots)" : " · designed"} · colors = teams`, C.dim);
      p.text(1, p.rows - 2, irregular ? "s → split the team with the largest certificate" : "p → perturb the formation and watch the certificate", C.green);
      p.flush();
    },
  };
}
