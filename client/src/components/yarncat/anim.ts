import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * Model-agnostic cat animation. The behaviour layer says *what* the cat is doing (an Act, a
 * ground speed in body lengths per second, where it is looking); an animator turns that into a
 * skeleton pose.
 *
 *  - ClipAnim drives a model's own clips through an AnimationMixer: a clip map by name, timed
 *    crossfades, locomotion clips played at the speed their measured stride implies (so paws
 *    don't skate), and procedural layers on top (head/neck look-at, tail and ear springs, squash).
 *  - ProcAnim is the fallback for a rig with no usable clips (the current stand-in, J-Toastie's
 *    cat, only has an idle): planar two-bone IK legs with real gait timing, body pitch and bob,
 *    and the same overlays.
 *
 * Both expose `object` (feet at the origin, facing +X, 1 unit = 1 body length) and `update`.
 */

export type Act =
  | "move" | "sit" | "look" | "groom" | "scratch" | "yawn" | "loaf" | "sleep" | "crouch"
  | "air" | "land" | "swat" | "stretch" | "startle" | "bump";

export type Ctl = {
  act: Act;
  t: number; // seconds in this act
  speed: number; // ground speed, body lengths / s
  turn: number; // yaw rate, rad / s
  vy: number; // vertical speed when airborne, body lengths / s (up +)
  look: THREE.Vector3 | null; // look target in cat space (body lengths; x fwd, y up, z cat's left)
  wiggle: number; // 0..1 butt wiggle while crouched
};

export interface CatAnim {
  object: THREE.Object3D;
  /** body height at the shoulders, in body lengths (for framing) */
  height: number;
  update(dt: number, c: Ctl): void;
  setEyeGlow(v: number): void;
  dispose(): void;
}

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const mix = (a: number, b: number, t: number) => a + (b - a) * t;
const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};
const wrapAng = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const damp = (k: number, dt: number) => 1 - Math.exp(-k * dt);

/* ───────────────────────── shared: springs and world-space bone nudges ───────────────────────── */

const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qi = new THREE.Quaternion();
/** rotate a bone by `angle` about a WORLD axis, on top of whatever pose it has */
function rotateWorld(b: THREE.Object3D, axis: THREE.Vector3, angle: number) {
  if (!angle) return;
  b.parent!.getWorldQuaternion(_qp);
  _qi.copy(_qp).invert();
  _q.setFromAxisAngle(axis, angle);
  // local' = Qp^-1 · R · Qp · local
  b.quaternion.premultiply(_qp).premultiply(_q).premultiply(_qi);
  b.updateMatrixWorld(true);
}

class Spring {
  x = 0; v = 0;
  constructor(public k: number, public d: number) {}
  step(target: number, dt: number) {
    this.v += ((target - this.x) * this.k - this.v * this.d) * dt;
    this.x += this.v * dt;
    return this.x;
  }
}

/** a little life on top of any pose: breathing, ear twitches, blinks are the model's job */
class Overlay {
  tail: { b: THREE.Object3D; s: Spring; u: Spring }[] = [];
  ears: { b: THREE.Object3D; s: Spring }[] = [];
  head: THREE.Object3D | null = null;
  neck: THREE.Object3D | null = null;
  yaw = new Spring(40, 11);
  pitch = new Spring(40, 11);
  earKick = 0;
  private up = new THREE.Vector3(0, 1, 0);
  private side = new THREE.Vector3(0, 0, 1);
  constructor(root: THREE.Object3D, bones: THREE.Bone[]) {
    const find = (re: RegExp) => bones.filter(b => re.test(b.name));
    this.head = find(/head(?!_end)/i)[0] ?? null;
    this.neck = find(/neck/i)[0] ?? null;
    for (const b of find(/tail/i).filter(b => !/end/i.test(b.name)))
      this.tail.push({ b, s: new Spring(70, 9), u: new Spring(70, 9) });
    for (const b of find(/ear/i).filter(b => !/end/i.test(b.name))) this.ears.push({ b, s: new Spring(160, 12) });
    void root;
  }
  apply(dt: number, c: Ctl, t: number, opts: { tail: boolean; look: boolean; rootQ: THREE.Quaternion }) {
    // axes in world, following the cat's heading
    this.up.set(0, 1, 0);
    this.side.set(0, 0, 1).applyQuaternion(opts.rootQ);
    if (opts.look) {
      let yaw = 0, pitch = 0;
      if (c.look) {
        yaw = clamp(Math.atan2(c.look.z, Math.max(0.05, c.look.x)), -1.1, 1.1);
        pitch = clamp(Math.atan2(c.look.y - 0.5, Math.max(0.3, Math.hypot(c.look.x, c.look.z))), -0.6, 0.6);
        if (c.look.x < 0) yaw = Math.sign(c.look.z || 1) * 1.1;
      }
      const y = this.yaw.step(yaw, dt), p = this.pitch.step(pitch, dt);
      if (this.neck) { rotateWorld(this.neck, this.up, y * 0.4); rotateWorld(this.neck, this.side, p * 0.4); }
      if (this.head) { rotateWorld(this.head, this.up, y * 0.6); rotateWorld(this.head, this.side, p * 0.6); }
    }
    if (opts.tail && this.tail.length) {
      // the tail lags turns and vertical motion, and sways a little on its own
      const swing = clamp(-c.turn * 0.12, -0.5, 0.5), lift = clamp(-c.vy * 0.08, -0.4, 0.4);
      this.tail.forEach((s, i) => {
        const sway = Math.sin(t * 1.9 - i * 0.8) * 0.06 * (c.act === "crouch" ? 3 : 1);
        rotateWorld(s.b, this.up, s.s.step(swing * (0.5 + i * 0.25) + sway, dt));
        rotateWorld(s.b, this.side, s.u.step(lift, dt));
      });
    }
    // ear twitches: an occasional flick
    if (this.ears.length) {
      if (Math.random() < dt / 3.5) this.earKick = (Math.random() < 0.5 ? -1 : 1) * 0.5;
      this.ears.forEach((e, i) => rotateWorld(e.b, this.side, e.s.step(i === 0 ? this.earKick : this.earKick * 0.3, dt)));
      this.earKick *= Math.exp(-14 * dt);
    }
  }
}

/** put a model's head toward +X, feet on y = 0, length 1; returns the wrapper and its height */
function normalise(model: THREE.Object3D, bones: THREE.Bone[]) {
  model.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(model, true);
  const size = box.getSize(new THREE.Vector3());
  const head = bones.find(b => /head/i.test(b.name));
  const hp = head ? head.getWorldPosition(new THREE.Vector3()) : box.max.clone();
  const c = box.getCenter(new THREE.Vector3());
  const alongX = size.x >= size.z;
  let rot = 0;
  if (alongX) rot = hp.x >= c.x ? 0 : Math.PI;
  else rot = hp.z >= c.z ? Math.PI / 2 : -Math.PI / 2;
  const len = alongX ? size.x : size.z;
  const inner = new THREE.Group();
  inner.add(model);
  model.position.set(-c.x, -box.min.y, -c.z);
  inner.rotation.y = rot;
  const unit = new THREE.Group();
  unit.add(inner);
  unit.scale.setScalar(1 / len);
  const outer = new THREE.Group(); // the engine positions, turns and scales this one
  outer.add(unit);
  return { wrap: outer, len, height: size.y / len };
}

function fixMaterials(root: THREE.Object3D) {
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.frustumCulled = false;
    if (/LOD[1-9]/i.test(m.name)) m.visible = false;
    for (const mat of ([] as THREE.Material[]).concat(m.material)) {
      const s = mat as THREE.MeshStandardMaterial;
      if ("metalness" in s) { s.metalness = 0; s.roughness = Math.max(0.6, s.roughness); }
    }
  });
}

/* ───────────────────────── ClipAnim: a model with its own clips ───────────────────────── */

/** semantic clip -> name patterns. Matches the authored set (walk, trot, run, jump_start,
 *  jump_air, jump_land, sit_down, sit_idle, lie_down, sleep_curl, groom, stretch, yawn,
 *  idle_stand, stalk, pounce, swat, turn_in_place, headbutt) and common alternatives. */
const CLIPS: Record<string, RegExp[]> = {
  idle: [/idle_?stand/i, /^idle$/i, /idle(?!_?eat)/i, /stand/i],
  walk: [/^walk/i, /walk/i],
  trot: [/trot/i],
  run: [/gallop/i, /^run/i, /run/i, /sprint/i],
  stalk: [/stalk|sneak|creep/i],
  sitDown: [/sit_?down/i],
  sit: [/sit_?idle/i, /^sit$/i, /sit(?!_?down)/i],
  lieDown: [/lie_?down|lay_?down/i],
  lie: [/lie_?idle|loaf|rest/i],
  sleep: [/sleep/i],
  groom: [/groom|lick|clean|wash/i, /eat/i],
  swat: [/swat|paw|attack/i],
  pounce: [/pounce/i],
  jumpStart: [/jump_?start|takeoff/i],
  jump: [/jump_?air|jump_?loop|fall/i, /^jump$/i, /jump(?!_?(start|land))/i],
  land: [/jump_?land|land/i],
  stretch: [/stretch/i],
  yawn: [/yawn/i, /call|meow/i],
  scratch: [/scratch/i],
  turn: [/turn/i],
  bump: [/headbutt|bump/i],
  startle: [/startle|hit|hiss/i],
};
/** what to play for each act: [intro clip played once if present, held clip, fallbacks...] */
const ACT_CLIPS: Record<Act, { intro?: string; hold: string[] }> = {
  move: { hold: ["walk"] }, // locomotion is blended separately
  sit: { intro: "sitDown", hold: ["sit", "idle"] },
  look: { intro: "sitDown", hold: ["sit", "idle"] },
  groom: { hold: ["groom", "sit", "idle"] },
  scratch: { hold: ["scratch", "groom", "sit", "idle"] },
  yawn: { hold: ["yawn", "sit", "idle"] },
  loaf: { intro: "lieDown", hold: ["lie", "sleep", "sit", "idle"] },
  sleep: { hold: ["sleep", "lie", "sit", "idle"] },
  crouch: { hold: ["stalk", "idle"] },
  air: { intro: "jumpStart", hold: ["jump", "run"] },
  land: { hold: ["land", "idle"] },
  swat: { hold: ["swat", "pounce", "idle"] },
  stretch: { hold: ["stretch", "idle"] },
  startle: { hold: ["startle", "jump", "idle"] },
  bump: { hold: ["bump", "swat", "idle"] },
};

/** optional sidecar shipped next to the GLB */
export type ClipInfo = { name: string; duration?: number; loop?: boolean; stride?: number; speed?: number };
export type Sidecar = { clips?: ClipInfo[]; forward?: string; length?: number };

class ClipAnim implements CatAnim {
  object: THREE.Object3D;
  height: number;
  private mixer: THREE.AnimationMixer;
  private clips: Record<string, THREE.AnimationClip> = {};
  private actions: Record<string, THREE.AnimationAction> = {};
  private stride: Record<string, number> = {}; // clip ground speed, body lengths / s at timeScale 1
  private current = "";
  private overlay: Overlay;
  private squash = new Spring(220, 18);
  private crouchY = new Spring(120, 16);
  private time = 0;
  private bodyQ = new THREE.Quaternion();
  private loops: Record<string, boolean> = {};
  private queued = "";
  private act: Act | "" = "";
  constructor(g: GLTF, bones: THREE.Bone[], side: Sidecar | null) {
    fixMaterials(g.scene);
    const n = normalise(g.scene, bones);
    this.object = n.wrap;
    this.height = n.height;
    this.mixer = new THREE.AnimationMixer(g.scene);
    for (const [k, res] of Object.entries(CLIPS)) {
      for (const re of res) {
        const c = g.animations.find(a => re.test(a.name.split("|").pop() || a.name));
        if (c) { this.clips[k] = c; break; }
      }
    }
    for (const [k, c] of Object.entries(this.clips)) {
      const a = this.mixer.clipAction(c);
      a.enabled = true;
      a.setEffectiveWeight(0);
      a.play();
      this.actions[k] = a;
    }
    const info = (c: THREE.AnimationClip) => side?.clips?.find(i => i.name === c.name || i.name === c.name.split("|").pop());
    for (const [k, c] of Object.entries(this.clips)) {
      const i = info(c);
      this.loops[k] = i?.loop ?? /^(idle|walk|trot|run|stalk|sit|lie|sleep|jump|groom)$/.test(k);
    }
    for (const k of ["walk", "trot", "run", "stalk"]) {
      const c = this.clips[k];
      if (!c) continue;
      const i = info(c);
      // sidecar stride is the distance covered per cycle in model units; else measure the feet
      if (i?.speed) this.stride[k] = i.speed / n.len;
      else if (i?.stride) this.stride[k] = i.stride / (i.duration ?? c.duration) / n.len;
      else this.stride[k] = measureSpeed(g.scene, c, bones, n.len);
    }
    this.mixer.addEventListener("finished", e => {
      const a = (e as unknown as { action: THREE.AnimationAction }).action;
      if (this.queued && this.actions[this.current] === a) { const q = this.queued; this.queued = ""; this.fadeTo(q, 0.2); }
    });
    this.overlay = new Overlay(g.scene, bones);
    this.fadeTo("idle", 0);
  }
  private has(k: string) { return !!this.actions[k]; }
  private pick(act: Act) {
    for (const k of ACT_CLIPS[act].hold) if (this.has(k)) return k;
    return this.has("idle") ? "idle" : Object.keys(this.actions)[0] ?? "";
  }
  private fadeTo(k: string, dur: number) {
    if (!k || k === this.current) return;
    const to = this.actions[k];
    if (!to) return;
    const once = !this.loops[k];
    to.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    to.clampWhenFinished = once;
    to.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
    if (this.current && this.actions[this.current]) this.actions[this.current].crossFadeTo(to, dur, false);
    else to.fadeIn(dur);
    this.current = k;
  }
  update(dt: number, c: Ctl) {
    this.time += dt;
    if (c.act === "move" || (c.act === "crouch" && c.speed > 0.05)) {
      // pick the gait by speed, then play it exactly as fast as the ground is moving
      const gaits = (["walk", "trot", "run"] as const).filter(k => this.has(k));
      let k: string = gaits[0] ?? "idle";
      for (const gk of gaits) if (c.speed > (this.stride[gk] ?? 1) * 0.72) k = gk;
      if (c.speed < 0.04 && Math.abs(c.turn) < 0.4) k = "idle";
      this.fadeTo(k, 0.28);
      const a = this.actions[k];
      if (a && this.stride[k]) a.setEffectiveTimeScale(clamp(Math.max(c.speed, Math.abs(c.turn) * 0.12) / this.stride[k], 0.25, 3));
      this.act = "move";
      this.queued = "";
    } else if (c.act !== this.act) {
      // entering an act: play its intro once (sit_down, lie_down, jump_start) then hold
      this.act = c.act;
      const spec = ACT_CLIPS[c.act], hold = this.pick(c.act);
      const quick = c.act === "air" || c.act === "land" || c.act === "swat" || c.act === "startle";
      const from = this.current;
      const settled = (c.act === "sleep" && /lie|sleep/.test(from)) || (c.act === "look" && from === "sit") || (c.act === "sit" && from === "sit");
      if (spec.intro && this.has(spec.intro) && !settled && !(c.act === "air" && c.vy < 0)) {
        this.fadeTo(spec.intro, quick ? 0.08 : 0.25);
        this.queued = hold;
      } else {
        this.queued = "";
        this.fadeTo(hold, quick ? 0.1 : 0.3);
      }
    }
    if (c.act === "crouch" && this.current === "stalk" && this.stride.stalk) this.actions.stalk.setEffectiveTimeScale(clamp(c.speed / this.stride.stalk, 0, 2));
    this.mixer.update(dt);
    // procedural layers: crouch / landing squash on the wrapper, then look-at, tail, ears
    const crouch = this.crouchY.step(c.act === "crouch" ? 1 : 0, dt);
    const sq = this.squash.step(c.act === "land" ? Math.max(0, 1 - c.t / 0.18) : c.act === "air" ? -0.4 : 0, dt);
    const wr = this.object.children[0].children[0];
    wr.scale.set(1 + sq * 0.06, 1 - sq * 0.1 - crouch * 0.22, 1 + sq * 0.04);
    wr.position.x = Math.sin(this.time * 18) * 0.012 * c.wiggle;
    wr.rotation.z = c.act === "crouch" ? -0.04 : c.act === "air" ? clamp(c.vy * 0.05, -0.3, 0.3) : 0;
    this.object.updateMatrixWorld(true);
    this.object.getWorldQuaternion(this.bodyQ);
    this.overlay.apply(dt, c, this.time, { tail: true, look: c.act !== "sleep" && c.act !== "groom", rootQ: this.bodyQ });
  }
  setEyeGlow() {}
  dispose() { this.mixer.stopAllAction(); }
}

/** ground speed implied by an in-place loop: how fast a planted foot slides backwards */
function measureSpeed(scene: THREE.Object3D, clip: THREE.AnimationClip, bones: THREE.Bone[], len: number) {
  const feet = bones.filter(b => /foot|paw|toe|hand/i.test(b.name) && !/end/i.test(b.name));
  const legs = feet.length ? feet : bones.filter(b => /leg/i.test(b.name) && !b.children.some(c => (c as THREE.Bone).isBone && /leg/i.test(c.name)));
  if (!legs.length) return 1;
  const mixer = new THREE.AnimationMixer(scene);
  const a = mixer.clipAction(clip).play();
  const N = 48, p = new THREE.Vector3();
  const tr: number[][] = legs.map(() => []);
  const hy: number[][] = legs.map(() => []);
  for (let i = 0; i <= N; i++) {
    a.time = (clip.duration * i) / N;
    mixer.update(0);
    scene.updateMatrixWorld(true);
    legs.forEach((b, j) => {
      b.getWorldPosition(p);
      tr[j].push(p.x, p.z);
      hy[j].push(p.y);
    });
  }
  // forward axis = the axis the feet travel along most
  let best = 0;
  legs.forEach((_, j) => {
    let ex = 0, ez = 0;
    for (let i = 1; i <= N; i++) { ex += Math.abs(tr[j][2 * i] - tr[j][2 * i - 2]); ez += Math.abs(tr[j][2 * i + 1] - tr[j][2 * i - 1]); }
    best += ex - ez;
  });
  const ax = best >= 0 ? 0 : 1;
  const sp: number[] = [];
  legs.forEach((_, j) => {
    const lo = Math.min(...hy[j]), hi = Math.max(...hy[j]);
    for (let i = 1; i <= N; i++) {
      if (hy[j][i] - lo > (hi - lo) * 0.15) continue; // planted
      sp.push(Math.abs(tr[j][2 * i + ax] - tr[j][2 * (i - 1) + ax]) / (clip.duration / N));
    }
  });
  mixer.stopAllAction();
  mixer.uncacheRoot(scene);
  if (!sp.length) return 1;
  sp.sort((x, y) => x - y);
  return Math.max(0.2, sp[Math.floor(sp.length / 2)] / len);
}

/* ───────────────────────── ProcAnim: planar IK for a rig without clips ───────────────────────── */

type Leg = { u: THREE.Bone; k: THREE.Bone; f: THREE.Bone; pU: THREE.Vector2; pK: THREE.Vector2; pA: THREE.Vector2; pT: THREE.Vector2; L1: number; L2: number; bend: number };
type Pose = {
  pitch: number; px: number; py: number; bob: number; dx: number;
  fx: number; fy: number; fx2: number; fy2: number; hx: number; hy: number; hx2: number; hy2: number;
  fa: number; fa2: number; ha: number; ha2: number;
  neck: number; head: number; yaw: number; chest: number; butt: number;
  tailUp: number; tailCurl: number; tailWag: number; tailSide: number; roll: number;
};
const POSE_KEYS: (keyof Pose)[] = [
  "pitch", "px", "py", "bob", "dx", "fx", "fy", "fx2", "fy2", "hx", "hy", "hx2", "hy2", "fa", "fa2", "ha", "ha2",
  "neck", "head", "yaw", "chest", "butt", "tailUp", "tailCurl", "tailWag", "tailSide", "roll",
];
const LEG_SETS = [
  ["L_Leg_Upper", "L_Leg_Lower", "L_Foot"], ["R_Leg_Upper", "R_Leg_Lower", "R_Foot"],
  ["L_BLeg_Upper", "L_BLeg_Lower", "L_BFoot"], ["R_BLeg_Upper", "R_BLeg_Lower", "R_BFoot"],
];

class ProcAnim implements CatAnim {
  object = new THREE.Group();
  height = 0.6;
  private body = new THREE.Group();
  private len = 4;
  private bones: Record<string, THREE.Bone> = {};
  private restQ: Record<string, THREE.Quaternion> = {};
  private ax: Record<string, { z: THREE.Vector3; y: THREE.Vector3; x: THREE.Vector3 }> = {};
  private legs: Leg[] = [];
  private toeF = new THREE.Vector2();
  private toeH = new THREE.Vector2();
  private tail = [new Spring(60, 9), new Spring(50, 8), new Spring(40, 7), new Spring(30, 6)];
  private tailS = [new Spring(60, 9), new Spring(50, 8), new Spring(40, 7), new Spring(30, 6)];
  private pose = {} as Pose;
  private tgt = {} as Pose;
  private phase = 0;
  private gaitW = 0;
  private time = 0;
  private headYaw = new Spring(45, 12);
  private headPitch = new Spring(45, 12);
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private mats: THREE.Material[] = [];
  constructor(model: THREE.Object3D, mats: THREE.Material[]) {
    this.mats = mats;
    model.updateMatrixWorld(true);
    model.traverse(o => { if ((o as THREE.Bone).isBone) this.bones[o.name] = o as THREE.Bone; });
    const wq = new THREE.Quaternion(), wp = new THREE.Vector3();
    for (const [n, b] of Object.entries(this.bones)) {
      this.restQ[n] = b.quaternion.clone();
      b.getWorldQuaternion(wq);
      const inv = wq.clone().invert();
      this.ax[n] = {
        z: new THREE.Vector3(0, 0, 1).applyQuaternion(inv),
        y: new THREE.Vector3(0, 1, 0).applyQuaternion(inv),
        x: new THREE.Vector3(1, 0, 0).applyQuaternion(inv),
      };
    }
    const p2 = (n: string) => { this.bones[n].getWorldPosition(wp); return new THREE.Vector2(wp.x, wp.y); };
    const end = (n: string) => {
      const b = this.bones[n];
      const c = b.children.find(o => (o as THREE.Bone).isBone) ?? b;
      c.getWorldPosition(wp);
      return new THREE.Vector2(wp.x, wp.y);
    };
    for (const [u, k, f] of LEG_SETS) {
      const pU = p2(u), pK = p2(k), pA = p2(f), pT = end(f);
      const a = pA.clone().sub(pU), b = pK.clone().sub(pU);
      this.legs.push({ u: this.bones[u], k: this.bones[k], f: this.bones[f], pU, pK, pA, pT, L1: pK.distanceTo(pU), L2: pA.distanceTo(pK), bend: Math.sign(a.x * b.y - a.y * b.x) || 1 });
    }
    this.toeF.copy(this.legs[0].pT);
    this.toeH.copy(this.legs[2].pT);
    const box = new THREE.Box3().setFromObject(model, true);
    this.len = box.max.x - box.min.x;
    this.height = (box.max.y - box.min.y) / this.len;
    this.body.add(model);
    const inner = new THREE.Group();
    inner.add(this.body);
    inner.scale.setScalar(1 / this.len);
    this.object.add(inner);
    this.stand(this.pose);
  }
  static fits(bones: Record<string, unknown>) {
    return LEG_SETS.every(s => s.every(n => n in bones)) && "Head" in bones && "Neck" in bones;
  }
  private set(n: string, z: number, y = 0, x = 0) {
    const b = this.bones[n];
    if (!b) return;
    const A = this.ax[n];
    b.quaternion.copy(this.restQ[n]);
    if (z) b.quaternion.multiply(this.q.setFromAxisAngle(A.z, z));
    if (y) b.quaternion.multiply(this.q2.setFromAxisAngle(A.y, y));
    if (x) b.quaternion.multiply(this.q.setFromAxisAngle(A.x, x));
  }
  private stand(p: Pose) {
    const F = this.toeF, H = this.toeH;
    Object.assign(p, {
      pitch: 0, px: 0, py: 1.2, bob: 0, dx: 0,
      fx: F.x, fy: F.y, fx2: F.x - 0.1, fy2: F.y, hx: H.x, hy: H.y, hx2: H.x + 0.1, hy2: H.y,
      fa: 0, fa2: 0, ha: 0, ha2: 0, neck: 0, head: 0, yaw: 0, chest: 0, butt: 0,
      tailUp: 0.15, tailCurl: 0.12, tailWag: 0.1, tailSide: 0, roll: 0,
    } satisfies Pose);
  }
  private sit(p: Pose) {
    const F = this.toeF, H = this.toeH, hip = this.legs[2].pU;
    p.px = hip.x; p.py = hip.y; p.pitch = 0.5; p.bob = 0.5 - hip.y;
    p.fx = F.x - 0.35; p.fx2 = F.x - 0.45;
    p.hx = H.x + 0.05; p.hx2 = H.x + 0.15; p.ha = 0.1; p.ha2 = 0.1;
    p.neck = -0.35; p.head = -0.2;
    p.tailUp = -0.9; p.tailCurl = -0.25; p.tailWag = 0.05; p.tailSide = 0.6;
  }
  private loaf(p: Pose) {
    const F = this.toeF, H = this.toeH;
    p.pitch = 0.02; p.px = 0; p.py = 1; p.bob = -0.78;
    p.fx = F.x + 0.35; p.fx2 = F.x + 0.25; p.fy = F.y; p.fy2 = F.y; p.fa = 0.3; p.fa2 = 0.3;
    p.hx = H.x + 0.55; p.hx2 = H.x + 0.65; p.ha = 0.35; p.ha2 = 0.35;
    p.neck = -0.25; p.head = -0.25; p.yaw = 0.2;
    p.tailUp = -1.0; p.tailCurl = -0.3; p.tailWag = 0.02; p.tailSide = 0.9;
  }
  update(dt: number, c: Ctl) {
    this.time += dt;
    const tgt = this.tgt, F = this.toeF, H = this.toeH, t = c.t;
    this.stand(tgt);
    const sp = c.speed * this.len; // model units / s
    const moving = c.act === "move" ? smooth(0.1, 0.5, sp) : 0;
    const tr = smooth(3.5, 5.5, sp), ga = smooth(8, 10.5, sp);
    const S = mix(mix(1.25, 1.7, tr), 2.5, ga), lift = mix(mix(0.22, 0.3, tr), 0.45, ga), duty = mix(mix(0.62, 0.5, tr), 0.38, ga);
    // stance feet move back exactly as fast as the body moves forward: no skating
    const turnStep = c.act === "move" ? Math.abs(c.turn) * 0.5 : 0;
    this.phase += ((Math.max(sp, turnStep) * duty) / S) * dt;
    this.gaitW = mix(this.gaitW, Math.max(moving, c.act === "move" ? smooth(0.3, 1.5, Math.abs(c.turn)) : 0), damp(10, dt));
    const w = this.gaitW;
    if (w > 0.01) {
      const offs = [mix(mix(0.25, 0.5, tr), 0.5, ga), mix(mix(0.75, 0.0, tr), 0.6, ga), 0, mix(0.5, 0.1, ga)];
      const Sx = S * Math.min(1, w + 0.0001) * (sp < 0.4 ? 0.5 : 1);
      const foot = (home: number, homeY: number, o: number): [number, number, number] => {
        const u = (((this.phase + o) % 1) + 1) % 1;
        if (u < duty) return [home + Sx * (0.5 - u / duty), homeY, 0];
        const k = (u - duty) / (1 - duty);
        return [home + Sx * (-0.5 + k * k * (3 - 2 * k)), homeY + lift * w * Math.sin(Math.PI * k), -0.9 * Math.sin(Math.PI * k) * w];
      };
      const rF = ga * 0.35, rH = -ga * 0.2;
      const f1 = foot(F.x + rF, F.y, offs[0]), f2 = foot(F.x - 0.1 + rF, F.y, offs[1]);
      const h1 = foot(H.x + rH, H.y, offs[2]), h2 = foot(H.x + 0.1 + rH, H.y, offs[3]);
      tgt.fx = mix(tgt.fx, f1[0], w); tgt.fy = mix(tgt.fy, f1[1], w); tgt.fa = f1[2];
      tgt.fx2 = mix(tgt.fx2, f2[0], w); tgt.fy2 = mix(tgt.fy2, f2[1], w); tgt.fa2 = f2[2];
      tgt.hx = mix(tgt.hx, h1[0], w); tgt.hy = mix(tgt.hy, h1[1], w); tgt.ha = h1[2] * 0.6;
      tgt.hx2 = mix(tgt.hx2, h2[0], w); tgt.hy2 = mix(tgt.hy2, h2[1], w); tgt.ha2 = h2[2] * 0.6;
      const ph = this.phase * Math.PI * 2;
      tgt.bob = (mix(0.035, 0.05, tr) * Math.sin(2 * ph) + ga * (0.12 * Math.sin(ph + 1.2) - 0.08)) * w;
      tgt.pitch = ga * 0.09 * Math.sin(ph + 0.4) * w;
      tgt.chest = ga * 0.12 * Math.sin(ph + 0.4);
      tgt.butt = -ga * 0.12 * Math.sin(ph + 0.4);
      tgt.neck = -0.08 * ga - 0.04 * tr;
      tgt.head = 0.06 * ga;
      tgt.tailUp = mix(0.15, -0.35, Math.max(tr * 0.5, ga));
      tgt.tailCurl = mix(0.12, 0.02, ga);
      tgt.tailWag = 0.05;
    }
    let lookOK = true;
    switch (c.act) {
      case "sit": this.sit(tgt); break;
      case "look":
        this.sit(tgt);
        tgt.yaw = Math.sin(t * 1.3) * 0.8; tgt.head = -0.1 + Math.sin(t * 0.7) * 0.15;
        lookOK = false;
        break;
      case "groom": {
        this.sit(tgt);
        const k = Math.sin(t * 8);
        tgt.fx = F.x + 0.05 + k * 0.05; tgt.fy = 1.75 + k * 0.06; tgt.fa = -1.2;
        tgt.neck = -0.1; tgt.head = 0.45 + k * 0.05; tgt.yaw = 0.3;
        lookOK = false;
        break;
      }
      case "scratch": {
        this.sit(tgt);
        const k = Math.sin(t * 22);
        tgt.hx2 = F.x - 0.1 + k * 0.08; tgt.hy2 = 1.25 + k * 0.08; tgt.ha2 = -0.6;
        tgt.roll = -0.3; tgt.head = 0.15; tgt.yaw = 0.5; tgt.neck = -0.25;
        lookOK = false;
        break;
      }
      case "yawn": {
        this.sit(tgt);
        const k = Math.sin(Math.PI * clamp(t / 1.6, 0, 1));
        tgt.head = -0.2 - 0.55 * k; tgt.neck = -0.35 + 0.25 * k;
        lookOK = false;
        break;
      }
      case "loaf": this.loaf(tgt); break;
      case "sleep":
        this.loaf(tgt);
        tgt.bob += Math.sin(this.time * 1.8) * 0.015; tgt.head = -0.45; tgt.neck = -0.3; tgt.yaw = 0.6;
        lookOK = false;
        break;
      case "stretch": {
        const k = Math.sin(Math.PI * clamp(t / 1.4, 0, 1));
        tgt.pitch = -0.28 * k; tgt.px = 0; tgt.py = 1.1; tgt.bob = -0.15 * k;
        tgt.fx = F.x + 0.7 * k; tgt.fx2 = F.x + 0.6 * k; tgt.fa = -0.3 * k; tgt.neck = 0.25 * k; tgt.head = -0.1 * k;
        tgt.tailUp = 0.5 * k + 0.15;
        lookOK = false;
        break;
      }
      case "crouch": {
        const w2 = Math.sin(this.time * 20) * c.wiggle;
        tgt.bob = -0.42; tgt.pitch = -0.04; tgt.dx = w2 * 0.05; tgt.butt = w2 * 0.18;
        tgt.fx = F.x + 0.25; tgt.fx2 = F.x + 0.15; tgt.hx = H.x + 0.15; tgt.hx2 = H.x + 0.25;
        tgt.neck = 0.2; tgt.head = -0.12;
        tgt.tailUp = -0.45; tgt.tailCurl = 0.05; tgt.tailWag = 0; tgt.tailSide = Math.sin(this.time * 14) * 0.25 * c.wiggle;
        break;
      }
      case "air": {
        const up = clamp(c.vy / 3, -1, 1);
        tgt.pitch = up * 0.3;
        tgt.fx = F.x + 0.8; tgt.fy = F.y + 0.35 - up * 0.2; tgt.fx2 = F.x + 0.7; tgt.fy2 = F.y + 0.3 - up * 0.2;
        tgt.hx = H.x - 0.9; tgt.hy = H.y + 0.35; tgt.hx2 = H.x - 0.8; tgt.hy2 = H.y + 0.3;
        tgt.fa = -0.4; tgt.fa2 = -0.4; tgt.ha = 0.6; tgt.ha2 = 0.6;
        if (up < -0.2) { tgt.fx = F.x + 0.45; tgt.fx2 = F.x + 0.35; tgt.fy = F.y + 0.05; tgt.fy2 = F.y + 0.08; }
        tgt.tailUp = -0.1 + up * 0.3; tgt.tailCurl = 0; tgt.neck = 0.1;
        break;
      }
      case "land": {
        const k = Math.max(0, 1 - t / 0.25);
        tgt.bob = -0.3 * k; tgt.pitch = -0.05 * k; tgt.neck = 0.1 * k; tgt.tailUp = 0.3 * k + 0.15;
        break;
      }
      case "swat": {
        const u = clamp(t / 0.55, 0, 1);
        let x: number, y: number;
        if (u < 0.45) { const k = Math.sin((u / 0.45) * Math.PI * 0.5); x = F.x + 0.25 * k; y = F.y + 0.75 * k; }
        else if (u < 0.65) { const k = (u - 0.45) / 0.2; x = F.x + 0.25 + 0.55 * k; y = F.y + 0.75 - 0.65 * k; }
        else { const k = smooth(0, 1, (u - 0.65) / 0.35); x = F.x + 0.8 - 0.8 * k; y = F.y + 0.1 - 0.1 * k; }
        tgt.fx = x; tgt.fy = y; tgt.fa = -0.6 * Math.sin(Math.PI * u);
        tgt.pitch = 0.06; tgt.px = H.x; tgt.py = 1.0; tgt.dx = -0.12; tgt.neck = 0.15; tgt.head = -0.2;
        break;
      }
      case "startle": {
        const k = Math.sin(Math.PI * clamp(t / 0.9, 0, 1));
        tgt.bob = 0.18 * k; tgt.chest = -0.25 * k; tgt.butt = 0.25 * k; tgt.tailUp = 0.15 + 0.9 * k; tgt.tailCurl = 0.4 * k;
        tgt.neck = -0.25 * k; tgt.head = -0.15 * k;
        break;
      }
      case "bump": {
        const k = Math.sin(Math.PI * clamp(t / 0.9, 0, 1));
        tgt.neck = 0.4 * k; tgt.head = -0.45 * k; tgt.roll = 0.35 * k; tgt.pitch = 0.05 * k; tgt.tailUp = 0.3 + 0.4 * k; tgt.tailCurl = 0.3;
        lookOK = false;
        break;
      }
      default: break;
    }
    // head look-at (the overlay part every model gets)
    let hy = 0, hp = 0;
    if (lookOK && c.look) {
      hy = clamp(Math.atan2(c.look.z, Math.max(0.05, c.look.x)), -1.1, 1.1);
      if (c.look.x < 0) hy = Math.sign(c.look.z || 1) * 1.1;
      hp = clamp(Math.atan2(c.look.y - 0.5, Math.max(0.3, Math.hypot(c.look.x, c.look.z))), -0.5, 0.5);
    }
    tgt.yaw += this.headYaw.step(hy, dt);
    tgt.head -= this.headPitch.step(hp, dt) * 0.8;
    tgt.roll += clamp(-c.turn * c.speed * 0.05, -0.2, 0.2);
    const fast = c.act === "swat" || c.act === "air" || c.act === "land" || c.act === "crouch" || c.act === "startle";
    const rate = c.act === "sleep" || c.act === "loaf" ? 3.5 : fast ? 20 : w > 0.5 ? 30 : 8;
    const a = damp(rate, dt);
    for (const k of POSE_KEYS) this.pose[k] = mix(this.pose[k] ?? tgt[k], tgt[k], a);
    this.apply(this.pose, dt, c);
  }
  private apply(p: Pose, dt: number, c: Ctl) {
    const cs = Math.cos(p.pitch), sn = Math.sin(p.pitch);
    this.body.rotation.set(0, 0, p.pitch);
    this.body.position.set(p.px - (cs * p.px - sn * p.py) + p.dx, p.py - (sn * p.px + cs * p.py) + p.bob, 0);
    const toes = [[p.fx, p.fy, p.fa], [p.fx2, p.fy2, p.fa2], [p.hx, p.hy, p.ha], [p.hx2, p.hy2, p.ha2]];
    const ox = this.body.position.x, oy = this.body.position.y;
    for (let i = 0; i < 4; i++) {
      const L = this.legs[i];
      const [tx, ty, flex] = toes[i];
      const hx = ox + cs * L.pU.x - sn * L.pU.y, hy = oy + sn * L.pU.x + cs * L.pU.y;
      const restPaw = Math.atan2(L.pT.y - L.pA.y, L.pT.x - L.pA.x);
      const paw = restPaw + flex;
      const lp = L.pT.distanceTo(L.pA);
      let dx = tx - Math.cos(paw) * lp - hx, dy = ty - Math.sin(paw) * lp - hy;
      let d = Math.hypot(dx, dy);
      const dmax = (L.L1 + L.L2) * 0.999, dmin = Math.abs(L.L1 - L.L2) + 0.02;
      if (d > dmax) { dx *= dmax / d; dy *= dmax / d; d = dmax; }
      if (d < dmin) { dx *= dmin / d; dy *= dmin / d; d = dmin; }
      const a = Math.acos(clamp((L.L1 * L.L1 + d * d - L.L2 * L.L2) / (2 * L.L1 * d), -1, 1));
      const th = Math.atan2(dy, dx) + L.bend * a;
      const kx = hx + Math.cos(th) * L.L1, ky = hy + Math.sin(th) * L.L1;
      const thK = Math.atan2(hy + dy - ky, hx + dx - kx);
      const restU = Math.atan2(L.pK.y - L.pU.y, L.pK.x - L.pU.x), restK = Math.atan2(L.pA.y - L.pK.y, L.pA.x - L.pK.x);
      const dU = th - p.pitch - restU, dK = thK - p.pitch - restK, dF = paw - p.pitch - restPaw;
      this.set(L.u.name, wrapAng(dU));
      this.set(L.k.name, wrapAng(dK - dU));
      this.set(L.f.name, wrapAng(dF - dK));
    }
    this.set("chest", p.chest);
    this.set("butt", p.butt);
    this.set("Neck", p.neck, p.yaw * 0.45);
    this.set("Head", p.head, p.yaw * 0.55, p.roll);
    const names = ["tail1", "tail2", "tail3", "tail4"];
    const swing = clamp(-c.turn * 0.15, -0.6, 0.6), lift = clamp(-c.vy * 0.1, -0.4, 0.4);
    for (let i = 0; i < 4; i++) {
      const ta = (i === 0 ? p.tailUp + lift : p.tailCurl) + Math.sin(this.time * 2.1 - i * 0.7) * 0.04;
      const ts = p.tailSide + swing * (0.5 + i * 0.3) + p.tailWag * Math.sin(this.time * 3.2 - i * 0.9) * (0.5 + i * 0.3);
      this.set(names[i], this.tail[i].step(ta, dt), this.tailS[i].step(ts, dt));
    }
  }
  setEyeGlow(v: number) {
    for (const m of this.mats) {
      const u = (m.userData.uniforms ?? null) as Record<string, { value: number }> | null;
      if (u && u.uGlow) u.uGlow.value = v;
      m.userData.glow = v;
    }
  }
  dispose() {}
}

/* ───────────────────────── J-Toastie's coat: tabby, eyes, fur shells ───────────────────────── */

function tabby(shell: number, shells: number) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92, metalness: 0 });
  m.userData.glow = 0;
  m.onBeforeCompile = sh => {
    sh.uniforms.uShell = { value: shell / shells };
    sh.uniforms.uFur = { value: (0.0019 * shell) / shells };
    sh.uniforms.uGlow = { value: m.userData.glow };
    m.userData.uniforms = sh.uniforms;
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vObj; varying vec2 vUv2; uniform float uFur;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvObj = position; vUv2 = uv;")
      .replace("#include <skinning_vertex>", "#include <skinning_vertex>\ntransformed += normalize(objectNormal) * uFur;");
    sh.fragmentShader = sh.fragmentShader
      .replace(
        "#include <common>",
        `#include <common>
varying vec3 vObj; varying vec2 vUv2; uniform float uShell; uniform float uGlow;
float h3(vec3 p){ p = fract(p * 0.3183099 + 0.1); p *= 17.0; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float n3(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(h3(i), h3(i+vec3(1,0,0)), f.x), mix(h3(i+vec3(0,1,0)), h3(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(h3(i+vec3(0,0,1)), h3(i+vec3(1,0,1)), f.x), mix(h3(i+vec3(0,1,1)), h3(i+vec3(1,1,1)), f.x), f.y), f.z); }`,
      )
      .replace(
        "vec4 diffuseColor = vec4( diffuse, opacity );",
        `vec3 P = vObj * 1000.0;
  if (uShell > 0.0) { float s = h3(floor(P * 2.6)); if (s < uShell * 0.95 + 0.04) discard; }
  float wob = n3(P * 0.35) * 2.0 + n3(P * 0.9) * 0.6;
  vec3 base = vec3(0.50, 0.42, 0.33), dark = vec3(0.13, 0.105, 0.085), cream = vec3(0.86, 0.79, 0.68);
  vec3 col = base * (0.85 + 0.3 * n3(P * 1.7));
  float side = abs(P.y);
  float st = sin(P.x * 0.62 + wob * 1.6 + side * 0.18);
  float backBand = smoothstep(-6.0, 10.0, P.z);
  if (P.x < -30.0 && P.z > 0.0) st = sin(length(P.xz - vec2(-36.0, 10.0)) * 0.75 + wob);
  if (P.z < -12.0) st = sin(P.z * 0.8 + wob);
  float stripe = smoothstep(0.25, 0.6, st) * (P.z < -12.0 ? 0.7 : backBand);
  if (P.x > 22.0) stripe = smoothstep(0.4, 0.8, sin(P.y * 1.1 + wob)) * smoothstep(30.0, 36.0, P.z);
  col = mix(col, dark, stripe * 0.85);
  col = mix(col, dark, smoothstep(4.0, 0.0, side) * smoothstep(20.0, 28.0, P.z) * step(P.x, 18.0) * 0.6);
  float creamy = smoothstep(-8.0, -16.0, P.z) * step(-30.0, P.x) * step(P.x, 20.0) * smoothstep(9.0, 3.0, side);
  creamy = max(creamy, smoothstep(-33.0, -37.0, P.z));
  creamy = max(creamy, step(30.0, P.x) * smoothstep(27.0, 21.0, P.z) * step(P.z, 27.0));
  col = mix(col, cream, clamp(creamy, 0.0, 1.0));
  if (vUv2.x > 0.41 && vUv2.x < 0.63) col = vec3(0.86, 0.5, 0.55) * (P.z > 36.0 ? 0.8 : 1.0);
  vec3 E = vec3(33.6, sign(P.y) * 8.6, 31.0);
  vec3 de = P - E;
  float r = length(de * vec3(1.0, 1.0, 0.85));
  if (r < 2.7) { col = mix(vec3(0.42, 0.62, 0.12), vec3(0.75, 0.86, 0.3), smoothstep(2.6, 0.5, r)) * (1.0 + uGlow * 1.2); if (length(de.xz * vec2(2.4, 0.7)) < 1.05) col = vec3(0.01); }
  if (r > 2.7 && r < 3.3) col *= 0.25;
  col *= mix(1.0, 1.18, uShell);
  vec4 diffuseColor = vec4( col, opacity );`,
      );
  };
  return m;
}

/* ───────────────────────── entry point ───────────────────────── */

export function makeCat(g: GLTF, side: Sidecar | null = null): CatAnim {
  const bones: THREE.Bone[] = [];
  g.scene.traverse(o => { if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone); });
  const byName = Object.fromEntries(bones.map(b => [b.name, b]));
  const usable = g.animations.filter(a => /walk|run|trot|gallop/i.test(a.name));
  if (!usable.length && ProcAnim.fits(byName)) {
    // the stand-in: paint the tabby coat and grow a few fur shells
    let mesh: THREE.SkinnedMesh | null = null;
    g.scene.traverse(o => { if ((o as THREE.SkinnedMesh).isSkinnedMesh && !mesh) mesh = o as THREE.SkinnedMesh; });
    const mats: THREE.Material[] = [];
    if (mesh) {
      const m = mesh as THREE.SkinnedMesh;
      m.material = tabby(0, 1);
      mats.push(m.material);
      m.frustumCulled = false;
      const N = 6;
      for (let i = 1; i <= N; i++) {
        const s = m.clone() as THREE.SkinnedMesh;
        s.material = tabby(i, N);
        mats.push(s.material);
        s.frustumCulled = false;
        s.bind(m.skeleton, m.bindMatrix);
        m.parent!.add(s);
      }
    }
    return new ProcAnim(g.scene, mats);
  }
  return new ClipAnim(g, bones, side);
}
