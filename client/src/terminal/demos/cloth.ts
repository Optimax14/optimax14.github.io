import { flipLightness, rgb, type Pane, type RGB } from "../pane";
import { perfLevel } from "../../lib/perf";
import { Scene, sphere as sphereMesh, grid, T } from "../render3d";
import { C, type Demo } from "./types";
import {
  BALL_R, H, N, NV, PIN_SETS, SIM_KEYS, SIZE, SP, THICK, WIND_NAME, Y0,
  at, clothTris, createClothSim, pinsFor, type ClothMsg, type ClothSnap,
} from "./clothSim";

// Cloth by projective dynamics, with a sparse Cholesky factor kept up to date by
// rank-one updates (the physics and its notes are in clothSim.ts). The simulation runs
// in a Web Worker (cloth.worker.ts): each frame this side asks for one step and draws the
// newest positions it has, so the solves never hold up the page. Without workers (or if
// the worker fails) the same simulation runs here, synchronously.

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

/** something that runs the simulation: a worker, or the same code in this thread */
interface Link {
  post(m: ClothMsg): void;
  close(): void;
}

function localLink(onSnap: (s: ClothSnap) => void): Link {
  const sim = createClothSim();
  let closed = false;
  return {
    post(m) {
      if (closed) return;
      const s = sim.handle(m);
      if (s) onSnap(s);
    },
    close: () => void (closed = true),
  };
}

function workerLink(onSnap: (s: ClothSnap) => void, onFail: () => void): Link | null {
  if (typeof Worker === "undefined") return null;
  let w: Worker;
  try {
    w = new Worker(new URL("./cloth.worker.ts", import.meta.url), { type: "module" });
  } catch {
    return null;
  }
  w.onmessage = e => onSnap(e.data as ClothSnap);
  w.onerror = e => (e.preventDefault(), w.terminate(), onFail());
  return { post: m => w.postMessage(m), close: () => w.terminate() };
}

export function clothDemo(): Demo {
  const tri = clothTris();
  const NT = tri.length / 3;

  // ── what the simulation last reported ──
  // Until its first snapshot (it is still factoring), draw the sheet as it starts: flat, pinned.
  let x = new Float64Array(3 * NV);
  for (let r = 0; r < N; r++)
    for (let c = 0; c < N; c++) {
      const i = 3 * at(r, c);
      x[i] = -SIZE / 2 + c * SP;
      x[i + 1] = Y0;
      x[i + 2] = -0.8 + r * SP;
    }
  let pins = new Float64Array(0);
  {
    const p0 = [...pinsFor(0)];
    pins = new Float64Array(4 * p0.length);
    p0.forEach((i, k) => pins.set([i, x[3 * i], x[3 * i + 1], x[3 * i + 2]], 4 * k));
  }
  const triAlive = new Uint8Array(NT).fill(1);
  let ball: [number, number, number] = [0.12, 0.5, -0.08];
  let simGrabbed = -1;
  let st: ClothSnap["st"] | null = null;
  let spy: { Lp: Int32Array; Li: Int32Array } | null = null;
  let colHeat = new Float32Array(NV);
  let spyOcc: Uint8Array | null = null, spyG = 0;
  let note = "", noteT = 0;
  let fps = 60, frameMs = 16.7;

  const nrm = new Float64Array(3 * NV), tcount = new Uint8Array(NV);

  const onSnap = (s: ClothSnap) => {
    inflight = false;
    x = s.x;
    pins = s.pins;
    ball = s.ball;
    simGrabbed = s.grabbed;
    st = s.st;
    if (s.tri) triAlive.set(s.tri);
    if (s.spy) (spy = s.spy), (spyOcc = null), (colHeat = new Float32Array(NV));
    if (s.heat) for (const q of s.heat) colHeat[q] = 1;
    if (s.note) (note = s.note), (noteT = 2.5);
  };

  // the link: a worker when possible; on failure, start over in this thread
  let inflight = false, disposed = false;
  let link: Link;
  const goLocal = () => {
    inflight = false;
    if (!disposed) link = localLink(onSnap);
  };
  link = workerLink(onSnap, goLocal) ?? localLink(onSnap);
  link.post({ t: "snap" });
  let pendingDt = 0;

  // grab / cut / orbit (picking happens here, on what is drawn)
  let mode: "none" | "grab" | "orbit" | "slash" = "none";
  let grabDepth = 0, moved = 0, touchedAt = 0;
  const grabT = [0, 0, 0];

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
    if (!spy) return;
    if (!spyOcc || spyG !== G) {
      spyG = G;
      spyOcc = new Uint8Array(G * G);
      const { Lp, Li } = spy;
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

  const k3 = (n: number) => (n >= 1e4 ? (n / 1000).toFixed(0) + "k" : n.toLocaleString("en-US"));
  const ms = (t: number) => (t < 0.1 ? t.toFixed(3) : t < 10 ? t.toFixed(2) : t.toFixed(1));
  // springs: 2 structural + 2 shear per square-ish cell, plus bending every other particle
  const NS = 2 * N * (N - 1) + 2 * (N - 1) * (N - 1) + 2 * N * (N - 2);

  return {
    rows: 58,
    fontSize: 7,
    keys: "drag: grab · click: cut · right-drag: slash · s: solver · p: pins · w: wind · b: ball · o: ordering · [ ]: substeps · t: tearing · space · r · q",
    status() {
      if (!st) return `cloth · ${N}×${N} · factoring…`;
      const sv = st.solver === "implicit" ? `implicit PD, ${st.lastIters} iters, step ${ms(st.tStep)} ms` : `explicit, ${st.subs} substeps${st.diverged ? " · DIVERGED" : `, step ${ms(st.tExplicit)} ms`}`;
      return `cloth · ${N}×${N} · ${sv} · ${PIN_SETS[st.pinSet]} · wind ${WIND_NAME[st.wind]} · ${fps.toFixed(0)} fps${st.paused ? " · paused" : ""}`;
    },
    side() {
      if (!st) return [["cloth · implicit (projective dynamics)", C.acc], [`${N}×${N} particles · ${k3(NS)} springs · h ${(H * 1000).toFixed(1)} ms`], ["› factoring A…", C.ink]];
      const s = st;
      const imp = s.solver === "implicit";
      const need = Math.ceil(H / s.hCrit - 1e-9);
      const lines: [string, string?][] = [
        [imp ? "cloth · implicit (projective dynamics)" : "cloth · explicit (symplectic Euler)", imp ? C.acc : "#e0a040"],
        [`${N}×${N} particles · ${k3(NS)} springs · h ${(H * 1000).toFixed(1)} ms`],
        [`stretch  mean ${(s.stretchMean * 100).toFixed(1)}%  max ${(s.stretchMax * 100).toFixed(0)}%`],
        [noteT > 0 ? "› " + note.slice(0, 36) : imp ? `› every step solves A x = b, ${s.lastIters}×` : "› no solve, but tiny steps", C.ink],
        [""],
        [`A        n ${NV.toLocaleString("en-US")}, nnz ${k3(s.nnzA)}, 3 rhs`],
        [`ordering ${s.ordering === "nd" ? "nested dissection" : "natural (banded)"}  (o)`, C.ink],
        [`nnz(L)   ${k3(s.nnzL)}${s.ordering === "nd" ? `   natural ${k3(s.natNnz)}` : ""}`, C.ink],
        [`factor   ${ms(s.tFactor)} ms, once`],
        [`solve    ${ms(s.tSolve)} ms × ${s.lastIters} per step`, imp ? C.green : C.dim],
        [""],
        ["pins, grabs, tears: rank-one, in place", C.ink],
        [`${s.ups} updates · ${s.downs} downdates · ${ms(s.upMs)} ms`, C.blue],
        [s.last.k ? `last ${s.last.what}: ${s.last.k} × rank-1 in ${ms(s.last.ms)} ms` : `last: ${s.last.what}`, C.blue],
        [`refactor instead: ${ms(s.tFactor)} ms each`],
        [""],
        [imp ? "explicit baseline (s)" : `explicit: ${s.subs} substeps  ([ ])`, imp ? C.ink : "#e0a040"],
        [`stable if h < ~${(s.hCrit * 1000).toFixed(2)} ms → ≥ ${need} substeps`, imp ? undefined : s.subs >= need ? C.green : "#e0a040"],
        [imp ? `implicit: 1 step of ${(H * 1000).toFixed(1)} ms` : s.diverged ? `diverged at t = ${s.divergeAt.toFixed(2)} s` : `step ${ms(s.tExplicit)} ms`, imp ? C.green : s.diverged ? "#e0a040" : C.ink],
        ["timings: this browser (JS, CPU);"],
        ["emendo does these updates on GPUs."],
      ];
      return lines;
    },
    onKey(k) {
      if (!SIM_KEYS.has(k)) return false;
      touchedAt = performance.now();
      if (k === "r") mode = "none";
      link.post({ t: "key", k });
      return true;
    },
    onDown(sx, sy, p, button) {
      touchedAt = performance.now();
      moved = 0;
      if (button === 2) {
        mode = "slash";
        const i = pick(sx, sy, p);
        if (i >= 0) link.post({ t: "cut", i, rad: 0.06 });
        return;
      }
      const i = pick(sx, sy, p);
      if (i < 0) {
        mode = "orbit";
        return;
      }
      mode = "grab";
      grabDepth = SX[3 * i + 2];
      grabT[0] = x[3 * i];
      grabT[1] = x[3 * i + 1];
      grabT[2] = x[3 * i + 2];
      simGrabbed = i;
      link.post({ t: "grab", i, g: grabT.slice() });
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
        link.post({ t: "aim", g: grabT.slice() });
      } else if (mode === "slash") {
        const i = pick(sx, sy, p);
        if (i >= 0) link.post({ t: "cut", i, rad: 0.05 });
      }
    },
    onUp() {
      if (mode === "grab") {
        // a click without a drag cuts where it grabbed
        link.post({ t: "release", cut: moved <= 3 });
        simGrabbed = -1;
      }
      mode = "none";
    },
    onWheel(dy) {
      cam.zoom = Math.max(0.7, Math.min(3, cam.zoom * (dy > 0 ? 0.93 : 1.07)));
    },
    summary() {
      if (!st) return "";
      return `cloth: ${st.steps} implicit steps on one factorization; ${st.ups + st.downs} rank-one updates in place (${ms(st.upMs)} ms in all), against ${ms(st.tFactor)} ms per refactorization.`;
    },
    dispose() {
      disposed = true;
      link.close();
    },
    frame(p, dt) {
      if (dt > 0) {
        frameMs = frameMs * 0.92 + dt * 1000 * 0.08;
        fps = 1000 / frameMs;
        // ask for the next step; draw whatever arrived last (at most one request in flight)
        pendingDt += dt;
        if (!inflight && !disposed) {
          inflight = true;
          const busy = mode === "grab" || performance.now() - touchedAt < 3000;
          link.post({ t: "step", dt: pendingDt, busy, lvl: perfLevel() });
          pendingDt = 0;
        }
      }
      noteT = Math.max(0, noteT - dt);
      for (let j = 0; j < NV; j++) if (colHeat[j] > 0) colHeat[j] = Math.max(0, colHeat[j] - dt * 0.8);
      const diverged = !!st?.diverged;
      const grabbed = mode === "grab" ? simGrabbed : -1;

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
      const nPins = pins.length / 4;
      for (let k = 0; k < pins.length; k += 4) {
        const px = pins[k + 1], py = pins[k + 2], pz = pins[k + 3];
        scene.glyph([px, py, pz], "o", C.acc, 0.05);
        if (nPins <= 4) scene.line([px, py + 0.02, pz], [px, py + 0.16, pz], "|", "#8b857a", 0.04);
      }
      if (grabbed >= 0) {
        const o = 3 * grabbed;
        scene.line([x[o], x[o + 1], x[o + 2]], [grabT[0], grabT[1], grabT[2]], "·", C.green, 0.08);
        scene.glyph([grabT[0], grabT[1], grabT[2]], "+", C.green, 0.1);
      }
      scene.resolve(p, { fog: [cam.dist - 0.5, cam.dist + 4], edgeK: 0.1, x1: viewW });
      if (lightTheme()) inkOnPaper(p, viewW);
      if (diverged && st) {
        const msg = ` explicit Euler diverged: h/${st.subs} = ${((H / st.subs) * 1000).toFixed(2)} ms > ${(st.hCrit * 1000).toFixed(2)} ms · resetting `;
        p.text(Math.max(0, Math.round(viewW / 2 - msg.length / 2)), 2, msg, "#ff8a5c");
      }

      // the factor's sparsity, columns touched by the latest update lit up
      // square in pixels: a column holds 2 dots of cw/2, a row 4 dots of ch/4
      const sh = Math.max(8, Math.min(16, Math.floor((p.rows * p.ch - 470) / p.ch) - 2));
      const sw = Math.round((sh * p.ch) / p.cw);
      const sx0 = viewW + 4, sy0 = p.rows - sh - 2;
      if (sw < sideCols - 4 && st) {
        drawSpy(p, sx0, sy0, sw, sh);
        p.text(sx0, sy0 + sh + 1, `L (${st.ordering === "nd" ? "ND" : "natural"}), nnz ${k3(st.nnzL)}`, C.dim);
      }
      p.flush();
    },
  };
}
