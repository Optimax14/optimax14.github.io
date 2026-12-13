import { useEffect, useRef } from "react";
import { Pane, rgb, type RGB, type Vec3 } from "./pane";
import { idleSeconds, onWake } from "@/lib/idle";
import { Pacer } from "@/lib/pace";
import {
  Scene,
  lineGlyph,
  box,
  cylinder,
  beam,
  mul,
  T,
  RX,
  RY,
  RZ,
  type Mat,
  type Mesh,
} from "./render3d";

/** A small multi-agent formation in colored ASCII for the page margin: five quadrotors
 *  holding a shape, linked by whichever pairs are within radio range, with packets running
 *  along the links. The formation drifts and banks toward the pointer, and a click (or
 *  time) hands it a new shape to converge to. */

// 5 px cells (rows trimmed to keep the canvas height): 4 px glyphs read as gray specks
const FONT = 5;
const ROWS = 46;
const N = 3;
const RANGE = 1.35; // communication range (m)

const BODY: RGB = [236, 234, 226];
const ARM: RGB = [118, 128, 150];
const MOTOR: RGB = [86, 92, 108];
const LEDS: RGB[] = [
  [255, 128, 64],
  [96, 190, 255],
  [140, 220, 150],
  [255, 200, 90],
  [220, 140, 255],
];

/** formation slots (x, y, z) around the centroid: taller than wide, for a narrow gutter */
const SHAPES: Vec3[][] = [
  [[0, 0.8, 0.15], [-0.42, -0.05, -0.2], [0.42, -0.75, 0.1]], // triangle
  [[0.16, 0.95, 0], [-0.16, 0, 0.12], [0.16, -0.95, 0]], // column
  [[-0.45, 0.7, -0.1], [0.45, 0.55, 0.1], [0, -0.7, 0.25]], // V
  [[-0.38, 0.85, 0], [0, 0, 0.15], [0.38, -0.85, 0]], // diagonal
];

type Part = { mesh: Mesh; M: Mat; look: number };

export default function MarginDrones() {
  const canvas = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const c = canvas.current!;
    c.getContext("2d", { alpha: true });
    const p = new Pane(c, ROWS, FONT);
    p.transparent = true; // flush clears instead of filling, so the page shows through
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

    const scene = new Scene();
    const cam = scene.cam;
    cam.dist = 3.2;
    cam.focal = 2.4;
    cam.pitch = 0.55;
    cam.yaw = 0.35;
    cam.zoom = 1.5;
    cam.target = [0, 1.25, 0];
    scene.ambient = 0.2;
    scene.light = [-0.5, 0.75, -0.45];

    // one quadrotor, in its own frame (x/z arms in an X, y up), about 0.3 m across
    const L = {
      disc: scene.look([70, 78, 96]),
      body: scene.look(BODY),
      arm: scene.look(ARM),
      motor: scene.look(MOTOR),
    };
    const ledLooks = LEDS.map(cl => scene.look(cl, 0.85));
    const parts: Part[] = [
      { mesh: box(0.1, 0.035, 0.1), M: T(0, 0, 0), look: L.body },
    ];
    parts.push({
      mesh: box(0.07, 0.02, 0.07, 0.017),
      M: T(0, 0, 0),
      look: L.arm,
    }); // battery on top
    const motors: Vec3[] = [];
    for (const [sx, sz] of [
      [1, 1],
      [1, -1],
      [-1, 1],
      [-1, -1],
    ]) {
      const end: Vec3 = [0.13 * sx, 0, 0.13 * sz];
      motors.push(end);
      parts.push({
        mesh: beam([0, 0, 0], end, 0.018, 0.012),
        M: T(0, 0, 0),
        look: L.arm,
      });
      parts.push({ mesh: cylinder(0.072, 0.004, 16, 0.02), M: T(end[0], 0, end[2]), look: L.disc });
      parts.push({
        mesh: cylinder(0.02, 0.03, 10, -0.015),
        M: T(end[0], 0, end[2]),
        look: L.motor,
      });
    }
    // landing legs
    for (const sx of [-1, 1])
      parts.push({
        mesh: beam(
          [0.04 * sx, -0.015, -0.04],
          [0.05 * sx, -0.06, -0.05],
          0.008
        ),
        M: T(0, 0, 0),
        look: L.arm,
      });
    for (const sx of [-1, 1])
      parts.push({
        mesh: beam([0.04 * sx, -0.015, 0.04], [0.05 * sx, -0.06, 0.05], 0.008),
        M: T(0, 0, 0),
        look: L.arm,
      });
    const led = box(0.03, 0.02, 0.02);

    // state
    const pos: Vec3[] = SHAPES[0].map(s => [s[0], s[1] + 1.35, s[2]] as Vec3);
    const vel: Vec3[] = pos.map(() => [0, 0, 0] as Vec3);
    const yawD = pos.map((_, i) => i * 0.7);
    let shape = 0,
      shapeT = 0,
      t = 0,
      raf = 0,
      last = 0,
      spin = 0;
    let visible = true,
      dirty = true;
    let pointer: [number, number] | null = null,
      lastMove = -1e9;
    const center: Vec3 = [0, 1.35, 0];

    const onMove = (e: PointerEvent) => {
      pointer = [e.clientX, e.clientY];
      lastMove = performance.now();
    };
    const onDown = (e: PointerEvent) => {
      // a click near the formation hands it the next shape
      const r = c.getBoundingClientRect();
      if (
        e.clientX > r.left - 300 &&
        e.clientX < r.right + 300 &&
        e.clientY > r.top - 100 &&
        e.clientY < r.bottom + 100
      ) {
        shape = (shape + 1) % SHAPES.length;
        shapeT = 0;
        dirty = true;
      }
    };
    addEventListener("pointermove", onMove, { passive: true });
    addEventListener("pointerdown", onDown, { passive: true });
    const io = new IntersectionObserver(([e]) => (visible = e.isIntersecting));
    io.observe(c);
    const mo = new MutationObserver(() => (dirty = true));
    mo.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "data-mode"],
    });
    const onResize = () => {
      p.resize();
      dirty = true;
    };
    addEventListener("resize", onResize);

    const SCALE: Mat = [1.6, 0, 0, 0, 0, 1.6, 0, 0, 0, 0, 1.6, 0];
    let lean: Vec3 = [0, 0, 0];
    const right = (): Vec3 => [Math.cos(cam.yaw), 0, -Math.sin(cam.yaw)];

    const draw = () => {
      p.clear();
      scene.ambient =
        document.documentElement.dataset.theme === "light" ? 0.34 : 0.2;
      scene.begin(p);

      // links: every pair in radio range, fading toward the edge of range
      for (let i = 0; i < N; i++)
        for (let j = i + 1; j < N; j++) {
          const d = Math.hypot(
            pos[i][0] - pos[j][0],
            pos[i][1] - pos[j][1],
            pos[i][2] - pos[j][2]
          );
          if (d > RANGE) continue;
          const k = 1 - d / RANGE;
          const a = pos[i],
            b = pos[j];
          // dashed link, glyphs following its on-screen direction
          const A = cam.project(a), B = cam.project(b);
          const g = lineGlyph(B[0] - A[0], B[1] - A[1], cam.aspect);
          const steps = Math.max(4, Math.ceil(Math.max(Math.abs(B[0] - A[0]), Math.abs(B[1] - A[1]))));
          for (let s = 2; s < steps - 1; s++) {
            if (s % 3 === 0) continue;
            const u = s / steps;
            scene.glyphS([A[0] + (B[0] - A[0]) * u, A[1] + (B[1] - A[1]) * u, A[2] + (B[2] - A[2]) * u], g, rgb([96, 190, 255], 0.45 + 0.55 * k), -0.01);
          }
          // a packet in flight, direction alternating per link
          if (!reduce) {
            const ph = (t * 0.7 + (i * 3 + j) * 0.37) % 1;
            const u = (i + j) % 2 ? ph : 1 - ph;
            const pk: Vec3 = [
              a[0] + (b[0] - a[0]) * u,
              a[1] + (b[1] - a[1]) * u,
              a[2] + (b[2] - a[2]) * u,
            ];
            scene.glyph(pk, "o", rgb([255, 214, 120], 0.8 + 0.4 * k), 0.02);
          }
        }

      for (let i = 0; i < N; i++) {
        const P = pos[i],
          V = vel[i];
        // bank into the velocity (small-angle quadrotor: tilt ∝ acceleration ~ velocity here)
        const tx = Math.max(-0.45, Math.min(0.45, V[2] * 1.6 + lean[2] * 0.22)),
          tz = Math.max(-0.45, Math.min(0.45, -V[0] * 1.6 - lean[0] * 0.22));
        let M = mul(
          mul(mul(T(P[0], P[1], P[2]), RX(tx)), RZ(tz)),
          RY(yawD[i])
        );
        M = mul(M, SCALE);
        for (const pt of parts) scene.mesh(pt.mesh, mul(M, pt.M), pt.look);
        scene.mesh(led, mul(M, T(0, 0.005, -0.06)), ledLooks[i]);
        // rotors: two bright blade tips sweeping round each disc
        for (let m = 0; m < 4; m++) {
          const e = motors[m];
          const ang = (m === 0 || m === 3 ? 1 : -1) * spin + m;
          for (const off of [0, Math.PI]) {
            for (const rr of [0.035, 0.062]) {
              const w = mul(M, T(e[0] + Math.cos(ang + off) * rr, 0.028, e[2] + Math.sin(ang + off) * rr));
              scene.glyph([w[3], w[7], w[11]], rr > 0.05 ? "+" : "-", rgb([236, 234, 226], 0.9), 0.01);
            }
          }
        }
      }
      scene.resolve(p, { fog: [cam.dist, cam.dist + 3], edgeK: 0.04 });
      p.flush();
    };

    const pacer = new Pacer();
    let unwake: (() => void) | null = null;
    const frame = (now: number) => {
      // decoration: 30 fps while someone is around, a gentle 15 fps while they read, and
      // asleep (no frames at all) after 90 s without input, until the next sign of life
      const idle = idleSeconds();
      if (idle > 90) {
        raf = 0;
        unwake = onWake(() => {
          unwake = null;
          last = performance.now();
          raf = requestAnimationFrame(frame);
        });
        return;
      }
      raf = requestAnimationFrame(frame);
      if (!visible || document.hidden || !pacer.tick(now, 1000 / (idle > 20 ? 15 : 30))) return;
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      if (reduce) {
        if (dirty) {
          for (let i = 0; i < N; i++) {
            const s = SHAPES[shape][i];
            pos[i] = [center[0] + s[0], center[1] + s[1], center[2] + s[2]];
            vel[i] = [0, 0, 0];
          }
          draw();
          dirty = false;
        }
        return;
      }
      t += dt;
      shapeT += dt;
      spin += dt * 9;
      if (shapeT > 7) ((shape = (shape + 1) % SHAPES.length), (shapeT = 0));

      // the formation's centre drifts toward the pointer (on screen), within a small box
      let goal: Vec3 = [
        0.06 * Math.sin(t * 0.3),
        1.35 + 0.05 * Math.sin(t * 0.8),
        0.06 * Math.cos(t * 0.23),
      ];
      lean = lean.map(x => x * (1 - Math.min(1, dt * 1.5))) as Vec3;
      if (pointer && now - lastMove < 3500) {
        const r = c.getBoundingClientRect();
        const dx = pointer[0] - (r.left + r.width / 2),
          dy = pointer[1] - (r.top + r.height / 2);
        const R = right();
        const sx = Math.max(-1, Math.min(1, dx / 400)),
          sy = Math.max(-1, Math.min(1, dy / 400));
        goal = [R[0] * sx * 0.1, 1.35 - sy * 0.12, R[2] * sx * 0.1];
        lean = [R[0] * sx, 0, R[2] * sx];
      }
      const kc = 1 - Math.exp(-dt * 1.2);
      for (let k = 0; k < 3; k++) center[k] += (goal[k] - center[k]) * kc;

      // each drone: a damped spring to its slot, plus a little hover noise
      const S = SHAPES[shape];
      for (let i = 0; i < N; i++) {
        const tgt: Vec3 = [
          center[0] + S[i][0] + 0.015 * Math.sin(t * 1.3 + i),
          center[1] + S[i][1] + 0.02 * Math.sin(t * 2.1 + i * 1.7),
          center[2] + S[i][2] + 0.015 * Math.cos(t * 1.1 + i * 2.3),
        ];
        for (let k = 0; k < 3; k++) {
          const acc = (tgt[k] - pos[i][k]) * 5 - vel[i][k] * 3.2;
          vel[i][k] += acc * dt;
          pos[i][k] += vel[i][k] * dt;
        }
        yawD[i] += dt * 0.25 * (i % 2 ? 1 : -1);
      }
      draw();
    };
    raf = requestAnimationFrame(frame);
    return () => {
      cancelAnimationFrame(raf);
      unwake?.();
      removeEventListener("pointermove", onMove);
      removeEventListener("pointerdown", onDown);
      removeEventListener("resize", onResize);
      io.disconnect();
      mo.disconnect();
    };
  }, []);

  return (
    <div className="margin-drones" aria-hidden="true">
      <canvas ref={canvas} />
    </div>
  );
}
