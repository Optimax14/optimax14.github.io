import { Raster, rgb, type Pane, type RGB, type Vec3 } from "../pane";
import { Scene, box, cylinder, sphere, beam, T, RY, mul, type Mat, type Mesh } from "../render3d";
import { C, type Demo } from "./types";

// RPX, "Same Scene, Different Story": one tabletop through the benchmark's scene
// phases (clean → clutter → interaction → clean again). A toy tracker follows every
// object. Its masks are rasterized from where it *thinks* each object is, so they lag
// when things move, flicker, arrive late, linger after removal and sometimes take the
// wrong label or a new track ID. Mask IoU is measured on screen, pixel by pixel,
// against the true visible object. It is a toy: none of RPX's 49 models.

type Kind = { name: string; color: RGB; r: number; h: number; parts: { m: Mesh; off: Mat }[]; confuse: string };

const K = (name: string, color: RGB, r: number, h: number, confuse: string, parts: { m: Mesh; off: Mat }[]): Kind => ({ name, color, r, h, parts, confuse });
const I0: Mat = T(0, 0, 0);
const KINDS: Kind[] = [
  K("mug", [232, 226, 212], 0.2, 0.3, "cup", [{ m: cylinder(0.14, 0.3, 16), off: I0 }, { m: box(0.06, 0.17, 0.05, 0), off: T(0.18, 0.07, 0) }]),
  K("can", [222, 84, 72], 0.13, 0.34, "bottle", [{ m: cylinder(0.11, 0.34, 14), off: I0 }]),
  K("bottle", [104, 192, 146], 0.14, 0.58, "can", [{ m: cylinder(0.12, 0.4, 14), off: I0 }, { m: cylinder(0.05, 0.18, 10, 0.4), off: I0 }]),
  K("bowl", [116, 150, 226], 0.31, 0.15, "plate", [{ m: cylinder(0.3, 0.15, 20), off: I0 }]),
  K("block", [238, 196, 86], 0.2, 0.26, "box", [{ m: box(0.26, 0.26, 0.26, 0), off: I0 }]),
  K("ball", [255, 140, 78], 0.16, 0.3, "apple", [{ m: sphere(0.15, 14, 9), off: T(0, 0.15, 0) }]),
  K("book", [172, 128, 214], 0.32, 0.08, "box", [{ m: box(0.5, 0.08, 0.36, 0), off: I0 }]),
  K("cereal", [226, 170, 92], 0.22, 0.52, "book", [{ m: box(0.34, 0.52, 0.13, 0), off: I0 }]),
  K("cup", [206, 204, 192], 0.14, 0.24, "mug", [{ m: cylinder(0.12, 0.24, 14), off: I0 }]),
  K("remote", [98, 104, 122], 0.23, 0.06, "phone", [{ m: box(0.42, 0.06, 0.12, 0), off: I0 }]),
  K("plate", [214, 210, 200], 0.28, 0.04, "bowl", [{ m: cylinder(0.27, 0.04, 20), off: I0 }]),
  K("jar", [150, 206, 222], 0.15, 0.32, "can", [{ m: cylinder(0.13, 0.26, 14), off: I0 }, { m: cylinder(0.14, 0.06, 14, 0.26), off: I0 }]),
];

type Ev = { kind: string; f: number };
type Track = {
  id: number; was: boolean; detected: boolean; delay: number; ghost: number; drop: number; unst: number;
  wrong: number; held: boolean; est: Vec3; estYaw: number; bias: number; off: Vec3; drops: number;
  hist: Vec3[]; ehist: Vec3[]; events: Ev[]; idFlash: number; born: number;
};
type Obj = { kind: Kind; group: "base" | "clutter" | "added"; pos: Vec3; yaw: number; scale: number; present: boolean; held: boolean; look: number; tr: Track; prev: Vec3 };

const PHASES = ["clean", "clutter", "interaction", "clean again"] as const;
type Step = { t0: number; dur: number; start?: () => void; run: (u: number) => void; s?: boolean; d?: boolean };

const ease = (t: number) => t * t * (3 - 2 * t);
const lerp = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
const S = (s: number): Mat => [s, 0, 0, 0, 0, s, 0, 0, 0, 0, s, 0];
const TW = 2.9, TD = 1.8; // table top, world units

/** distinct instance colors, golden-ratio hues */
const INST: RGB[] = [...Array(32)].map((_, k) => {
  const h = (0.08 + k * 0.618034) % 1, s = 0.78, l = 0.6;
  const q = l + s - l * s, p = 2 * l - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    return t < 1 / 6 ? p + (q - p) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p + (q - p) * (2 / 3 - t) * 6 : p;
  };
  return [Math.round(f(h + 1 / 3) * 255), Math.round(f(h) * 255), Math.round(f(h - 1 / 3) * 255)];
});

export function rpxDemo(): Demo {
  const scene = new Scene();
  const cam = scene.cam;
  cam.dist = 5.6;
  cam.focal = 2.5;
  cam.pitch = 0.74;
  cam.yaw = 0.3;
  cam.zoom = 1.4;
  cam.target = [0, 0.12, 0.05];
  scene.ambient = 0.24;
  scene.headlight = true;
  const TABLE = scene.look([150, 118, 86]);
  const LEG = scene.look([110, 90, 70]);
  const SKIN = scene.look([226, 178, 146]);
  const SLEEVE = scene.look([96, 116, 160]);
  const topMesh = box(TW, 0.12, TD, -0.12);
  const legMesh = box(0.12, 1.3, 0.12, -1.42);
  const palm = box(0.2, 0.07, 0.17, 0);
  const thumb = box(0.05, 0.05, 0.12, 0);
  const objLooks = new Map<number, number>(); // look tag → object index (rebuilt per scene)
  const lookOf = KINDS.map(k => scene.look(k.color));

  let objs: Obj[] = [];
  let sceneNo = 0, nextId = 1, simT = 0, phase = 0, pt = 0, steps: Step[] = [], phaseLen = 0, doing = "";
  let seg = true, sel = -1, iouNow = 1, iouSmooth = 1, sparkT = 0, cycle = 0;
  const spark: number[] = [];
  const inter = new Float64Array(64), uni = new Float64Array(64), objIou = new Float64Array(64).fill(-1);
  let acc = PHASES.map(() => ({ s: 0, n: 0 })), last = PHASES.map(() => -1);
  let hand: Vec3 = [0, 1.4, 3], handOn = false, handGrip = false;
  let dragging = false, moved = 0, downAt: [number, number] | null = null, manual = 0, sway = 0;
  const rnd = Math.random;
  const frameNo = () => Math.floor(simT * 30);

  const newTrack = (pos: Vec3): Track => ({
    id: nextId++, was: false, detected: false, delay: 0, ghost: 0, drop: 0, unst: 0, wrong: 0, held: false,
    est: [...pos] as Vec3, estYaw: 0, bias: 0.95 + rnd() * 0.08, off: [(rnd() - 0.5) * 0.03, 0, (rnd() - 0.5) * 0.03],
    drops: 0, hist: [], ehist: [], events: [], idFlash: 0, born: 0,
  });
  const log = (o: Obj, kind: string) => {
    o.tr.events.push({ kind, f: frameNo() });
    if (o.tr.events.length > 7) o.tr.events.shift();
  };

  /** a free spot on the table for something of radius r */
  const spot = (r: number): Vec3 => {
    let best: Vec3 = [0, 0, 0], bestD = -1;
    for (let k = 0; k < 60; k++) {
      const p: Vec3 = [(rnd() - 0.5) * (TW - 2 * r - 0.3), 0, (rnd() - 0.5) * (TD - 2 * r - 0.3)];
      let d = Infinity;
      for (const o of objs) if (o.present || o.held) d = Math.min(d, Math.hypot(o.pos[0] - p[0], o.pos[2] - p[2]) - o.kind.r - r);
      if (d > 0.12) return p;
      if (d > bestD) (bestD = d), (best = p);
    }
    return best;
  };

  const newScene = () => {
    sceneNo++;
    nextId = 1;
    const order = [...KINDS.keys()].sort(() => rnd() - 0.5);
    objs = [];
    objLooks.clear();
    order.forEach((ki, n) => {
      const kind = KINDS[ki];
      const group = n < 6 ? "base" : n < 11 ? "clutter" : "added";
      const o: Obj = { kind, group, pos: [0, 0, 0], yaw: rnd() * Math.PI, scale: 1, present: false, held: false, look: lookOf[ki], tr: newTrack([0, 0, 0]), prev: [0, 0, 0] };
      objLooks.set(o.look, objs.length);
      objs.push(o);
      if (group === "base") {
        o.pos = spot(kind.r);
        o.present = true;
        // the tracker already knows the clean scene
        o.tr.est = [...o.pos] as Vec3; o.tr.estYaw = o.yaw; o.tr.was = true; o.tr.detected = true;
        log(o, "tracked");
      }
      o.prev = [...o.pos] as Vec3;
    });
    sel = -1;
    objIou.fill(-1);
  };

  /* ───────── phases ───────── */

  const runAt = (keys: [number, Vec3, boolean][], o: Obj | null, s: number, lift: number) => {
    let k = 0;
    while (k < keys.length - 2 && s > keys[k + 1][0]) k++;
    const [t0, a, att] = keys[k], [t1, b] = keys[k + 1];
    const u = ease(Math.max(0, Math.min(1, (s - t0) / (t1 - t0))));
    hand = lerp(a, b, u);
    if (att && lift) hand[1] += Math.sin(Math.PI * u) * lift;
    handGrip = att;
    if (o) {
      o.held = att && s < keys[keys.length - 1][0];
      if (att) o.pos = [hand[0], hand[1] - o.kind.h - 0.035, hand[2]];
    }
  };
  const above = (p: Vec3, o: Obj, dy = 0.42): Vec3 => [p[0], p[1] + o.kind.h + dy, p[2]];
  const grip = (p: Vec3, o: Obj) => above(p, o, 0.035);

  const enter = (ph: number) => {
    phase = ph;
    pt = 0;
    steps = [];
    doing = "";
    acc[ph] = { s: 0, n: 0 };
    if (ph === 0) {
      if (cycle++ > 0) newScene();
      for (const o of objs) if (o.present) (o.scale = 0.001), (o.tr.est = [...o.pos] as Vec3);
      objs.forEach((o, i) => o.present && steps.push({ t0: 0.05 * i, dur: 0.45, run: u => (o.scale = Math.max(0.001, ease(u))) }));
      phaseLen = 4.5;
    } else if (ph === 1) {
      doing = "objects are added";
      const add = objs.filter(o => o.group === "clutter");
      add.forEach((o, i) => {
        let to: Vec3 = [0, 0, 0];
        steps.push({
          t0: 0.3 + i * 0.75, dur: 0.6,
          start: () => ((to = spot(o.kind.r)), (o.present = true), (o.scale = 1)),
          run: u => {
            const y = u < 0.72 ? 0.9 * (1 - (u / 0.72) ** 2) : 0.05 * Math.sin((Math.PI * (u - 0.72)) / 0.28);
            o.pos = [to[0], y, to[2]];
          },
        });
      });
      phaseLen = 0.3 + add.length * 0.75 + 2.4;
    } else if (ph === 2) {
      // a person moves one object, takes one away, and puts down a new one
      const here = objs.filter(o => o.present);
      const mv = here[Math.floor(rnd() * here.length)];
      const rmPool = here.filter(o => o !== mv);
      const rm = rmPool[Math.floor(rnd() * rmPool.length)];
      const ad = objs.find(o => o.group === "added")!;
      const side = (x: number): Vec3 => [x * 0.6, 1.0, TD / 2 + 0.2];
      const out = (x: number): Vec3 => [x * 0.6, 2.1, TD / 2 + 0.35];
      let t = 0.2;
      {
        let keys: [number, Vec3, boolean][] = [];
        steps.push({
          t0: t, dur: 3.3,
          start: () => {
            doing = `a person moves the ${mv.kind.name}`;
            const from = [...mv.pos] as Vec3;
            // somewhere clearly elsewhere
            let to = spot(mv.kind.r);
            for (let k = 0; k < 6 && Math.hypot(to[0] - from[0], to[2] - from[2]) < 0.9; k++) to = spot(mv.kind.r);
            keys = [[0, side(from[0]), false], [0.8, above(from, mv), false], [1.05, grip(from, mv), true], [2.4, grip(to, mv), false], [2.65, above(to, mv), false], [3.3, side(to[0]), false]];
            handOn = true;
          },
          run: u => runAt(keys, mv, u * 3.3, 0.22),
        });
        t += 3.4;
      }
      {
        let keys: [number, Vec3, boolean][] = [];
        steps.push({
          t0: t, dur: 2.7,
          start: () => {
            doing = `a person takes the ${rm.kind.name} away`;
            const from = [...rm.pos] as Vec3;
            keys = [[0, [...hand] as Vec3, false], [0.75, above(from, rm), false], [1.0, grip(from, rm), true], [2.7, out(from[0]), true]];
          },
          run: u => {
            runAt(keys, rm, u * 2.7, 0.15);
            if (u >= 1) (rm.present = false), (rm.held = false);
          },
        });
        t += 2.8;
      }
      {
        let keys: [number, Vec3, boolean][] = [];
        steps.push({
          t0: t, dur: 2.6,
          start: () => {
            doing = `a person puts down a ${ad.kind.name}`;
            const to = spot(ad.kind.r);
            const o0 = out(to[0]);
            keys = [[0, o0, true], [1.0, above(to, ad, 0.3), true], [1.3, grip(to, ad), false], [1.55, above(to, ad), false], [2.6, out(to[0]), false]];
            ad.present = true;
            ad.scale = 1;
            ad.pos = [o0[0], o0[1] - ad.kind.h, o0[2]];
          },
          run: u => {
            runAt(keys, ad, u * 2.6, 0);
            if (u >= 1) handOn = false;
          },
        });
        t += 2.6;
      }
      phaseLen = t + 1.6;
    } else {
      doing = "the clutter is cleared";
      const go = objs.filter(o => o.group === "clutter" && o.present);
      go.forEach((o, i) => {
        let y0 = 0;
        steps.push({
          t0: 0.3 + i * 0.4, dur: 0.5,
          start: () => (y0 = o.pos[1]),
          run: u => {
            o.pos = [o.pos[0], y0 + 0.6 * u * u, o.pos[2]];
            o.scale = Math.max(0.001, 1 - ease(u));
            if (u >= 1) (o.present = false), (o.scale = 1);
          },
        });
      });
      phaseLen = 0.3 + go.length * 0.4 + 3.6;
    }
  };

  const finishPhase = () => {
    for (const s of steps) {
      if (!s.s) (s.s = true), s.start?.();
      if (!s.d) (s.d = true), s.run(1);
    }
    for (const o of objs) o.held = false;
    handOn = false;
    if (acc[phase].n) last[phase] = acc[phase].s / acc[phase].n;
  };
  const next = () => {
    finishPhase();
    enter((phase + 1) % PHASES.length);
  };

  const reset = () => {
    cycle = 0;
    sceneNo = 0;
    simT = 0;
    acc = PHASES.map(() => ({ s: 0, n: 0 }));
    last = PHASES.map(() => -1);
    spark.length = 0;
    handOn = false;
    newScene();
    enter(0);
  };
  reset();

  /* ───────── the toy tracker ───────── */

  const perceive = (dt: number) => {
    for (const o of objs) {
      const tr = o.tr;
      const p = o.present;
      if (p && !tr.was) {
        tr.detected = false;
        tr.delay = 0.3 + rnd() * 0.5 + (o.held ? 0.5 : 0);
        tr.est = [...o.pos] as Vec3;
        tr.estYaw = o.yaw;
        tr.born = simT;
        tr.hist = []; tr.ehist = [];
        log(o, "appears");
      }
      if (!p && tr.was) {
        tr.ghost = 0.7 + rnd() * 0.5;
        log(o, "leaves · mask lingers");
      }
      tr.was = p;
      if (p && !tr.detected) {
        tr.delay -= dt;
        if (tr.delay <= 0) {
          tr.detected = true;
          log(o, `detected +${(simT - tr.born).toFixed(1)}s`);
          if (rnd() < 0.5) (tr.wrong = 1.4), log(o, `labelled "${o.kind.confuse}"`);
        }
      }
      if (tr.ghost > 0 && (tr.ghost -= dt) <= 0) log(o, "track ends");
      if (o.held && !tr.held) {
        log(o, "picked up");
        if (rnd() < 0.65) (tr.wrong = 99), log(o, `labelled "${o.kind.confuse}"`);
      }
      if (!o.held && tr.held) {
        if (tr.wrong > 1) tr.wrong = 0.9;
        if (p) {
          log(o, "set down");
          if (rnd() < 0.6) {
            const a = tr.id;
            tr.id = nextId++;
            tr.idFlash = 2;
            log(o, `id switch #${a} → #${tr.id}`);
          }
        }
      }
      tr.held = o.held;
      tr.wrong = Math.max(0, tr.wrong - dt);
      tr.idFlash = Math.max(0, tr.idFlash - dt);
      const v = dt > 0 ? Math.hypot(o.pos[0] - o.prev[0], o.pos[1] - o.prev[1], o.pos[2] - o.prev[2]) / dt : 0;
      // a person in view unsettles everything a little, and what is near the hand a lot
      const dh = handOn ? Math.hypot(hand[0] - o.pos[0], hand[2] - o.pos[2]) : 9;
      const near = handOn ? 0.22 + 0.78 * Math.exp(-(dh * dh) / 0.6) : 0;
      tr.unst = Math.max(tr.unst - dt * 0.7, o.held ? 1 : Math.min(1, v * 1.2), near);
      if (p) {
        const rate = 13 - 11 * tr.unst;
        const k = 1 - Math.exp(-rate * dt);
        tr.est = lerp(tr.est, o.pos, k);
        tr.estYaw += (o.yaw - tr.estYaw) * k;
      }
      tr.drop = Math.max(0, tr.drop - dt);
      if (tr.unst > 0.25 && tr.drop <= 0 && rnd() < dt * 6.5 * tr.unst) (tr.drop = 0.05 + rnd() * 0.12), tr.drops++;
      o.prev = [...o.pos] as Vec3;
    }
  };
  const maskOn = (o: Obj) => (o.tr.was && o.tr.detected && o.tr.drop <= 0) || o.tr.ghost > 0;

  /* ───────── drawing helpers ───────── */

  let mr: Raster | null = null;
  let sb = new Float64Array(0);
  const maskMesh = (m: Mesh, M: Mat, id: number) => {
    const n = m.v.length;
    if (sb.length < n * 3) sb = new Float64Array(n * 6);
    for (let i = 0; i < n; i++) {
      const v = m.v[i];
      cam.projectInto(M[0] * v[0] + M[1] * v[1] + M[2] * v[2] + M[3], M[4] * v[0] + M[5] * v[1] + M[6] * v[2] + M[7], M[8] * v[0] + M[9] * v[1] + M[10] * v[2] + M[11], sb, 3 * i);
    }
    for (const f of m.f) {
      const a = 3 * f[0];
      for (let k = 2; k < f.length; k++) {
        const b = 3 * f[k - 1], c = 3 * f[k];
        mr!.tri9(sb[a], sb[a + 1], sb[a + 2], sb[b], sb[b + 1], sb[b + 2], sb[c], sb[c + 1], sb[c + 2], 0, id);
      }
    }
  };
  const xf = (pos: Vec3, yaw: number, s: number, off: Mat) => mul(mul(mul(T(pos[0], pos[1], pos[2]), RY(yaw)), S(s)), off);

  // quantized color strings, so the per-cell pass allocates nothing
  const cc = new Map<number, string>();
  const col = (c: RGB, l: number) => {
    const q = Math.max(0, Math.min(31, Math.round(l * 31)));
    const key = ((c[0] * 256 + c[1]) * 256 + c[2]) * 32 + q;
    let s = cc.get(key);
    if (!s) cc.set(key, (s = rgb(c, q / 31)));
    return s;
  };
  const GRAY: RGB = [150, 146, 138], MISS: RGB = [120, 118, 112];
  const SOFT = new Set(" .:-=+*#%@".split(""));

  const bb = [0, 0, 0, 0];

  const frame = (p: Pane, dt: number) => {
    simT += dt;
    pt += dt;
    for (const s of steps) {
      if (pt < s.t0 || s.d) continue;
      if (!s.s) (s.s = true), s.start?.();
      const u = Math.min(1, (pt - s.t0) / s.dur);
      s.run(u);
      if (u >= 1) s.d = true;
    }
    if (pt >= phaseLen && steps.every(s => s.d)) next();
    perceive(dt);
    for (const o of objs) {
      const tr = o.tr;
      if (!(tr.was || tr.ghost > 0)) continue;
      const h = tr.hist, end = h[h.length - 1];
      if (!end || Math.hypot(end[0] - o.pos[0], end[2] - o.pos[2]) > 0.04) {
        h.push([o.pos[0], o.pos[1], o.pos[2]]);
        tr.ehist.push([tr.est[0], tr.est[1], tr.est[2]]);
        if (h.length > 90) h.shift(), tr.ehist.shift();
      }
    }

    // camera: a slow sway unless the visitor has taken it
    if (!dragging) {
      if (manual > 0) manual -= dt;
      else {
        sway += dt;
        const want = 0.3 + 0.38 * Math.sin(sway * 0.16);
        cam.yaw += (want - cam.yaw) * (1 - Math.exp(-dt * 0.8));
      }
    }

    p.clear();
    const side = Math.min(80, Math.round(275 / p.cw));
    const x1 = p.cols - side;
    scene.begin(p, 0, x1, p.rows);
    if (!mr || mr.pane !== p) mr = new Raster(p);
    mr.reset();

    // floor: a faint dot lattice under the table
    for (let gx = -3.4; gx <= 3.4; gx += 0.34)
      for (let gz = -2.6; gz <= 2.6; gz += 0.34) {
        const r = Math.hypot(gx / 3.4, gz / 2.6);
        if (r > 1) continue;
        scene.glyph([gx, -1.42, gz], ".", col(GRAY, 0.16 + 0.34 * (1 - r)));
      }
    scene.mesh(topMesh, null, TABLE);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) scene.mesh(legMesh, T(sx * (TW / 2 - 0.2), 0, sz * (TD / 2 - 0.2)), LEG);

    objs.forEach((o, i) => {
      if (o.present && o.scale > 0.002) for (const part of o.kind.parts) scene.mesh(part.m, xf(o.pos, o.yaw, o.scale, part.off), o.look);
      if (maskOn(o)) {
        const tr = o.tr;
        const wob = 1 + 0.16 * tr.unst * Math.sin(simT * 21 + i * 1.7);
        const jit = tr.unst * 0.05;
        const e: Vec3 = [tr.est[0] + tr.off[0] + jit * Math.sin(simT * 17 + i), tr.est[1], tr.est[2] + tr.off[2] + jit * Math.cos(simT * 13 + i * 2)];
        for (const part of o.kind.parts) maskMesh(part.m, xf(e, tr.estYaw, Math.max(0.001, o.scale) * tr.bias * wob, part.off), i);
      }
    });
    if (handOn) {
      const sh: Vec3 = [hand[0] * 0.7 + 0.25, 1.7, TD / 2 + 0.4];
      const el: Vec3 = [(sh[0] + hand[0]) / 2 + 0.28, (sh[1] + hand[1]) / 2 + 0.05, (sh[2] + hand[2]) / 2 + 0.15];
      scene.mesh(beam(sh, el, 0.15), null, SLEEVE);
      scene.mesh(beam(el, [hand[0], hand[1] + 0.06, hand[2] + 0.1], 0.1), null, SKIN);
      scene.mesh(palm, T(hand[0], hand[1], hand[2]), SKIN);
      scene.mesh(thumb, T(hand[0] - (handGrip ? 0.1 : 0.13), hand[1] - (handGrip ? 0.12 : 0.05), hand[2] - 0.02), SKIN);
      scene.mesh(thumb, T(hand[0] + (handGrip ? 0.1 : 0.13), hand[1] - (handGrip ? 0.12 : 0.05), hand[2] - 0.02), SKIN);
    }
    // the selected object's track: where it was (white) and where the tracker thought it was
    if (sel >= 0) {
      const tr = objs[sel].tr, ic = INST[tr.id % INST.length];
      for (let k = 1; k < tr.hist.length; k++) {
        const f = 0.3 + (0.7 * k) / tr.hist.length;
        scene.line([tr.hist[k - 1][0], 0.004, tr.hist[k - 1][2]], [tr.hist[k][0], 0.004, tr.hist[k][2]], "·", col([236, 231, 220], f), -0.01);
        scene.line([tr.ehist[k - 1][0], 0.004, tr.ehist[k - 1][2]], [tr.ehist[k][0], 0.004, tr.ehist[k][2]], "•", col(ic, f), -0.01);
      }
    }
    scene.resolve(p, { fog: [cam.dist + 1, cam.dist + 6], edgeK: 0.035, x1 });

    // per-cell pass: compare the true visible object with the tracker's mask
    const r = scene.r!, tag = r.tag, lum = r.lum, mt = mr.tag, cols = p.cols;
    inter.fill(0);
    uni.fill(0);
    bb[0] = 1e9; bb[1] = 1e9; bb[2] = -1; bb[3] = -1;
    const t50 = Math.sin(simT * 10) > 0;
    for (let y = 0; y < p.rows; y++)
      for (let x = 0; x < x1; x++) {
        const i = y * cols + x;
        const tg = tag[i];
        const t = tg >= 0 ? objLooks.get(tg) ?? -1 : -1;
        const m = mt[i];
        if (t >= 0) {
          uni[t]++;
          if (m === t) inter[t]++;
          if (t === sel) (bb[0] = Math.min(bb[0], x)), (bb[1] = Math.min(bb[1], y)), (bb[2] = Math.max(bb[2], x)), (bb[3] = Math.max(bb[3], y));
        }
        if (m >= 0 && m !== t) uni[m]++;
        if (!seg) {
          if (tg === TABLE && SOFT.has(p.chars[i])) (p.chars[i] = lum[i] > 0.72 ? ":" : "."), (p.colors[i] = col([196, 150, 104], 0.3 + 0.65 * lum[i]));
          else if (t >= 0 && t === sel) p.colors[i] = col(objs[t].kind.color, Math.min(1, lum[i] * 1.25 + 0.15));
          continue;
        }
        const l = tg === -2 ? 0.6 : lum[i];
        if (t >= 0) {
          if (m === t) p.colors[i] = col(INST[objs[t].tr.id % INST.length], 0.42 + 0.62 * l + (t === sel ? 0.15 : 0));
          else if (m >= 0) p.colors[i] = col(INST[objs[m].tr.id % INST.length], 0.3 + 0.4 * l);
          else p.colors[i] = col(MISS, 0.3 + 0.45 * l);
        } else if (m >= 0) {
          // mask where there is no such object: the tracker's ghost or overshoot
          const ic = INST[objs[m].tr.id % INST.length];
          if (tg >= 0) p.colors[i] = col(ic, 0.55);
          else p.put(x, y, (x + y) & 1 ? ":" : "·", col(ic, 0.7));
        } else if (tg === TABLE && SOFT.has(p.chars[i])) {
          p.chars[i] = l > 0.72 ? ":" : ".";
          p.colors[i] = col(GRAY, 0.18 + 0.4 * l);
        } else if (tg >= 0) p.colors[i] = col(GRAY, 0.16 + 0.42 * l);
      }
    let sum = 0, n = 0;
    objs.forEach((o, i) => {
      if (uni[i] > 3) {
        const v = inter[i] / uni[i];
        (sum += v), n++;
        objIou[i] = objIou[i] < 0 ? v : objIou[i] + (v - objIou[i]) * (1 - Math.exp(-dt * 4));
      } else objIou[i] = -1;
    });
    iouNow = n ? sum / n : 1;
    iouSmooth += (iouNow - iouSmooth) * (1 - Math.exp(-dt * 6));
    if (dt > 0 && (phase > 0 || pt > 0.8)) (acc[phase].s += iouNow * dt), (acc[phase].n += dt);
    if ((sparkT += dt) > 0.25) {
      sparkT = 0;
      spark.push(iouSmooth);
      if (spark.length > 30) spark.shift();
    }

    // labels over each object, where the tracker thinks it is
    if (seg)
      objs.forEach((o, i) => {
        if (!maskOn(o)) return;
        const tr = o.tr;
        const s = cam.project([tr.est[0], tr.est[1] + o.kind.h * o.scale + 0.12, tr.est[2]]);
        const wrong = tr.wrong > 0;
        const txt = `#${tr.id} ${wrong ? o.kind.confuse + "?" : o.kind.name}`;
        const x = Math.round(s[0] - txt.length / 2), y = Math.round(s[1]) - 1;
        if (x < 0 || x + txt.length >= x1 || y < 0 || y >= p.rows) return;
        const c = tr.ghost > 0 && !tr.was ? col(MISS, 0.8) : wrong ? C.acc : tr.idFlash > 0 && t50 ? "#ffffff" : col(INST[tr.id % INST.length], i === sel ? 1.1 : 0.95);
        p.text(x, y, txt, c);
      });
    // a detection box around the selected object
    if (sel >= 0 && bb[2] >= 0) {
      const c = "#f4efe4", [ax, ay, bx2, by2] = [bb[0] - 1, bb[1] - 1, Math.min(x1 - 1, bb[2] + 1), bb[3] + 1];
      const L = 3;
      for (let k = 0; k < L; k++) {
        p.put(ax + k, ay, "─", c); p.put(bx2 - k, ay, "─", c); p.put(ax + k, by2, "─", c); p.put(bx2 - k, by2, "─", c);
      }
      for (let k = 0; k < 2; k++) {
        p.put(ax, ay + k, k ? "│" : "┌", c); p.put(bx2, ay + k, k ? "│" : "┐", c);
        p.put(ax, by2 - k, k ? "│" : "└", c); p.put(bx2, by2 - k, k ? "│" : "┘", c);
      }
    }
    p.flush();
  };

  const pickAt = (x: number, y: number) => {
    const r = scene.r;
    if (!r) return -1;
    const cols = r.pane.cols, rows = r.pane.rows;
    let best = -1, bd = Infinity;
    for (let dy = -2; dy <= 2; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const cx = Math.floor(x) + dx, cy = Math.floor(y) + dy;
        if (cx < 0 || cy < 0 || cx >= cols || cy >= rows) continue;
        const t = objLooks.get(r.tag[cy * cols + cx]);
        if (t !== undefined && dx * dx + 4 * dy * dy < bd) (bd = dx * dx + 4 * dy * dy), (best = t);
      }
    return best;
  };

  const iouStr = (v: number) => (v < 0 ? "  —" : v.toFixed(2).replace(/^0/, ""));
  const BARS = "▁▂▃▄▅▆▇█";

  return {
    rows: 65,
    fontSize: 6,
    keys: "space: next phase · s: masks/plain · click an object: its track · drag: orbit · ctrl+wheel: zoom · r: reset · q: quit",
    status() {
      return `rpx · toy scene ${sceneNo} · ${PHASES[phase]}${doing ? ": " + doing : ""} · mask IoU ${iouSmooth.toFixed(2)} (illustrative)`;
    },
    side() {
      const ph = (k: number): [string, string?] => {
        const cur = k === phase;
        const v = cur ? (acc[k].n > 0.2 ? acc[k].s / acc[k].n : -1) : k < phase ? (acc[k].n ? acc[k].s / acc[k].n : -1) : last[k];
        return [`${cur ? "▸" : " "} ${PHASES[k].padEnd(13)} IoU ${iouStr(v)}`, cur ? C.acc : undefined];
      };
      const sp = spark.map(v => BARS[Math.max(0, Math.min(7, Math.round(((v - 0.3) / 0.7) * 7)))]).join("");
      const out: [string, string?][] = [
        ["RPX · Same Scene, Different Story", C.acc],
        ["100 scenes · 70 objects"],
        ["133,121 frames · 49 models"],
        ["65 model–task evaluations"],
        [""],
        [`scene phases · view: ${seg ? "tracker masks" : "plain"} (s)`],
        ...PHASES.map((_, k) => ph(k)),
        [doing ? "  " + doing : " "],
        [""],
        [`mask IoU, toy tracker  ${iouStr(iouSmooth)}`],
        [sp || " ", C.acc],
        ["illustrative: simulated masks,", undefined],
        ["not one of the 49 models"],
        [""],
      ];
      if (sel >= 0) {
        const o = objs[sel], tr = o.tr;
        const iou = objIou[sel];
        out.push([`track #${tr.id} · ${o.kind.name}${o.present ? "" : " (gone)"}`, C.acc]);
        out.push([`IoU ${iouStr(iou)} · ${tr.drops} dropped masks`]);
        for (const e of tr.events.slice(-6)) out.push([`f ${String(e.f).padStart(5)}  ${e.kind}`]);
      } else {
        out.push(["click an object to follow"]);
        out.push(["its track through the phases"]);
      }
      return out;
    },
    onKey(k) {
      if (k === " ") return next(), true;
      if (k === "s") return (seg = !seg), true;
      if (k === "r") return reset(), true;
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
        cam.pitch = Math.max(0.08, Math.min(1.35, cam.pitch + dy * 0.006));
        manual = 6;
      }
    },
    onUp() {
      dragging = false;
      if (downAt && moved <= 4) sel = pickAt(downAt[0], downAt[1]);
      downAt = null;
    },
    onWheel(dy) {
      cam.zoom = Math.max(0.6, Math.min(3, cam.zoom * (dy > 0 ? 0.93 : 1.07)));
    },
    summary() {
      return `RPX in miniature: ${sceneNo} toy scene${sceneNo > 1 ? "s" : ""} through clean → clutter → interaction → clean again. The real benchmark: 100 scenes, 133,121 frames, 49 models.`;
    },
    frame,
  };
}
