import { rgb, type Vec3 } from "../pane";
import { Scene } from "../render3d";
import { C, PALETTE, type Demo } from "./types";

// A fleet of 64 vehicles in 8 teams flying between formations. Teams are
// assigned to slot groups as units (one decision per team, not per vehicle),
// then each vehicle tracks its slot with a damped double-integrator controller.

const N = 64, TEAM = 8, NT = N / TEAM;

type Shape = { name: string; slots: (t: number) => Vec3[] };

const shapes: Shape[] = [
  {
    name: "ring",
    slots: () => [...Array(N)].map((_, i) => {
      const a = (i / N) * Math.PI * 2;
      return [3.2 * Math.cos(a), 1.6 + 0.25 * Math.sin(4 * a), 3.2 * Math.sin(a)];
    }),
  },
  {
    name: "grid",
    slots: () => [...Array(N)].map((_, i) => [((i % 8) - 3.5) * 0.85, 2.2 + 0.0 * i, (((i / 8) | 0) - 3.5) * 0.85]),
  },
  {
    name: "helix",
    slots: () => [...Array(N)].map((_, i) => {
      const a = (i / N) * Math.PI * 6;
      return [1.7 * Math.cos(a), 0.4 + (i / N) * 3.6, 1.7 * Math.sin(a)];
    }),
  },
  {
    name: "sphere",
    slots: () => [...Array(N)].map((_, i) => {
      const y = 1 - (2 * (i + 0.5)) / N, r = Math.sqrt(1 - y * y), a = i * 2.39996;
      return [2.2 * r * Math.cos(a), 2.4 + 2.2 * y, 2.2 * r * Math.sin(a)];
    }),
  },
  {
    name: "wave",
    slots: () => [...Array(N)].map((_, i) => [((i % 8) - 3.5) * 0.9, 1.8, (((i / 8) | 0) - 3.5) * 0.9]),
  },
];

export function fleetDemo(): Demo {
  const scene = new Scene();
  const cam = scene.cam;
  cam.dist = 8.5;
  cam.focal = 2.4;
  cam.pitch = 0.32;
  cam.target = [0, 1.9, 0];
  const pos: Vec3[] = [...Array(N)].map(() => [(Math.random() - 0.5) * 8, 0.05, (Math.random() - 0.5) * 8]);
  const vel: Vec3[] = [...Array(N)].map(() => [0, 0, 0]);
  const slotOf = new Int32Array(N);
  const trail: Vec3[][] = [...Array(N)].map(() => []);
  let shape = 0, t = 0, hold = 0, time = 0, moved = 0, spin = true, dragging = false, decisions = 0;
  let slots = shapes[0].slots(0);

  /** team-level assignment: greedy by distance between team centroids and slot-group centroids,
   *  then within a team, each member takes its nearest free slot */
  const assign = () => {
    slots = shapes[shape].slots(time);
    const gc = [...Array(NT)].map((_, g) => centroid(slots.slice(g * TEAM, g * TEAM + TEAM)));
    const tc = [...Array(NT)].map((_, k) => centroid(pos.slice(k * TEAM, k * TEAM + TEAM)));
    const usedG = new Set<number>();
    const pairs: [number, number, number][] = [];
    for (let k = 0; k < NT; k++) for (let g = 0; g < NT; g++) pairs.push([d2(tc[k], gc[g]), k, g]);
    pairs.sort((a, b) => a[0] - b[0]);
    const teamG = new Int32Array(NT).fill(-1);
    for (const [, k, g] of pairs) if (teamG[k] < 0 && !usedG.has(g)) (teamG[k] = g), usedG.add(g);
    for (let k = 0; k < NT; k++) {
      const free = new Set([...Array(TEAM)].map((_, j) => teamG[k] * TEAM + j));
      const members = [...Array(TEAM)].map((_, j) => k * TEAM + j);
      const ps: [number, number, number][] = [];
      for (const m of members) for (const s of free) ps.push([d2(pos[m], slots[s]), m, s]);
      ps.sort((a, b) => a[0] - b[0]);
      const done = new Set<number>();
      for (const [, m, s] of ps) if (!done.has(m) && free.has(s)) (slotOf[m] = s), done.add(m), free.delete(s);
    }
    decisions += NT;
  };
  assign();

  const next = () => {
    shape = (shape + 1) % shapes.length;
    hold = 0;
    assign();
  };

  return {
    rows: 44,
    fontSize: 10,
    keys: "click: next formation · drag: orbit · s: scatter · space: spin · q: quit",
    status() {
      return `fleet · ${N} vehicles in ${NT} teams · ${shapes[shape].name} · ${decisions} team assignments`;
    },
    onKey(k) {
      if (k === " ") spin = !spin;
      else if (k === "s") for (const v of vel) (v[0] += (Math.random() - 0.5) * 9), (v[1] += Math.random() * 5), (v[2] += (Math.random() - 0.5) * 9);
      else if (k === "Enter" || k === "n") next();
      else return false;
      return true;
    },
    onDown() {
      dragging = true;
      moved = 0;
    },
    onDrag(dx, dy) {
      moved += Math.abs(dx) + Math.abs(dy);
      cam.yaw -= dx * 0.008;
      cam.pitch = Math.max(-0.1, Math.min(1.3, cam.pitch + dy * 0.006));
    },
    onUp() {
      dragging = false;
      if (moved < 4) next();
    },
    onWheel(dy) {
      cam.zoom = Math.max(0.6, Math.min(2, cam.zoom * (dy > 0 ? 0.93 : 1.07)));
    },
    summary() {
      return `${decisions} assignment decisions for ${N} vehicles: the work scales with teams, not vehicles.`;
    },
    frame(p, dt) {
      time += dt;
      t += dt;
      hold += dt;
      if (spin && !dragging) cam.yaw += dt * 0.12;
      if (hold > 5.5) next();
      if (shapes[shape].name === "wave") for (let i = 0; i < N; i++) slots[i][1] = 1.9 + 0.7 * Math.sin(time * 1.6 + slots[i][0] * 0.8 + slots[i][2] * 0.5);
      if (shapes[shape].name === "ring") for (let i = 0; i < N; i++) {
        const a = (i / N) * Math.PI * 2 + time * 0.25;
        slots[i] = [3.2 * Math.cos(a), 1.6 + 0.25 * Math.sin(4 * a + time), 3.2 * Math.sin(a)];
      }
      // control: PD to the slot, a little separation, saturated acceleration
      for (let i = 0; i < N; i++) {
        const s = slots[slotOf[i]], x = pos[i], v = vel[i];
        const acc: Vec3 = [3.2 * (s[0] - x[0]) - 2.6 * v[0], 3.2 * (s[1] - x[1]) - 2.6 * v[1], 3.2 * (s[2] - x[2]) - 2.6 * v[2]];
        for (let j = 0; j < N; j++) {
          if (j === i) continue;
          const dx = x[0] - pos[j][0], dy = x[1] - pos[j][1], dz = x[2] - pos[j][2];
          const r2 = dx * dx + dy * dy + dz * dz;
          if (r2 < 0.16 && r2 > 1e-6) {
            const k = (0.16 - r2) * 40;
            acc[0] += dx * k; acc[1] += dy * k; acc[2] += dz * k;
          }
        }
        const a = Math.hypot(...acc), amax = 9;
        const sc = a > amax ? amax / a : 1;
        for (let k = 0; k < 3; k++) v[k] += acc[k] * sc * dt;
        for (let k = 0; k < 3; k++) x[k] += v[k] * dt;
        if (x[1] < 0.05) (x[1] = 0.05), (v[1] = Math.abs(v[1]) * 0.3);
        const tr = trail[i];
        tr.push([x[0], x[1], x[2]]);
        if (tr.length > 14) tr.shift();
      }

      p.clear();
      const side = 34;
      scene.begin(p, 0, p.cols - side, p.rows);
      const P = (v: Vec3) => cam.project(v);
      const dot = (s: Vec3, c: string) => {
        if (s[0] < p.cols - side - 1) p.dot(Math.floor(s[0] * 2), Math.floor(s[1] * 4), c);
      };
      // floor: a dotted lattice that fades with distance
      for (let gx = -6; gx <= 6; gx += 0.5)
        for (let gz = -6; gz <= 6; gz += 0.5) {
          const r = Math.hypot(gx, gz);
          if (r > 6) continue;
          dot(P([gx, 0, gz]), rgb([150, 146, 138], 0.18 + 0.4 * (1 - r / 6)));
        }
      // draw far to near so close vehicles win their cells
      const order = [...Array(N).keys()].map(i => [i, P(pos[i])[2]] as [number, number]).sort((a, b) => b[1] - a[1]);
      for (const [i] of order) {
        const col = PALETTE[(i / TEAM) | 0];
        const x = pos[i];
        dot(P([x[0], 0, x[2]]), "#57534b");
        const tr = trail[i];
        for (let k = 0; k < tr.length - 1; k++) dot(P(tr[k]), rgb(col, 0.15 + (0.5 * k) / tr.length));
        // a quadrotor: hub plus four rotors, drawn in world space so it turns with the view
        const r = 0.16;
        const s0 = P(x);
        const near = Math.max(0, Math.min(1, (cam.dist + 3.5 - s0[2]) / 7));
        const c = rgb(col, 0.7 + 0.5 * near);
        for (const [ox, oz] of [[r, r], [-r, r], [r, -r], [-r, -r]]) {
          dot(P([x[0] + ox, x[1], x[2] + oz]), c);
          dot(P([x[0] + ox / 2, x[1], x[2] + oz / 2]), rgb(col, 0.5));
        }
        dot(s0, "#fff6e8");
      }
      const tx = p.cols - side + 1;
      p.text(tx, 2, "formation control · teams", C.acc);
      p.text(tx, 3, `${N} vehicles · ${NT} teams of ${TEAM}`, C.dim);
      p.text(tx, 6, "formation", C.dim);
      shapes.forEach((s, i) => p.text(tx, 7 + i, (i === shape ? "▸ " : "  ") + s.name, i === shape ? C.acc : C.faint));
      p.text(tx, 14, "teams", C.dim);
      for (let k = 0; k < NT; k++) p.text(tx + k * 3, 15, "■■", rgb(PALETTE[k]));
      p.text(tx, 18, "vehicles in a team are", C.dim);
      p.text(tx, 19, "interchangeable, so the", C.dim);
      p.text(tx, 20, "fleet decides per team.", C.dim);
      p.text(tx, 22, "the paper does this exactly,", C.dim);
      p.text(tx, 23, "with a certificate, for MPC:", C.dim);
      p.text(tx, 24, "1,024 vehicles, 17–677× faster", C.accSoft);
      p.text(tx, p.rows - 3, "click → next formation", C.green);
      p.text(tx, p.rows - 2, "s → scatter them", C.green);
      p.text(tx, p.rows - 1, "fleet mpc → the real solver", C.dim);
      p.flush();
    },
  };
}

const d2 = (a: Vec3, b: Vec3) => (a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2 + (a[2] - b[2]) ** 2;
const centroid = (ps: Vec3[]): Vec3 => {
  const c: Vec3 = [0, 0, 0];
  for (const p of ps) (c[0] += p[0]), (c[1] += p[1]), (c[2] += p[2]);
  return [c[0] / ps.length, c[1] / ps.length, c[2] / ps.length];
};
