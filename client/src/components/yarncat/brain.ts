import * as THREE from "three";
import type { Act, Ctl } from "./anim";
import type { Pt, Rect, Surf, World } from "./world";

/**
 * What the cat does, and the yarn. The cat lives on the surfaces of the World (world.ts): it walks
 * in (x, z) on a surface, hops or jumps between surfaces on ballistic arcs, and its root only ever
 * moves at the speed of the clip that is playing (speed_mps x playback rate), so paws don't skate.
 *
 * Behaviour is a set of activities (generator coroutines, one step per frame) picked by a small
 * utility scorer with cooldowns. Calm by default: mostly resting, grooming and napping, with bursts
 * of play with the yarn or a resting cursor now and then. Interrupts: the reader scrolled away (the
 * cat travels after them), a click next to it, and the `summon` API.
 */

export type Pointer = { x: number; y: number; sx: number; sy: number; speed: number; lastMove: number; inside: boolean };
export type Fx = {
  dust(x: number, y: number, n: number): void;
  sparkle(x: number, y: number, n: number): void;
  say(x: number, y: number, text: string): void;
  /** a cartoon reaction: ! ? ♪ ~ # ✦ */
  emote(glyph: string, x: number, y: number): void;
  /** the sleeping bubble, at the nose */
  bubble(x: number, y: number): void;
};
export type Clips = {
  /** ground speed at rate 1, body lengths / s */
  speed(gait: string): number;
  dur(name: string): number;
  /** event times in a clip, seconds */
  ev(name: string, key: string): number[];
  /** a length of the model (metres) in body lengths */
  metres(m: number): number;
};
export type Env = {
  world: World;
  pointer: Pointer;
  fx: Fx;
  W: number;
  H: number;
  scrollY: number;
  scrollV: number;
  L: number;
  calm: boolean;
  time: number;
  /** seconds the skeleton still needs to finish its current one-shot clips */
  clipLeft: () => number;
  /** the clip playing and how far into it */
  clipTime: () => { name: string; t: number };
  /** where the muzzle is (document px), as last drawn */
  muzzle: () => { x: number; y: number };
  clips: Clips;
};
type Gen = Generator<void, boolean | void, void>;

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const G = 13.6; // gravity, body lengths / s^2 (9.8 m/s^2 for a 0.72 m cat)

/* ───────────────────────── the yarn ───────────────────────── */

export class Ball {
  s: Surf | null = null;
  x = 0;
  z = 0;
  /** height of the ball's bottom above the desk */
  h = 0;
  vx = 0;
  vz = 0;
  vh = 0;
  r = 20;
  q = new THREE.Quaternion();
  rolling = false;
  lost = 0;
  private axis = new THREE.Vector3();
  private dq = new THREE.Quaternion();

  get speed() { return Math.hypot(this.vx, this.vz); }
  get onSurface() { return this.h <= 0.5 && this.vh <= 0.01; }

  /** document point under the ball's centre, its centre, and scale */
  pts(w: World): { foot: Pt; c: Pt } {
    const top = w.slabAt(this.x, this.z)?.h ?? 0;
    const foot = w.project(w.desk!, this.x, this.z, Math.max(top, this.h));
    return { foot, c: { x: foot.x, y: foot.y - this.r * w.cosE, k: 1 } };
  }

  place(w: World, s: Surf, x: number, z: number) {
    this.s = s; this.x = x; this.z = z; this.vx = this.vz = this.vh = 0;
    this.h = w.slabAt(x, z)?.h ?? 0;
  }

  kick(vx: number, vz: number, vh = 0) {
    this.vx = vx;
    this.vz = vz;
    if (vh > 0) this.vh = vh;
  }

  /** drop in from the top of the view (a fresh toss) */
  toss(env: Env, x: number) {
    const w = env.world, L = env.L;
    const y = env.scrollY + w.headerBottom + this.r;
    // come down over open floor, not into the reading column
    const yl = y + L * 1.1;
    let bc = 9;
    for (let i = 0, x0 = x; i < 16 && bc > 0; i++) {
      const cx = i ? rand(0.1, 0.9) * env.W : x0;
      const c = w.textCover(w.catBox({ x: cx, y: yl, k: 1 }, L * 1.2));
      if (c < bc) { bc = c; x = cx; }
    }
    this.s = w.desk;
    this.x = clamp(x, w.desk!.x0, w.desk!.x1);
    this.z = w.deskZ(y) + L * 0.9;
    this.h = L * 0.9 * w.sinE / w.cosE; // high above the desk, so it appears at the top of the view
    this.vh = 0;
    this.vx = rand(-0.6, 0.6) * L;
    this.vz = rand(0.2, 0.8) * L;
    this.lost = 0;
  }

  step(dt: number, env: Env) {
    const w = env.world, L = env.L;
    this.rolling = false;
    const x0 = this.x, z0 = this.z;
    const was = this.s ? this.pts(w).foot : null;
    this.stepDesk(dt, env, w, L);
    // paragraphs are soft walls: the game never rolls to where the cat would stand over the words
    if (was && this.s && this.speed > 0) {
      const r = this.r, cov = (p: Pt) => w.textCover({ x0: p.x - r * 1.4, y0: p.y - r * 2.2, x1: p.x + r * 1.4, y1: p.y + r * 0.4 });
      const now = this.pts(w).foot, c1 = cov(now);
      if (c1 > 0.06 && c1 > cov(was) + 1e-4) {
        const bx = cov(w.project(this.s, this.x, z0, 0)) > 0.06, bz = cov(w.project(this.s, x0, this.z, 0)) > 0.06;
        if (bx || !bz) this.vx *= -0.55;
        if (bz || !bx) this.vz *= -0.55;
        this.x = x0; this.z = z0;
      }
    }
    // roll without sliding: spin about the axis across the direction of travel
    const v = this.speed;
    if (v > 1e-3 && this.onSurface) {
      this.axis.set(this.vz, 0, -this.vx).normalize();
      this.dq.setFromAxisAngle(this.axis, (v * dt) / this.r);
      this.q.premultiply(this.dq);
    }
    // lost out of view for a long while: the engine may toss it back in
    const p = this.pts(w).foot;
    const vis = p.y > env.scrollY && p.y < env.scrollY + env.H;
    this.lost = vis ? 0 : this.lost + dt;
  }

  private friction(dt: number, L: number) {
    const v = this.speed;
    if (v < L * 0.03) { this.vx = this.vz = 0; return; }
    const dv = (L * 0.3 + v * 0.22) * dt;
    const k = Math.max(0, v - dv) / v;
    this.vx *= k;
    this.vz *= k;
    this.rolling = true;
  }

  private stepDesk(dt: number, env: Env, w: World, L: number) {
    const d = w.desk!;
    const nx = this.x + this.vx * dt, nz = this.z + this.vz * dt;
    // the desk ends at the page edges
    if (nx < d.x0 || nx > d.x1) this.vx *= -0.55;
    if (nz < d.z0 || nz > d.z1) this.vz *= -0.55;
    const support0 = w.slabAt(this.x, this.z)?.h ?? 0;
    const s1 = w.slabAt(nx, nz);
    const support1 = s1?.h ?? 0;
    if (support1 > this.h + 0.5) {
      // ran into the side of a slab: bounce off the face it crossed
      if (this.x < s1!.x0 || this.x > s1!.x1) this.vx *= -0.5;
      else this.vz *= -0.5;
    } else {
      this.x = clamp(nx, d.x0, d.x1);
      this.z = clamp(nz, d.z0, d.z1);
    }
    const support = w.slabAt(this.x, this.z)?.h ?? 0;
    if (this.h > support + 0.5 || this.vh > 0) {
      // in the air
      this.vh -= G * L * dt;
      this.h += this.vh * dt;
      if (this.h <= support) {
        this.h = support;
        if (this.vh < -L * 0.9) { this.vh = -this.vh * 0.42; env.fx.dust(this.pts(w).foot.x, this.pts(w).foot.y, 2); }
        else this.vh = 0;
      }
    } else {
      this.h = support;
      this.vh = 0;
      this.friction(dt, L);
    }
    void support0;
    this.s = w.surfAt(this.x, this.z);
  }

}

/* ───────────────────────── the treat jar ───────────────────────── */

const easeOut = (u: number) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);
const easeIn = (u: number) => Math.pow(clamp(u, 0, 1), 3);
/** how high over the floor a treat in the hand is taken to be (body lengths): a begging cat's mouth */
const TREAT_H = 0.5;

/** a jar of treats that slides in from the side of the page now and then */
export class Jar {
  state: "away" | "in" | "idle" | "out" = "away";
  s: Surf | null = null;
  /** where it stands, where it comes from, where it is now (surface x) */
  x = 0;
  z = 0;
  from = 0;
  cx = 0;
  t = 0;
  /** seconds since anyone took an interest */
  quiet = 0;
  tilt = 0;
  private tiltV = 0;
  /** lid: 0 shut .. 1 open */
  lid = 0;
  private lidV = 0;
  private lidTo = 0;
  private lidT = 0;
  left = 3;
  /** size, px at scale 1 */
  r = 20;
  h = 60;
  alpha = 1;

  foot(w: World): Pt { return w.project(this.s!, this.cx, this.z); }
  come(s: Surf, x: number, z: number, from: number) {
    this.s = s; this.x = x; this.z = z; this.from = from; this.cx = from;
    this.state = "in"; this.t = 0; this.quiet = 0; this.left = 3;
    this.tilt = 0; this.tiltV = 0; this.lid = 0; this.lidV = 0; this.lidTo = 0;
  }
  /** a hand in the jar: the lid springs open for a moment */
  take() {
    if (this.state !== "idle" || this.left <= 0) return false;
    this.left--;
    this.lidTo = 1; this.lidV += 9; this.lidT = 1.5;
    this.tiltV += 1.2;
    this.quiet = 0;
    return true;
  }
  leave() {
    if (this.state === "in" || this.state === "idle") { this.state = "out"; this.t = 0; this.lidTo = 0; }
  }
  step(dt: number, env: Env, busy: boolean) {
    if (this.state === "away") return;
    if (!this.s || !env.world.surfs.includes(this.s)) { this.state = "away"; return; }
    this.t += dt;
    const dir = Math.sign(this.x - this.from) || 1;
    let lean = 0;
    if (this.state === "in") {
      const T = env.calm ? 0.6 : 1.25, u = this.t / T;
      this.alpha = env.calm ? clamp(u, 0, 1) : 1;
      this.cx = env.calm ? this.x : this.from + (this.x - this.from) * easeOut(u);
      lean = env.calm ? 0 : -dir * 0.2 * Math.pow(1 - clamp(u, 0, 1), 1.5);
      if (u >= 1) { this.state = "idle"; this.t = 0; if (!env.calm) this.tiltV += dir * 2.4; }
    } else if (this.state === "idle") {
      this.cx = this.x;
      this.quiet = busy ? 0 : this.quiet + dt;
      if (this.lidT > 0 && (this.lidT -= dt) <= 0) this.lidTo = 0;
      if ((this.left <= 0 && !busy && this.lid < 0.05 && this.quiet > 1.5) || this.quiet > 25) this.leave();
    } else {
      const T = env.calm ? 0.6 : 1.0, u = (this.t - 0.4) / T;
      this.alpha = env.calm ? 1 - clamp(u, 0, 1) : 1;
      this.cx = env.calm ? this.x : this.x + (this.from - this.x) * easeIn(u);
      lean = env.calm ? 0 : -dir * 0.16 * clamp(u * 3, 0, 1);
      if (u >= 1) this.state = "away";
    }
    this.tiltV += (-(this.tilt - lean) * 150 - this.tiltV * 5.5) * dt;
    this.tilt += this.tiltV * dt;
    this.lidV += ((this.lidTo - this.lid) * 190 - this.lidV * 10) * dt;
    this.lid += this.lidV * dt;
  }
}

/** the treat taken from the jar: in the hand, falling, lying on the floor, or in the cat's mouth */
export class Treat {
  state: "none" | "held" | "fall" | "rest" | "mouth" = "none";
  /** document position, and scale */
  x = 0;
  y = 0;
  k = 1;
  /** stays with the cursor after a plain click (the next click drops it) */
  carried = false;
  s: Surf | null = null;
  sx = 0;
  sz = 0;
  private t = 0;
  private path: { x0: number; y0: number; x1: number; y1: number; x2: number; y2: number; T: number; T2: number } | null = null;

  hold(x: number, y: number) { this.state = "held"; this.x = x; this.y = y; this.k = 1; this.carried = false; }
  /** let go at the hand: it falls to the floor under it (and hops clear of any words) */
  drop(env: Env) {
    const w = env.world, L = env.L;
    const gy = this.y + TREAT_H * L * w.cosE;
    const d = w.desk!;
    const land = { s: d as Surf, x: clamp(this.x, d.x0, d.x1), z: clamp(w.deskZ(gy), d.z0, d.z1) };
    // somewhere the cat may stand to eat it: the nearest spot off the words
    const ok = (c: { s: Surf; x: number; z: number }) => {
      const p = w.project(c.s, c.x, c.z);
      return !w.inText(p.x, p.y) && w.textCover(w.catBox(p, L)) < 0.06 && !w.inBlock(p.x, p.y);
    };
    let rest = land;
    if (!ok(land)) {
      search: for (let r = L * 0.3; r < L * 4; r += L * 0.3)
        for (const [ax, az] of [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]]) {
          const c = { s: land.s, x: clamp(land.x + ax * r, land.s.x0, land.s.x1), z: land.z + az * r };
          if (ok(c)) { rest = c; break search; }
        }
    }
    const p1 = w.project(land.s, land.x, land.z), p2 = w.project(rest.s, rest.x, rest.z);
    const g = G * L;
    const T = Math.sqrt((2 * Math.max(L * 0.05, p1.y - this.y)) / g) * (env.calm ? 1.5 : 1);
    const far = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    this.path = { x0: this.x, y0: this.y, x1: p1.x, y1: p1.y, x2: p2.x, y2: p2.y, T, T2: env.calm && far < 2 ? 0 : 0.22 + Math.min(0.5, far / (L * 3)) };
    this.s = rest.s; this.sx = rest.x; this.sz = rest.z;
    this.t = 0;
    this.state = "fall";
    this.carried = false;
  }
  /** snatched: into the mouth */
  toMouth() { this.state = "mouth"; this.t = 0; }
  step(dt: number, env: Env, hand: { x: number; y: number }, mouth: { x: number; y: number }) {
    this.t += dt;
    const w = env.world;
    if (this.state === "held") { this.x = hand.x; this.y = hand.y; this.k = 1; }
    else if (this.state === "fall" && this.path) {
      const p = this.path;
      if (this.t < p.T) {
        const u = this.t / p.T;
        this.x = p.x0 + (p.x1 - p.x0) * u;
        this.y = p.y0 + (p.y1 - p.y0) * u * u;
      } else if (this.t < p.T + p.T2) {
        // one hop on (to the clear spot, if it came down on words)
        const u = (this.t - p.T) / p.T2, hop = env.L * (0.05 + 0.1 * Math.min(1, Math.hypot(p.x2 - p.x1, p.y2 - p.y1) / env.L));
        this.x = p.x1 + (p.x2 - p.x1) * u;
        this.y = p.y1 + (p.y2 - p.y1) * u - hop * 4 * u * (1 - u);
      } else { this.state = "rest"; env.fx.dust(p.x2, p.y2, 1); }
    }
    if (this.state === "rest") {
      if (!this.s || !w.surfs.includes(this.s)) { this.state = "none"; return; }
      const p = w.project(this.s, this.sx, this.sz);
      this.x = p.x; this.y = p.y - 3 * p.k; this.k = p.k;
    } else if (this.state === "mouth") {
      const u = clamp(this.t / 0.12, 0, 1);
      this.x += (mouth.x - this.x) * u; this.y += (mouth.y - this.y) * u;
      if (this.t > 0.4) this.state = "none";
    }
  }
}

/* ───────────────────────── the cat ───────────────────────── */

type Air = { p0: Pt; p1: Pt; vx: number; vy: number; g: number; T: number; t: number; s1: Surf; x1: number; z1: number };

export class Cat {
  s: Surf | null = null;
  x = 0;
  z = 0;
  /** heading in the surface plane: 0 = +x (right), +pi/2 = towards the viewer */
  th = 0;
  act: Act = "idle";
  actT = 0;
  gait = "walk";
  rate = 0;
  turnRate = 0;
  wiggle = 0;
  air: Air | null = null;
  /** where to look, document coords (null: ahead) */
  lookAt: { x: number; y: number } | null = null;
  activity = "rest";
  forced = false;
  private job: Gen | null = null;
  private env!: Env;
  private dt = 1 / 60;
  private cool: Record<string, number> = {};
  private outFor = 0;
  private lastNap = 0;
  /** picked up: the pointer (document coords) holds the scruff; the engine reports where that
   *  puts the feet. Dropped: a short fall, planned at release, to a spot it may land on */
  drag: { x: number; y: number; vx: number; vy: number; px: number; py: number } | null = null;
  dragFoot = { x: 0, y: 0 };
  private fall: {
    x0: number; y0: number; x1: number; y1: number; T: number; t: number;
    /** the fall is towards the desk (screen offset h) */
    h: number;
    k0: number; k1: number; hard: boolean; stray: boolean; to: { s: Surf; x: number; z: number };
  } | null = null;
  private dragK = 1;
  private bob = { x: 0, y: 0, px: 0, py: 0 };
  private phi = 0;
  private phiV = 0;
  private thTo = 0;
  /** 0 on its feet .. 1 hanging from the hand (the engine turns its camera to the side with it) */
  lift = 0;
  private annoyedAt = -1e9;
  /** the pointer rests on the cat (the engine hit-tests its glyphs) */
  hovered = false;
  /** the treat jar and the treat in play (the engine owns them) */
  jar: Jar | null = null;
  treat: Treat | null = null;
  constructor(public ball: Ball) {}

  /* ── picked up and dropped ── */
  held() { return !!this.drag || !!this.fall; }
  lifted() { return this.lift; }
  /** how far above the desk a held cat hangs, as a screen offset */
  private hangH() { return this.env.L * 0.62 * this.env.world.cosE; }
  /** the point of the floor under a held or falling cat, and how sure the shadow is (0..1) */
  under(): { x: number; y: number; a: number } | null {
    if (this.fall) return { x: this.fall.x1, y: this.fall.y1, a: 1 };
    if (this.drag) return { x: this.dragFoot.x, y: this.dragFoot.y + this.hangH() * this.lift, a: 1 };
    return null;
  }
  grab(x: number, y: number) {
    const e = this.env;
    const asleep = this.act === "sleep" || this.act === "loaf" || this.act === "knead";
    this.dragK = this.pt().k;
    this.air = null;
    this.fall = null;
    this.drag = { x, y, vx: 0, vy: 0, px: x, py: y };
    const l = 0.3 * e.L * this.dragK;
    this.bob = { x, y: y + l, px: x, py: y + l };
    this.job = null;
    this.activity = "held";
    this.forced = false;
    this.lookAt = null;
    this.rate = 0;
    this.turnRate = 0;
    this.wiggle = 0;
    // in profile, so the dangling reads: whichever side is nearer
    this.thTo = Math.cos(this.th) >= 0 ? 0 : Math.PI;
    this.phi = 0; this.phiV = 0;
    this.setAct("held");
    const m = e.muzzle();
    if (asleep || Math.random() < 0.5) this.emote("!");
    else e.fx.say(m.x, m.y - e.L * 0.3, "mrrp");
  }
  dragTo(x: number, y: number) {
    const d = this.drag;
    if (!d) return;
    const dt = Math.max(1 / 240, this.dt);
    const vx = (x - d.x) / dt, vy = (y - d.y) / dt;
    d.vx = d.vx * 0.65 + vx * 0.35;
    d.vy = d.vy * 0.65 + vy * 0.35;
    d.px = d.x; d.py = d.y;
    d.x = x; d.y = y;
  }
  release() {
    const d = this.drag, e = this.env, L = e.L, w = e.world;
    if (!d) return;
    this.drag = null;
    const cap = L * 3.2;
    let vx = clamp(d.vx, -cap, cap), vy = clamp(d.vy, -cap, cap);
    if (e.calm) { vx = 0; vy = 0; }
    const hard = Math.hypot(vx, vy) > L * 1.7;
    const x0 = this.dragFoot.x, y0 = this.dragFoot.y, k0 = this.dragK;
    const xin = (x: number) => clamp(x, L * 0.35, e.W - L * 0.35);
    // it hangs over the desk: it comes down where it is, carried on by the throw
    let stray = false;
    const h = this.hangH() * this.lift;
    const T = Math.max(0.2, Math.sqrt((2 * L * 0.62 * this.lift) / (G * L))) * (e.calm ? 1.6 : 1);
    const tx = xin(x0 + vx * T);
    const ty = clamp(y0 + h + vy * T, e.scrollY + w.headerBottom + L * 0.5, Math.max(e.scrollY + e.H - 8, y0 + h));
    let to: { s: Surf; x: number; z: number };
    const near = w.nearLanding(tx, ty, L, L * 0.6);
    if (near) to = near;
    else { stray = true; const z = w.deskZ(ty); to = { s: w.desk!, x: clamp(tx, w.desk!.x0, w.desk!.x1), z: clamp(z, w.desk!.z0, w.desk!.z1) }; }
    const p1 = w.project(to.s, to.x, to.z);
    if (w.textCover(w.catBox(p1, L)) > 0.1) stray = true; // partly on the words: it will step off
    this.fall = { x0, y0, x1: p1.x, y1: p1.y, T, t: 0, h, k0, k1: p1.k, hard, stray, to };
    this.fallRate = clamp(0.5 / T, 1, 2.4);
    this.setAct("fall");
  }
  private fallRate = 1.4;
  private stepHeld(dt: number) {
    const e = this.env, L = e.L;
    if (this.drag) {
      const d = this.drag;
      this.th = wrap(this.th + wrap(this.thTo - this.th) * Math.min(1, dt * 10));
      this.lift += (1 - this.lift) * Math.min(1, dt * 7);
      // the hanging body is a pendulum under the hand (a bob on a stiff string, stepped finely)
      const l = 0.3 * L * this.dragK, g = G * L * this.dragK, b = this.bob;
      const n = Math.max(1, Math.ceil(dt * 240)), h = dt / n, damp = Math.exp(-2.1 * h);
      const phi0 = this.phi;
      for (let i = 1; i <= n; i++) {
        const hx = d.px + ((d.x - d.px) * i) / n, hy = d.py + ((d.y - d.py) * i) / n;
        const vx = (b.x - b.px) * damp, vy = (b.y - b.py) * damp;
        b.px = b.x; b.py = b.y;
        b.x += vx; b.y += vy + g * h * h;
        const dx = b.x - hx, dy = b.y - hy, r = Math.hypot(dx, dy) || 1;
        b.x = hx + (dx / r) * l; b.y = hy + (dy / r) * l;
      }
      d.px = d.x; d.py = d.y;
      const raw = Math.atan2(b.x - d.x, b.y - d.y);
      this.phi = 1.05 * Math.tanh(raw / 1.05);
      this.phiV = this.phiV * 0.5 + ((this.phi - phi0) / Math.max(dt, 1e-3)) * 0.5;
      this.setAct("held");
      return;
    }
    const f = this.fall!;
    f.t += dt;
    const u = clamp(f.t / f.T, 0, 1);
    // righting: the swing dies away and the feet come under it
    this.phiV += (-this.phi * 90 - this.phiV * 13) * dt;
    this.phi += this.phiV * dt;
    this.lift = Math.min(this.lift, 1 - u * u * (3 - 2 * u));
    if (f.t >= f.T) {
      const to = f.to;
      this.s = to.s; this.x = to.x; this.z = to.z;
      this.fall = null;
      this.phi = 0; this.phiV = 0; this.lift = 0;
      this.setAct("land");
      const p = this.pt();
      e.fx.dust(p.x, p.y, f.hard ? 8 : 5);
      this.activity = "dropped";
      this.job = this.afterDrop(f.hard, f.stray);
    }
  }
  private fallPt(): Pt {
    const f = this.fall!, u = clamp(f.t / f.T, 0, 1);
    const x = f.x0 + (f.x1 - f.x0) * u;
    const y = f.y0 + (f.y1 - f.h - f.y0) * u + f.h * u * u;
    return { x, y, k: f.k0 + (f.k1 - f.k0) * u };
  }
  private *afterDrop(hard: boolean, stray: boolean): Gen {
    const e = this.env, L = e.L;
    yield* this.wait(0.45, "land");
    if (stray) {
      // it came down on the words: off them at once
      const sp = this.spot({ near: { x: this.x, z: this.z }, purpose: "rest" });
      if (sp) yield* this.goTo(sp.s, sp.x, sp.z, { gait: e.calm ? "walk" : "trot" });
    }
    const annoyed = hard && e.time - this.annoyedAt > 12;
    const P = e.pointer, p = this.pt();
    if (annoyed) {
      this.annoyedAt = e.time;
      this.emote("#");
      yield* this.play("shake");
      // a look back at the hand, then a pointed wash
      this.lookAt = { x: P.x, y: P.y };
      yield* this.wait(rand(1, 1.6), "sit");
      this.lookAt = null;
      yield* this.purr(rand(2, 3), "groom");
    } else if (P.inside && !e.calm && Math.hypot(P.x - p.x, P.y - p.y) < L * 2.5) {
      // set down gently: rub against the hand
      if (hard) yield* this.play("shake");
      yield* this.face(this.towards(P.x, P.y));
      yield* this.bump();
      yield* this.wait(rand(1.5, 2.5), "sit");
    } else {
      yield* this.play("shake");
      yield* this.wait(rand(1, 2), "sit");
      yield* this.purr(rand(2, 3), "groom");
    }
    this.cool.yarn = Math.max(this.cool.yarn ?? 0, 8);
  }
  /** the heading (in the cat's plane) that faces a document point */
  private towards(x: number, y: number) {
    const p = this.pt();
    return Math.atan2((y - p.y) / this.env.world.sinE, x - p.x);
  }

  /* ── geometry ── */
  /** where the cat's feet are drawn (document coords) and its scale */
  pt(): Pt {
    const w = this.env.world;
    if (this.drag) return { x: this.dragFoot.x, y: this.dragFoot.y, k: this.dragK };
    if (this.fall) return this.fallPt();
    if (this.air) {
      const a = this.air, t = a.t;
      return { x: a.p0.x + a.vx * t, y: a.p0.y + a.vy * t + 0.5 * a.g * t * t, k: a.p0.k + (a.p1.k - a.p0.k) * clamp(t / a.T, 0, 1) };
    }
    return w.project(this.s!, this.x, this.z);
  }
  /** document point of the surface right under the cat (for the shadow) */
  ground(): Pt {
    if (!this.air) return this.pt();
    const a = this.air, u = clamp(a.t / a.T, 0, 1);
    return { x: a.p0.x + (a.p1.x - a.p0.x) * u, y: a.p0.y + (a.p1.y - a.p0.y) * u, k: a.p0.k + (a.p1.k - a.p0.k) * u };
  }
  /** a point of the plane the cat stands on, ahead of it by d */
  private ahead(d: number) { return { x: this.x + Math.cos(this.th) * d, z: this.z + Math.sin(this.th) * d }; }
  private visible(p: Pt) {
    const e = this.env;
    return p.y > e.scrollY + e.world.headerBottom + e.L * 0.45 * p.k && p.y < e.scrollY + e.H - 2;
  }

  place(env: Env) {
    this.env = env;
    const w = env.world;
    const sp = this.spot({ near: null, purpose: "rest" });
    if (sp) { this.s = sp.s; this.x = sp.x; this.z = sp.z; }
    else { this.s = w.desk; this.x = env.W * 0.85; this.z = w.deskZ(env.scrollY + env.H * 0.85); }
    this.th = Math.random() < 0.5 ? 0 : Math.PI;
    const bs = this.spot({ near: { x: this.x + env.L * 1.6, z: this.z }, purpose: "ball" });
    if (bs) this.ball.place(w, bs.s, bs.x, bs.z);
    else this.ball.place(w, this.s!, this.x + env.L, this.z);
  }

  setAct(a: Act) {
    if (a !== this.act) { this.act = a; this.actT = 0; }
  }

  /* ── frame ── */
  update(dt: number, env: Env) {
    this.env = env;
    this.dt = dt;
    this.actT += dt;
    for (const k in this.cool) this.cool[k] -= dt;
    if (this.drag || this.fall) { this.stepHeld(dt); if (this.drag || this.fall) return; }
    // the world was rebuilt: keep standing on the same surface object (identities are kept),
    // or fall back to the nearest surface if ours went away
    if (this.s && !env.world.surfs.includes(this.s)) this.reseat();
    if (this.air) {
      const a = this.air;
      a.t += dt;
      if (a.t >= a.T) {
        this.s = a.s1; this.x = a.x1; this.z = a.z1;
        this.air = null;
        this.setAct("land");
        const p = this.pt();
        env.fx.dust(p.x, p.y, 4);
      }
    }
    this.interrupts();
    this.watchdog(dt);
    if (!this.job) this.job = this.choose();
    const r = this.job.next();
    if (r.done) { this.job = null; this.forced = false; this.jobT = 0; }
  }

  private jobT = 0;
  private wd = { x: 0, z: 0, th: 0, t: 0 };
  stuck = 0;
  /** nothing may hold the cat up: a goal it makes no headway on is dropped for another */
  private watchdog(dt: number) {
    const e = this.env, L = e.L, w = e.world, d = this.wd;
    this.jobT += dt;
    // standing where it can't be (the page moved under it): onto whatever is really there
    if (this.s && !this.air && w.surfAt(this.x, this.z) !== this.s) this.s = w.surfAt(this.x, this.z);
    const trying = this.activity !== "pose" && (this.act === "move" || this.act === "crouch" && this.activity !== "yarn" && this.activity !== "cursor" || /^turn/.test(this.act) || this.act === "prep");
    if (!trying || this.air || Math.hypot(this.x - d.x, this.z - d.z) > L * 0.12 || Math.abs(wrap(this.th - d.th)) > 0.2) { d.x = this.x; d.z = this.z; d.th = this.th; d.t = 0; }
    else d.t += dt;
    const long = this.jobT > 50 && !this.forced && this.activity !== "nap" && this.activity !== "treats";
    if ((d.t > 1.5 || long) && this.safe()) {
      this.stuck++;
      d.t = 0; this.jobT = 0;
      this.halt();
      this.lookAt = null; this.wiggle = 0;
      this.forced = false;
      this.activity = "roam";
      this.job = this.roam();
    }
  }
  private reseat() {
    const w = this.env.world, p = this.pt();
    this.z = w.deskZ(p.y);
    this.s = w.surfAt(this.x, this.z);
  }

  control(): Ctl {
    const e = this.env;
    let look: THREE.Vector3 | null = null;
    if (this.lookAt) {
      const p = this.pt(), L = e.L;
      const dx = (this.lookAt.x - p.x) / L, dy = (p.y - this.lookAt.y) / L;
      // in the plane: the screen's horizontal is x; vertical splits into up and depth
      const dz = dy * 0.6;
      const fx = dx * Math.cos(this.th) - dz * Math.sin(this.th);
      const left = dx * Math.sin(this.th) + dz * Math.cos(this.th);
      look = new THREE.Vector3(fx, dy * 0.8, left);
    }
    // a curled-up cat faces its left: is its left side towards the camera? (camera is at +z)
    const leftToCam = -Math.cos(this.th) > 0;
    if (this.hovered && !this.lookAt && !this.held() && this.safe()) {
      // a glance at the hand hovering over it
      const p = this.pt(), P = e.pointer, L = e.L;
      const dx = (P.x - p.x) / L, dy = (p.y - P.y) / L;
      look = new THREE.Vector3(dx * Math.cos(this.th), dy, dx * Math.sin(this.th));
    }
    if (this.held()) {
      const sgn = Math.cos(this.th) >= 0 ? 1 : -1;
      return {
        act: this.act, t: this.actT, gait: this.gait, rate: 0, turn: 0, vy: 0, look: null, wiggle: 0, leftToCam,
        hang: this.phi * sgn, swingV: this.phiV * sgn, actRate: this.fallRate,
      };
    }
    return {
      act: this.act, t: this.actT, gait: this.gait, rate: this.rate, turn: this.turnRate,
      vy: this.air ? -(this.air.vy + this.air.g * this.air.t) / e.L : 0, look, wiggle: this.wiggle, leftToCam,
      mood: e.time - this.crossAt < 3.5 ? "annoyed"
        : this.act === "crouch" ? "stalk"
        : this.act === "move" && (this.gait === "run" || this.gait === "chase_ball") ? "run"
        : this.activity === "treats" || this.activity === "bump" || this.activity === "summon" || this.activity === "cursor" && this.act === "move" ? "happy"
        : "idle",
    };
  }

  /* ── interrupts ── */
  private safe() { return !this.air && !/^turn/.test(this.act) && this.act !== "prep" && this.act !== "pounce"; }
  private interrupts() {
    const e = this.env;
    if (!this.s && !this.air) return;
    if (this.jar && this.jar.state === "away") this.wantTreats = false;
    if (this.wantTreats && this.safe() && this.jar && this.treat && this.activity !== "follow" && this.activity !== "dropped") {
      this.wantTreats = false;
      this.activity = "treats";
      this.forced = false;
      this.job = this.treats();
    }
    const p = this.pt();
    this.outFor = this.visible(p) ? 0 : this.outFor + this.dt;
    const sleepy = this.activity === "nap";
    const far = Math.abs(p.y - (e.scrollY + e.H / 2)) > e.H * 0.9;
    if (this.outFor > (sleepy && !far ? 4 : 0.25) && this.activity !== "follow" && this.activity !== "summon" && this.safe()) {
      this.activity = "follow";
      this.job = this.follow();
    }
  }

  /** a click near the cat */
  poke(x: number, y: number) {
    const e = this.env, L = e.L;
    if (this.air || this.forced || !this.s) return;
    const p = this.pt();
    if (Math.abs(x - p.x) > L * 0.6 * p.k || y > p.y + L * 0.1 || y < p.y - L * 0.7 * p.k) return;
    const asleep = this.act === "sleep" || this.act === "loaf";
    this.activity = asleep ? "startle" : Math.random() < 0.5 ? "bump" : "startle";
    this.job = this.activity === "startle" ? this.startle() : this.bump();
  }
  /** the `cat` command: come to a spot on screen (viewport px), sit and meow */
  summon(sx: number, sy: number) {
    this.activity = "summon";
    this.job = this.summoned(sx, sy + this.env.scrollY);
  }
  /** dev harness: run an activity or hold a pose */
  force(name: string, arg: number | { s: Surf; x: number; z: number } = 0) {
    if (typeof arg === "object") {
      const self = this;
      this.forced = true;
      this.activity = "goto";
      this.job = (function* () { yield* self.goTo(arg.s, arg.x, arg.z); yield* self.wait(4, "sit"); })();
      return;
    }
    const m: Record<string, () => Gen> = {
      yarn: () => this.yarn(), nap: () => this.nap(), rest: () => this.rest(), wander: () => this.wander(),
      cursor: () => this.cursorPlay(), startle: () => this.startle(), bump: () => this.bump(), follow: () => this.follow(),
      groom: () => this.groom(), zoom: () => this.zoom(), roam: () => this.roam(), perch: () => this.perch(),
    };
    this.forced = true;
    if (m[name]) { this.activity = name; this.job = m[name](); }
    else { this.activity = "pose"; this.job = this.wait(arg || 5, name as Act); }
  }

  /* ── choosing what to do next ── */
  private choose(): Gen {
    const e = this.env, P = e.pointer, L = e.L;
    const p = this.pt();
    const bp = this.ball.pts(e.world).foot;
    const ballVis = this.ball.onSurface && this.visible(bp) && Math.abs(bp.y - p.y) < e.H * 0.8;
    const pointerRest = P.inside && e.time - P.lastMove > 0.7 && Math.hypot(P.x - p.x, P.y - p.y) < L * 3.2 && !e.world.inText(P.x, P.y) && !e.world.inBlock(P.x, P.y);
    const sinceNap = e.time - this.lastNap;
    if (this.jar && this.treat && (this.jar.state === "in" || this.jar.state === "idle" || this.treat.state !== "none") && this.visible(this.jar.foot(e.world))) {
      this.activity = "treats";
      return this.treats();
    }
    const nearPtr = P.inside && e.time - P.lastMove < 4 && Math.hypot(P.x - p.x, P.y - p.y) < L * 3.5 && !e.world.inText(P.x, P.y);
    const opts: [string, number, () => Gen][] = [
      ["rest", 1.6, () => this.rest()],
      ["groom", 0.5, () => this.groom()],
      ["roam", 4, () => this.roam()],
      ["zoom", e.calm ? 0 : 2, () => this.zoom()],
      ["perch", 1.8, () => this.perch()],
      ["nap", sinceNap > 180 ? 1.5 : 0, () => this.nap()],
      ["yarn", ballVis ? 6 : 0, () => this.yarn()],
      ["cursor", (pointerRest || nearPtr) && !e.calm ? 3.5 : 0, () => this.cursorPlay()],
    ];
    let tot = 0;
    const ws = opts.map(([k, w]) => { const v = w * ((this.cool[k] ?? 0) > 0 ? 0.08 : 1); tot += v; return v; });
    let r = Math.random() * tot;
    for (let i = 0; i < opts.length; i++) {
      r -= ws[i];
      if (r <= 0) { this.activity = opts[i][0]; return opts[i][2](); }
    }
    this.activity = "rest";
    return this.rest();
  }

  /* ── primitives ── */
  private *wait(t: number, act: Act, until?: () => boolean): Gen {
    this.setAct(act);
    this.rate = 0;
    yield;
    // never cut an authored one-shot clip short (a stretch, a yawn, sitting down)
    t = Math.max(t, Math.min(8, this.env.clipLeft()));
    for (let s = this.dt; s < t; s += this.dt) {
      if (until && until()) return false;
      yield;
    }
    return true;
  }
  /** play a one-shot act to its end */
  private *play(act: Act, extra = 0): Gen {
    return yield* this.wait(extra, act);
  }
  private *purr(t: number, act: Act, until?: () => boolean): Gen {
    this.setAct(act);
    this.rate = 0;
    let next = rand(1, 2.5);
    yield;
    t = Math.max(t, Math.min(8, this.env.clipLeft()));
    for (let s = this.dt; s < t; s += this.dt) {
      if (until && until()) return false;
      if (s > next) { this.emote(Math.random() < 0.65 ? "♪" : "~"); next = s + rand(2.2, 4); }
      yield;
    }
    return true;
  }
  private crossAt = -99;
  private emote(g: string) {
    if (g === "#") this.crossAt = this.env.time;
    const m = this.env.muzzle(), p = this.pt();
    this.env.fx.emote(g, (m.x + p.x) / 2, Math.min(m.y, p.y - this.env.L * 0.35 * p.k) - this.env.L * 0.32 * p.k);
  }
  /** turn round on the spot: the authored 180 degree turns */
  private *turnAround(dir: number): Gen {
    this.rate = 0;
    this.setAct(dir < 0 ? "turnL" : "turnR");
    yield;
    for (let s = 0; s < 3 && this.env.clipLeft() > 0.02; s += this.dt) yield;
    // the clip ends with the root yawed 180 degrees: take it over into the heading, same frame
    this.th = wrap(this.th + Math.PI);
    this.setAct("idle");
    yield;
    return true;
  }
  /** a small planted pivot: a few in-place steps while the body comes round */
  private *pivot(th1: number): Gen {
    for (let s = 0; s < 2.5; s += this.dt) {
      const d = wrap(th1 - this.th);
      if (Math.abs(d) < 0.04) break;
      this.gait = "walk";
      this.rate = 0.32;
      this.setAct("move");
      const w = 1.5 * Math.sign(d) * this.dt;
      this.th = Math.abs(w) > Math.abs(d) ? th1 : this.th + w;
      this.turnRate = Math.sign(d) * 1.5;
      yield;
    }
    this.turnRate = 0;
    this.rate = 0;
    this.setAct("idle");
    return true;
  }
  /** face a heading: the 180 turn clip for big turns, a pivot for the rest */
  private *face(th1: number): Gen {
    const d = wrap(th1 - this.th);
    if (Math.abs(d) > 2.1) yield* this.turnAround(Math.sign(d));
    if (Math.abs(wrap(th1 - this.th)) > 0.05) yield* this.pivot(th1);
    return true;
  }
  private headingTo(x: number, z: number) { return Math.atan2(z - this.z, x - this.x); }

  private gaitFor(d: number, urgent: boolean) {
    const e = this.env, L = e.L;
    if (e.calm) return "walk";
    if (urgent && d > L * 2) return "run";
    if (d > L * 2.6) return "run";
    if (d > L * 1.4) return "trot";
    return "walk";
  }

  /**
   * walk to (x, z) on the plane the cat is on. Steers with a turning circle, speeds and brakes by
   * changing the clip's playback rate (and moves the root exactly that fast). On the desk it hops
   * onto and off slabs it meets on the way.
   */
  private *walkTo(tx: number, tz: number, o: { gait?: string; stop?: number; urgent?: boolean; until?: () => boolean; maxT?: number; keep?: boolean } = {}): Gen {
    const e = this.env, L = e.L, w = e.world;
    const stop = o.stop ?? L * 0.03;
    const start = e.time;
    for (;;) {
      if (o.until && o.until()) { if (!o.keep) this.halt(); return false; }
      if (o.maxT && e.time - start > o.maxT) { if (!o.keep) this.halt(); return false; }
      tx = clamp(tx, w.desk!.x0, w.desk!.x1); tz = clamp(tz, w.desk!.z0, w.desk!.z1);
      const dx = tx - this.x, dz = tz - this.z, d = Math.hypot(dx, dz);
      if (d <= stop) break;
      const want = Math.atan2(dz, dx);
      let diff = wrap(want - this.th);
      // from a standstill: turn round first, the way a cat does. And never circle a spot that is
      // inside the turning circle: stop, turn to it, walk straight in
      const tight = d < L * 0.75;
      if ((this.rate < 0.1 || tight) && Math.abs(diff) > 2.1) { this.halt(); yield* this.turnAround(Math.sign(diff)); continue; }
      if ((this.rate < 0.1 || tight) && Math.abs(diff) > 0.9 && d < L * 0.9) { yield* this.pivot(want); continue; }
      if (e.time - start > 25) { this.halt(); return false; }
      const overText = w.textCover(w.catBox(this.pt(), L)) > 0.15;
      const gait = o.gait ?? (overText ? (e.calm ? "walk" : d > L * 1.2 ? "run" : "trot") : this.gaitFor(d, !!o.urgent)); // through the words: quickly
      if (gait !== this.gait && this.rate > 0.1) {
        // change gait at matched ground speed: the new clip's rate picks up the same speed
        const v = this.rate * e.clips.speed(this.gait);
        this.rate = clamp(v / Math.max(1e-3, e.clips.speed(gait)), 0.2, 1.3);
      }
      this.gait = gait;
      const v1 = e.clips.speed(gait) * L; // px / s at rate 1
      // brake to arrive: the rate that stops within the remaining distance (decel 2.2 L/s^2)
      const brake = Math.sqrt(2 * 2.2 * L * Math.max(0, d - stop)) / v1;
      const curve = Math.max(0.35, Math.cos(Math.min(Math.PI / 2, Math.abs(diff))));
      const target = Math.min(1, brake, curve);
      const acc = ((o.urgent ? 6 : 3.2) * L / v1) * this.dt; // rate change per frame (accel 2.5 L/s^2)
      this.rate = clamp(target, this.rate - acc * 1.6, this.rate + acc);
      this.rate = Math.max(this.rate, 0.25);
      const v = v1 * this.rate;
      // steer: turning circle of 0.3 body lengths
      const maxW = v / (L * 0.3);
      const dth = clamp(diff, -maxW * this.dt, maxW * this.dt);
      this.th = wrap(this.th + dth);
      this.turnRate = dth / this.dt;
      diff -= dth;
      const nx = this.x + Math.cos(this.th) * v * this.dt, nz = this.z + Math.sin(this.th) * v * this.dt;
      if (w.surfAt(nx, nz) !== this.s) {
        // a slab edge: hop up or down across it, landing a little way past it
        const past = Math.min(L * 0.32, d);
        const hx = this.x + Math.cos(this.th) * past, hz = this.z + Math.sin(this.th) * past;
        const s2 = w.surfAt(hx, hz);
        this.halt();
        yield* this.jumpTo(s2, hx, hz, 0.6);
        continue;
      }
      this.x = nx;
      this.z = nz;
      this.setAct(o.gait === "stalk" ? "crouch" : "move");
      yield;
    }
    this.halt();
    return true;
  }
  private halt() {
    this.rate = 0;
    this.turnRate = 0;
    if (this.act === "move") this.setAct("idle");
  }

  /** prep, a ballistic arc in document space from foot point to foot point, land */
  private *jumpTo(s1: Surf, x1: number, z1: number, apexK = 1): Gen {
    const e = this.env, L = e.L, w = e.world;
    const p0 = this.pt(), p1 = w.project(s1, x1, z1);
    // face along the jump
    const th = Math.hypot(x1 - this.x, z1 - this.z) > 1 ? this.headingTo(x1, z1) : this.th;
    yield* this.face(th);
    this.rate = 0;
    yield* this.play("prep");
    const k = (p0.k + p1.k) / 2;
    const g = G * L * k;
    const apex = Math.min(p0.y, p1.y) - (L * 0.16 * apexK + Math.abs(p1.x - p0.x) * 0.1) * k;
    const vy = -Math.sqrt(2 * g * Math.max(1, p0.y - apex));
    const tUp = -vy / g, tDown = Math.sqrt((2 * Math.max(1, p1.y - apex)) / g);
    const T = tUp + tDown;
    this.air = { p0, p1, vx: (p1.x - p0.x) / T, vy, g, T, t: 0, s1, x1, z1 };
    this.setAct("air");
    while (this.air) yield;
    yield* this.wait(0.42, "land");
    return true;
  }

  /** go anywhere: walk (and hop) on the desk */
  private *goTo(_s1: Surf, x1: number, z1: number, o: { urgent?: boolean; gait?: string; until?: () => boolean } = {}): Gen {
    return yield* this.walkTo(x1, z1, o);
  }

  /** a place to be: visible, not on text, off the opening of the page */
  private spot(o: { near: { x: number; z: number } | null; purpose: "rest" | "nap" | "ball" | "wander" | "follow"; maxD?: number; doc?: { x: number; y: number }; min?: number; slab?: boolean }) {
    const e = this.env, L = e.L, w = e.world;
    const lo = e.scrollY + w.headerBottom + L * 0.55, hi = e.scrollY + e.H - L * 0.05;
    let best: { s: Surf; x: number; z: number; score: number } | null = null;
    for (let i = 0; i < 110; i++) {
      // a place clear of the words; only someone hurrying after the reader settles for less
      if (i >= 80 && (best || o.purpose !== "follow")) break;
      const x = rand(w.desk!.x0, w.desk!.x1);
      const z = w.deskZ(rand(lo, hi));
      const s = w.surfAt(x, z);
      if (o.slab ? s.kind !== "slab" : s.kind === "slab" && (o.purpose === "ball" || Math.random() < 0.7)) continue;
      const p = w.project(s, x, z);
      if (p.y < lo || p.y > hi) continue;
      const box = w.catBox(p, L);
      if (box.x0 < L * 0.18 || box.x1 > e.W - L * 0.18) continue;
      const txt = w.textCover(box);
      const cover = w.contentCover(box);
      // never settle on the words, or half on a picture
      if (!o.slab && s.kind === "slab" && s.rect && (overlap(box, s.rect) > 0.35 || o.purpose === "nap")) continue;
      if (o.min && Math.hypot(x - this.x, z - this.z) < o.min) continue;
      if (o.purpose === "nap" && !s.nap) continue;
      if (i < 80 && txt > 0.04) continue;
      let score = -txt * 12 - cover * 4 - w.avoidCover(box) * 3 + Math.random() * 0.5;
      if (o.near) score -= Math.hypot(x - o.near.x, z - o.near.z) / L * 0.35;
      if (o.doc) score -= Math.hypot(p.x - o.doc.x, p.y - o.doc.y) / L * 0.5;
      if (o.maxD && o.near && Math.hypot(x - o.near.x, z - o.near.z) > o.maxD) continue;
      if (!best || score > best.score) best = { s, x, z, score };
    }
    return best;
  }

  /* ── activities ── */
  private *rest(): Gen {
    const e = this.env, L = e.L;
    const p = this.pt();
    const here = this.visible(p) && e.world.textCover(e.world.catBox(p, L)) < 0.02;
    if (!here || Math.random() < 0.35) {
      const sp = this.spot({ near: { x: this.x, z: this.z }, purpose: "rest", maxD: L * 4 });
      if (sp && !(yield* this.goTo(sp.s, sp.x, sp.z))) return false;
    }
    yield* this.quarter();
    this.lookAt = null;
    const r = Math.random();
    this.cool.rest = rand(8, 16);
    if (r < 0.35) { yield* this.wait(rand(2, 3.5), "sit"); return yield* this.wait(rand(1, 2), "look"); }
    if (r < 0.6) return yield* this.purr(rand(3, 5), "sitwrap");
    if (r < 0.72) { yield* this.wait(1, "sit"); this.emote("?"); return yield* this.wait(rand(1.5, 2.5), "lookup"); }
    if (r < 0.82) { yield* this.wait(rand(1.5, 3), "sit"); return yield* this.play("yawn"); }
    if (r < 0.9) return yield* this.play("stretch");
    return yield* this.wait(rand(1, 2), "idle");
  }
  /** seen from above, a cat sitting square to the camera is a blob: settle three-quarters on */
  private *quarter(): Gen {
    if (Math.abs(Math.sin(this.th)) > 0.75) yield* this.face(Math.cos(this.th) >= 0 ? rand(0.3, 0.6) : Math.PI - rand(0.3, 0.6));
  }
  private *groom(): Gen {
    this.cool.groom = rand(40, 70);
    yield* this.wait(1, "sit");
    if (Math.random() < 0.5) yield* this.play("scratch");
    return yield* this.purr(rand(2.5, 4), "groom");
  }
  private *wander(): Gen {
    const L = this.env.L;
    this.cool.wander = rand(6, 14);
    const sp = this.spot({ near: { x: this.x, z: this.z }, purpose: "wander", maxD: L * 6 });
    if (!sp) return false;
    if (!(yield* this.goTo(sp.s, sp.x, sp.z))) return false;
    return yield* this.wait(rand(1.5, 3), "idle");
  }

  /** off to another part of the page: the other margin, another band, a leg or three */
  private *roam(): Gen {
    const e = this.env, L = e.L, P = e.pointer;
    this.cool.roam = rand(0.5, 2);
    const legs = 1 + ((Math.random() * 3) | 0);
    for (let i = 0; i < legs; i++) {
      const p = this.pt();
      // mostly across to the other side; sometimes over to where the reader's cursor is
      const toPtr = P.inside && Math.random() < 0.3;
      const tx = toPtr ? P.x + rand(-1, 1) * L : (p.x < e.W / 2 ? rand(0.68, 0.94) : rand(0.06, 0.32)) * e.W;
      const ty = toPtr ? P.y + rand(-0.5, 0.8) * L : e.scrollY + rand(0.22, 0.96) * e.H;
      const sp = this.spot({ near: null, purpose: "wander", doc: { x: tx, y: ty }, min: L * 1.8 });
      if (!sp) break;
      if (!(yield* this.goTo(sp.s, sp.x, sp.z, e.calm || Math.random() < 0.45 ? {} : { gait: "trot" }))) return false;
      yield* this.wait(rand(0.4, 1.2), "idle");
    }
    return true;
  }
  /** the zoomies: flat out from one side of the page to the other and back */
  private *zoom(): Gen {
    const e = this.env, L = e.L;
    this.cool.zoom = rand(22, 38);
    const n = 2 + ((Math.random() * 2) | 0);
    for (let i = 0; i < n; i++) {
      const p = this.pt();
      const sp = this.spot({ near: null, purpose: "wander", doc: { x: (p.x < e.W / 2 ? rand(0.75, 0.95) : rand(0.05, 0.25)) * e.W, y: e.scrollY + rand(0.25, 0.95) * e.H }, min: L * 2.6 });
      if (!sp) break;
      if (!(yield* this.goTo(sp.s, sp.x, sp.z, { gait: "run" }))) return false;
      yield* this.wait(rand(0.2, 0.5), "idle");
    }
    return true;
  }
  /** up onto a card or a picture for a look around, and down again */
  private *perch(): Gen {
    const e = this.env, L = e.L;
    this.cool.perch = rand(16, 28);
    const sp = this.spot({ near: { x: this.x, z: this.z }, purpose: "rest", slab: true, maxD: L * 7 });
    if (!sp) return yield* this.roam();
    if (!(yield* this.goTo(sp.s, sp.x, sp.z))) return false;
    yield* this.quarter();
    yield* this.wait(rand(2.5, 4.5), Math.random() < 0.5 ? "sit" : "idle");
    const off = this.spot({ near: { x: this.x, z: this.z }, purpose: "wander", maxD: L * 4, min: L * 0.8 });
    if (off) yield* this.goTo(off.s, off.x, off.z);
    return true;
  }

  private *nap(): Gen {
    const e = this.env, L = e.L, P = e.pointer;
    this.cool.nap = rand(180, 260);
    // near a cursor that's been parked a while, else anywhere comfortable nearby
    const idlePtr = P.inside && e.time - P.lastMove > 20;
    const sp = this.spot({ near: { x: this.x, z: this.z }, purpose: "nap", maxD: L * 6, doc: idlePtr ? { x: P.x, y: P.y } : undefined });
    if (sp && !(yield* this.goTo(sp.s, sp.x, sp.z))) return false;
    // knead the spot, settle facing the room so the curled face shows
    yield* this.face(Math.random() < 0.5 ? Math.PI * 0.92 : Math.PI * 1.08);
    yield* this.purr(rand(2, 3), "knead");
    yield* this.play("loaf");
    const p0 = e.scrollY;
    const ptr0 = { x: P.x, y: P.y };
    const woke = () => {
      const p = this.pt();
      if (Math.abs(e.scrollY - p0) > e.H * 0.6) return true;
      const moved = Math.hypot(P.x - ptr0.x, P.y - ptr0.y) > 4;
      return moved && e.time - P.lastMove < 0.2 && Math.hypot(P.x - p.x, P.y - (p.y - L * 0.2)) < L * 0.8;
    };
    this.setAct("sleep");
    const T = P.inside && e.time - P.lastMove < 60 ? rand(15, 22) : rand(30, 60); // short while someone is reading
    let nz = rand(0.5, 1.5), nb = rand(3, 6);
    for (let s = 0; s < T; s += this.dt) {
      if (woke()) break;
      if (s > nz) {
        const m = e.muzzle();
        e.fx.say(m.x + rand(-4, 4), m.y - L * 0.18, "z");
        nz = s + rand(1.1, 2);
      }
      if (s > nb) { const m = e.muzzle(); e.fx.bubble(m.x, m.y); nb = s + rand(6, 11); }
      yield;
    }
    this.lastNap = e.time;
    if (woke()) { this.emote("!"); yield* this.wait(0.4, "sleep"); }
    yield* this.play("wake");
    yield* this.wait(1, "sit");
    return yield* this.play("yawn");
  }

  /** notice the ball, stalk it, pounce, bat it about, chase it, lose interest and wash */
  private *yarn(): Gen {
    const e = this.env, L = e.L, w = e.world, b = this.ball;
    this.cool.yarn = rand(5, 10);
    const end = e.time + rand(22, 36);
    let bats = 0, first = true;
    const maxBats = 5 + ((Math.random() * 5) | 0);
    // the paw meets the ball 0.225 m ahead of the hips in bat_ball (0.31 L), for a 3 cm ball;
    // ours is bigger, so stand back by the difference
    const reach = L * 0.3125 + (b.r - L * 0.042);
    const ballPt = () => ({ x: b.x, z: b.z });
    this.lookAt = b.pts(w).c;
    yield* this.face(this.headingTo(b.x, b.z));
    this.emote("?");
    yield* this.wait(0.35, "idle");
    while (e.time < end && bats < maxBats) {
      yield;
      this.lookAt = b.pts(w).c;
      if (!b.onSurface) { yield* this.wait(0.2, "idle"); continue; }
      if (!this.visible(b.pts(w).foot)) break;
      if (b.speed < L * 0.05 && w.textCover(w.catBox(b.pts(w).foot, L)) > 0.5) break; // it came to rest among the words: leave it
      // still rolling: chase it, then pick the play up where it stops
      if (b.speed > L * 0.6) {
        // after it flat out, re-aiming as it rolls; a paw catching it on the run sends it on again
        let nudges = 0;
        for (let t0 = e.time; b.speed > L * 0.35 && b.onSurface && e.time - t0 < 7;) {
          const lead = 0.25;
          yield* this.walkTo(b.x + b.vx * lead, b.z + b.vz * lead, { gait: e.calm ? "walk" : "chase_ball", stop: L * 0.3, maxT: 0.3, keep: true, until: () => {
            const paw = this.ahead(L * 0.3);
            if (!e.calm && nudges < 2 && b.onSurface && this.rate > 0.5 && b.speed < L * 1.6 && Math.hypot(b.x - paw.x, b.z - paw.z) < b.r + L * 0.09) {
              const a = this.th + rand(-0.7, 0.7), f = rand(3, 4.4) * L;
              b.kick(Math.cos(a) * f, Math.sin(a) * f);
              nudges++; bats++;
            }
            return b.speed < L * 0.35;
          } });
          if (Math.hypot(b.x - this.x, b.z - this.z) < L * 0.35) break;
          yield;
        }
        this.halt();
        continue;
      }
      if (b.speed > L * 0.05) { yield* this.wait(0.1, this.act === "move" ? "idle" : this.act); continue; }
      const dx = b.x - this.x, dz = b.z - this.z, d = Math.hypot(dx, dz);
      const ux = dx / Math.max(1e-3, d), uz = dz / Math.max(1e-3, d);
      if (!first && !e.calm && d > L * 0.9 && Math.random() < 0.65) {
        // a run-up: straight at it and through, a forepaw sending it flying on the way past
        let hit = false;
        yield* this.walkTo(b.x + ux * L * 0.5, b.z + uz * L * 0.5, { gait: d > L * 1.8 ? "chase_ball" : "trot", stop: L * 0.1, maxT: 5, keep: true, until: () => {
          const paw = this.ahead(L * 0.3);
          if (b.onSurface && Math.hypot(b.x - paw.x, b.z - paw.z) < b.r + L * 0.09) {
            const a = this.th + rand(-0.5, 0.5), f = rand(3.2, 4.8) * L;
            b.kick(Math.cos(a) * f, Math.sin(a) * f, Math.random() < 0.25 ? L * 1.4 : 0);
            bats++; hit = true;
          }
          return hit || b.speed > L * 0.3;
        } });
        continue;
      }
      if (first && !e.calm) {
        // stalk like prey: line up at a distance, creep in low, wiggle, pounce
        first = false;
        const Ds = L * 1.15;
        if (d > Ds + L * 0.2 || d < Ds - L * 0.5) {
          if (!(yield* this.walkTo(b.x - ux * (Ds + L * 0.6), b.z - uz * (Ds + L * 0.6), { stop: L * 0.08 }))) break;
          if (!(yield* this.walkTo(b.x - ux * Ds, b.z - uz * Ds, { stop: L * 0.04 }))) break;
        }
        yield* this.face(this.headingTo(b.x, b.z));
        yield* this.wait(rand(0.4, 0.8), "crouch");
        // creep in at the stalk clip's own speed
        const pr = L * 0.3; // the front paws land this far ahead of the hips at the end of the pounce
        const Dp = L * rand(0.75, 0.95);
        if (!(yield* this.walkTo(b.x - ux * Dp, b.z - uz * Dp, { gait: "stalk", stop: L * 0.03, until: () => b.speed > L * 0.2 }))) continue;
        this.setAct("crouch");
        for (let t = 0, wt = rand(0.5, 1); t < wt; t += this.dt) { this.wiggle = Math.min(1, t * 3); yield; }
        this.wiggle = 0;
        yield* this.pounce(b.x - ux * pr, b.z - uz * pr, () => {
          const paw = this.ahead(pr);
          if (Math.hypot(b.x - paw.x, b.z - paw.z) < b.r + L * 0.12 && b.onSurface) {
            const sp = rand(2.8, 4) * L;
            b.kick(Math.cos(this.th) * sp + rand(-0.3, 0.3) * L, Math.sin(this.th) * sp + rand(-0.3, 0.3) * L);
            this.emote("✦");
            const c = b.pts(w).c;
            e.fx.sparkle(c.x, c.y, 3);
            bats++;
          }
        });
        continue;
      }
      // bat it: stand so the ball sits where the paw comes down, facing it
      const sx = b.x - ux * reach, sz = b.z - uz * reach;
      if (Math.hypot(sx - this.x, sz - this.z) > L * 0.05 || Math.abs(wrap(Math.atan2(uz, ux) - this.th)) > 0.12) {
        if (Math.hypot(sx - this.x, sz - this.z) > L * 0.3) {
          // come in along the line through the ball so we arrive square to it
          if (!(yield* this.walkTo(sx - ux * L * 0.5, sz - uz * L * 0.5, { stop: L * 0.06, until: () => b.speed > L * 0.3 }))) continue;
        }
        if (!(yield* this.walkTo(sx, sz, { gait: "walk", stop: L * 0.025, until: () => b.speed > L * 0.3 }))) continue;
        yield* this.face(this.headingTo(b.x, b.z));
        continue; // re-check everything before swinging
      }
      const hits = e.clips.ev("bat_ball", "hit");
      this.setAct("bat");
      yield;
      let next = 0;
      for (let s = 0; s < 3 && this.env.clipLeft() > 0.02; s += this.dt) {
        const ct = e.clipTime();
        if (ct.name === "bat_ball" && next < hits.length && ct.t >= hits[next]) {
          next++;
          const paw = this.ahead(reach);
          if (Math.hypot(b.x - paw.x, b.z - paw.z) < b.r * 0.6 + L * 0.06 && b.onSurface) {
            // first tap nudges it sideways, the second sends it off
            const side = Math.random() < 0.5 ? -1 : 1;
            const f = next === 1 ? rand(0.8, 1.3) : rand(3.4, 5);
            const a = this.th + side * (next === 1 ? rand(0.6, 1.1) : rand(0, 0.35));
            b.kick(Math.cos(a) * f * L * (e.calm ? 0.5 : 1), Math.sin(a) * f * L * (e.calm ? 0.5 : 1), next === 2 && Math.random() < 0.3 && !e.calm ? L * 1.6 : 0);
            bats++;
          }
        }
        this.lookAt = b.pts(w).c;
        yield;
      }
      yield* this.wait(rand(0.15, 0.3), "idle");
      void ballPt;
    }
    this.lookAt = null;
    if (bats >= 2) this.emote("✦");
    return yield* this.wait(rand(0.5, 1), "idle");
  }

  /** pounce: crouch in place, then the leap carries the root to (x, z) between the clip's leap
   *  and land events; `onLand` runs at the land event */
  private *pounce(x: number, z: number, onLand: () => void): Gen {
    const e = this.env;
    const leap = e.clips.ev("pounce", "leap")[0] ?? 0.95, land = e.clips.ev("pounce", "land")[0] ?? 1.26;
    const x0 = this.x, z0 = this.z;
    this.setAct("pounce");
    yield;
    let landed = false;
    for (let s = 0; s < 3 && e.clipLeft() > 0.02; s += this.dt) {
      const ct = e.clipTime();
      if (ct.name === "pounce") {
        const u = clamp((ct.t - leap) / (land - leap), 0, 1);
        this.x = x0 + (x - x0) * u;
        this.z = z0 + (z - z0) * u;
        if (!landed && ct.t >= land) { landed = true; onLand(); }
      }
      yield;
    }
    if (!landed) { this.x = x; this.z = z; onLand(); }
    return true;
  }

  /** a cursor parked near the cat, in the open: stalk it and pounce */
  private *cursorPlay(): Gen {
    const e = this.env, L = e.L, P = e.pointer, w = e.world;
    this.cool.cursor = rand(12, 22);
    const target = () => {
      // the point of the cat's surface under the cursor
      const z = w.deskZ(P.y);
      return w.surfAt(P.x, z) === this.s ? { x: P.x, z } : null;
    };
    this.lookAt = { x: P.x, y: P.y };
    const t0 = target();
    if (!t0) return yield* this.wait(rand(2, 4), "look");
    yield* this.face(this.headingTo(t0.x, t0.z));
    yield* this.wait(rand(0.5, 1), "crouch");
    const moved = () => e.time - P.lastMove < 0.15;
    for (let t = 0, wt = rand(0.6, 1.2); t < wt; t += this.dt) {
      if (moved()) { this.wiggle = 0; this.emote("?"); return yield* this.wait(1.5, "look"); }
      this.wiggle = Math.min(1, t * 3);
      this.lookAt = { x: P.x, y: P.y };
      this.setAct("crouch");
      yield;
    }
    this.wiggle = 0;
    const t1 = target();
    if (!t1) return false;
    const d = Math.hypot(t1.x - this.x, t1.z - this.z);
    const pr = L * 0.3;
    if (d > L * 1.5) {
      yield* this.walkTo(t1.x - Math.cos(this.th) * L * 0.9, t1.z - Math.sin(this.th) * L * 0.9, { gait: "stalk", stop: L * 0.05, until: moved, maxT: 4 });
    }
    const t2 = target() ?? t1;
    const a = this.headingTo(t2.x, t2.z);
    yield* this.face(a);
    yield* this.pounce(t2.x - Math.cos(a) * pr, t2.z - Math.sin(a) * pr, () => {});
    if (e.time - P.lastMove > 0.5) this.emote(Math.random() < 0.5 ? "✦" : "?");
    else this.emote("#");
    yield* this.wait(0.8, "sit");
    return yield* this.wait(rand(2, 4), "look");
  }

  /* ── treats ── */
  private wantTreats = false;
  /** the jar is on its way in (the engine says so) */
  offer() {
    if (this.activity === "treats") return;
    this.wantTreats = true;
  }
  /** a free place to sit next to a point of a surface: nearest to where the cat is */
  private beside(s: Surf, x: number, z: number): { x: number; z: number } | null {
    const e = this.env, L = e.L, w = e.world;
    let best: { x: number; z: number; c: number } | null = null;
    for (const r of [0.6, 0.8, 1.05, 1.4])
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * Math.PI * 2;
        const cx = x + Math.cos(a) * r * L, cz = z + Math.sin(a) * r * L;
        if (cx < s.x0 || cx > s.x1 || w.surfAt(cx, cz) !== s) continue;
        const p = w.project(s, cx, cz);
        if (!this.visible(p)) continue;
        const box = w.catBox(p, L);
        if (box.x0 < L * 0.3 || box.x1 > e.W - L * 0.3 || w.textCover(box) > 0.03 || w.contentCover(box) > 0.1) continue;
        const c = Math.hypot(cx - this.x, cz - this.z) + r * L * 0.5;
        if (!best || c < best.c) best = { x: cx, z: cz, c };
      }
    return best;
  }
  /** stand `reach` short of a point of the cat's surface, squarely facing it */
  private *lineUp(tx: number, tz: number, reach: number, until?: () => boolean): Gen {
    const L = this.env.L;
    for (let tries = 0; tries < 4; tries++) {
      const dx = tx - this.x, dz = tz - this.z, d = Math.hypot(dx, dz) || 1e-3;
      const ux = dx / d, uz = dz / d;
      const sx = tx - ux * reach, sz = tz - uz * reach;
      const off = Math.hypot(sx - this.x, sz - this.z);
      if (off <= L * 0.04 && Math.abs(wrap(Math.atan2(uz, ux) - this.th)) <= 0.1) return true;
      if (off > L * 0.3 || d < reach) {
        // come in along the line through it so we arrive square
        if (!(yield* this.walkTo(sx - ux * L * 0.45, sz - uz * L * 0.45, { stop: L * 0.06, until }))) return false;
        tx = clamp(tx, -1e9, 1e9);
      }
      if (!(yield* this.walkTo(tx - ((tx - this.x) / (Math.hypot(tx - this.x, tz - this.z) || 1)) * reach, tz - ((tz - this.z) / (Math.hypot(tx - this.x, tz - this.z) || 1)) * reach, { gait: "walk", stop: L * 0.02, until }))) return false;
      yield* this.face(this.headingTo(tx, tz));
    }
    return true;
  }
  private *treats(): Gen {
    const e = this.env, L = e.L, w = e.world, P = e.pointer, jar = this.jar!, tr = this.treat!;
    const jp = () => { const p = jar.foot(w); return { x: p.x, y: p.y - jar.h * 0.6 * p.k }; };
    const around = () => jar.state === "in" || jar.state === "idle";
    this.cool.yarn = Math.max(this.cool.yarn ?? 0, 20);
    this.lookAt = jp();
    if (this.act === "sleep" || this.act === "loaf") yield* this.play("wake");
    this.emote("?");
    // watch it slide in
    yield* this.wait(0.9, this.act === "sit" || this.act === "sitwrap" || this.act === "look" ? "look" : "idle", () => { this.lookAt = jp(); return false; });
    while (jar.state === "in") { this.lookAt = jp(); yield; }
    if (!around() && tr.state === "none") { this.lookAt = null; return false; }
    // over to it, and sit beside it
    const sp = this.beside(jar.s!, jar.x, jar.z);
    if (sp && Math.hypot(sp.x - this.x, sp.z - this.z) > L * 0.2) {
      this.lookAt = null;
      yield* this.goTo(jar.s!, sp.x, sp.z, { until: () => tr.state !== "none" || !around() });
    }
    if (this.s === jar.s && tr.state === "none") yield* this.face(this.headingTo(jar.x, jar.z));
    let meows = 0, nextMeow = e.time + rand(2.5, 5);
    while (jar.state !== "away" || tr.state !== "none") {
      if (tr.state === "held") { yield* this.chaseTreat(); continue; }
      if (tr.state === "rest") { yield* this.eatFloor(); continue; }
      if (tr.state === "fall" || tr.state === "mouth") { this.lookAt = { x: tr.x, y: tr.y }; this.setAct(this.act === "beg" ? "idle" : this.act); yield; continue; }
      // waiting: sitting, looking from the jar to the hand and back
      this.setAct("sit");
      this.rate = 0;
      const toHand = P.inside && jar.state === "idle" && Math.floor(e.time / 1.7) % 2 === 1;
      this.lookAt = toHand ? { x: P.x, y: P.y } : jp();
      if (jar.state === "idle" && e.time > nextMeow && meows < 2 && e.clipLeft() < 0.05) {
        const m = e.muzzle();
        e.fx.say(m.x, m.y - L * 0.3, meows ? "mew?" : "mew");
        meows++;
        nextMeow = e.time + rand(6, 10);
      }
      yield;
    }
    this.lookAt = null;
    yield* this.wait(rand(1, 2), "sit");
    return yield* this.purr(rand(3, 5), "groom");
  }
  /** a treat in the hand: follow it, up on the haunches when it's overhead, take it when it's close */
  private *chaseTreat(): Gen {
    const e = this.env, L = e.L, w = e.world, tr = this.treat!;
    let still = 0;
    if (this.act !== "idle" && this.act !== "move" && this.act !== "beg") yield* this.wait(0, "idle");
    while (tr.state === "held") {
      this.lookAt = { x: tr.x, y: tr.y };
      // the desk under the treat
      const gx = clamp(tr.x, w.desk!.x0, w.desk!.x1), gz = w.deskZ(tr.y + TREAT_H * L * w.cosE);
      const dx = gx - this.x, dz = gz - this.z, d = Math.hypot(dx, dz);
      const reach = L * 0.1;
      const begging = this.act === "beg";
      if (d > reach + L * (begging ? 0.42 : 0.16)) {
        if (begging) { yield* this.wait(0, "idle"); continue; }
        still = 0;
        const g0x = tr.x, g0y = tr.y;
        yield* this.walkTo(gx - (dx / d) * reach, gz - (dz / d) * reach, { stop: L * 0.05, maxT: 2.5, until: () => tr.state !== "held" || Math.hypot(tr.x - g0x, tr.y - g0y) > L * 0.4 });
        continue;
      }
      const want = d > L * 0.04 ? Math.atan2(dz, dx) : this.th;
      if (!begging && Math.abs(wrap(want - this.th)) > 0.6) { yield* this.face(want); continue; }
      this.rate = 0;
      this.setAct("beg");
      const m = e.muzzle();
      if (Math.hypot(tr.x - m.x, tr.y - m.y) < L * 0.2 && e.clipLeft() < 0.05) still += this.dt;
      else still = Math.max(0, still - this.dt * 0.5);
      if (still > 0.5) {
        tr.toMouth();
        yield* this.wait(0.3, this.act);
        yield* this.play("chew");
        return yield* this.happy();
      }
      yield;
    }
    return true;
  }
  /** a treat on the floor: over to it, head down, eat it at the clip's bite */
  private *eatFloor(): Gen {
    const e = this.env, L = e.L, tr = this.treat!;
    this.lookAt = { x: tr.x, y: tr.y };
    if (this.act !== "idle" && this.act !== "move") yield* this.wait(0, "idle");
    const gone = () => tr.state !== "rest";
    if (gone()) return false;
    const mouth = e.clips.metres(0.203) * L;
    if (!(yield* this.lineUp(tr.sx, tr.sz, mouth, gone))) return false;
    this.lookAt = null;
    const bite = e.clips.ev("eat", "bite")[0] ?? 0.7;
    this.setAct("eat");
    yield;
    for (let s = 0; s < 4 && e.clipLeft() > 0.02; s += this.dt) {
      const ct = e.clipTime();
      if (ct.name === "eat" && ct.t >= bite && tr.state === "rest") { tr.state = "none"; e.fx.dust(tr.x, tr.y, 2); }
      yield;
    }
    if (tr.state === "rest") tr.state = "none";
    return yield* this.happy();
  }
  private *happy(): Gen {
    const e = this.env, L = e.L, P = e.pointer;
    this.emote(Math.random() < 0.5 ? "♪" : "✦");
    const p = this.pt();
    if (P.inside && !e.calm && Math.random() < 0.5 && Math.hypot(P.x - p.x, P.y - p.y) < L * 2.2 && this.treat?.state === "none") {
      yield* this.face(this.towards(P.x, P.y));
      return yield* this.bump();
    }
    return yield* this.purr(rand(1.2, 2), "idle", () => this.treat?.state !== "none");
  }

  /** the reader went somewhere else: travel after them, through the world */
  private *follow(): Gen {
    const e = this.env, L = e.L, w = e.world;
    this.lookAt = null;
    // asleep or sitting: get up first
    if (this.act !== "idle" && this.act !== "move" && this.act !== "land") yield* this.wait(0.2, "idle");
    for (let tries = 0; tries < 4; tries++) {
      const p = this.pt();
      const mid = e.scrollY + e.H * 0.5;
      const sp = this.spot({ near: null, purpose: "follow", doc: { x: p.x, y: mid + (p.y < mid ? -e.H * 0.15 : e.H * 0.25) } });
      if (!sp) { yield* this.wait(0.5, "idle"); continue; }
      const far = Math.abs(p.y - mid) > e.H * 2.2;
      if (!this.visible(p) && (p.y < e.scrollY - L * 0.1 || p.y > e.scrollY + e.H + L * 0.75 || far)) {
        // out of sight: come running in from just outside the view, on the side it was left behind
        const above = p.y < mid;
        this.x = clamp(this.x + (sp.x - this.x) * 0.5, w.desk!.x0 + L * 0.4, w.desk!.x1 - L * 0.4);
        this.z = w.deskZ(above ? e.scrollY - L * 0.2 : e.scrollY + e.H + L * 0.6);
        this.s = w.surfAt(this.x, this.z);
        this.th = above ? Math.PI / 2 : -Math.PI / 2;
      }
      if (yield* this.walkTo(sp.x, sp.z, { urgent: true, gait: e.calm ? "walk" : Math.hypot(sp.x - this.x, sp.z - this.z) > L * 0.9 ? "run" : "trot" })) break;
    }
    this.outFor = 0;
    return yield* this.wait(rand(0.3, 0.8), "idle");
  }

  private *summoned(dx: number, dy: number): Gen {
    const e = this.env;
    const sp = this.spot({ near: null, purpose: "rest", doc: { x: dx, y: dy } });
    this.emote("!");
    if (sp) yield* this.goTo(sp.s, sp.x, sp.z, { urgent: true });
    yield* this.face(Math.PI / 2 + (Math.random() < 0.5 ? -0.5 : 0.5)); // turned to the viewer
    yield* this.wait(0.8, "sit");
    const m = e.muzzle();
    e.fx.say(m.x, m.y - e.L * 0.35, "meow");
    yield* this.wait(1.6, "look");
    return yield* this.purr(rand(3, 5), "sitwrap");
  }

  private *startle(): Gen {
    const e = this.env;
    this.emote("!");
    if (this.act === "sleep" || this.act === "loaf") { yield* this.play("wake"); return yield* this.wait(1.2, "look"); }
    yield* this.jumpTo(this.s!, this.x, this.z, 1.6);
    void e;
    return yield* this.wait(1.2, "look");
  }
  private *bump(): Gen {
    const m = this.env.muzzle();
    this.env.fx.say(m.x, m.y - this.env.L * 0.3, "mrrp");
    this.emote("♪");
    return yield* this.play("bump");
  }
}

function overlap(a: Rect, b: Rect) {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0), h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? (w * h) / ((a.x1 - a.x0) * (a.y1 - a.y0)) : 0;
}
