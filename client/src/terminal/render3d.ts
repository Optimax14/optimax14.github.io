// A small 3D scene layer over Pane/Raster: an orbit camera, meshes with
// lighting, depth-tested glyph sprites and lines, and an edge pass that
// outlines silhouettes with direction-aware glyphs ( | / - \ ).

import { Pane, Raster, rgb, type RGB, type Vec3, cross, sub, norm, dot3 } from "./pane";

export type Mesh = { v: Vec3[]; f: number[][] };
/** Affine transform: 3×3 rotation (row major) + translation. */
export type Mat = [number, number, number, number, number, number, number, number, number, number, number, number];

export const I: Mat = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0];
export const T = (x: number, y: number, z: number): Mat => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
export const RX = (a: number): Mat => {
  const c = Math.cos(a), s = Math.sin(a);
  return [1, 0, 0, 0, 0, c, -s, 0, 0, s, c, 0];
};
export const RY = (a: number): Mat => {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, 0, s, 0, 0, 1, 0, 0, -s, 0, c, 0];
};
export const RZ = (a: number): Mat => {
  const c = Math.cos(a), s = Math.sin(a);
  return [c, -s, 0, 0, s, c, 0, 0, 0, 0, 1, 0];
};
export function mul(A: Mat, B: Mat): Mat {
  const o = new Array(12) as Mat;
  for (let r = 0; r < 3; r++) {
    for (let c = 0; c < 3; c++) o[r * 4 + c] = A[r * 4] * B[c] + A[r * 4 + 1] * B[4 + c] + A[r * 4 + 2] * B[8 + c];
    o[r * 4 + 3] = A[r * 4] * B[3] + A[r * 4 + 1] * B[7] + A[r * 4 + 2] * B[11] + A[r * 4 + 3];
  }
  return o;
}
export const chain = (...m: Mat[]) => m.reduce(mul, I);
export const ap = (M: Mat, v: Vec3): Vec3 => [
  M[0] * v[0] + M[1] * v[1] + M[2] * v[2] + M[3],
  M[4] * v[0] + M[5] * v[1] + M[6] * v[2] + M[7],
  M[8] * v[0] + M[9] * v[1] + M[10] * v[2] + M[11],
];

/* ───────── meshes ───────── */

export function box(sx: number, sy: number, sz: number, y0 = -sy / 2): Mesh {
  const x = sx / 2, z = sz / 2;
  const v: Vec3[] = [];
  for (const a of [-x, x]) for (const b of [y0, y0 + sy]) for (const c of [-z, z]) v.push([a, b, c]);
  return { v, f: [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]] };
}

/** Cylinder along +y from y0 to y0+h. */
export function cylinder(r: number, h: number, n = 14, y0 = 0): Mesh {
  const v: Vec3[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    v.push([r * Math.cos(a), y0, r * Math.sin(a)], [r * Math.cos(a), y0 + h, r * Math.sin(a)]);
  }
  const f: number[][] = [];
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    f.push([2 * i, 2 * j, 2 * j + 1, 2 * i + 1]);
  }
  f.push([...Array(n).keys()].map(i => 2 * i), [...Array(n).keys()].map(i => 2 * i + 1).reverse());
  return { v, f };
}

export function sphere(r: number, nu = 12, nv = 8): Mesh {
  const v: Vec3[] = [];
  for (let j = 0; j <= nv; j++) {
    const p = (j / nv) * Math.PI;
    for (let i = 0; i < nu; i++) {
      const t = (i / nu) * Math.PI * 2;
      v.push([r * Math.sin(p) * Math.cos(t), r * Math.cos(p), r * Math.sin(p) * Math.sin(t)]);
    }
  }
  const f: number[][] = [];
  for (let j = 0; j < nv; j++)
    for (let i = 0; i < nu; i++) {
      const a = j * nu + i, b = j * nu + ((i + 1) % nu);
      f.push([a, b, b + nu, a + nu]);
    }
  return { v, f };
}

/** A rectangular beam from a to b, w wide and h tall. */
export function beam(a: Vec3, b: Vec3, w: number, h = w): Mesh {
  const x = norm(sub(b, a));
  let up: Vec3 = Math.abs(x[1]) > 0.95 ? [1, 0, 0] : [0, 1, 0];
  const z = norm(cross(x, up));
  up = cross(z, x);
  const v: Vec3[] = [];
  for (const e of [a, b])
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]])
      v.push([e[0] + up[0] * s * h / 2 + z[0] * t * w / 2, e[1] + up[1] * s * h / 2 + z[1] * t * w / 2, e[2] + up[2] * s * h / 2 + z[2] * t * w / 2]);
  return { v, f: [[0, 1, 2, 3], [4, 7, 6, 5], [0, 4, 5, 1], [1, 5, 6, 2], [2, 6, 7, 3], [3, 7, 4, 0]] };
}

/* ───────── camera + scene ───────── */

export class Camera {
  yaw = 0.7;
  pitch = 0.5;
  dist = 9;
  focal = 1.6;
  target: Vec3 = [0, 0, 0];
  zoom = 1;
  // filled by begin()
  cx = 0; cy = 0; scale = 1; aspect = 0.5;
  private cyw = 1; private syw = 0; private cp = 1; private sp = 0;

  begin(p: Pane, x0 = 0, w = p.cols, h = p.rows) {
    this.cx = x0 + w / 2;
    this.cy = h / 2;
    this.aspect = p.cw / p.ch;
    this.scale = Math.min(w * this.aspect, h) * 0.5 * this.zoom;
    this.cyw = Math.cos(this.yaw); this.syw = Math.sin(this.yaw);
    this.cp = Math.cos(this.pitch); this.sp = Math.sin(this.pitch);
  }
  /** world → [col, row, depth] */
  project(v: Vec3): Vec3 {
    const dx = v[0] - this.target[0], dy = v[1] - this.target[1], dz = v[2] - this.target[2];
    const x = this.cyw * dx - this.syw * dz;
    const zp = this.syw * dx + this.cyw * dz;
    const y = this.cp * dy + this.sp * zp;
    const z = this.dist - this.sp * dy + this.cp * zp;
    const f = (this.focal * this.scale) / Math.max(0.1, z);
    return [this.cx + (x * f) / this.aspect, this.cy - y * f, z];
  }
  projectInto(vx: number, vy: number, vz: number, out: Float64Array, o: number) {
    const dx = vx - this.target[0], dy = vy - this.target[1], dz = vz - this.target[2];
    const x = this.cyw * dx - this.syw * dz;
    const zp = this.syw * dx + this.cyw * dz;
    const y = this.cp * dy + this.sp * zp;
    const z = this.dist - this.sp * dy + this.cp * zp;
    const f = (this.focal * this.scale) / Math.max(0.1, z);
    out[o] = this.cx + (x * f) / this.aspect;
    out[o + 1] = this.cy - y * f;
    out[o + 2] = z;
  }
  eye(): Vec3 {
    const f: Vec3 = [this.cp * this.syw, -this.sp, this.cp * this.cyw];
    return [this.target[0] - this.dist * f[0], this.target[1] - this.dist * f[1], this.target[2] - this.dist * f[2]];
  }
  /** screen cell → point on the plane y = h (or null) */
  pick(sx: number, sy: number, h = 0): Vec3 | null {
    const X = ((sx - this.cx) * this.aspect) / (this.focal * this.scale);
    const Y = (this.cy - sy) / (this.focal * this.scale);
    const den = this.cp * Y - this.sp;
    if (Math.abs(den) < 1e-6) return null;
    const t = (h - this.target[1] - this.sp * this.dist) / den;
    if (t <= 0) return null;
    const x = X * t, y = Y * t, z2 = t - this.dist;
    const zp = this.sp * y + this.cp * z2;
    return [this.target[0] + this.cyw * x + this.syw * zp, h, this.target[2] - this.syw * x + this.cyw * zp];
  }
}

export type Look = { color: RGB; glow?: number };

export class Scene {
  r: Raster | null = null;
  cam = new Camera();
  light: Vec3 = norm([-0.45, 0.85, -0.35]);
  ambient = 0.26;
  /** if set, the key light rides with the camera: up and to the left of the view */
  headlight = false;
  looks: Look[] = [];
  gch: string[] = [];
  gcol: string[] = [];
  private eye: Vec3 = [0, 0, 0];
  private cache = new Map<number, string>();

  /** register a material; returns its tag */
  look(color: RGB, glow = 0) {
    this.looks.push({ color, glow });
    return this.looks.length - 1;
  }

  begin(p: Pane, x0 = 0, w = p.cols, h = p.rows) {
    if (!this.r || this.r.pane !== p) this.r = new Raster(p);
    this.r.reset();
    const n = p.cols * p.rows;
    if (this.gch.length !== n) (this.gch = new Array(n).fill("")), (this.gcol = new Array(n).fill(""));
    else this.gch.fill("");
    this.cam.begin(p, x0, w, h);
    this.eye = this.cam.eye();
    if (this.headlight) {
      const b = norm(sub(this.eye, this.cam.target));
      const right = norm(cross([0, 1, 0], b));
      this.light = norm([b[0] + 0.9 * right[0] * -1 + 0, b[1] + 0.9, b[2] - 0.9 * right[2]]);
    }
  }

  private wbuf = new Float64Array(0);
  private sbuf = new Float64Array(0);

  mesh(m: Mesh, M: Mat | null, tag: number) {
    const r = this.r!;
    const n = m.v.length;
    if (this.wbuf.length < n * 3) (this.wbuf = new Float64Array(n * 3 * 2)), (this.sbuf = new Float64Array(n * 3 * 2));
    const W = this.wbuf, S = this.sbuf, cam = this.cam;
    const A = M ?? I;
    for (let i = 0; i < n; i++) {
      const v = m.v[i];
      const x = A[0] * v[0] + A[1] * v[1] + A[2] * v[2] + A[3];
      const y = A[4] * v[0] + A[5] * v[1] + A[6] * v[2] + A[7];
      const z = A[8] * v[0] + A[9] * v[1] + A[10] * v[2] + A[11];
      W[3 * i] = x; W[3 * i + 1] = y; W[3 * i + 2] = z;
      cam.projectInto(x, y, z, S, 3 * i);
    }
    const L = this.light, E = this.eye, amb = this.ambient;
    for (const f of m.f) {
      const a = 3 * f[0], b = 3 * f[1], c = 3 * f[2];
      const ux = W[b] - W[a], uy = W[b + 1] - W[a + 1], uz = W[b + 2] - W[a + 2];
      const vx = W[c] - W[a], vy = W[c + 1] - W[a + 1], vz = W[c + 2] - W[a + 2];
      let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
      const nl = Math.hypot(nx, ny, nz) || 1;
      (nx /= nl), (ny /= nl), (nz /= nl);
      const ex = E[0] - W[a], ey = E[1] - W[a + 1], ez = E[2] - W[a + 2];
      const el = Math.hypot(ex, ey, ez) || 1;
      if (nx * ex + ny * ey + nz * ez < 0) (nx = -nx), (ny = -ny), (nz = -nz);
      const lam = Math.max(0, nx * L[0] + ny * L[1] + nz * L[2]);
      const rim = (Math.max(0, nx * ex + ny * ey + nz * ez) / el) * 0.18;
      const lum = Math.min(1, amb + 0.68 * lam + rim + 0.22 * lam ** 18);
      r.tri9(S[a], S[a + 1], S[a + 2], S[b], S[b + 1], S[b + 2], S[c], S[c + 1], S[c + 2], lum, tag);
      for (let k = 3; k < f.length; k++) {
        const p = 3 * f[k - 1], q = 3 * f[k];
        r.tri9(S[a], S[a + 1], S[a + 2], S[p], S[p + 1], S[p + 2], S[q], S[q + 1], S[q + 2], lum, tag);
      }
    }
  }

  /** one polygon given in world coordinates (already transformed) */
  face(wv: Vec3[], sv: Vec3[], tag: number) {
    const r = this.r!;
    const a = wv[0];
    let n = norm(cross(sub(wv[1], a), sub(wv[2], a)));
    const toEye = sub(this.eye, a);
    if (dot3(n, toEye) < 0) n = [-n[0], -n[1], -n[2]];
    const lam = Math.max(0, dot3(n, this.light));
    const rim = Math.max(0, dot3(n, norm(toEye))) * 0.18;
    const lum = Math.min(1, this.ambient + 0.68 * lam + rim + 0.22 * Math.pow(lam, 18));
    for (let k = 1; k + 1 < sv.length; k++) r.tri(sv[0], sv[k], sv[k + 1], lum, tag);
  }

  /** a depth-tested glyph at a world point */
  glyph(v: Vec3, ch: string, color: string, bias = 0) {
    const s = this.cam.project(v);
    this.glyphS(s, ch, color, bias);
  }
  glyphS(s: Vec3, ch: string, color: string, bias = 0) {
    const r = this.r!, p = r.pane;
    const x = Math.floor(s[0]), y = Math.floor(s[1]);
    if (x < 0 || y < 0 || x >= p.cols || y >= p.rows) return;
    const i = y * p.cols + x;
    const z = s[2] - bias;
    if (z < r.depth[i]) {
      r.depth[i] = z;
      r.tag[i] = -2;
      this.gch[i] = ch;
      this.gcol[i] = color;
    }
  }

  line(a: Vec3, b: Vec3, ch: string | null, color: string, bias = 0) {
    const A = this.cam.project(a), B = this.cam.project(b);
    const n = Math.ceil(Math.max(Math.abs(B[0] - A[0]), Math.abs(B[1] - A[1]))) + 1;
    const g = ch ?? lineGlyph(B[0] - A[0], B[1] - A[1], this.cam.aspect);
    for (let k = 0; k <= n; k++) {
      const t = k / n;
      this.glyphS([A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t, A[2] + (B[2] - A[2]) * t], g, color, bias);
    }
  }

  private col(c: RGB, l: number) {
    const q = Math.round(l * 24);
    const key = ((c[0] * 256 + c[1]) * 256 + c[2]) * 32 + q;
    let s = this.cache.get(key);
    if (!s) this.cache.set(key, (s = rgb(c, 0.22 + (0.95 * q) / 24)));
    return s;
  }

  /** resolve the buffers into the pane: surfaces by brightness, outlines by direction */
  resolve(p: Pane, opts: { fog?: [number, number]; edges?: boolean; edgeK?: number; x0?: number; x1?: number } = {}) {
    const r = this.r!;
    const { depth, lum, tag } = r;
    const cols = p.cols, rows = p.rows;
    const [f0, f1] = opts.fog ?? [this.cam.dist + 2, this.cam.dist + 10];
    const x0 = opts.x0 ?? 0, x1 = opts.x1 ?? cols;
    const edges = opts.edges ?? true;
    const D = (i: number) => (tag[i] === -1 ? 1e4 : depth[i]);
    for (let y = 0; y < rows; y++)
      for (let x = x0; x < x1; x++) {
        const i = y * cols + x;
        const t = tag[i];
        if (t === -1) continue;
        const fog = Math.min(1, Math.max(0, (depth[i] - f0) / (f1 - f0)));
        if (t === -2) {
          p.put(x, y, this.gch[i], this.gcol[i]);
          continue;
        }
        const look = this.looks[t];
        let l = lum[i] * (1 - 0.55 * fog);
        let ch = RAMP3[Math.min(RAMP3.length - 1, Math.max(1, Math.round(l * (RAMP3.length - 1))))];
        if (edges) {
          const z = depth[i], th = (opts.edgeK ?? 0.06) * z;
          const zl = x > 0 ? D(i - 1) : 1e4, zr = x < cols - 1 ? D(i + 1) : 1e4;
          const zu = y > 0 ? D(i - cols) : 1e4, zd = y < rows - 1 ? D(i + cols) : 1e4;
          const jl = zl - z > th, jr = zr - z > th, ju = zu - z > th, jd = zd - z > th;
          const gx = (jl ? 1 : 0) - (jr ? 1 : 0);
          const gy = (ju ? 1 : 0) - (jd ? 1 : 0);
          const ex = jl || jr;
          const ey = ju || jd;
          if (ex || ey) {
            ch = ex && !ey ? "|" : ey && !ex ? (gy > 0 ? "‾" : "_") : gx * gy > 0 ? "\\" : gx * gy < 0 ? "/" : ch;
            l = Math.min(1, l + 0.22);
          }
        }
        p.put(x, y, ch, this.col(look.color, look.glow ? Math.max(look.glow, l) : l));
      }
  }
}

export const RAMP3 = " .:-=+*#%@";

export function lineGlyph(dx: number, dy: number, aspect = 0.5) {
  const a = Math.atan2(-dy, dx * aspect);
  const s = Math.abs(Math.sin(a)), c = Math.abs(Math.cos(a));
  if (s < 0.38) return "-";
  if (c < 0.38) return "|";
  return Math.sin(a) * Math.cos(a) > 0 ? "/" : "\\";
}

/** a dot lattice on the floor, faded with distance from `center` */
export function floor(scene: Scene, center: Vec3, radius: number, step: number, base: RGB, mark?: (x: number, z: number) => RGB | null) {
  const x0 = Math.floor((center[0] - radius) / step) * step, z0 = Math.floor((center[2] - radius) / step) * step;
  for (let x = x0; x <= center[0] + radius; x += step)
    for (let z = z0; z <= center[2] + radius; z += step) {
      const d = Math.hypot(x - center[0], z - center[2]);
      if (d > radius) continue;
      const k = 1 - d / radius;
      const m = mark?.(x, z);
      const c = m ?? base;
      scene.glyph([x, 0, z], m ? "+" : ".", rgb(c, (m ? 0.6 : 0.18) + 0.6 * k), -0.01);
    }
}

/** a faint perspective grid on y = 0, fading out with distance */
export function grid(scene: Scene, center: Vec3, radius: number, step: number, base: RGB) {
  const cx = Math.round(center[0] / step) * step, cz = Math.round(center[2] / step) * step;
  const seg = step / 5;
  for (let k = -radius; k <= radius; k += step)
    for (const axis of [0, 1]) {
      for (let t = -radius; t < radius; t += seg) {
        const a: Vec3 = axis ? [cx + k, 0, cz + t] : [cx + t, 0, cz + k];
        const b: Vec3 = axis ? [cx + k, 0, cz + t + seg] : [cx + t + seg, 0, cz + k];
        const d = Math.hypot((a[0] + b[0]) / 2 - center[0], (a[2] + b[2]) / 2 - center[2]);
        if (d > radius) continue;
        const f = 1 - d / radius;
        scene.glyph(a, ".", rgb(base, 0.15 + 0.55 * f * f), -0.02);
      }
    }
}
