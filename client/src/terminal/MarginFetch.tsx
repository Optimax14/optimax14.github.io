import { useEffect, useRef } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { DRACOLoader } from "three/examples/jsm/loaders/DRACOLoader.js";
import { asset } from "@/data/research";
import { fetchJoints } from "@/data/fetch-rig";
import { Pane, rgb, type RGB, type Vec3 } from "./pane";
import { Scene, grid, type Mat, type Mesh } from "./render3d";
import { idleSeconds, onWake } from "@/lib/idle";
import { Pacer } from "@/lib/pace";

/** Fetch, the mobile manipulator, as colored ASCII in the page margin: the real meshes
 *  (decimated once), posed through the URDF joints. Its head follows the pointer, the arm
 *  reaches toward it, a click closes the gripper, and left alone it waves. */

// 5 px cells (rows trimmed to keep the canvas height): 4 px glyphs read as gray specks
const FONT = 5;
const ROWS = 59;
const TUCK: Record<string, number> = {
  torso_lift_joint: 0.06,
  shoulder_pan_joint: 1.32,
  shoulder_lift_joint: 1.4,
  upperarm_roll_joint: -0.2,
  elbow_flex_joint: 1.72,
  forearm_roll_joint: 0,
  wrist_flex_joint: 1.66,
  wrist_roll_joint: 0,
  head_pan_joint: 0,
  head_tilt_joint: 0,
  r_gripper_finger_joint: 0.04,
  l_gripper_finger_joint: 0.04,
};
const REACH_ROLLS: Record<string, number> = {
  upperarm_roll_joint: 0,
  forearm_roll_joint: 0,
  wrist_roll_joint: 0,
};
const ARM = [
  "shoulder_pan_joint",
  "shoulder_lift_joint",
  "elbow_flex_joint",
  "wrist_flex_joint",
] as const;

type Part = { node: THREE.Object3D; mesh: Mesh; color: RGB };
type Model = { root: THREE.Group; parts: Part[]; tris: number };

let modelPromise: Promise<Model> | null = null;

/* ───────── one-time model prep: texture colors per triangle, vertex clustering ───────── */

function sampler(tex: THREE.Texture | null) {
  const img = tex?.image as
    | (CanvasImageSource & { width: number; height: number })
    | undefined;
  if (!img || !img.width) return null;
  const w = Math.min(512, img.width),
    h = Math.min(512, img.height);
  const cv = document.createElement("canvas");
  cv.width = w;
  cv.height = h;
  const cx = cv.getContext("2d", { willReadFrequently: true })!;
  cx.drawImage(img, 0, 0, w, h);
  const data = cx.getImageData(0, 0, w, h).data;
  const flip = tex!.flipY;
  return (u: number, v: number): RGB => {
    u -= Math.floor(u);
    v -= Math.floor(v);
    if (flip) v = 1 - v;
    const i =
      (Math.min(h - 1, (v * h) | 0) * w + Math.min(w - 1, (u * w) | 0)) * 4;
    return [data[i], data[i + 1], data[i + 2]];
  };
}

/** Split a three mesh into a few flat-colored, vertex-clustered meshes. */
function bake(m: THREE.Mesh, cell: number): { mesh: Mesh; color: RGB }[] {
  const g = m.geometry as THREE.BufferGeometry;
  const mat = (
    Array.isArray(m.material) ? m.material[0] : m.material
  ) as THREE.MeshStandardMaterial;
  const pos = g.attributes.position,
    uv = g.attributes.uv,
    col = g.attributes.color;
  const idx = g.index;
  const nt = (idx ? idx.count : pos.count) / 3;
  const base: RGB = [mat.color.r, mat.color.g, mat.color.b].map(c =>
    THREE.MathUtils.clamp(
      new THREE.Color(c, 0, 0).convertLinearToSRGB().r * 255,
      0,
      255
    )
  ) as RGB;
  const tex = uv && mat.map ? sampler(mat.map) : null;
  const vi = (k: number) => (idx ? idx.getX(k) : k);

  // cluster vertices on a grid
  const key = new Map<string, number>();
  const acc: number[] = [];
  const cl = new Int32Array(pos.count);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i),
      y = pos.getY(i),
      z = pos.getZ(i);
    const k =
      Math.round(x / cell) +
      "," +
      Math.round(y / cell) +
      "," +
      Math.round(z / cell);
    let c = key.get(k);
    if (c === undefined)
      (key.set(k, (c = acc.length / 4)), acc.push(0, 0, 0, 0));
    acc[4 * c] += x;
    acc[4 * c + 1] += y;
    acc[4 * c + 2] += z;
    acc[4 * c + 3]++;
    cl[i] = c;
  }
  const verts: Vec3[] = [];
  for (let c = 0; c < acc.length / 4; c++)
    verts.push([
      acc[4 * c] / acc[4 * c + 3],
      acc[4 * c + 1] / acc[4 * c + 3],
      acc[4 * c + 2] / acc[4 * c + 3],
    ]);

  // per-triangle color, quantized into buckets
  const buckets = new Map<
    number,
    { sum: number[]; n: number; f: number[][] }
  >();
  const seen = new Set<string>();
  for (let t = 0; t < nt; t++) {
    const a = vi(3 * t),
      b = vi(3 * t + 1),
      c = vi(3 * t + 2);
    const A = cl[a],
      Bc = cl[b],
      C = cl[c];
    if (A === Bc || Bc === C || A === C) continue;
    const s = [A, Bc, C].sort((x, y) => x - y).join(",");
    if (seen.has(s)) continue;
    seen.add(s);
    let rgbT: RGB = base;
    if (tex) {
      const u = (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3,
        v = (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3;
      const s2 = tex(u, v);
      rgbT = [
        (s2[0] * base[0]) / 255,
        (s2[1] * base[1]) / 255,
        (s2[2] * base[2]) / 255,
      ];
    } else if (col) {
      rgbT = [
        col.getX(a) * base[0],
        col.getY(a) * base[1],
        col.getZ(a) * base[2],
      ].map(x => Math.min(255, x)) as RGB;
    }
    const q = (x: number) => Math.min(4, Math.round(x / 64));
    const bk = q(rgbT[0]) * 25 + q(rgbT[1]) * 5 + q(rgbT[2]);
    let B = buckets.get(bk);
    if (!B) buckets.set(bk, (B = { sum: [0, 0, 0], n: 0, f: [] }));
    B.sum[0] += rgbT[0];
    B.sum[1] += rgbT[1];
    B.sum[2] += rgbT[2];
    B.n++;
    B.f.push([A, Bc, C]);
  }
  // fold small buckets into the nearest big one
  const all = [...buckets.values()].sort((a, b) => b.n - a.n);
  const total = all.reduce((s, b) => s + b.n, 0);
  const keep = all.filter((b, i) => i === 0 || b.n > total * 0.04);
  const mean = (b: { sum: number[]; n: number }): RGB => [
    b.sum[0] / b.n,
    b.sum[1] / b.n,
    b.sum[2] / b.n,
  ];
  for (const b of all) {
    if (keep.includes(b)) continue;
    const m0 = mean(b);
    let best = keep[0],
      bd = Infinity;
    for (const k of keep) {
      const m1 = mean(k);
      const d =
        (m0[0] - m1[0]) ** 2 + (m0[1] - m1[1]) ** 2 + (m0[2] - m1[2]) ** 2;
      if (d < bd) ((bd = d), (best = k));
    }
    best.f.push(...b.f);
  }
  return keep.map(b => {
    // compact the vertex list for this color
    const remap = new Map<number, number>();
    const v: Vec3[] = [];
    const f = b.f.map(tri =>
      tri.map(i => {
        let j = remap.get(i);
        if (j === undefined) (remap.set(i, (j = v.length)), v.push(verts[i]));
        return j;
      })
    );
    return { mesh: { v, f }, color: mean(b) };
  });
}

function loadFetch(): Promise<Model> {
  return (modelPromise ??= (async () => {
    const decoder = new DRACOLoader()
      .setDecoderPath(asset("research/fetch/draco/"))
      .setWorkerLimit(1);
    try {
      const gltf = await new GLTFLoader()
        .setDRACOLoader(decoder)
        .loadAsync(asset("research/fetch/fetch-original-quality.glb"));
      const root = new THREE.Group();
      // remember each node's URDF rest transform: joints are applied on top of it, and the
      // model is shared between mounts
      gltf.scene.traverse(
        n =>
          (n.userData.rest = { q: n.quaternion.clone(), p: n.position.clone() })
      );
      root.add(gltf.scene);
      const parts: Part[] = [];
      const meshes: THREE.Mesh[] = [];
      gltf.scene.traverse(n => n instanceof THREE.Mesh && meshes.push(n));
      let tris = 0;
      for (const m of meshes) {
        // the base and torso shells are big; the gripper details are small
        const big = /base_link|torso_lift|shoulder_pan|shoulder_lift/.test(
          m.name
        );
        for (const b of bake(m, big ? 0.015 : 0.009)) {
          parts.push({ node: m, mesh: b.mesh, color: b.color });
          tris += b.mesh.f.length;
        }
      }
      return { root, parts, tris };
    } finally {
      decoder.dispose();
    }
  })().catch(e => {
    modelPromise = null;
    throw e;
  }));
}

/* ───────── helpers ───────── */

type J = {
  node: THREE.Object3D;
  axis: THREE.Vector3;
  q0: THREE.Quaternion;
  p0: THREE.Vector3;
  type: string;
  min: number;
  max: number;
};
const tmpQ = new THREE.Quaternion();

const toMat = (m: THREE.Matrix4): Mat => {
  const e = m.elements;
  return [
    e[0],
    e[4],
    e[8],
    e[12],
    e[1],
    e[5],
    e[9],
    e[13],
    e[2],
    e[6],
    e[10],
    e[14],
  ];
};

/** lift dark plastics a little so they still read as glyphs on the dark page */
const lift = (c: RGB): RGB => {
  const l = (c[0] + c[1] + c[2]) / 3;
  const sat = Math.max(...c) - Math.min(...c);
  if (sat > 60) return c[0] > c[2] ? [255, 70, 60] : [60, 170, 255]; // e-stop red, Fetch blue
  if (l > 200) return [236, 234, 226]; // white shells
  if (l > 60) return [118, 128, 150]; // charcoal plastics, as cool slate
  return [86, 92, 108]; // black rubber and the wrist sensor
};

function solve(A: number[][], b: number[]) {
  const n = b.length;
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let piv = c;
    for (let r = c + 1; r < n; r++)
      if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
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

const ease = (x: number) => x * x * (3 - 2 * x);

export default function MarginFetch() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current!;
    // transparent canvas: claim an alpha context before Pane asks for an opaque one, and
    // make Pane's background fill a no-op so the page shows through in either theme
    c.getContext("2d", { alpha: true });
    const p = new Pane(c, ROWS, FONT);
    p.transparent = true; // flush clears instead of filling, so the page shows through

    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const scene = new Scene();
    const cam = scene.cam;
    cam.dist = 3.4;
    cam.focal = 2.4;
    cam.pitch = 0.42;
    cam.yaw = 0;
    cam.zoom = 1.72;
    cam.target = [-0.2, 0.78, 0];
    scene.ambient = 0.16;
    scene.headlight = false;
    scene.light = [-0.55, 0.62, -0.56];

    let model: Model | null = null;
    let tags: number[] = [];
    const rig: Record<string, J> = {};
    const q: Record<string, number> = { ...TUCK };
    let eyeNode: THREE.Object3D | null = null;
    let gaze = 0,
      spark = 0;
    let tipNode: THREE.Object3D | null = null,
      headNode: THREE.Object3D | null = null,
      shoulderNode: THREE.Object3D | null = null;
    const yaw0 = 2.45; // robot heading: arm side toward the page text, face toward the reader
    let yaw = yaw0,
      wheelR = 0,
      wheelL = 0;
    // a small patch of floor it potters around on: differential drive toward random spots
    const AREA = 0.32, WHEEL_R = 0.0613, HALF_TRACK = 0.187;
    const pos = new THREE.Vector2(0, 0);
    const goal = new THREE.Vector2(0, 0);
    let v = 0, w = 0, rest = 2.5, faceReader = true;

    const setJ = (name: string, v: number) => {
      const j = rig[name];
      if (!j) return;
      v = Math.max(j.min, Math.min(j.max, v));
      q[name] = v;
      if (j.type === "prismatic")
        j.node.position.copy(j.p0).addScaledVector(j.axis, v);
      else
        j.node.quaternion.copy(j.q0).multiply(tmpQ.setFromAxisAngle(j.axis, v));
    };

    // fetch the 0.8 MB model only once the margin is actually on screen (hidden on narrow pages)
    let started = false;
    const start = () => {
      if (started) return;
      started = true;
      loadFetch()
        .then(m => {
          model = m;
          for (const [name, spec] of Object.entries(fetchJoints)) {
            const node = m.root.getObjectByName(name);
            if (node)
              rig[name] = {
                node,
                axis: new THREE.Vector3(
                  ...(spec.axis as [number, number, number])
                ),
                q0: node.userData.rest.q,
                p0: node.userData.rest.p,
                type: spec.type,
                min: spec.min,
                max: spec.max,
              };
          }
          tipNode = m.root.getObjectByName("finger_tip_link") ?? null;
          eyeNode = m.root.getObjectByName("head_camera_rgb_frame") ?? null;
          headNode = m.root.getObjectByName("head_tilt_link") ?? null;
          shoulderNode = m.root.getObjectByName("shoulder_lift_joint") ?? null;
          for (const [k, v] of Object.entries(TUCK)) setJ(k, v);
          // stand it on the floor, centered on the base
          m.root.rotation.y = 0;
          m.root.position.set(0, 0, 0);
          m.root.updateMatrixWorld(true);
          const bb = new THREE.Box3();
          m.root.getObjectByName("base_link")!.traverse(n => {
            if (n instanceof THREE.Mesh && /base_link/.test(n.name))
              bb.expandByObject(n);
          });
          const off = new THREE.Vector3(
            (bb.min.x + bb.max.x) / 2,
            bb.min.y,
            (bb.min.z + bb.max.z) / 2
          );
          m.root.children[0].position.sub(off);
          const col = new Map<string, number>();
          tags = m.parts.map(pt => {
            const cc = lift(pt.color);
            const k = cc.map(Math.round).join(",");
            let t = col.get(k);
            if (t === undefined) col.set(k, (t = scene.look(cc)));
            return t;
          });
          dirty = true;
        })
        .catch(() => {});
    };

    /* pointer → a 3D point in front of the robot, on the camera's image plane */
    let pointer: [number, number] | null = null,
      lastMove = -1e9,
      t = 0,
      raf = 0,
      last = 0;
    let visible = true,
      dirty = true;
    let grip = 0.045,
      gripWant = 0.045,
      gripHold = 0;
    let reachK = 0,
      awayK = 1,
      waveT = -1,
      nextWave = 1.2;
    const look = new THREE.Vector3(1.5, 1.1, 1.5);
    const lookGoal = new THREE.Vector3(1.5, 1.1, 1.5);
    let sol: Record<string, number> | null = null;
    const reach = new THREE.Vector3(),
      reachGoal = new THREE.Vector3(0.5, 1.0, 0.5);
    const reachDir = new THREE.Vector3(-1, 0, 0),
      reachDirGoal = new THREE.Vector3(-1, 0, 0);

    const onMove = (e: PointerEvent) => {
      pointer = [e.clientX, e.clientY];
      lastMove = performance.now();
    };
    const onDown = () => {
      if (gripHold <= 0) spark = 0.5;
      gripWant = 0;
      gripHold = 0.7;
      dirty = true;
    };
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("pointerdown", onDown, { passive: true });
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      if (visible) start();
    });
    io.observe(c);
    const mo = new MutationObserver(() => (dirty = true));
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-mode"],
    });

    const camAxes = () => {
      const right = new THREE.Vector3(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
      const e = cam.eye();
      const toV = new THREE.Vector3(
        e[0] - cam.target[0],
        e[1] - cam.target[1],
        e[2] - cam.target[2]
      ).normalize();
      const up = new THREE.Vector3()
        .crossVectors(toV, right)
        .normalize()
        .negate();
      if (up.y < 0) up.negate();
      return { right, up, toV };
    };

    /** pixel position (client) → point on the plane through `at`, facing the camera */
    const screenToWorld = (px: number, py: number, at: THREE.Vector3) => {
      const rect = c.getBoundingClientRect();
      const s = cam.project([at.x, at.y, at.z]);
      const f = (cam.focal * cam.scale) / s[2]; // cells per meter, vertically
      const dx = (px - rect.left) / p.cw - s[0],
        dy = (py - rect.top) / p.ch - s[1];
      const { right, up } = camAxes();
      return at
        .clone()
        .addScaledVector(right, (dx * cam.aspect) / f)
        .addScaledVector(up, -dy / f);
    };

    /** Closed-form reach for the arm as a planar chain (upper-arm and forearm rolls at zero):
     *  pan turns the arm plane toward the target, then shoulder/elbow/wrist place the
     *  fingertips at `goal` with the jaws pitched at `pitch` (radians above horizontal),
     *  always taking the elbow-up branch. Lengths are measured from the model once. */
    let lens: { L1: number; L2: number; Lg: number } | null = null;
    const measure = () => {
      const saved = { ...q };
      for (const j of [
        ...ARM,
        "upperarm_roll_joint",
        "forearm_roll_joint",
        "wrist_roll_joint",
      ])
        setJ(j, 0);
      model!.root.updateMatrixWorld(true);
      const P = (n: string) =>
        new THREE.Vector3().setFromMatrixPosition(
          model!.root.getObjectByName(n)!.matrixWorld
        );
      const sl = P("shoulder_lift_joint"),
        el = P("elbow_flex_joint"),
        wf = P("wrist_flex_joint"),
        tp = P("finger_tip_link");
      lens = {
        L1: sl.distanceTo(el),
        L2: el.distanceTo(wf),
        Lg: wf.distanceTo(tp),
      };
      for (const [k, v] of Object.entries(saved)) setJ(k, v);
    };
    const solveArm = (
      goal: THREE.Vector3,
      pitch: number,
      out: Record<string, number>
    ) => {
      if (!lens) measure();
      const { L1, L2, Lg } = lens!;
      const pj = rig.shoulder_pan_joint,
        lj = rig.shoulder_lift_joint;
      pj.node.parent!.updateWorldMatrix(true, false);
      const l = pj.node.parent!.worldToLocal(goal.clone()).sub(pj.p0); // URDF frame: x forward, z up
      out.shoulder_pan_joint = Math.max(
        pj.min,
        Math.min(pj.max, Math.atan2(l.y, l.x))
      );
      const r = Math.hypot(l.x, l.y) - lj.p0.x,
        z = l.z - lj.p0.z;
      let wr = r - Lg * Math.cos(pitch),
        wz = z - Lg * Math.sin(pitch);
      let D = Math.hypot(wr, wz);
      const Dc = Math.max(
        Math.abs(L1 - L2) + 0.03,
        Math.min(L1 + L2 - 0.02, D)
      );
      ((wr *= Dc / (D || 1)), (wz *= Dc / (D || 1)), (D = Dc));
      const a1 =
        Math.atan2(wz, wr) +
        Math.acos(
          Math.max(-1, Math.min(1, (L1 * L1 + D * D - L2 * L2) / (2 * L1 * D)))
        );
      const a2 = Math.atan2(wz - L1 * Math.sin(a1), wr - L1 * Math.cos(a1));
      out.shoulder_lift_joint = -a1;
      out.elbow_flex_joint = a1 - a2;
      out.wrist_flex_joint = a2 - pitch;
      for (const j of ARM)
        out[j] = Math.max(rig[j].min, Math.min(rig[j].max, out[j]));
    };

    /** tuck → pose: the shoulder leads and the elbow and wrist follow, so the arm unfolds
     *  out and up instead of sweeping through the torso */
    const LEAD = new Set(["shoulder_pan_joint", "shoulder_lift_joint"]);
    /** point the head camera at a world point */
    const aimHead = (at: THREE.Vector3) => {
      const pan = rig.head_pan_joint.node.parent!;
      pan.updateWorldMatrix(true, false);
      const l = pan.worldToLocal(at.clone()).sub(rig.head_pan_joint.p0);
      setJ("head_pan_joint", Math.atan2(l.y, l.x));
      const tilt = rig.head_tilt_joint.node.parent!;
      tilt.updateWorldMatrix(true, false);
      const l2 = tilt.worldToLocal(at.clone()).sub(rig.head_tilt_joint.p0);
      setJ("head_tilt_joint", -Math.atan2(l2.z, Math.hypot(l2.x, l2.y)));
    };
    const readerPoint = () => {
      headNode!.updateWorldMatrix(true, false);
      const head = new THREE.Vector3().setFromMatrixPosition(
        headNode!.matrixWorld
      );
      return head
        .addScaledVector(camAxes().toV, 2)
        .add(new THREE.Vector3(0, -0.2 + 0.1 * Math.sin(t * 0.7), 0));
    };

    const blend = (
      a: Record<string, number>,
      b: Record<string, number>,
      k: number
    ) => {
      const k1 = ease(Math.min(1, k * 1.6)),
        k2 = ease(Math.max(0, Math.min(1, (k - 0.3) / 0.7)));
      for (const key of Object.keys(b)) {
        const kk = LEAD.has(key) ? k1 : k2;
        setJ(key, (a[key] ?? q[key]) * (1 - kk) + b[key] * kk);
      }
    };

    const draw = () => {
      p.clear();
      if (!model) return;
      model.root.rotation.y = yaw;
      model.root.position.set(pos.x, 0, pos.y);
      model.root.updateMatrixWorld(true);
      // more ink in the light theme: its colors are lightness-flipped, so brighter means darker
      scene.ambient =
        document.documentElement.dataset.theme === "light" ? 0.3 : 0.16;
      scene.begin(p);
      grid(scene, [0, 0, 0], 0.9, 0.15, [150, 146, 138]);
      for (let i = 0; i < model.parts.length; i++) {
        const pt = model.parts[i];
        scene.mesh(pt.mesh, toMat(pt.node.matrixWorld), tags[i]);
      }
      // the head camera's gaze: a faint dotted ray toward whatever it is watching
      if (gaze > 0.05 && eyeNode) {
        const e0 = new THREE.Vector3().setFromMatrixPosition(
          eyeNode.matrixWorld
        );
        const dir = look.clone().sub(e0);
        const n = Math.min(14, Math.floor(dir.length() / 0.035));
        dir.normalize();
        for (let i = 2; i < n; i++) {
          const k = (1 - i / n) * gaze;
          const pnt = e0.clone().addScaledVector(dir, i * 0.035);
          scene.glyph(
            [pnt.x, pnt.y, pnt.z],
            i % 2 ? "·" : ".",
            rgb([110, 200, 255], 0.35 + 0.65 * k)
          );
        }
      }
      // a spark where the fingers meet
      if (spark > 0 && tipNode) {
        const tp = new THREE.Vector3().setFromMatrixPosition(
          tipNode.matrixWorld
        );
        scene.glyph(
          [tp.x, tp.y, tp.z],
          spark > 0.25 ? "*" : "+",
          rgb([255, 200, 90], 0.6 + spark),
          0.05
        );
      }
      scene.resolve(p, { fog: [cam.dist - 0.6, cam.dist + 2.5], edgeK: 0.035 });
      p.flush();
    };

    // a wave: arm up and out to the side, forearm swinging
    const WAVE_UP: Record<string, number> = {
      shoulder_pan_joint: -0.7,
      shoulder_lift_joint: -0.3,
      upperarm_roll_joint: -0.35,
      elbow_flex_joint: -1.2,
      forearm_roll_joint: 0,
      wrist_flex_joint: 0.6,
      wrist_roll_joint: 0,
    };

    const pacer = new Pacer();
    let unwake: (() => void) | null = null;
    const frame = (now: number) => {
      // decoration: 60 fps while someone is around, 30 after 2 min without input, and
      // asleep (no frames at all) after 5 min without input, until the next sign of life
      const idle = idleSeconds();
      if (idle > 300) {
        raf = 0;
        unwake = onWake(() => {
          unwake = null;
          last = performance.now();
          raf = requestAnimationFrame(frame);
        });
        return;
      }
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden || !pacer.tick(now, 1000 / (idle > 120 ? 30 : 60))) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (!model || !tipNode) return;
      gripHold = Math.max(0, gripHold - dt);
      if (gripHold <= 0) gripWant = 0.045;
      if (reduce) {
        // a still pose, looking at the reader; redraw only for theme changes and clicks
        const g = gripHold > 0 ? 0 : 0.045;
        if (g !== grip)
          ((grip = g),
            setJ("r_gripper_finger_joint", g),
            setJ("l_gripper_finger_joint", g),
            (dirty = true));
        if (dirty) (aimHead(readerPoint()), draw(), (dirty = false));
        return;
      }
      t += dt;
      const kf = (r: number) => 1 - Math.exp(-dt * r);

      const active = pointer !== null && now - lastMove < 3500;

      // base: drive to a spot, pause, maybe turn back to the reader, pick another spot.
      // stops while someone is playing with it
      const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
      let vGoal = 0, wGoal = 0;
      if (active) {
        rest = Math.max(rest, 1.2);
      } else if (rest > 0) {
        rest -= dt;
        if (faceReader) wGoal = 1.6 * wrap(yaw0 - yaw);
        if (rest <= 0) {
          const a = Math.random() * Math.PI * 2, r = AREA * Math.sqrt(0.25 + 0.75 * Math.random());
          goal.set(Math.cos(a) * r, Math.sin(a) * r);
          if (goal.distanceTo(pos) < 0.12) rest = 0.5;
        }
      } else {
        const dx = goal.x - pos.x, dz = goal.y - pos.y;
        const dist = Math.hypot(dx, dz);
        const want = Math.atan2(-dz, dx); // heading whose forward (cos y, -sin y) points at the goal
        const err = wrap(want - yaw);
        wGoal = Math.max(-0.9, Math.min(0.9, 2.2 * err));
        vGoal = Math.abs(err) < 0.35 ? Math.min(0.16, 0.9 * dist) : 0;
        if (dist < 0.025) {
          rest = 2 + Math.random() * 4;
          faceReader = Math.random() < 0.6;
        }
      }
      v += (vGoal - v) * kf(3);
      w += (wGoal - w) * kf(4);
      const yawPrev = yaw;
      yaw += w * dt;
      pos.x += Math.cos(yaw) * v * dt;
      pos.y += -Math.sin(yaw) * v * dt;
      const dYaw = yaw - yawPrev;
      wheelR += (v * dt + dYaw * HALF_TRACK) / WHEEL_R;
      wheelL += (v * dt - dYaw * HALF_TRACK) / WHEEL_R;
      setJ("r_wheel_joint", wheelR);
      setJ("l_wheel_joint", -wheelL);
      model.root.rotation.y = yaw;
      model.root.position.set(pos.x, 0, pos.y);

      awayK += ((active ? 0 : 1) - awayK) * kf(1.2);
      headNode!.updateWorldMatrix(true, false);
      const head = new THREE.Vector3().setFromMatrixPosition(
        headNode!.matrixWorld
      );
      const { toV } = camAxes();

      // where it looks: the pointer when there is one, the reader otherwise
      if (pointer && active) {
        const w = screenToWorld(pointer[0], pointer[1], head).addScaledVector(
          toV,
          1.2
        );
        lookGoal.copy(w);
      } else lookGoal.copy(readerPoint());
      look.lerp(lookGoal, kf(6));
      aimHead(look);

      // the arm: reach toward a nearby pointer, wave now and then when left alone, else tuck
      let wantReach = 0;
      if (pointer && active) {
        shoulderNode!.updateWorldMatrix(true, false);
        const sh = new THREE.Vector3().setFromMatrixPosition(
          shoulderNode!.matrixWorld
        );
        const w = screenToWorld(pointer[0], pointer[1], sh);
        const d = w.clone().sub(sh);
        const L = d.length();
        // only reach when the pointer is roughly on the robot's arm side and not too far
        const rect = c.getBoundingClientRect();
        const near =
          pointer[0] > rect.left - 520 &&
          pointer[1] > rect.top - 160 &&
          pointer[1] < rect.bottom + 60;
        if (near && L > 0.05) {
          wantReach = 1;
          d.normalize().addScaledVector(toV, 1.3).normalize();
          d.y = Math.max(-0.5, Math.min(0.3, d.y));
          d.normalize();
          reachDirGoal
            .copy(d)
            .setY(d.y - 0.25)
            .normalize();
          // reach out, but keep the hand inside the picture
          let r = 0.9 + 0.12 * Math.min(1, L / 1.2);
          for (let k = 0; k < 8; k++) {
            reachGoal.copy(sh).addScaledVector(d, r);
            reachGoal.y = Math.max(0.45, reachGoal.y);
            const s = cam.project([reachGoal.x, reachGoal.y, reachGoal.z]);
            if (s[0] > 7 && s[1] > 8 && s[0] < p.cols - 4) break;
            r *= 0.9;
          }
        }
      }
      reachK += (wantReach - reachK) * kf(wantReach ? 3 : 2);

      // torso: up when engaged, a slow breath otherwise
      const torso =
        0.05 + 0.12 * reachK + 0.06 * (1 - awayK) + 0.025 * Math.sin(t * 0.9);

      if (awayK > 0.9 && waveT < 0) {
        nextWave -= dt;
        if (nextWave <= 0) ((waveT = 0), (nextWave = 6 + Math.random() * 3));
      }
      if (waveT >= 0 && awayK < 0.5) waveT = -1;

      if (reachK > 0.02) {
        // solve the reach, then show tuck → reach by reachK
        if (!sol) sol = {};
        if (reach.lengthSq() === 0) reach.copy(reachGoal);
        reach.lerp(reachGoal, kf(5));
        reachDir.lerp(reachDirGoal, kf(5)).normalize();
        solveArm(reach, Math.asin(Math.max(-1, Math.min(1, reachDir.y))), sol);
        const k = ease(Math.min(1, reachK));
        blend(TUCK, { ...sol, ...REACH_ROLLS }, k);
      } else if (waveT >= 0) {
        waveT += dt;
        const up =
          ease(Math.min(1, waveT / 0.9)) *
          (1 - ease(Math.max(0, Math.min(1, (waveT - 3.6) / 0.9))));
        const sw = Math.sin(waveT * 6.5) * Math.min(1, waveT / 0.9);
        const pose: Record<string, number> = {
          ...WAVE_UP,
          upperarm_roll_joint: WAVE_UP.upperarm_roll_joint + 0.3 * sw,
          wrist_flex_joint: WAVE_UP.wrist_flex_joint + 0.3 * sw,
        };
        blend(TUCK, pose, up);
        if (waveT > 4.5) waveT = -1;
        reach.set(0, 0, 0);
        sol = null;
      } else {
        for (const [k, v] of Object.entries(TUCK))
          if (!/head|finger|torso/.test(k)) setJ(k, q[k] + (v - q[k]) * kf(4));
        reach.set(0, 0, 0);
        sol = null;
      }
      setJ(
        "torso_lift_joint",
        q.torso_lift_joint + (torso - q.torso_lift_joint) * kf(2)
      );
      grip += (gripWant - grip) * kf(12);
      spark = Math.max(0, spark - dt);
      gaze += ((pointer && active ? 1 : 0) - gaze) * kf(3);
      setJ("r_gripper_finger_joint", grip);
      setJ("l_gripper_finger_joint", grip);
      draw();
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      unwake?.();
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerdown", onDown);
      io.disconnect();
      mo.disconnect();
    };
  }, []);

  return (
    <div className="margin-arm" aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  );
}
