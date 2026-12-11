// The ARMoR robot from its URDF: meshes baked by scripts/armor-mesh.py, forward
// kinematics from the URDF joints, damped-least-squares IK for the arm.
// URDF frames are z-up; the renderer is y-up, so the root is turned -90° about x.

import { asset } from "@/data/research";
import type { Vec3 } from "./pane";
import { ap, mul, I, type Mat, type Mesh } from "./render3d";

export type LinkInfo = {
  name: string;
  parent: string | null;
  joint?: string;
  type?: string;
  xyz?: number[];
  rpy?: number[];
  axis?: number[];
  lower?: number;
  upper?: number;
};
export type Part = { link: string; material: string; mesh: Mesh };
export type Robot = {
  links: LinkInfo[];
  parts: Part[];
  /** link index order with parents first */
  order: number[];
  index: Map<string, number>;
  /** fixed part of each joint: T(xyz)·R(rpy) */
  fixed: Mat[];
  /** gripper tip in the wrist_roll_follower frame */
  tip: Vec3;
  /** height of the URDF root above the floor at the zero pose */
  lift: number;
  wristLen?: number;
};

const T = (x: number, y: number, z: number): Mat => [1, 0, 0, x, 0, 1, 0, y, 0, 0, 1, z];
function rpy([r, p, y]: number[]): Mat {
  const cr = Math.cos(r), sr = Math.sin(r), cp = Math.cos(p), sp = Math.sin(p), cy = Math.cos(y), sy = Math.sin(y);
  return [
    cy * cp, cy * sp * sr - sy * cr, cy * sp * cr + sy * sr, 0,
    sy * cp, sy * sp * sr + cy * cr, sy * sp * cr - cy * sr, 0,
    -sp, cp * sr, cp * cr, 0,
  ];
}
export function axisAngle([x, y, z]: number[], q: number): Mat {
  const l = Math.hypot(x, y, z) || 1;
  (x /= l), (y /= l), (z /= l);
  const c = Math.cos(q), s = Math.sin(q), t = 1 - c;
  return [
    t * x * x + c, t * x * y - s * z, t * x * z + s * y, 0,
    t * x * y + s * z, t * y * y + c, t * y * z - s * x, 0,
    t * x * z - s * y, t * y * z + s * x, t * z * z + c, 0,
  ];
}
export const ZUP: Mat = [1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0]; // z-up → y-up

let loading: Promise<Robot> | null = null;

export function loadArmor(): Promise<Robot> {
  return (loading ??= fetch(asset("models/armor.bin"))
    .then(r => {
      if (!r.ok) throw new Error("armor model " + r.status);
      return r.arrayBuffer();
    })
    .then(parse));
}

function parse(buf: ArrayBuffer): Robot {
  const dv = new DataView(buf);
  const len = dv.getUint32(4, true);
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, len))) as {
    links: LinkInfo[];
    parts: { link: string; material: string; nv: number; nf: number }[];
  };
  let off = 8 + len + ((4 - (len % 4)) % 4);
  const parts: Part[] = meta.parts.map(p => {
    const vf = new Float32Array(buf, off, p.nv * 3);
    off += p.nv * 12;
    const ff = new Uint16Array(buf, off, p.nf * 3);
    off += p.nf * 6;
    off += (4 - (off % 4)) % 4;
    const v: Vec3[] = new Array(p.nv);
    for (let i = 0; i < p.nv; i++) v[i] = [vf[3 * i], vf[3 * i + 1], vf[3 * i + 2]];
    const f: number[][] = new Array(p.nf);
    for (let i = 0; i < p.nf; i++) f[i] = [ff[3 * i], ff[3 * i + 1], ff[3 * i + 2]];
    return { link: p.link, material: p.material, mesh: { v, f } };
  });
  const links = meta.links;
  const index = new Map(links.map((l, i) => [l.name, i]));
  const order: number[] = [];
  const seen = new Set<number>();
  const visit = (i: number) => {
    if (seen.has(i)) return;
    const p = links[i].parent;
    if (p) visit(index.get(p)!);
    seen.add(i);
    order.push(i);
  };
  links.forEach((_, i) => visit(i));
  const fixed = links.map(l => (l.parent ? mul(T(l.xyz![0], l.xyz![1], l.xyz![2]), rpy(l.rpy!)) : I));
  const robot: Robot = { links, parts, order, index, fixed, tip: [0, 0, 0], lift: 0 };

  // tip: the point of the fixed jaw farthest from the wrist joint
  const wrist = parts.filter(p => p.link === "wrist_roll_follower" && p.material === "arm");
  let best = -1;
  for (const p of wrist)
    for (const v of p.mesh.v) {
      const d = Math.hypot(v[0], v[1], v[2]);
      if (d > best) (best = d), (robot.tip = v);
    }
  // floor: lowest point of the zero pose
  const X = fk(robot, {});
  let minY = Infinity;
  for (const p of parts) {
    const M = mul(ZUP, X[index.get(p.link)!]);
    for (let i = 0; i < p.mesh.v.length; i += 3) minY = Math.min(minY, ap(M, p.mesh.v[i])[1]);
  }
  robot.lift = -minY;
  return robot;
}

/** world transforms of every link (URDF frame, z-up), given joint angles by joint name */
export function fk(robot: Robot, q: Record<string, number>, root: Mat = I): Mat[] {
  const out: Mat[] = new Array(robot.links.length);
  for (const i of robot.order) {
    const l = robot.links[i];
    if (!l.parent) {
      out[i] = root;
      continue;
    }
    const a = q[l.joint!] ?? 0;
    out[i] = mul(mul(out[robot.index.get(l.parent)!], robot.fixed[i]), a ? axisAngle(l.axis!, a) : I);
  }
  return out;
}

export const ARM_JOINTS = ["body1", "shoulder1", "elbow1", "wrist1"];

/** gripper tip in world (y-up) for a given base transform and joints */
export function tipOf(robot: Robot, q: Record<string, number>, base: Mat): Vec3 {
  const X = fk(robot, q);
  return ap(mul(base, X[robot.index.get("wrist_roll_follower")!]), robot.tip);
}

/** frame origin of a link in world (y-up) */
export function originOf(robot: Robot, X: Mat[], base: Mat, link: string): Vec3 {
  return ap(mul(base, X[robot.index.get(link)!]), [0, 0, 0]);
}

/** Damped least squares for the gripper tip, with a secondary task in the nullspace:
 *  keep the wrist straight above the tip, so the jaw meets the floor point-first and the
 *  forearm stays clear of the shell. The secondary task never pulls the tip off target.
 *  Joints are clamped to the URDF limits. Returns the tip's remaining error (m). */
export function solveIK(robot: Robot, q: Record<string, number>, base: Mat, target: Vec3, iters = 8, upright = true) {
  const n = ARM_JOINTS.length;
  const lim = ARM_JOINTS.map(j => robot.links.find(l => l.joint === j)!);
  const wl = (robot.wristLen ??= (() => {
    const X = fk(robot, {});
    const w = originOf(robot, X, I, "wrist_roll_pitch");
    const t = ap(X[robot.index.get("wrist_roll_follower")!], robot.tip);
    return Math.hypot(t[0] - w[0], t[1] - w[1], t[2] - w[2]);
  })());
  const tipIdx = robot.index.get("wrist_roll_follower")!, wIdx = robot.index.get("wrist_roll_pitch")!;
  const pts = (qq: Record<string, number>) => {
    const X = fk(robot, qq);
    return [ap(mul(base, X[tipIdx]), robot.tip), ap(mul(base, X[wIdx]), [0, 0, 0])];
  };
  let err = 0;
  for (let it = 0; it < iters; it++) {
    const [p, w] = pts(q);
    const e = [target[0] - p[0], target[1] - p[1], target[2] - p[2]];
    const ew = [p[0] - w[0], p[1] + wl - w[1], p[2] - w[2]]; // wrist wants to be at tip + wl·up
    err = Math.hypot(e[0], e[1], e[2]);
    const h = 1e-4;
    const Jt: number[][] = [], Jw: number[][] = [];
    for (const j of ARM_JOINTS) {
      const [pp, ww] = pts({ ...q, [j]: (q[j] ?? 0) + h });
      Jt.push([(pp[0] - p[0]) / h, (pp[1] - p[1]) / h, (pp[2] - p[2]) / h]);
      Jw.push([(ww[0] - w[0]) / h, (ww[1] - w[1]) / h, (ww[2] - w[2]) / h]);
    }
    // primary: dq1 = Jᵀ (J Jᵀ + λI)⁻¹ e   (Jt is n×3, i.e. Jᵀ)
    const lam = 4e-5 + Math.min(1e-3, err * err * 0.02);
    const A = [0, 1, 2].map(r => [0, 1, 2].map(c => Jt.reduce((s, col) => s + col[r] * col[c], 0) + (r === c ? lam : 0)));
    const y = gauss(A, e);
    const dq = Jt.map(col => col[0] * y[0] + col[1] * y[1] + col[2] * y[2]);
    if (upright) {
      // secondary gradient, projected: (I − J⁺J) g
      const g = Jw.map(col => (col[0] * -ew[0] + col[1] * -ew[1] + col[2] * -ew[2]) * -1.5);
      const Jg = [0, 1, 2].map(r => Jt.reduce((s, col, k) => s + col[r] * g[k], 0));
      const z = gauss(A, Jg);
      for (let k = 0; k < n; k++) dq[k] += g[k] - (Jt[k][0] * z[0] + Jt[k][1] * z[1] + Jt[k][2] * z[2]);
    }
    ARM_JOINTS.forEach((j, k) => {
      const L = lim[k];
      const nq = (q[j] ?? 0) + Math.max(-0.25, Math.min(0.25, dq[k]));
      q[j] = L.upper! > L.lower! ? Math.max(L.lower!, Math.min(L.upper!, nq)) : nq;
    });
  }
  const [p] = pts(q);
  return Math.hypot(target[0] - p[0], target[1] - p[1], target[2] - p[2]);
}

function gauss(A: number[][], b: number[]) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    const d = M[c][c] || 1e-12;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const f = M[r][c] / d;
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((r, i) => r[n] / (r[i] || 1e-12));
}
