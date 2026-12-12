import { rgb, type Vec3 } from "../pane";
import { Scene, mul, T, RY, grid, type Mat } from "../render3d";
import { fk, loadArmor, originOf, solveIK, tipOf, ZUP, type Robot } from "../armorModel";
import { C, type Demo } from "./types";

// ARMoR, from its URDF: an SO-101 arm on a three-wheel passive omni base.
// The wheels have no motors: the arm plants its gripper on the floor and pulls
// the base along. Arm joints come from damped-least-squares IK; every wheel and
// roller turns at the rate the base's motion implies (rolling and side-slip).

export const MATERIALS: Record<string, [number, number, number]> = {
  arm: [255, 128, 64],
  jaw: [255, 176, 120],
  servo: [104, 112, 138],
  deck: [128, 126, 122],
  shell: [118, 122, 136],
  inner: [150, 142, 132],
  wheel: [96, 150, 255],
  roller: [232, 228, 218],
  metal: [190, 196, 206],
};

const WHEEL_R = 0.051, ROLLER_R = 0.0085, SHELL_R = 0.19;
type Phase = "reach" | "pull" | "lift" | "idle";
const ease = (t: number) => t * t * (3 - 2 * t);

export function armorDemo(): Demo {
  const scene = new Scene();
  const cam = scene.cam;
  cam.dist = 0.95;
  cam.focal = 2.4;
  cam.pitch = 0.14;
  cam.yaw = 0.8;
  cam.zoom = 1.15;
  cam.target = [0, 0.12, 0];
  scene.ambient = 0.2;
  scene.headlight = true;
  const looks: Record<string, number> = {};
  for (const [k, c] of Object.entries(MATERIALS)) looks[k] = scene.look(c);

  let robot: Robot | null = null, err = "";
  let base: Vec3 = [0, 0, 0];
  let heading = 0, yawRate = 0;
  let rMin = 0.21, rMax = 0.27, fwd0 = 0;
  const q: Record<string, number> = { shoulder1: 1.1, elbow1: 1.7, wrist1: 0.5, gripper1: 0.3 };
  let goal: Vec3 = [0.55, 0, 0.25];
  let phase: Phase = "idle", pt = 0, idle = 0, strokes = 0, travelled = 0, flash = 0;
  let stroke: Vec3 = [0, 0, 0], yawFrom = 0;
  let from: Vec3 = [0, 0, 0], contact: Vec3 = [0, 0, 0], baseFrom: Vec3 = [0, 0, 0], tipNow: Vec3 = [0, 0, 0];
  let dragging = false, moved = 0, downAt: [number, number] | null = null, manualCam = 0, userGoal = false;
  const wheelAngle: Record<string, number> = {}, rollerAngle: Record<string, number> = {};
  const wheelRate: Record<string, number> = {};
  const trail: Vec3[] = [];
  let wheels: { joint: string; link: number; rollers: { joint: string; link: number }[] }[] = [];

  const baseMat = (): Mat => mul(mul(T(base[0], robot!.lift, base[2]), RY(heading)), ZUP);

  loadArmor().then(
    r => {
      robot = r;
      wheels = r.links
        .filter(l => l.parent === "base_part" && l.type === "continuous")
        .map(l => ({
          joint: l.joint!,
          link: r.index.get(l.name)!,
          rollers: r.links.filter(x => x.parent === l.name && x.type === "continuous").map(x => ({ joint: x.joint!, link: r.index.get(x.name)! })),
        }));
      // which way the arm points at pan 0, and the band of floor it can really plant on
      const B0 = baseMat();
      const pan = originOf(r, fk(r, {}), B0, "rotation_pitch");
      const t0 = tipOf(r, {}, B0);
      fwd0 = Math.atan2(t0[2] - pan[2], t0[0] - pan[0]);
      const ok = (rad: number, ang: number) => {
        const qq: Record<string, number> = { shoulder1: 1.1, elbow1: 1.7, wrist1: 0.5 };
        const tgt: Vec3 = [pan[0] + Math.cos(ang) * rad, 0.004, pan[2] + Math.sin(ang) * rad];
        return solveIK(r, qq, B0, tgt, 80) < 0.003;
      };
      // the arm works on the side opposite its zero pose: keep whichever side plants farther
      let best = -1;
      for (const ang of [fwd0, fwd0 + Math.PI])
        for (let rad = 0.36; rad > 0.18; rad -= 0.01)
          if (ok(rad, ang)) {
            if (rad > best) (best = rad), (fwd0 = ang);
            break;
          }
      if (best > 0) rMax = Math.min(0.34, best - 0.01);
      rMin = Math.min(rMax - 0.05, Math.max(SHELL_R + 0.02 - Math.hypot(pan[0], pan[2]), 0.18));
      tipNow = tipOf(r, q, baseMat());
    },
    e => (err = String(e))
  );

  /** a resting tip position: in front of the base, above the deck, toward `dir` */
  const restFor = (dir: Vec3): Vec3 => [base[0] + dir[0] * 0.17, 0.2, base[2] + dir[2] * 0.17];

  const pickGoal = () => {
    const a = Math.random() * Math.PI * 2, r = 0.45 + Math.random() * 0.5;
    goal = [Math.max(-1.2, Math.min(1.2, base[0] + Math.cos(a) * r)), 0, Math.max(-1.2, Math.min(1.2, base[2] + Math.sin(a) * r))];
  };

  const step = (dt: number) => {
    pt += dt;
    flash = Math.max(0, flash - dt);
    const to: Vec3 = [goal[0] - base[0], 0, goal[2] - base[2]];
    const dist = Math.hypot(to[0], to[2]);
    const dir: Vec3 = dist > 1e-6 ? [to[0] / dist, 0, to[2] / dist] : [1, 0, 0];
    const prevBase = base, prevHeading = heading;
    let target = tipNow;
    if (phase === "idle") {
      idle += dt;
      const r = restFor(dir);
      target = [r[0], r[1] + 0.012 * Math.sin(idle * 2.4), r[2]];
      if ((idle > 1.8 && !userGoal) || (userGoal && dist > 0.06)) {
        if (!userGoal) pickGoal();
        (phase = "reach"), (pt = 0), (from = tipNow);
      }
    } else if (phase === "reach") {
      if (pt <= dt + 1e-9) {
        const pan = originOf(robot!, fk(robot!, q), baseMat(), "rotation_pitch");
        const fwd = fwd0 - heading;
        let rel = Math.atan2(dir[2], dir[0]) - fwd;
        rel = Math.atan2(Math.sin(rel), Math.cos(rel));
        const PAN = 1.45;
        // a goal behind the arm: plant off to the side, and the off-centre pull turns the base
        yawRate = Math.abs(rel) > PAN - 0.25 ? -Math.sign(rel) * Math.min(0.5, Math.abs(rel) - (PAN - 0.35)) : 0;
        const reach = Math.max(rMin + 0.03, Math.min(rMax, dist + rMin));
        // a plant the arm can really make: jaw on the floor, wrist above it (not flipped over).
        // Off to the side the pan runs out of range, so walk the angle back toward the front
        // until the IK lands it; the off-centre pull still turns the base toward the goal.
        const B0 = baseMat();
        const plantable = (c: Vec3) => {
          const qq = { ...q };
          if (solveIK(robot!, qq, B0, c, 60) > 0.004) return false;
          const w = originOf(robot!, fk(robot!, qq), B0, "wrist_roll_pitch");
          return w[1] > c[1] + 0.04;
        };
        const a0 = Math.max(-PAN, Math.min(PAN, rel));
        contact = [pan[0] + Math.cos(fwd) * reach, 0.004, pan[2] + Math.sin(fwd) * reach];
        for (let k = 0; k <= 8; k++) {
          const a = fwd + a0 * (1 - k / 8);
          const c: Vec3 = [pan[0] + Math.cos(a) * reach, 0.004, pan[2] + Math.sin(a) * reach];
          if (plantable(c)) {
            contact = c;
            break;
          }
        }
        from = tipNow;
      }
      const k = ease(Math.min(1, pt / 0.8));
      const lift = Math.sin(Math.PI * k) * 0.09;
      target = [from[0] + (contact[0] - from[0]) * k, from[1] + (contact[1] - from[1]) * k + lift, from[2] + (contact[2] - from[2]) * k];
      if (pt >= 0.8) (phase = "pull"), (pt = 0), (baseFrom = base), (flash = 0.45);
    } else if (phase === "pull") {
      const k = ease(Math.min(1, pt / 0.95));
      const kPrev = ease(Math.max(0, Math.min(1, (pt - dt) / 0.95)));
      // pull until the contact is rMin from the pan axis (the jaw stays outside the shell)
      if (pt <= dt + 1e-9) {
        const pan = originOf(robot!, fk(robot!, q), baseMat(), "rotation_pitch");
        const d0: Vec3 = [contact[0] - pan[0], 0, contact[2] - pan[2]];
        const L = Math.hypot(d0[0], d0[2]);
        const want = Math.max(0, Math.min(0.13, L - rMin));
        stroke = [(d0[0] / L) * want, 0, (d0[2] / L) * want];
        yawFrom = heading;
      }
      base = [baseFrom[0] + stroke[0] * k, 0, baseFrom[2] + stroke[2] * k];
      heading += yawRate * (k - kPrev);
      target = contact;
      if (pt >= 0.95) {
        (phase = "lift"), (pt = 0), (from = tipNow), strokes++;
        trail.push([base[0], 0.001, base[2]]);
        if (trail.length > 80) trail.shift();
      }
    } else if (phase === "lift") {
      const r = restFor(dir);
      const k = ease(Math.min(1, pt / 0.5));
      target = [from[0] + (r[0] - from[0]) * k, from[1] + (r[1] - from[1]) * k + Math.sin(Math.PI * k) * 0.03, from[2] + (r[2] - from[2]) * k];
      if (pt >= 0.5) {
        pt = 0;
        if (Math.hypot(goal[0] - base[0], goal[2] - base[2]) < 0.12) (phase = "idle"), (idle = 0), (userGoal = false);
        else phase = "reach";
      }
    }
    const B = baseMat();
    const ikErr = solveIK(robot!, q, B, target, 4);
    if (import.meta.env.DEV) {
      const w = originOf(robot!, fk(robot!, q), B, "wrist_roll_pitch");
      const tp = tipOf(robot!, q, B);
      (window as unknown as Record<string, unknown>).__armor = {
        phase, tip: tp, wristUp: w[1] - tp[1], base, heading, fwd: fwd0 - heading,
        setGoal: (x: number, z: number) => ((goal = [x, 0, z]), (userGoal = true)),
      };
    }
    q.gripper1 = phase === "pull" ? 0.05 : phase === "reach" ? 0.05 + 0.5 * (1 - Math.min(1, pt / 0.8)) : 0.35;
    tipNow = tipOf(robot!, q, B);

    // passive wheels. A wheel with axis a touching the floor rolls at ω = v·(a×up)/R,
    // where v is the floor-plane velocity of its hub (translation plus yaw); the roller on
    // the floor turns with the sideways part of v, the others ride along untouched.
    const v: Vec3 = dt > 0 ? [(base[0] - prevBase[0]) / dt, 0, (base[2] - prevBase[2]) / dt] : [0, 0, 0];
    const w = dt > 0 ? (heading - prevHeading) / dt : 0;
    travelled += Math.hypot(base[0] - prevBase[0], base[2] - prevBase[2]);
    const X = fk(robot!, { ...q, ...wheelAngle, ...rollerAngle });
    const axisW = (M: Mat, ax: Vec3): Vec3 => {
      const x = M[0] * ax[0] + M[1] * ax[1] + M[2] * ax[2], y = M[4] * ax[0] + M[5] * ax[1] + M[6] * ax[2], z = M[8] * ax[0] + M[9] * ax[1] + M[10] * ax[2];
      const n = Math.hypot(x, y, z) || 1;
      return [x / n, y / n, z / n];
    };
    const velAt = (pw: Vec3): Vec3 => {
      // RY(h) with h increasing turns the base clockwise seen from above: ω_up = -w
      const rx = pw[0] - base[0], rz = pw[2] - base[2];
      return [v[0] - w * rz, 0, v[2] + w * rx];
    };
    for (const wh of wheels) {
      const M = mul(B, X[wh.link]);
      const hub: Vec3 = [M[3], M[7], M[11]];
      const a = axisW(M, robot!.links[wh.link].axis! as Vec3);
      const vh = velAt(hub);
      const drive: Vec3 = [-a[2], 0, a[0]]; // a × up
      const roll = (vh[0] * drive[0] + vh[2] * drive[2]) / WHEEL_R;
      wheelRate[wh.joint] = roll;
      wheelAngle[wh.joint] = (wheelAngle[wh.joint] ?? 0) + roll * dt;
      // roller in contact: lowest centre
      let low = -1, lowY = Infinity;
      for (let i = 0; i < wh.rollers.length; i++) {
        const y = mul(B, X[wh.rollers[i].link])[7];
        if (y < lowY) (lowY = y), (low = i);
      }
      if (low >= 0) {
        const r = wh.rollers[low];
        const t = axisW(mul(B, X[r.link]), robot!.links[r.link].axis! as Vec3);
        const om = (vh[0] * -t[2] + vh[2] * t[0]) / ROLLER_R;
        rollerAngle[r.joint] = (rollerAngle[r.joint] ?? 0) + om * dt;
      }
    }
  };

  const NAMES: [string, string][] = [
    ["body1", "shoulder_pan "],
    ["shoulder1", "shoulder_lift"],
    ["elbow1", "elbow_flex   "],
    ["wrist1", "wrist_flex   "],
    ["wrist2", "wrist_roll   "],
    ["gripper1", "gripper      "],
  ];

  return {
    rows: 65,
    fontSize: 6,
    keys: "click the floor: send it there · drag: orbit · ctrl+wheel: zoom · r: reset · q: quit",
    status() {
      const ph = phase === "pull" ? "planted, pulling" : phase === "reach" ? "reaching" : phase === "lift" ? "lifting" : "waiting";
      return robot ? `armor · ${ph} · ${strokes} stroke${strokes === 1 ? "" : "s"} · ${(travelled * 100).toFixed(0)} cm` : err || "armor · loading the URDF…";
    },
    side() {
      if (!robot) return [["loading 25k-triangle model…"]];
      const deg = (r: number) => ((r * 180) / Math.PI).toFixed(0).padStart(5) + "°";
      const ph = (p: Phase, label: string): [string, string?] => [(phase === p ? "▸ " : "  ") + label, phase === p ? C.acc : "#4a4740"];
      return [
        ["ARMoR · arm-pushed omni base", C.acc],
        ["SO-101 arm, 3 passive omni wheels"],
        ["no wheel motors: it moves by"],
        ["pushing on the floor with its arm."],
        [""],
        ["arm joints (URDF)"],
        ...NAMES.map(([j, n]) => [n + deg(q[j] ?? 0), C.ink] as [string, string]),
        [""],
        ["omni wheels"],
        ...wheels.map((w, i) => [`wheel ${i + 1}      ${(wheelRate[w.joint] ?? 0).toFixed(1).padStart(6)} rad/s`, C.blue] as [string, string]),
        ["rollers slip sideways as it moves"],
        [""],
        ["gait"],
        ph("reach", "reach"),
        ph("pull", "plant + pull"),
        ph("lift", "lift"),
        [""],
        [`strokes  ${strokes}   distance ${(travelled * 100).toFixed(0)} cm`, C.ink],
        [""],
        ["real policy: PPO in Isaac Lab;"],
        ["this one: IK on the same URDF."],
      ];
    },
    onKey(k) {
      if (k === "r") {
        base = [0, 0, 0]; heading = 0; trail.length = 0; strokes = 0; travelled = 0; phase = "idle"; idle = 0;
        return true;
      }
      return false;
    },
    onDown(x, y) {
      dragging = true;
      moved = 0;
      downAt = [x, y];
    },
    onDrag(dx, dy) {
      moved += Math.abs(dx) + Math.abs(dy);
      if (moved > 4) {
        cam.yaw -= dx * 0.008;
        cam.pitch = Math.max(0.02, Math.min(1.3, cam.pitch + dy * 0.006));
        manualCam = 5;
      }
    },
    onUp() {
      dragging = false;
      if (downAt && moved <= 4) {
        const g = cam.pick(downAt[0], downAt[1], 0);
        if (g) {
          goal = [Math.max(-2, Math.min(2, g[0])), 0, Math.max(-2, Math.min(2, g[2]))];
          userGoal = true;
        }
      }
      downAt = null;
    },
    onWheel(dy) {
      cam.zoom = Math.max(0.7, Math.min(3, cam.zoom * (dy > 0 ? 0.93 : 1.07)));
    },
    summary() {
      return `ARMoR took ${strokes} strokes and covered ${(travelled * 100).toFixed(0)} cm, every centimetre by pushing on the floor.`;
    },
    frame(p, dt) {
      p.clear();
      if (!robot) {
        p.text(4, 3, err || "loading the URDF…", C.dim);
        p.flush();
        return;
      }
      step(dt);
      // keep the arm in three-quarter profile unless the visitor took the camera
      if (!dragging) {
        if (manualCam > 0) manualCam -= dt;
        else {
          const pan = Math.atan2(tipNow[2] - base[2], tipNow[0] - base[0]);
          let d = -pan + 0.9 - cam.yaw - Math.PI / 2;
          d = Math.atan2(Math.sin(d), Math.cos(d));
          cam.yaw += d * (1 - Math.exp(-dt * 0.5));
        }
      }
      const kf = 1 - Math.exp(-dt * 2);
      cam.target = [cam.target[0] + (base[0] - cam.target[0]) * kf, 0.11, cam.target[2] + (base[2] - cam.target[2]) * kf];
      const side = Math.min(80, Math.round(275 / p.cw));
      scene.begin(p, 0, p.cols - side, p.rows);
      grid(scene, [cam.target[0], 0, cam.target[2]], 0.9, 0.1, [150, 146, 138]);
      for (let i = 1; i < trail.length; i++) scene.line(trail[i - 1], trail[i], "·", rgb([255, 138, 76], 0.3 + (0.6 * i) / trail.length), -0.002);
      for (let i = 0; i < 28; i++) {
        const a = (i / 28) * Math.PI * 2;
        scene.glyph([goal[0] + Math.cos(a) * 0.05, 0, goal[2] + Math.sin(a) * 0.05], "o", rgb([160, 214, 152], 0.95));
      }
      scene.line([goal[0], 0, goal[2]], [goal[0], 0.12, goal[2]], "|", rgb([160, 214, 152], 0.8));
      const B = baseMat();
      const jq: Record<string, number> = { ...q, ...wheelAngle, ...rollerAngle };
      const X = fk(robot, jq);
      for (const part of robot.parts) scene.mesh(part.mesh, mul(B, X[robot.index.get(part.link)!]), looks[part.material]);
      if (phase === "pull" || flash > 0) {
        const r0 = 0.02 + (0.45 - flash) * 0.08;
        for (let i = 0; i < 18; i++) {
          const a = (i / 18) * Math.PI * 2;
          scene.glyph([contact[0] + Math.cos(a) * r0, 0, contact[2] + Math.sin(a) * r0], "*", rgb([255, 107, 44], 0.6 + flash), -0.003);
        }
      }
      scene.resolve(p, { fog: [cam.dist - 0.2, cam.dist + 1.2], edgeK: 0.22, x1: p.cols - side });
      p.flush();
    },
  };
}
