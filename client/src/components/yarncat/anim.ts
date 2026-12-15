import * as THREE from "three";
import type { GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";

/**
 * The cat's skeleton. The behaviour layer says *what* the cat is doing (an Act, a ground speed in
 * body lengths per second, where it is looking); this turns it into a pose from the model's own
 * clips (cat.glb, with clips.json beside it):
 *  - locomotion clips are in place and played exactly as fast as the ground moves (stride
 *    matched from the sidecar's speed_mps), so paws never skate;
 *  - pose changes go through the authored transitions (sit_down, lie_down, wake_up, played
 *    backwards to stand up) instead of popping between poses;
 *  - one-shot clips report how long they still need (`left`), so the behaviour waits for them;
 *  - procedural layers on top: head look-at, a little tail lag, ear flicks, butt wiggle, landing squash.
 *
 * `object` has its feet at the origin, faces +X, 1 unit = 1 body length (nose to tail tip).
 */

export type Act =
  | "idle" | "move" | "sit" | "look" | "groom" | "scratch" | "yawn" | "loaf" | "sleep" | "crouch"
  | "air" | "land" | "swat" | "bat" | "stretch" | "startle" | "bump" | "pounce"
  | "sitwrap" | "lookup" | "knead" | "wake" | "rollback" | "prep" | "turnL" | "turnR" | "held" | "fall"
  | "shake" | "beg" | "eat" | "chew";

export type Ctl = {
  act: Act;
  t: number; // seconds in this act
  /** locomotion: the clip to play and its playback rate. The behaviour moves the root at exactly
   *  speedOf(gait) * rate, so the planted paws stay planted */
  gait: string;
  rate: number;
  turn: number; // yaw rate, rad / s
  vy: number; // vertical speed when airborne, body lengths / s (up +)
  look: THREE.Vector3 | null; // look target in cat space (body lengths; x fwd, y up, z cat's right)
  wiggle: number; // 0..1 butt wiggle while crouched
  /** is the cat's left side towards the camera (a curled-up cat faces its left) */
  leftToCam: boolean;
  /** picked up / dropped: the hanging body's swing about the scruff (rad, in the cat's own frame:
   *  + = nose up) and its rate (rad / s), which the legs and tail lag behind */
  hang?: number;
  swingV?: number;
  /** playback rate for the act's own clip (fall: the righting is timed to the drop) */
  actRate?: number;
  /** what the tail says */
  mood?: "idle" | "happy" | "run" | "stalk" | "annoyed";
};

export interface CatAnim {
  object: THREE.Object3D;
  /** body height at the shoulders, in body lengths (for framing) */
  height: number;
  update(dt: number, c: Ctl): void;
  /** world position of the muzzle (for the sleep bubble), after the last render */
  muzzle(out: THREE.Vector3): THREE.Vector3;
  /** world position of the scruff (where a hand holds it up) */
  scruff(out: THREE.Vector3): THREE.Vector3;
  /** seconds until the current one-shot clip sequence is done (0 when holding a loop) */
  left(): number;
  /** ground speed of a locomotion clip at rate 1, body lengths / s */
  speedOf(gait: string): number;
  /** seconds into the clip now playing, and its name */
  clipTime(): { name: string; t: number };
  /** metres of the model, in body lengths */
  metres(m: number): number;
  setEyeGlow(v: number): void;
  /** which way the body points on the ground plane, as drawn (hips to chest, after the last render;
   *  radians, as the behaviour's heading). For measuring: a turn must not jump */
  facing(): number;
  dispose(): void;
}

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const smooth = (x: number) => x * x * (3 - 2 * x);

/* ───────────────────────── shared: springs and world-space bone nudges ───────────────────────── */

const _q = new THREE.Quaternion(), _qp = new THREE.Quaternion(), _qi = new THREE.Quaternion();
/** the bones the procedural layers turned this frame, with the pose the clips had given them. The
 *  mixer only writes a bone when its own result changes, so a bone a clip holds still would keep
 *  last frame's nudge and the next frame would pile another on top (and the unnormalised
 *  quaternion would grow: the bone, and the mesh on it, swells). They are all put back first. */
const touched = new Map<THREE.Object3D, THREE.Quaternion>();
const spare: THREE.Quaternion[] = [];
function untouch() {
  touched.forEach((q, b) => { b.quaternion.copy(q); spare.push(q); });
  touched.clear();
}
/** rotate a bone by `angle` about a WORLD axis, on top of whatever pose it has */
function rotateWorld(b: THREE.Object3D, axis: THREE.Vector3, angle: number) {
  if (!angle) return;
  if (!touched.has(b)) touched.set(b, (spare.pop() ?? new THREE.Quaternion()).copy(b.quaternion));
  b.parent!.getWorldQuaternion(_qp);
  _qi.copy(_qp).invert();
  _q.setFromAxisAngle(axis, angle);
  // local' = Qp^-1 · R · Qp · local
  b.quaternion.premultiply(_qp).premultiply(_q).premultiply(_qi).normalize();
  b.updateMatrixWorld(true);
}

class Spring {
  x = 0; v = 0;
  constructor(public k: number, public d: number) {}
  step(target: number, dt: number) {
    // in steps of at most a 60th of a second: the poses are updated as seldom as 6 times a second
    // when nothing moves, and a stiff spring stepped that coarsely does not settle but swings wider
    // every step (the front-to-back mirror flipped the cat round and back like that)
    const n = Math.min(12, Math.max(1, Math.ceil(dt * 60 - 1e-6) || 1)), h = dt / n;
    for (let i = 0; i < n; i++) {
      this.v += ((target - this.x) * this.k - this.v * this.d) * h;
      this.x += this.v * h;
    }
    return this.x;
  }
}

type Mood = NonNullable<Ctl["mood"]>;
const deg = (a: number[]) => a.map(x => (x * Math.PI) / 180);
/** what each mood does with the tail: the elevation of every tail bone, root to tip, above the
 *  horizontal (90 = straight up, more = hooked forward over the back) */
const TAIL_UP: Record<Mood, number[]> = {
  idle: deg([-24, -30, -30, -24, -10, 10, 28]), // hanging, the tip turned up, swaying slowly
  happy: deg([50, 74, 86, 92, 104, 135, 170]), // straight up, the tip hooked over: a question mark
  run: deg([4, 2, 0, -2, -3, -3, -2]), // low and straight, streaming behind
  stalk: deg([-10, -10, -8, -6, -3, 2, 8]), // low and still; only the tip twitches
  annoyed: deg([-8, -2, 4, 8, 10, 8, 4]), // held out and lashed from side to side
};

/** a little life on top of any pose: breathing, ear twitches, blinks are the model's job */
class Overlay {
  tail: { b: THREE.Object3D; s: Spring; u: Spring; init?: boolean }[] = [];
  ears: { b: THREE.Object3D; s: Spring }[] = [];
  head: THREE.Object3D | null = null;
  neck: THREE.Object3D | null = null;
  yaw = new Spring(40, 11);
  pitch = new Spring(40, 11);
  earKick = 0;
  moodAmt = new Spring(30, 9);
  sacT = 1; sacY = 0; sacP = 0;
  private up = new THREE.Vector3(0, 1, 0);
  private side = new THREE.Vector3(0, 0, 1);
  private fwd = new THREE.Vector3(1, 0, 0);
  private dir = new THREE.Vector3();
  private ax = new THREE.Vector3();
  private shape: Mood = "idle";
  private tailK = 1;
  constructor(bones: THREE.Bone[]) {
    const find = (re: RegExp) => bones.filter(b => re.test(b.name));
    this.head = find(/^head$/i)[0] ?? find(/head/i)[0] ?? null;
    this.neck = find(/^neck2$/i)[0] ?? find(/neck/i)[0] ?? null;
    for (const b of find(/tail/i).filter(b => !/end/i.test(b.name)))
      this.tail.push({ b, s: new Spring(70, 9), u: new Spring(70, 9) });
    this.tail.forEach((t, i) => { const k = 95 - 70 * (i / Math.max(1, this.tail.length - 1)); t.s = new Spring(k, Math.sqrt(k) * 0.9); t.u = new Spring(k, Math.sqrt(k) * 0.9); });
    for (const b of find(/^ear/i).filter(b => !/end/i.test(b.name))) this.ears.push({ b, s: new Spring(160, 12) });
  }
  apply(dt: number, c: Ctl, t: number, opts: { tail: boolean; look: boolean; rootQ: THREE.Quaternion; mood: Mood | null; accel: number; speed: number }) {
    // axes in world, following the cat's heading
    this.up.set(0, 1, 0);
    this.side.set(0, 0, 1).applyQuaternion(opts.rootQ);
    if (opts.look) {
      let yaw = c.act === "move" ? 0 : this.sacY, pitch = c.act === "move" ? 0 : this.sacP;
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
      // the tail is a soft chain: every bone chases its own target on a spring that is slacker toward
      // the tip, so a pose, a lash, a turn or a stop travels down it and overshoots. The mood gives
      // each bone an ABSOLUTE elevation (so "straight up" is straight up whatever the clip does with
      // the tail) and a sideways curl on top. Seen from above the desk a raised tail and a sideways
      // lash both read at any heading; a tail that only droops a little differently does not.
      const n = this.tail.length, mood = opts.mood;
      if (mood) this.shape = mood;
      const sh = TAIL_UP[this.shape];
      const amt = clamp(this.moodAmt.step(mood ? 1 : 0, dt), 0, 1);
      this.tailK += ((this.shape === "run" ? 0.6 : 1) - this.tailK) * Math.min(1, dt * 5);
      const twitch = Math.sin(t * 8.5) * Math.pow(Math.max(0, Math.sin(t * 1.9 + Math.sin(t * 0.7) * 2)), 2);
      const m = this.shape, gust = 0.75 + 0.25 * Math.sin(t * 0.83 + 1);
      this.fwd.set(1, 0, 0).applyQuaternion(opts.rootQ);
      let cum = 0;
      this.tail.forEach((s, i) => {
        const u = i / Math.max(1, n - 1), w = 0.35 + u;
        let side = clamp(-c.turn * 0.05, -0.22, 0.22) * w;
        let el = sh[Math.min(i, sh.length - 1)] - (clamp(-c.vy * 0.07, -0.4, 0.4) + clamp(opts.accel * 0.05, -0.25, 0.25)) * w * (i + 1) * 0.5;
        if (m === "idle") { side += 0.17 * Math.sin(t * 1.5 - u * 2.6) * w * amt * gust; el += 0.1 * Math.sin(t * 0.9 - u * 2) * u + Math.min(0.3, opts.speed * 0.5) * (1 - u * 0.5); }
        else if (m === "happy") { side += (0.05 * Math.sin(t * 2.4 - u * 2) * w + (i >= n - 2 ? 0.5 + 0.16 * Math.sin(t * 11) : 0)) * amt; el += 0.07 * Math.sin(t * 2.4 - u * 3) * u; }
        else if (m === "run") { side += 0.06 * Math.sin(t * 9 - u * 3) * u * amt; }
        else if (m === "stalk") { if (u > 0.45) side += 1.5 * twitch * (u - 0.35) * amt; el += 0.05 * Math.sin(t * 1.1) * u; }
        else if (m === "annoyed") { side += 0.5 * Math.sin(t * 8.5 - u * 2.4) * w * amt; el += 0.22 * Math.sin(t * 17 - u * 2) * u; }
        // where the bone points now: the clip's pose plus what the bones before it were just given
        s.b.getWorldQuaternion(_q);
        this.dir.set(0, 1, 0).applyQuaternion(_q).applyAxisAngle(this.up, -cum);
        let e = Math.atan2(this.dir.dot(this.up), -this.dir.dot(this.fwd));
        if (e < -Math.PI / 2) e += Math.PI * 2;
        if (!s.init || amt < 0.02) { s.u.x = e; s.u.v = 0; s.init = true; }
        const x = s.u.step(el, dt);
        this.ax.copy(this.side).applyAxisAngle(this.up, cum);
        rotateWorld(s.b, this.ax, -(x - e) * amt * this.tailK);
        const sd = s.s.step(side, dt);
        rotateWorld(s.b, this.up, sd);
        cum += sd;
      });
    }
    // eyes wander when nothing holds them: small quick looks, held a moment (the look springs carry them)
    this.sacT -= dt;
    if (this.sacT <= 0) { this.sacT = 0.8 + Math.random() * 2.6; this.sacY = (Math.random() - 0.5) * 0.7; this.sacP = (Math.random() - 0.5) * 0.22; }
    // ear twitches: an occasional flick
    if (this.ears.length) {
      if (Math.random() < dt / 2.6) this.earKick = (Math.random() < 0.5 ? -1 : 1) * 0.5;
      this.ears.forEach((e, i) => rotateWorld(e.b, this.side, e.s.step(i === 0 ? this.earKick : this.earKick * 0.3, dt)));
      this.earKick *= Math.exp(-14 * dt);
    }
  }
}

function fixMaterials(root: THREE.Object3D) {
  root.traverse(o => {
    const m = o as THREE.Mesh;
    if (!m.isMesh) return;
    m.frustumCulled = false;
    if (/LOD[1-9]/i.test(m.name)) m.visible = false;
    for (const mat of ([] as THREE.Material[]).concat(m.material)) {
      const s = mat as THREE.MeshStandardMaterial;
      if ("metalness" in s) { s.metalness = 0; s.roughness = Math.max(0.6, s.roughness); s.side = THREE.DoubleSide; }
    }
  });
}

/* ───────────────────────── the clip animator ───────────────────────── */

/** sidecar (clips.json) */
export type ClipInfo = {
  name: string; duration?: number; loop?: boolean; stride_m?: number; speed_mps?: number; events?: Record<string, number | number[]>;
  /** when each paw lands, as a fraction of the cycle (hL, hR, fL, fR) */
  footfalls?: Record<string, number>;
};
export type Sidecar = { clips?: ClipInfo[]; forward_axis?: string };

type Pose = "stand" | "sit" | "lie" | "curl" | "beg";
/** the pose each clip starts in (and ends in, unless listed in END) */
const START: Record<string, Pose> = {
  sit_idle: "sit", sit_tail_wrap: "sit", look_up: "sit", groom: "sit", yawn: "sit", scratch_ear: "sit",
  sleep_curl: "curl", wake_up: "curl", beg_idle: "beg",
};
const END: Record<string, Pose> = { sit_down: "sit", lie_down: "lie", wake_up: "stand", sleep_curl: "curl", beg_up: "beg" };
/** the clip held for each act */
const HOLD: Record<Act, string> = {
  move: "walk", sit: "sit_idle", look: "sit_idle", groom: "groom", scratch: "scratch_ear", yawn: "yawn",
  loaf: "lie_down", sleep: "sleep_curl", crouch: "stalk", air: "jump_air", land: "jump_land", swat: "swat",
  bat: "bat_ball", stretch: "stretch", startle: "jump_air", bump: "headbutt", sitwrap: "sit_tail_wrap",
  lookup: "look_up", knead: "knead", wake: "wake_up", rollback: "roll_on_back", prep: "jump_start",
  idle: "idle_stand", pounce: "pounce", turnL: "turn_left", turnR: "turn_right", held: "held_scruff", fall: "fall_right",
  shake: "shake", beg: "beg_idle", eat: "eat", chew: "chew",
};
/** acts that must answer at once: no polite stand-up first */
const URGENT = new Set<Act>(["move", "air", "land", "prep", "startle", "crouch", "swat", "bat", "pounce", "turnL", "turnR", "held", "fall"]);
const GAITS = ["walk", "trot", "run"] as const;
/** the gaits the animator blends by ground speed (chase_ball is the gallop with its nose on the yarn) */
const LOCO = ["walk", "trot", "run", "chase_ball"] as const;
type Loco = (typeof LOCO)[number];
const isLoco = (k: string): k is Loco => (LOCO as readonly string[]).includes(k);
/** ground speed (m / s) at which the cat changes gait: [up, down], apart so it does not dither */
const SHIFT = { trot: [0.5, 0.43], gallop: [1.12, 0.97] };
const GAIT_FADE = 0.24;

type Step = { k: string; ts: number };

class ClipAnim implements CatAnim {
  object: THREE.Object3D;
  height: number;
  private mixer: THREE.AnimationMixer;
  private actions: Record<string, THREE.AnimationAction> = {};
  private info: Record<string, ClipInfo> = {};
  private speed: Record<string, number> = {}; // ground speed at timeScale 1, body lengths / s
  private current = "";
  private queue: Step[] = [];
  private pose: Pose = "stand";
  private act: Act | "" = "";
  private overlay: Overlay;
  private squash = new Spring(220, 18);
  private bankS = new Spring(60, 12);
  private nodS = new Spring(50, 11);
  private accS = new Spring(120, 20);
  private vPrev = 0;
  private time = 0;
  private bodyQ = new THREE.Quaternion();
  private hips: THREE.Object3D | null;
  private flip: THREE.Object3D;
  private body: THREE.Object3D;
  private mirror = new Spring(60, 14);
  private scruffBone: THREE.Object3D | null = null;
  private legs: THREE.Bone[] = [];
  private tails: THREE.Bone[] = [];
  private legLag = new Spring(34, 4.5);
  private tailLag = new Spring(16, 3);
  private len = 0.72;
  private side = new THREE.Vector3();
  private wantFlip = false;
  /** locomotion: one shared stride phase (0 = the left hind paw lands) drives every gait clip, so
   *  when the cat changes gait the clips are blended with their footfalls lined up */
  private loco = { on: false, W: 0, fade: 0.22, tier: "walk" as Loco, fresh: false, phase: 0, v: 0, w: { walk: 0, trot: 0, run: 0, chase_ball: 0 } as Record<Loco, number> };
  private mps: Partial<Record<string, number>> = {};
  private up = new THREE.Vector3(0, 1, 0);
  constructor(g: GLTF, bones: THREE.Bone[], side: Sidecar | null) {
    fixMaterials(g.scene);
    // metres, +Y up, facing +Z  ->  facing +X, 1 unit = nose to tail tip
    // the bind-pose mesh bounds, through the skeleton: the shipped model's vertices are quantized
    // (whole numbers, with their true size in the skin's bind matrices), so the geometry's own
    // bounds are not the cat's
    g.scene.updateMatrixWorld(true);
    const box = new THREE.Box3();
    g.scene.traverse(o => {
      const m = o as THREE.Mesh;
      if (!m.isMesh) return;
      const sk = o as THREE.SkinnedMesh;
      if (sk.isSkinnedMesh) {
        sk.skeleton.update();
        sk.computeBoundingBox();
        box.union(sk.boundingBox!.clone().applyMatrix4(sk.matrixWorld));
      } else {
        m.geometry.computeBoundingBox();
        box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld));
      }
    });
    if (/[?&]catprof\b/.test(location.search)) console.log("yarncat size", box.getSize(new THREE.Vector3()).toArray().map(v => v.toFixed(5)).join(" "));
    const size = box.getSize(new THREE.Vector3());
    const len = size.z;
    this.len = len;
    const inner = new THREE.Group();
    inner.rotation.y = Math.PI / 2;
    inner.add(g.scene);
    this.flip = new THREE.Group(); // mirrored front-to-back while curled up, so the face shows
    this.flip.add(inner);
    const unit = new THREE.Group();
    unit.scale.setScalar(1 / len);
    unit.add(this.flip);
    this.body = new THREE.Group(); // squash and lean
    this.body.add(unit);
    const outer = new THREE.Group(); // the engine places, turns and scales this one
    outer.add(this.body);
    this.object = outer;
    this.height = size.y / len;
    this.hips = bones.find(b => b.name === "hips") ?? null;
    // three.js drops the dots from node names ("humerus.L" -> "humerusL")
    const by = (n: string) => bones.find(b => b.name === n || b.name === n.replace(/\./g, "")) ?? null;
    this.scruffBone = by("neck1") ?? by("chest");
    this.legs = ["humerus.L", "humerus.R", "femur.L", "femur.R"].map(by).filter((b): b is THREE.Bone => !!b);
    this.tails = bones.filter(b => /^tail\d$/.test(b.name));
    this.muzzleBone = bones.find(b => b.name === "jaw") ?? bones.find(b => b.name === "head") ?? null;

    this.mixer = new THREE.AnimationMixer(g.scene);
    for (const c of g.animations) {
      const a = this.mixer.clipAction(c);
      a.setEffectiveWeight(0);
      this.actions[c.name] = a;
    }
    for (const i of side?.clips ?? []) this.info[i.name] = i;
    for (const k of [...GAITS, "stalk", "chase_ball", "walk"]) {
      const i = this.info[k];
      const v = i?.speed_mps ?? (i?.stride_m && i.duration ? i.stride_m / i.duration : 0);
      if (v) { this.speed[k] = v / len; this.mps[k] = v; }
    }
    this.mixer.addEventListener("finished", e => {
      const a = (e as unknown as { action: THREE.AnimationAction }).action;
      if (this.actions[this.current] !== a) return;
      const end = END[this.current];
      if (end) this.pose = a.timeScale < 0 ? "stand" : end;
      const next = this.queue.shift();
      if (next) this.play(next.k, next.ts, 0.15);
    });
    this.overlay = new Overlay(bones);
    this.play("idle_stand", 1, 0);
  }
  private loops(k: string) {
    return this.info[k]?.loop ?? /walk|trot|run|stalk|idle|sit_idle|sleep|air|knead|wrap|look_up|chase|held/.test(k);
  }
  private play(k: string, ts: number, fade: number) {
    const to = this.actions[k];
    if (!to) return;
    const once = !this.loops(k);
    if (k === this.current && to.timeScale === ts && to.isRunning()) return;
    to.reset();
    to.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    to.clampWhenFinished = once;
    to.setEffectiveTimeScale(ts).setEffectiveWeight(1);
    if (ts < 0) to.time = to.getClip().duration;
    to.play();
    const from = this.actions[this.current];
    if (this.loco.on) {
      // out of a gait: the locomotion layer fades itself out (and takes its settling step) under this clip
      this.loco.on = false;
      this.loco.fade = fade;
      if (fade > 0) to.fadeIn(fade);
    } else if (from && from !== to) from.crossFadeTo(to, fade, false);
    else to.fadeIn(fade);
    this.current = k;
    if (!once) this.pose = START[k] ?? (k === "sleep_curl" ? "curl" : "stand");
  }
  /** the clips that take the cat from its current pose into `want` */
  private route(want: Pose): Step[] {
    const p = this.pose;
    if (p === want) return [];
    const up: Step[] = p === "sit" ? [{ k: "sit_down", ts: -1.4 }] : p === "lie" ? [{ k: "lie_down", ts: -1.5 }] : p === "curl" ? [{ k: "wake_up", ts: 1 }] : p === "beg" ? [{ k: "beg_up", ts: -1.3 }] : [];
    if (want === "stand") return up;
    if (want === "beg") return [...up, { k: "beg_up", ts: 1 }];
    if (want === "sit") return [...up, { k: "sit_down", ts: 1 }];
    if (want === "lie") return [...up, { k: "lie_down", ts: 1 }];
    /* curl */ return p === "lie" ? [] : [...up, { k: "lie_down", ts: 1 }];
  }
  /** into a gait from whatever was playing */
  private startLoco(fade: number) {
    const L = this.loco;
    if (L.on) return;
    const from = this.actions[this.current];
    if (from && !isLoco(this.current)) { if (fade > 0) from.fadeOut(fade); else from.stop(); }
    if (L.W <= 0) { L.phase = 0.62; L.v = 0; L.tier = "walk"; L.fresh = true; }
    L.on = true;
    L.fade = fade;
    this.pose = "stand";
  }
  /**
   * The gait is picked by GROUND SPEED, not by name: the behaviour asks for a gait and a rate and
   * moves the root at speedOf(gait) * rate; here that speed is played by whichever of walk / trot /
   * gallop suits it, at the rate that keeps its paws planted (speed / the clip's own stride). So a
   * cat told to "run" from a standstill walks a step, trots two and then gallops, and brakes back
   * down through them, instead of galloping in slow motion. Changing gait is a short blend in which
   * all the clips share one stride phase, advanced at the blend of their cadences (a time warp), so
   * a paw that is down in one is down, or about to be, in the other.
   */
  private stepLoco(dt: number, c: Ctl) {
    const L = this.loco;
    if (!L.on && L.W <= 0) return;
    if (L.on) {
      const v = c.rate * (this.mps[c.gait] ?? 0);
      L.v = v;
      const fast: Loco = c.gait === "chase_ball" ? "chase_ball" : "run";
      const g = L.tier === "walk" ? 0 : L.tier === "trot" ? 1 : 2;
      const t = v > SHIFT.gallop[g === 2 ? 1 : 0] ? 2 : v > SHIFT.trot[g >= 1 ? 1 : 0] ? 1 : 0;
      // a walk asked for by name stays a walk (it is never asked to go faster than a walk goes)
      L.tier = c.gait === "walk" ? "walk" : t === 2 ? fast : t === 1 ? "trot" : "walk";
      if (!this.actions[L.tier]) L.tier = c.gait as Loco;
      if (L.fresh) { L.fresh = false; for (const k of LOCO) L.w[k] = k === L.tier ? 1 : 0; }
      L.W = L.fade > 0 ? Math.min(1, L.W + dt / L.fade) : 1;
    } else {
      // stopping: the stride runs on a moment as it fades, so the paws come down into the stand
      // instead of freezing in mid-air (the settling step)
      L.v *= Math.exp(-dt * 7);
      L.W = L.fade > 0 ? Math.max(0, L.W - dt / L.fade) : 0;
    }
    let sum = 0;
    for (const k of LOCO) {
      const want = k === L.tier ? 1 : 0, d = dt / GAIT_FADE;
      L.w[k] = L.w[k] < want ? Math.min(want, L.w[k] + d) : Math.max(want, L.w[k] - d);
      sum += L.w[k];
    }
    let cadence = 0, lead: Loco = L.tier;
    for (const k of LOCO) {
      L.w[k] /= sum || 1;
      const i = this.info[k], stride = (this.mps[k] ?? 0) * (i?.duration ?? 0);
      if (L.w[k] > 0 && stride > 0) cadence += (L.w[k] * L.v) / stride;
      if (L.w[k] > L.w[lead]) lead = k;
    }
    L.phase = (L.phase + cadence * dt) % 1;
    for (const k of LOCO) {
      const a = this.actions[k];
      if (!a) continue;
      const wt = L.W * smooth(L.w[k]);
      if (wt <= 1e-4) { if (a.isScheduled()) a.stop(); continue; }
      if (!a.isScheduled()) { a.reset(); a.setLoop(THREE.LoopRepeat, Infinity); a.clampWhenFinished = false; a.play(); }
      a.stopFading();
      a.enabled = true;
      a.setEffectiveTimeScale(0); // the phase is set by hand
      a.setEffectiveWeight(wt);
      const d = a.getClip().duration;
      a.time = ((((L.phase + (this.info[k]?.footfalls?.hL ?? 0)) % 1) + 1) % 1) * d;
    }
    if (L.on) this.current = lead;
  }
  left() {
    let s = 0;
    const a = this.actions[this.current];
    if (a && !this.loops(this.current)) {
      const d = a.getClip().duration;
      s += a.timeScale < 0 ? a.time / -a.timeScale : (d - a.time) / Math.max(0.05, a.timeScale);
    }
    for (const q of this.queue) if (!this.loops(q.k)) s += (this.actions[q.k]?.getClip().duration ?? 0) / Math.abs(q.ts);
    return Math.max(0, s);
  }
  speedOf(g: string) { return this.speed[g] ?? 0; }
  clipTime() { const a = this.actions[this.current]; return { name: this.current, t: a ? a.time : 0 }; }
  metres(m: number) { return m / this.len; }
  update(dt: number, c: Ctl) {
    // every bone the procedural layers nudged last frame goes back to the pose the clips gave it,
    // before any clip is started (a starting clip records the pose it finds as the bone's rest)
    untouch();
    this.time += dt;
    const moving = c.act === "move" || (c.act === "crouch" && c.rate > 0.03);
    if (c.act === "move") {
      // the behaviour picked the gait and its rate; the root moves at exactly speed * rate
      const k = c.rate > 0.02 && this.actions[c.gait] ? c.gait : "idle_stand";
      this.queue = [];
      const fromTurn = /^turn_/.test(this.current);
      const fade = fromTurn ? 0 : this.pose === "stand" ? 0.22 : 0.35;
      if (isLoco(k) && this.mps[k]) this.startLoco(fade);
      else {
        this.play(k, 1, fade);
        if (k !== "idle_stand") this.actions[k].setEffectiveTimeScale(c.rate);
      }
      this.act = "move";
    } else if (c.act !== this.act) {
      const fromTurn = /^turn_/.test(this.current);
      this.act = c.act;
      const k = HOLD[c.act];
      const want: Pose = START[k] ?? "stand";
      let steps: Step[];
      if (c.act === "loaf") steps = this.pose === "lie" || this.pose === "curl" ? [] : [...this.route("stand"), { k: "lie_down", ts: 1 }];
      else if (c.act === "sleep") steps = [...(this.pose === "lie" || this.pose === "curl" ? [] : [...this.route("stand"), { k: "lie_down", ts: 1 }]), { k: "sleep_curl", ts: 1 }];
      else if (c.act === "wake") steps = this.pose === "curl" ? [{ k: "wake_up", ts: 1 }] : this.route("stand");
      else if (c.act === "idle") steps = [...this.route("stand"), { k: "idle_stand", ts: 1 }];
      else if (c.act === "prep") steps = [{ k: "jump_start", ts: 1.6 }];
      else if (c.act === "startle") steps = [{ k: "jump_air", ts: 1.6 }];
      else if (c.act === "land") steps = [{ k: "jump_land", ts: 1.2 }, { k: "idle_stand", ts: 1 }];
      else if (c.act === "fall") steps = [{ k: "fall_right", ts: c.actRate ?? 1.4 }];
      else if (URGENT.has(c.act)) steps = [{ k, ts: 1 }];
      else {
        // the brain may hurry a clip (the entrance), and then the way into it (sitting down) too
        const hurry = c.actRate && c.actRate > 1 ? Math.min(1.7, c.actRate) : 1;
        steps = [...this.route(want).map(st => ({ k: st.k, ts: st.ts * hurry })), { k, ts: c.actRate ?? 1 }];
      }
      if (c.act === "sit" || c.act === "look") { if (this.pose === "sit") steps = [{ k: "sit_idle", ts: 1 }]; }
      // a one-shot sitting clip ends sitting: hold the sit afterwards
      if (want === "sit" && !this.loops(k)) steps.push({ k: "sit_idle", ts: 1 });
      if (["stretch", "bump", "swat", "bat", "rollback", "knead", "pounce", "shake", "eat", "chew"].includes(c.act) && !this.loops(k)) steps.push({ k: "idle_stand", ts: 1 });
      if (c.act === "wake") steps.push({ k: "idle_stand", ts: 1 });
      if (URGENT.has(c.act)) this.pose = "stand";
      const first = steps.shift();
      this.queue = steps;
      // a finished turn clip ends with its root yawed 180 degrees and the behaviour flips the
      // heading in the same frame: switch without a crossfade or the two would blend
      if (first) this.play(first.k, first.ts, fromTurn ? 0 : c.act === "held" ? 0.2 : URGENT.has(c.act) ? 0.12 : 0.3);
      if (c.act === "land") { const a = this.actions.jump_land; if (a) a.time = 0.097; } // front paws touching
    }
    if (this.current === "stalk") this.actions.stalk.setEffectiveTimeScale(moving ? c.rate : 0.04);
    this.stepLoco(dt, c);
    this.mixer.update(dt);

    // curled up, the cat lies towards its left: mirror it front-to-back so its face shows
    const curled = this.current === "sleep_curl" || this.current === "wake_up" || this.current === "lie_down";
    // (the flip only ever changes while the cat is on its feet, so it never shows)
    if (this.pose === "stand" && !curled) this.wantFlip = !c.leftToCam;
    const m = this.mirror.step(curled && this.wantFlip ? 1 : 0, dt);
    this.flip.scale.z = m > 0.5 ? -1 : 1;
    // landing squash on the wrapper
    const sq = this.squash.step(c.act === "land" ? Math.max(0, 1 - c.t / 0.18) : c.act === "air" ? -0.3 : 0, dt);
    const wr = this.body;
    const moving2 = c.act === "move";
    const v = moving2 ? c.rate * this.speedOf(c.gait) : 0;
    const acc = this.accS.step(clamp((v - this.vPrev) / Math.max(dt, 1e-3), -6, 6), dt);
    this.vPrev = v;
    // lean into turns (more the faster it goes), nose down pushing off and up braking, breathe, shift weight
    const bank = this.bankS.step(moving2 ? clamp(c.turn * v * 0.045, -0.26, 0.26) : this.pose === "stand" && c.act === "idle" ? Math.sin(this.time * 0.55) * 0.012 : 0, dt);
    const nod = this.nodS.step(moving2 ? clamp(-acc * 0.022, -0.09, 0.09) : 0, dt);
    const breath = Math.sin(this.time * (c.act === "sleep" ? 1.6 : moving2 ? 5 : 2.4)) * 0.006;
    wr.scale.set(1 + sq * 0.05, 1 - sq * 0.08 + breath, 1 + sq * 0.03 + breath * 1.5);
    wr.rotation.x = bank;
    const held = c.act === "held" || c.act === "fall";
    wr.rotation.z = held ? c.hang ?? 0 : c.act === "air" ? clamp(c.vy * 0.05, -0.3, 0.3) : nod;
    this.object.updateMatrixWorld(true);
    if (held) this.dangle(dt, c);
    if (this.hips && c.wiggle > 0) rotateWorld(this.hips, this.up, Math.sin(this.time * 17) * 0.16 * c.wiggle);
    this.object.getWorldQuaternion(this.bodyQ);
    const busy = held || /groom|scratch|yawn|look_up|sleep|wake|lie_down|knead|roll|stretch|bat_ball|swat|headbutt|pounce|turn|shake|eat|chew|beg_up/.test(this.current);
    const loose = !held && this.pose === "stand" && !/sit|lie|sleep|wake|groom|knead|roll|beg|eat|turn/.test(this.current);
    this.overlay.apply(dt, c, this.time, { tail: true, look: !busy, rootQ: this.bodyQ, mood: loose ? c.mood ?? "idle" : null, accel: acc, speed: v });
  }
  /** held by the scruff (the clip is the limp hang): the legs and the tail lag behind the swing */
  private dangle(dt: number, c: Ctl) {
    const w = c.swingV ?? 0;
    this.side.set(0, 0, 1).applyQuaternion(this.body.getWorldQuaternion(_q)).normalize();
    const limp = c.act === "held" ? 1 : clamp(1 - c.t * 3, 0, 1);
    const lag = this.legLag.step(clamp(-w * 0.1, -0.55, 0.55), dt) * limp;
    const tl = this.tailLag.step(clamp(-w * 0.16, -0.8, 0.8), dt) * limp;
    this.legs.forEach((b, i) => rotateWorld(b, this.side, lag * (i < 2 ? 0.8 : 1.15)));
    this.tails.forEach((b, i) => rotateWorld(b, this.side, tl * (i === 0 ? 0.5 : 0.22)));
  }
  scruff(out: THREE.Vector3) { return (this.scruffBone ?? this.object).getWorldPosition(out); }
  private muzzleBone: THREE.Object3D | null = null;
  muzzle(out: THREE.Vector3) {
    // the jaw sits under the nose: close enough for a bubble
    return (this.muzzleBone ?? this.object).getWorldPosition(out);
  }
  setEyeGlow() {}
  private fa = new THREE.Vector3();
  private fb = new THREE.Vector3();
  facing() {
    const c = this.scruffBone;
    if (!this.hips || !c) return 0;
    this.hips.getWorldPosition(this.fa);
    c.getWorldPosition(this.fb);
    // (the engine's world: x across the page, z into it; the behaviour's heading is atan2(dz, dx))
    return Math.atan2(this.fb.z - this.fa.z, this.fb.x - this.fa.x);
  }
  dispose() { this.mixer.stopAllAction(); }
}

export function makeCat(g: GLTF, side: Sidecar | null = null): CatAnim {
  const bones: THREE.Bone[] = [];
  g.scene.traverse(o => { if ((o as THREE.Bone).isBone) bones.push(o as THREE.Bone); });
  return new ClipAnim(g, bones, side);
}
