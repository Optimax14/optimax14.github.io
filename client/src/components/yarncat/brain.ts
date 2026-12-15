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
  /** a machine that is struggling (lib/perf level 1): more sitting and sleeping, fewer long runs */
  lazy?: boolean;
  /** the page has slowed down (no input for a while, or a struggling machine): sleep rather than move choppily */
  drowsy?: boolean;
  time: number;
  /** seconds the skeleton still needs to finish its current one-shot clips */
  clipLeft: () => number;
  /** the clip playing and how far into it */
  clipTime: () => { name: string; t: number };
  /** how much of the cat, as last drawn, lies over the words (0..1) */
  faded: () => number;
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
  /** a copy for looking ahead (same physics, no effects), and the words near the view it minds */
  private ghost: Ball | null = null;
  private sim = false;
  private near: Rect[] | null = null;
  private axis = new THREE.Vector3();
  private dq = new THREE.Quaternion();

  /** in the reader's hand, and when they last pushed or threw it */
  held = false;
  userT = -99;
  /** in the cat's mouth or paws: it goes where the cat puts it */
  carried = false;
  /** not on the desk yet (it is tossed in once the page has settled) */
  away = false;
  /** carried by the pointer: its centre under a document point, a little above the desk */
  hold(w: World, px: number, py: number, L: number) {
    const x0 = this.x, z0 = this.z, d = w.desk!;
    this.s = d;
    this.h = L * 0.16;
    this.x = clamp(px, d.x0 - L, d.x1 + L);
    this.z = (py + (this.h + this.r) * w.cosE) / w.sinE;
    this.vx = this.vz = this.vh = 0;
    this.aloft = true;
    // it turns in the hand as it is carried along
    const dx = this.x - x0, dz = this.z - z0, m = Math.hypot(dx, dz);
    if (m > 0.01 && m < L) { this.axis.set(dz, 0, -dx).normalize(); this.dq.setFromAxisAngle(this.axis, (m / this.r) * 0.6); this.q.premultiply(this.dq); }
  }
  get speed() { return Math.hypot(this.vx, this.vz); }
  /** resting on what is under it (the desk or a slab's top), not in the air */
  get onSurface() { return !this.aloft; }
  private aloft = false;

  /** document point under the ball's centre, its centre, and scale */
  pts(w: World): { foot: Pt; c: Pt } {
    const top = w.slabAt(this.x, this.z)?.h ?? 0;
    const foot = w.project(w.desk!, this.x, this.z, Math.max(top, this.h));
    return { foot, c: { x: foot.x, y: foot.y - this.r * w.cosE, k: 1 } };
  }

  place(w: World, s: Surf, x: number, z: number) {
    this.s = s; this.x = x; this.z = z; this.vx = this.vz = this.vh = 0;
    this.h = w.slabAt(x, z)?.h ?? 0;
    this.aloft = false;
  }

  kick(vx: number, vz: number, vh = 0) {
    this.vx = vx;
    this.vz = vz;
    if (vh > 0) { this.vh = vh; this.aloft = true; }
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
      const c = w.textCover(w.catBox({ x: cx, y: yl, k: 1 }, L * 1.2)) + w.blockCover(w.catBox({ x: cx, y: yl, k: 1 }, L * 1.2), null) * 3;
      if (c < bc) { bc = c; x = cx; }
    }
    this.s = w.desk;
    this.x = clamp(x, w.desk!.x0, w.desk!.x1);
    this.z = w.deskZ(y) + L * 0.9;
    this.h = L * 0.9 * w.sinE / w.cosE; // high above the desk, so it appears at the top of the view
    this.vh = 0;
    this.vx = rand(-0.6, 0.6) * L;
    this.vz = rand(0.2, 0.8) * L;
    this.aloft = true;
    this.lost = 0;
    this.away = false;
  }

  /** where each of some kicks would take it: seconds it rolls, where it stops, whether it leaves the view */
  predict(env: Env, kicks: { vx: number; vz: number }[], vh = 0): { t: number; x: number; z: number; out: boolean }[] {
    const w = env.world, g = this.ghost ?? (this.ghost = new Ball());
    const y0 = env.scrollY - env.H * 0.4, y1 = env.scrollY + env.H * 1.4;
    g.sim = true;
    g.near = w.text.filter(t => t.y1 > y0 && t.y0 < y1);
    g.r = this.r;
    const top = env.scrollY + w.headerBottom + env.L * 0.5, bot = env.scrollY + env.H - this.r * 1.5, dt = 1 / 30;
    // (near an edge already, it is rolling further out that counts as leaving)
    const yNow = this.pts(w).foot.y, lo = Math.min(top, yNow - 2), hi = Math.max(bot, yNow + 2);
    return kicks.map(k => {
      g.s = this.s; g.x = this.x; g.z = this.z; g.h = this.h; g.vh = 0; g.aloft = this.aloft; g.kick(k.vx, k.vz, vh);
      let t = 0, out = false;
      for (; t < 7; t += dt) {
        g.step(dt, env);
        const y = g.pts(w).foot.y;
        if (y < lo || y > hi) { out = true; break; }
        if (g.speed < env.L * 0.08 && g.onSurface) break;
      }
      if (w.slabAt(g.x, g.z)) out = true; // (tossed onto a picture: no)
      return { t, x: g.x, z: g.z, out };
    });
  }
  private cover(w: World, r: Rect) {
    if (!this.near) return w.textCover(r);
    let a = 0;
    for (const t of this.near) {
      const ww = Math.min(r.x1, t.x1) - Math.max(r.x0, t.x0), h = Math.min(r.y1, t.y1) - Math.max(r.y0, t.y0);
      if (ww > 0 && h > 0) a += ww * h;
    }
    return a / Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0));
  }

  step(dt: number, env: Env) {
    const w = env.world, L = env.L;
    this.rolling = false;
    if (this.held || this.carried || this.away) { this.lost = 0; return; }
    // come down behind a card or a picture: it rolls out by the nearest side
    const under = !this.aloft && !this.sim ? w.slabAt(this.x, this.z) : null;
    if (under && this.speed < L * 1.2) {
      const m = Math.min(this.x - under.x0, under.x1 - this.x, this.z - under.z0, under.z1 - this.z), v = L * 1.6;
      if (m === this.x - under.x0) { this.vx = -v; this.vz = 0; } else if (m === under.x1 - this.x) { this.vx = v; this.vz = 0; }
      else if (m === this.z - under.z0) { this.vz = -v; this.vx = 0; } else { this.vz = v; this.vx = 0; }
    }
    const x0 = this.x, z0 = this.z;
    const was = this.s ? this.pts(w).foot : null;
    this.stepDesk(dt, env, w, L);
    // paragraphs are soft walls: the game never rolls to where the cat would stand over the words
    // (rolling: tossed through the air it passes over them)
    if (was && this.s && this.speed > 0 && !this.aloft && !under) {
      const r = this.r, cov = (p: Pt) => this.cover(w, { x0: p.x - r * 1.4, y0: p.y - r * 2.2, x1: p.x + r * 1.4, y1: p.y + r * 0.4 });
      const now = this.pts(w).foot, c1 = cov(now);
      if (c1 > 0.06 && c1 > cov(was) + 1e-4) {
        const bx = cov(w.project(this.s, this.x, z0, 0)) > 0.06, bz = cov(w.project(this.s, x0, this.z, 0)) > 0.06;
        if (bx || !bz) this.vx *= -0.55;
        if (bz || !bx) this.vz *= -0.55;
        this.x = x0; this.z = z0;
      }
    }
    if (this.sim) return;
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
    if (s1 && !this.aloft && !w.slabAt(this.x, this.z)) {
      // ran into the side of a card or a picture: bounce off the face it crossed
      if (this.x < s1.x0 || this.x > s1.x1) this.vx *= -0.5;
      else this.vz *= -0.5;
    } else {
      this.x = clamp(nx, d.x0, d.x1);
      this.z = clamp(nz, d.z0, d.z1);
    }
    const support = w.slabAt(this.x, this.z)?.h ?? 0;
    this.aloft = this.h > support + 0.5 || this.vh > 0;
    if (this.aloft) {
      // in the air
      this.vh -= G * L * dt;
      this.h += this.vh * dt;
      if (this.h <= support) {
        this.h = support;
        if (this.vh < -L * 0.9) { this.vh = -this.vh * 0.42; if (!this.sim) env.fx.dust(this.pts(w).foot.x, this.pts(w).foot.y, 2); }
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

/** acts in which it stays where it is */
const STILL = new Set<Act>(["idle", "sit", "look", "sitwrap", "lookup", "groom", "scratch", "yawn", "stretch"]);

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
    // (smoothed over time, not per call: the same hand feels the same at 60 and at 165 frames a second)
    const kv = 1 - Math.exp(-dt / 0.0387);
    d.vx += (vx - d.vx) * kv;
    d.vy += (vy - d.vy) * kv;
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
      this.phiV += ((this.phi - phi0) / Math.max(dt, 1e-3) - this.phiV) * (1 - Math.exp(-dt / 0.024));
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

  /** quite out of the reader's sight (not so much as an ear showing) */
  private gone(p: Pt) {
    const e = this.env;
    return p.y < e.scrollY - e.L * 0.1 || p.y > e.scrollY + e.H + e.L * 0.75;
  }
  /** further out than where it would come running in from */
  private behind(p: Pt) {
    const e = this.env;
    return p.y < e.scrollY - e.L * 0.22 || p.y > e.scrollY + e.H + e.L * 0.75;
  }
  /** would its body lie over the words, standing here at this heading? */
  private covered(th = this.th) {
    const e = this.env;
    const b = e.world.bodyBox(this.pt(), e.L, th);
    return e.world.textCover(b) > 0.03 || e.world.blockCover(b, null) > 0;
  }
  /** standing still over the words, by its outline or as it was last drawn */
  /** is any of it behind a card, a picture or a video? */
  private behindMedia() { const e = this.env; return e.world.blockCover(e.world.bodyBox(this.pt(), e.L, this.th), null) > 0; }
  private onWords() { return this.covered() || this.env.faded() > 0.1; }
  /** the heading to settle at a place: three-quarters on (square to the camera a cat is a blob) if
   *  that keeps it off the words, else as end-on as it takes. Null: no way to stand clear here */
  private restHeading(p: Pt, pref = this.th, pad = 0.03): number | null {
    const w = this.env.world, L = this.env.L, a = rand(0.3, 0.6), right = Math.cos(pref) >= 0, m = pad * L;
    const c = right ? [a, Math.PI - a, 0.95, Math.PI - 0.95, Math.PI / 2] : [Math.PI - a, a, Math.PI - 0.95, 0.95, Math.PI / 2];
    if (Math.abs(Math.sin(pref)) <= 0.75) c.unshift(pref);
    for (const th of c) {
      const b = w.bodyBox(p, L, th);
      b.x0 -= m; b.x1 += m; b.y0 -= m; b.y1 += m * 0.5;
      if (w.textCover(b) <= 0.005 && w.blockCover(b, null) === 0) return th;
    }
    return null;
  }
  /** turn to the heading a place was picked for (or the best one for where it stands) */
  private *settle(th?: number): Gen {
    const t = th ?? this.restHeading(this.pt());
    if (t !== null && t !== undefined && Math.abs(wrap(t - this.th)) > 0.08) yield* this.face(t);
    return true;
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

  /** the first appearance of a visit: in from beyond the edge of the screen, still half asleep */
  enter(variant = 0) {
    this.activity = "enter";
    this.forced = false;
    this.ball.away = true; // (the yarn comes in after the page has settled)
    this.job = this.entrance(variant || 1 + ((Math.random() * 3) | 0));
  }
  private enterAt = 0;
  private playCool = 0;
  /** where the cat has the yarn just now (a document point for its centre), while it carries it */
  private grip: (() => { x: number; y: number }) | null = null;
  private letGo(vx = 0, vz = 0) {
    const b = this.ball;
    this.grip = null;
    if (!b.carried) return;
    b.carried = false;
    if (!b.held) b.kick(vx, vz);
  }
  /** walk up to the yarn where it lies, nose to it. False if it got away or cannot be reached in the open */
  private *noseTo(gap: number): Gen {
    const e = this.env, L = e.L, w = e.world, b = this.ball;
    const moved = () => b.speed > L * 0.3 || !b.onSurface || b.held;
    if (moved() || !this.ballSeen()) return false;
    const d = Math.hypot(b.x - this.x, b.z - this.z) || 1e-3, ux = (b.x - this.x) / d, uz = (b.z - this.z) / d;
    const sx = b.x - ux * gap, sz = b.z - uz * gap;
    const bb = w.bodyBox(w.project(w.desk!, sx, sz), L, Math.atan2(uz, ux));
    if (w.textCover(bb) > 0.03 || w.blockCover(bb, null) > 0) return false;
    this.lookAt = b.pts(w).c;
    if (d > gap + L * 0.08 && !(yield* this.walkTo(sx, sz, { gait: d > L * 1.6 && !e.calm ? "trot" : undefined, stop: L * 0.05, maxT: 5, until: moved }))) return false;
    yield* this.face(this.headingTo(b.x, b.z));
    return !moved() && Math.hypot(b.x - this.x, b.z - this.z) < gap + L * 0.2;
  }
  /** pick the yarn up in its mouth, trot off with it and put it down somewhere else: by the
   *  reader's pointer, with a look up at them, when they are about ("want to play?") */
  private *carry(toUser: boolean): Gen {
    const e = this.env, L = e.L, w = e.world, b = this.ball, P = e.pointer;
    this.cool.carry = rand(35, 60);
    if (!(yield* this.noseTo(L * 0.52))) return false;
    yield* this.wait(0.3, "idle"); // (head down to it)
    if (b.speed > L * 0.3 || b.held) return false;
    // up it comes, from where it lay to the mouth, and then it goes where the mouth goes
    const c0 = b.pts(w).c, t0 = e.time;
    b.carried = true;
    this.grip = () => { const m = e.muzzle(), u = clamp((e.time - t0) / 0.18, 0, 1); return { x: c0.x + (m.x - c0.x) * u, y: c0.y + (m.y + b.r * 0.5 - c0.y) * u }; };
    this.lookAt = null;
    yield* this.wait(0.2, "idle");
    const sp = this.spot({ near: null, purpose: "wander", doc: toUser ? { x: P.x, y: P.y } : { x: rand(0.15, 0.85) * e.W, y: e.scrollY + rand(0.3, 0.9) * e.H }, min: L * 1.2, maxD: toUser ? L * 2.6 : undefined });
    if (sp) yield* this.goTo(sp.s, sp.x, sp.z, { gait: e.calm ? "walk" : "trot", until: () => !b.carried });
    if (!b.carried) { this.grip = null; return false; }
    if (this.covered()) yield* this.sidestep();
    // (put down to one side, where it can be seen, not away behind its own head)
    if (Math.abs(Math.sin(this.th)) > 0.6) { const t = this.restHeading(this.pt(), Math.cos(this.th) >= 0 ? 0 : Math.PI); if (t !== null && Math.abs(Math.sin(t)) < 0.6) yield* this.face(t); }
    if (!b.carried) { this.grip = null; return false; }
    // put down: a little toss ahead of the paws
    const v = L * 0.7;
    this.letGo(Math.cos(this.th) * v, Math.sin(this.th) * v);
    if (!toUser) return yield* this.wait(0.5, "idle");
    this.lookAt = { x: P.x, y: P.y };
    this.emote("?");
    const t1 = e.time;
    yield* this.wait(1, "sit");
    yield* this.wait(3, "lookup", () => b.held || e.time - b.userT < 0.5 || e.time - t1 > 4);
    this.lookAt = null;
    return true;
  }
  /** on its back with the yarn held to its belly, raking it with the hind feet; then it is kicked away */
  private *bunny(): Gen {
    const e = this.env, L = e.L, b = this.ball;
    this.cool.bunny = rand(40, 70);
    if (e.calm || !(yield* this.noseTo(L * 0.5))) return false;
    this.lookAt = null;
    const c0 = b.pts(e.world).c, t0 = e.time;
    b.carried = true;
    this.grip = () => {
      const p = this.pt(), t = e.time - t0, u = clamp(t / 0.3, 0, 1), s = Math.cos(this.th) >= 0 ? 1 : -1;
      const gx = p.x + s * L * 0.08 + Math.sin(t * 17) * L * 0.035 * u, gy = p.y - L * 0.2 + Math.cos(t * 17) * L * 0.025 * u;
      return { x: c0.x + (gx - c0.x) * u, y: c0.y + (gy - c0.y) * u };
    };
    this.setAct("rollback");
    yield;
    for (let s = 0; s < 2.8 && b.carried && e.clipLeft() > 0.35; s += this.dt) yield;
    if (!b.carried) { this.grip = null; return false; }
    // a last rake of the hind feet sends it off, the way there is most room for it to roll
    const k = this.aim(this.th, Math.PI, 8);
    const a = k.ok ? k.a : this.th, v = k.ok ? k.v : L * 2;
    this.letGo(Math.cos(a) * v, Math.sin(a) * v);
    this.emote("✦");
    yield* this.wait(0.2, "rollback");
    return true;
  }
  /** the reader has the yarn in hand: watch it, and get ready to spring when it is dangled close */
  private *watchHeld(): Gen {
    const e = this.env, L = e.L, w = e.world, b = this.ball;
    this.halt();
    for (let t = 0; b.held && t < 20; t += this.dt) {
      this.lookAt = b.pts(w).c;
      const want = this.headingTo(b.x, b.z), d = Math.hypot(b.x - this.x, b.z - this.z);
      if (Math.abs(wrap(want - this.th)) > 1.1 && d > L * 0.5) { this.wiggle = 0; yield* this.face(want); continue; }
      const close = d < L * 2.4 && !this.covered();
      this.setAct(close ? "crouch" : "look");
      this.wiggle = close ? Math.min(1, this.wiggle + this.dt * 2) : 0;
      yield;
    }
    this.wiggle = 0;
    return true;
  }
  private *bring(): Gen {
    this.cool.bring = rand(45, 80);
    return yield* this.carry(true);
  }
  /** the reader pushed, threw or picked up the yarn: that is the best game there is */
  private *userPlay(): Gen {
    this.emote("?");
    if (this.ball.held) yield* this.watchHeld();
    this.activity = "yarn";
    return yield* this.yarn();
  }
  private *entrance(v: number): Gen {
    const e = this.env, L = e.L, w = e.world, P = e.pointer;
    this.enterAt = e.scrollY;
    // waiting out of sight until the page has settled (what is on it is only known for sure by then)
    this.s = w.desk; this.x = -L * 2; this.z = w.deskZ(e.scrollY + e.H * 0.6); this.rate = 0;
    yield* this.wait(rand(1.2, 2), "idle");
    w.invalidate();
    yield* this.wait(0.45, "idle");
    // the yarn drops in first (it was kept out of sight till the page had its pictures and its words)
    this.ball.toss(e, rand(0.25, 0.75) * e.W);
    // somewhere clear to stop a little way in from either side; the side with the nearer one wins
    let zMid = w.deskZ(e.scrollY + e.H * rand(0.5, 0.75));
    const pick = (side: number) => {
      const sp = this.spot({ near: { x: side < 0 ? L * 0.6 : e.W - L * 0.6, z: zMid }, purpose: "rest", maxD: L * 1.8, min: 0 });
      // (where it can stand side-on, so the stretch and the yawn can be seen, is worth a longer walk;
      // and all of it on the screen, tail and all)
      const sy = sp ? w.project(w.desk!, sp.x, sp.z).y - e.scrollY : 0;
      // (nor up under the header, nor on top of the yarn)
      return sp && (side < 0 ? sp.x : e.W - sp.x) > L * 0.55 && sy > w.headerBottom + L * 0.75 && sy < e.H - L * 0.15 && Math.hypot(sp.x - this.ball.x, sp.z - this.ball.z) > L * 0.8 ? { sp, d: (side < 0 ? sp.x : e.W - sp.x) + (sp.th !== null && Math.abs(Math.cos(sp.th)) > 0.75 ? 0 : L * 1.5) } : null;
    };
    let l = pick(-1), r = pick(1);
    for (let i = 0; i < 4 && !l && !r; i++) { zMid = w.deskZ(e.scrollY + e.H * rand(0.3, 0.9)); l = pick(-1); r = pick(1); }
    const any = l || r ? null : this.spot({ near: null, purpose: "rest" }); // (nowhere by the edges: wherever there is room)
    if (any) { const d = Math.min(any.x, e.W - any.x); if (any.x < e.W / 2) l = { sp: any, d }; else r = { sp: any, d }; }
    const c = l && r ? (Math.abs(l.d - r.d) < L * 0.4 ? (Math.random() < 0.5 ? l : r) : l.d < r.d ? l : r) : l ?? r;
    const side = c ? (c === l ? -1 : 1) : this.x < e.W / 2 ? -1 : 1;
    const to = c ? c.sp : { x: this.x, z: this.z, th: this.th as number | null };
    this.z = to.z; this.th = side < 0 ? 0 : Math.PI;
    this.x = side < 0 ? -L * 0.54 : e.W + L * 0.54; // (all of it out of sight, nose and all: it walks into view)
    this.rate = 0;
    const low = () => { const p = this.pt(); this.lookAt = { x: p.x - side * L, y: p.y + L * 0.25 }; return false; };
    const user = () => (P.inside ? { x: P.x, y: P.y } : { x: e.W / 2, y: e.scrollY + e.H * 0.4 });
    if (v === 3) {
      // a look round the edge first: head and shoulders, no more
      // (from out of sight: a head that appears in one frame is a head that jumped)
      yield* this.walkTo(side < 0 ? -L * 0.12 : e.W + L * 0.12, this.z, { gait: "walk", stop: L * 0.03, maxT: 1.8 });
      this.lookAt = user();
      yield* this.wait(0.45, "idle");
    }
    // briskly as far as the last few steps, so that no more than a couple of seconds of it is walking
    const near = { x: to.x + side * L * 0.14, z: to.z };
    if (Math.abs(near.x - this.x) > L * 0.3 && Math.sign(near.x - this.x) === Math.sign(to.x - this.x)) yield* this.walkTo(near.x, near.z, { gait: "trot", stop: L * 0.1, maxT: 3, keep: true, until: low });
    yield* this.walkTo(to.x, to.z, { gait: "walk", stop: L * 0.05, maxT: 3, until: low });
    this.lookAt = null;
    // (as it walked in, unless that leaves part of it hidden)
    if (this.covered()) { yield* this.settle(to.th ?? undefined); if (this.covered()) yield* this.sidestep(); }
    if (v === 1) {
      yield* this.play("stretch");
      yield* this.play("yawn");
    } else if (v === 2) {
      // (the yawn sits it down itself: asking for the sit first would start the sitting twice)
      yield* this.play("yawn");
      { const t0 = e.time; yield* this.wait(1, "groom", () => e.time - t0 > 1); }
    } else yield* this.play("yawn");
    this.lookAt = user();
    this.emote(Math.random() < 0.5 ? "?" : "…");
    yield* this.wait(v === 2 ? 0.4 : 0.25, P.inside ? "look" : "sit");
    this.lookAt = null;
    return true;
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
    this.petAmt = Math.max(0, this.petAmt - dt * 0.3);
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
    // the yarn in its mouth or its paws goes with it (and is dropped if it is called away)
    if (this.ball.carried) {
      if (this.grip && !this.ball.held && ["yarn", "bring", "carry", "bunny"].includes(this.activity)) { const g = this.grip(); this.ball.hold(env.world, g.x, g.y, env.L); }
      else this.letGo();
    }
    this.watchdog(dt);
    this.textGuard(dt);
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
    const trying = this.activity !== "pose" && (this.act === "move" || this.act === "crouch" && this.activity !== "yarn" && this.activity !== "cursor" && this.activity !== "play" || /^turn/.test(this.act) || this.act === "prep");
    if (!trying || this.air || Math.hypot(this.x - d.x, this.z - d.z) > L * 0.12 || Math.abs(wrap(this.th - d.th)) > 0.2) { d.x = this.x; d.z = this.z; d.th = this.th; d.t = 0; }
    else d.t += dt;
    if (import.meta.env.DEV) { // TMPDBG
      const g = ((this as any)._dbg ??= { x: 0, z: 0, t: 0, n: 0, h: [] as string[] });
      if (this.act !== "move" || Math.hypot(this.x - g.x, this.z - g.z) > 10) { g.x = this.x; g.z = this.z; g.t = 0; g.h = []; }
      else { g.t += dt; if (g.n++ % 6 === 0) g.h.push(`${this.x | 0},${this.z | 0},th${this.th.toFixed(2)},r${this.rate.toFixed(2)},pin${this.pinT.toFixed(2)}`); if (g.t > 2) { console.log("DBGSTUCK", this.activity, this.gait, "ball", this.ball.x | 0, this.ball.z | 0, this.ball.speed | 0, "slabHere", !!w.slabAt(this.x, this.z), g.h.slice(-14).join(" | ")); g.t = -5; g.h = []; } }
    }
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
  private offT = 0;
  private offCool = 0;
  /** it never stays put over the words: whatever left it there, it steps off to the nearest clear place */
  private textGuard(dt: number) {
    this.offCool -= dt;
    const a = this.activity;
    if (this.forced || this.air || !STILL.has(this.act) || a === "follow" || a === "summon" || a === "pose" || a === "treats" || a === "stepoff" || a === "nap" || a === "enter" || !this.onWords()) { this.offT = 0; return; }
    this.offT += dt;
    // (at play it gets a moment longer: the ball is about to be hit away anyway)
    const hidden = this.behindMedia();
    if (this.offT < (hidden ? 0.12 : a === "yarn" ? 1.2 : 0.5) || this.offCool > 0 && !hidden) return;
    if (a === "yarn") this.cool.yarn = 0;
    this.offT = 0;
    this.offCool = 6;
    this.lookAt = null; this.wiggle = 0;
    this.activity = "stepoff";
    this.job = this.stepOff();
  }
  /** the nearest place a step or two away where all of it shows, and the heading to stand at */
  private nearClear(): { x: number; z: number; th: number } | null {
    const e = this.env, L = e.L, w = e.world, d = w.desk!;
    for (const r of [0.3, 0.55, 0.85, 1.2, 1.7]) for (let k = 0; k < 8; k++) {
      const a = this.th + (k * Math.PI) / 4, x = this.x + Math.cos(a) * r * L, z = this.z + (Math.sin(a) * r * L) / w.sinE;
      if (x < d.x0 || x > d.x1 || z < d.z0 || z > d.z1) continue;
      const p = w.project(d, x, z);
      if (!this.visible(p) || p.y - e.scrollY < w.headerBottom + L * 0.45) continue;
      const th = this.restHeading(p, Math.cos(a) >= 0 ? 0 : Math.PI, 0.06);
      if (th !== null) return { x, z, th };
    }
    return null;
  }
  /** out from behind a picture or off the words by the shortest way, without dropping what it was doing */
  private *sidestep(): Gen {
    const c = this.nearClear();
    if (!c) return false;
    if (!(yield* this.walkTo(c.x, c.z, { gait: this.env.calm ? "walk" : "trot", stop: this.env.L * 0.06, maxT: 3, urgent: true }))) return false;
    yield* this.face(c.th);
    return true;
  }
  private *stepOff(): Gen {
    const L = this.env.L;
    if (yield* this.sidestep()) return yield* this.wait(rand(0.5, 1), "idle");
    const sp = this.spot({ near: { x: this.x, z: this.z }, purpose: "rest", maxD: L * 5, pad: 0.12, min: L * 0.3 });
    if (!sp) return false;
    if (!(yield* this.goTo(sp.s, sp.x, sp.z, this.env.calm ? {} : { gait: "trot" }))) return false;
    yield* this.settle(sp.th);
    return yield* this.wait(rand(0.5, 1), "idle");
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
      // (the entrance is played a little briskly, so the whole of it fits a first glance)
      actRate: this.activity === "enter" ? (this.act === "stretch" ? 2.4 : this.act === "yawn" ? 1.4 : this.act === "sit" ? 1.3 : undefined) : undefined,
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
    this.playCool -= this.dt;
    const A = this.activity;
    if ((this.ball.held || e.time - this.ball.userT < 0.4) && this.playCool <= 0 && this.safe() && !this.air && !this.forced && this.ballSeen() &&
      !["nap", "treats", "follow", "summon", "dropped", "enter", "yarn", "play", "startle", "bump", "pose", "goto"].includes(A)) {
      this.playCool = 4;
      this.lookAt = null; this.wiggle = 0;
      this.activity = "play";
      this.job = this.userPlay();
    }
    // a hand stroking it (moving over the coat, nothing pressed)
    if (this.petAmt > 0.5 && e.time - this.petT < 0.3 && this.safe() && !this.forced && !this.held() && !this.ball.carried &&
      !["pet", "follow", "summon", "dropped", "enter", "treats", "startle", "pose", "goto", "play", "yarn", "cursor", "zoom", "bunny", "carry", "bring"].includes(A)) {
      this.lookAt = null; this.wiggle = 0;
      this.activity = "pet";
      this.job = this.petted();
    }
    this.outFor = this.visible(p) ? 0 : this.outFor + this.dt;
    if (this.activity === "summon" || this.activity === "enter" && Math.abs(e.scrollY - this.enterAt) < 40) return;
    const sleepy = this.activity === "nap";
    // clean out of sight nothing needs finishing (nobody sees it cut): after them at once
    const a = this.air;
    const gone = this.gone(p) && (!a || this.gone(a.p0) && this.gone(a.p1));
    // (already on its way: only if they went on while it was settling down where they had been)
    if (this.activity === "follow" && !(gone && (this.arrived || !this.safe() && this.behind(a ? p : { x: p.x, y: this.z * e.world.sinE, k: 1 })))) return;
    if (gone ? this.outFor > (sleepy ? 1.5 : 0.1) : this.outFor > (sleepy ? 4 : this.activity === "yarn" && Math.abs(e.scrollV) < 30 ? 1.5 : 0.25) && this.safe()) {
      if (gone) this.air = null;
      this.forced = false;
      this.activity = "follow";
      this.job = this.follow();
    }
  }

  /** strokes: how far a hand has lately moved over the coat without pressing (body lengths), and when last */
  petAmt = 0;
  petT = -99;
  /** the pointer moved `d` px over the cat, no button down */
  stroke(d: number) {
    this.petAmt = Math.min(2.5, this.petAmt + d / this.env.L);
    this.petT = this.env.time;
  }
  /** being petted: it stays where it is (asleep, it sleeps on), leans its head to the hand and purrs
   *  for as long as the strokes go on; a slow blink of a pause after. Pressing still picks it up */
  private *petted(): Gen {
    const e = this.env, P = e.pointer;
    const asleep = this.act === "sleep" || this.act === "loaf";
    const act: Act = asleep ? this.act : "sit";
    const gone = () => e.time - this.petT > 1.5;
    this.halt();
    let n = 0, long = false;
    while (!gone()) {
      if (!asleep) this.lookAt = { x: P.x, y: P.y };
      if (n++ > 0 || asleep) this.emote(n % 4 === 3 ? "\u2665" : Math.random() < 0.7 ? "\u266a" : "~");
      // a good long one: the tail comes round, it has settled in
      if (!asleep && !long && n > 3) long = true;
      if (!(yield* this.wait(rand(0.8, 1.3), long ? "sitwrap" : act, gone))) break;
    }
    this.lookAt = null;
    if (!asleep) { this.emote("\u2026"); yield* this.wait(rand(0.9, 1.5), long ? "sitwrap" : "sit", () => e.time - this.petT < 0.2); }
    this.cool.pet = 0;
    return true;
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
      groom: () => this.groom(), zoom: () => this.zoom(), roam: () => this.roam(), edge: () => this.sitBy(),
      carry: () => this.carry(false), bring: () => this.bring(), bunny: () => this.bunny(),
    };
    if (name === "enter") return this.enter(arg);
    this.forced = true;
    if (m[name]) { this.activity = name; this.job = m[name](); }
    else { this.activity = "pose"; this.job = this.wait(arg || 5, name as Act); }
  }

  /* ── choosing what to do next ── */
  private choose(): Gen {
    const e = this.env, P = e.pointer, L = e.L;
    const p = this.pt();
    const bp = this.ball.pts(e.world).foot;
    const ballVis = this.ball.onSurface && this.ballSeen() && Math.abs(bp.y - p.y) < e.H * 0.8;
    const pointerRest = P.inside && e.time - P.lastMove > 0.7 && Math.hypot(P.x - p.x, P.y - p.y) < L * 3.2 && !e.world.inText(P.x, P.y) && !e.world.inBlock(P.x, P.y);
    const sinceNap = e.time - this.lastNap;
    if (this.jar && this.treat && (this.jar.state === "in" || this.jar.state === "idle" || this.treat.state !== "none") && this.visible(this.jar.foot(e.world))) {
      this.activity = "treats";
      return this.treats();
    }
    if (e.drowsy) { this.activity = "nap"; return this.nap(); }
    const nearPtr = P.inside && e.time - P.lastMove < 4 && Math.hypot(P.x - p.x, P.y - p.y) < L * 3.5 && !e.world.inText(P.x, P.y);
    const opts: [string, number, () => Gen][] = [
      ["rest", e.lazy ? 6 : 1.6, () => this.rest()],
      ["groom", e.lazy ? 1.2 : 0.5, () => this.groom()],
      ["roam", e.lazy ? 1.2 : 4, () => this.roam()],
      ["zoom", e.calm || e.lazy ? 0 : 2, () => this.zoom()],
      ["nap", sinceNap > (e.lazy ? 60 : 180) ? (e.lazy ? 3 : 1.5) : 0, () => this.nap()],
      ["yarn", ballVis ? (e.lazy ? 3 : 8) : 0, () => this.yarn()],
      ["cursor", (pointerRest || nearPtr) && !e.calm ? 3.5 : 0, () => this.cursorPlay()],
      ["edge", this.onEdge() ? 3 : 0, () => this.sitBy()],
      // the reader is here but not playing: bring them the yarn
      ["bring", ballVis && P.inside && !e.calm && e.time - P.lastMove > 2 && e.time - P.lastMove < 40 ? 3 : 0, () => this.bring()],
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
  private *walkTo(tx: number, tz: number, o: { gait?: string; stop?: number; urgent?: boolean; until?: () => boolean; maxT?: number; keep?: boolean; spin?: boolean } = {}): Gen {
    const e = this.env, L = e.L, w = e.world;
    const stop = o.stop ?? L * 0.03;
    const start = e.time;
    for (;;) {
      if (o.until && o.until()) { if (!o.keep) this.halt(); return false; }
      if (o.maxT && e.time - start > o.maxT) { if (!o.keep) this.halt(); return false; }
      tx = clamp(tx, w.desk!.x0, w.desk!.x1); tz = clamp(tz, w.desk!.z0, w.desk!.z1);
      // the header's band is not a place to go (only someone hurrying in after the reader crosses it)
      if (!o.spin) tz = Math.max(tz, Math.min(w.desk!.z1, w.deskZ(e.scrollY + w.headerBottom + L * 0.4)));
      const dx = tx - this.x, dz = tz - this.z, d = Math.hypot(dx, dz);
      if (d <= stop) break;
      const want = Math.atan2(dz, dx);
      let diff = wrap(want - this.th);
      // from a standstill: turn round first, the way a cat does. And never circle a spot that is
      // inside the turning circle: stop, turn to it, walk straight in
      const tight = d < L * 0.75;
      if (!o.spin && (this.rate < 0.1 || tight) && Math.abs(diff) > 2.1) { this.halt(); yield* this.turnAround(Math.sign(diff)); continue; }
      if (!o.spin && (this.rate < 0.1 || tight) && Math.abs(diff) > 0.9 && d < L * 0.9) { yield* this.pivot(want); continue; }
      if (e.time - start > 25) { this.halt(); return false; }
      const overText = w.textCover(w.catBox(this.pt(), L)) > 0.15 || w.blockCover(w.catBox(this.pt(), L), null) > 0.05; // (or behind a picture)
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
      // (a step never longer than a 20th of a second, though the frame may have come after a long
      // wait: a cat that sat still at a few frames a second and now sets off must not leap)
      const dt = Math.min(this.dt, 0.05);
      const acc = ((o.urgent ? 6 : 3.2) * L / v1) * dt; // rate change per frame (accel 2.5 L/s^2)
      this.rate = clamp(target, this.rate - acc * 1.6, this.rate + acc);
      this.rate = Math.max(this.rate, 0.25);
      const v = v1 * this.rate;
      // steer: turning circle of 0.3 body lengths
      const maxW = v / (L * 0.3);
      const dth = clamp(diff, -maxW * dt, maxW * dt);
      this.th = wrap(this.th + dth);
      this.turnRate = dth / dt;
      diff -= dth;
      let nx = this.x + Math.cos(this.th) * v * dt, nz = this.z + Math.sin(this.th) * v * dt;
      this.pinT = Math.max(0, this.pinT - dt * 0.5);
      if (!o.urgent && this.pinT < 0.35 && w.slabAt(nx, nz) && !w.slabAt(this.x, this.z) && !w.slabAt(tx, tz)) {
        // a card or a picture in the way: along its edge rather than in behind it
        // (unless that gets it nowhere: then behind it goes, and quickly)
        if (!w.slabAt(nx, this.z)) nz = this.z;
        else if (!w.slabAt(this.x, nz)) nx = this.x;
        else { nx = this.x; nz = this.z; }
        if (Math.hypot(nx - this.x, nz - this.z) < v * dt * 0.4) this.pinT += dt * 1.5;
      }
      this.x = nx;
      this.z = nz;
      this.setAct(o.gait === "stalk" ? "crouch" : "move");
      yield;
    }
    if (!o.keep) this.halt();
    return true;
  }
  private pinT = 0;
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

  /** go somewhere on the desk: round the cards and pictures in the way if that is not much
   *  further, else straight on behind them (briskly: walkTo hurries where it is hidden) */
  private *goTo(_s1: Surf, x1: number, z1: number, o: { urgent?: boolean; gait?: string; until?: () => boolean } = {}): Gen {
    const L = this.env.L, via = this.route(x1, z1);
    for (const p of via) {
      const far = Math.hypot(p.x - this.x, p.z - this.z) > L * 1.2;
      if (!(yield* this.walkTo(p.x, p.z, { ...o, gait: o.gait ?? (far && !this.env.calm ? "trot" : undefined), stop: L * 0.3, keep: true })) && o.until?.()) { this.halt(); return false; }
    }
    return yield* this.walkTo(x1, z1, o);
  }
  /** waypoints (corners of the media, stood off by a body's reach) of the cheapest way to (x, z),
   *  where a stretch behind a card or a picture costs five times its length. Empty: straight there */
  private route(tx: number, tz: number): { x: number; z: number }[] {
    const e = this.env, L = e.L, w = e.world, sE = w.sinE;
    // what a body would overlap, as rectangles of the desk plane its feet must stay out of
    const lo = Math.min(this.z, tz) - L * 3, hi = Math.max(this.z, tz) + L * 3;
    const rs = w.slabs.filter(s => s.z1 > lo && s.z0 < hi).map(s => ({ x0: s.x0 - L * 0.36, x1: s.x1 + L * 0.36, z0: s.z0 - (L * 0.1) / sE, z1: s.z1 + (L * 0.5) / sE }));
    const hid = (ax: number, az: number, bx: number, bz: number) => {
      const d = Math.hypot(bx - ax, bz - az), n = Math.max(2, Math.ceil(d / (L * 0.2)));
      let c = 0;
      for (let k = 1; k < n; k++) { const x = ax + ((bx - ax) * k) / n, z = az + ((bz - az) * k) / n; for (const r of rs) if (x > r.x0 && x < r.x1 && z > r.z0 && z < r.z1) { c++; break; } }
      return (c / n) * d;
    };
    const cost = (ax: number, az: number, bx: number, bz: number) => Math.hypot(bx - ax, bz - az) + 5 * hid(ax, az, bx, bz);
    const direct = Math.hypot(tx - this.x, tz - this.z);
    if (!rs.length || hid(this.x, this.z, tx, tz) < L * 0.6) return [];
    const top = w.deskZ(e.scrollY + w.headerBottom + L * 0.45), d = w.desk!, m = 4;
    const nodes: { x: number; z: number }[] = [{ x: this.x, z: this.z }, { x: tx, z: tz }];
    for (const r of rs) for (const x of [r.x0 - m, r.x1 + m]) for (const z of [r.z0 - m, r.z1 + m]) {
      if (x < d.x0 || x > d.x1 || z < Math.max(d.z0, top) || z > d.z1) continue;
      if (rs.some(q => x > q.x0 && x < q.x1 && z > q.z0 && z < q.z1)) continue;
      nodes.push({ x, z });
    }
    const N = Math.min(nodes.length, 42), dist = new Array<number>(N).fill(Infinity), prev = new Array<number>(N).fill(-1), done = new Array<boolean>(N).fill(false);
    dist[0] = 0;
    for (;;) {
      let u = -1;
      for (let i = 0; i < N; i++) if (!done[i] && (u < 0 || dist[i] < dist[u])) u = i;
      if (u < 0 || u === 1 || dist[u] === Infinity) break;
      done[u] = true;
      for (let v = 1; v < N; v++) {
        if (done[v]) continue;
        const c = dist[u] + cost(nodes[u].x, nodes[u].z, nodes[v].x, nodes[v].z) + L * 0.3;
        if (c < dist[v]) { dist[v] = c; prev[v] = u; }
      }
    }
    const out: { x: number; z: number }[] = [];
    for (let v = prev[1]; v > 0; v = prev[v]) out.unshift(nodes[v]);
    // a long way round is no better than a moment out of sight
    let len = 0, px = this.x, pz = this.z;
    for (const p of [...out, { x: tx, z: tz }]) { len += Math.hypot(p.x - px, p.z - pz); px = p.x; pz = p.z; }
    return len > direct * 2.2 + L * 2 ? [] : out;
  }
  /** a little leap on the spot's own line, for the joy of it (only onto open desk) */
  private *hop(): Gen {
    const e = this.env, L = e.L, w = e.world, to = this.ahead(L * 0.5);
    const p = w.project(w.desk!, to.x, to.z), b = w.bodyBox(p, L, this.th);
    if (e.calm || this.covered()) return false;
    if (!this.visible(p) || to.x < w.desk!.x0 || to.x > w.desk!.x1 || w.textCover(b) > 0.02 || w.blockCover(b, null) > 0) return yield* this.jumpTo(w.desk!, this.x, this.z, 1.5);
    return yield* this.jumpTo(w.desk!, to.x, to.z, 1.5);
  }

  /** a place to be: visible, not on text, off the opening of the page */
  private spot(o: { near: { x: number; z: number } | null; purpose: "rest" | "nap" | "ball" | "wander" | "follow"; maxD?: number; doc?: { x: number; y: number }; min?: number; from?: number; pad?: number }) {
    const e = this.env, L = e.L, w = e.world;
    const lo = e.scrollY + w.headerBottom + L * 0.55, hi = e.scrollY + e.H - L * 0.05;
    let best: { s: Surf; x: number; z: number; score: number; th: number } | null = null;
    for (let i = 0; i < 110; i++) {
      // a place clear of the words; only someone hurrying after the reader settles for less
      if (i >= 80 && (best || o.purpose !== "follow")) break;
      // (the page's margins are narrow and easily missed: every fourth try is in one of them)
      const x = i % 4 === 3 ? (Math.random() < 0.5 ? rand(0.2, 0.6) * L : e.W - rand(0.2, 0.6) * L) : rand(w.desk!.x0, w.desk!.x1);
      const z = w.deskZ(rand(lo, hi));
      const s = w.surfAt(x, z);
      if (w.slabAt(x, z)) continue;
      const p = w.project(s, x, z);
      if (p.y < lo || p.y > hi) continue;
      let box = w.catBox(p, L);
      if (o.purpose === "ball" && (box.x0 < L * 0.18 || box.x1 > e.W - L * 0.18)) continue;
      // the body's own outline, at the heading it would settle at (the ball: just a small box)
      const th = o.purpose === "ball" ? 0 : o.purpose === "nap" ? (w.textCover(w.bodyBox(p, L, Math.PI)) <= 0.012 && w.blockCover(w.bodyBox(p, L, Math.PI), null) === 0 ? Math.PI : null) : this.restHeading(p, Math.random() < 0.5 ? 0 : Math.PI, o.pad);
      const txt = o.purpose === "ball" ? w.textCover(box) : th === null ? Math.max(0.05, w.textCover(box)) : 0;
      if (o.purpose !== "ball") {
        // judged by the body as it will stand: all of it on the page, and not half over a picture
        // or a logo it isn't standing on
        if (th !== null) box = w.bodyBox(p, L, th);
        if (box.x0 < L * 0.05 || box.x1 > e.W - L * 0.05) continue;
      }
      // never where any of it would be over a picture, a video or a card (it would be hidden there)
      if (i < 100 && w.blockCover(box, null) > 0) continue;
      const cover = w.contentCover(box);
      // never settle on the words, or half on a picture
      if (o.min && Math.hypot(x - this.x, z - this.z) < o.min) continue;
      if (o.purpose === "nap" && !s.nap) continue;
      if (i < 80 && txt > (o.purpose === "ball" ? 0.015 : 0.04)) continue;
      let score = -txt * 12 - cover * 4 - w.blockCover(box, null) * 30 - w.avoidCover(box) * 3 + Math.random() * 0.5;
      if (o.near) score -= Math.hypot(x - o.near.x, z - o.near.z) / L * 0.35;
      if (o.doc) score -= Math.hypot(p.x - o.doc.x, p.y - o.doc.y) / L * 0.5;
      if (o.maxD && o.near && Math.hypot(x - o.near.x, z - o.near.z) > o.maxD) continue;
      if (o.from !== undefined) {
        // someone in a hurry: not with a slab to climb over on the way in
        for (let k = 0; k <= 6; k++) if (w.slabAt(x, o.from + ((z - o.from) * k) / 6)) { score -= 2.5; break; }
      }
      if (!best || score > best.score) best = { s, x, z, score, th: th ?? this.th };
    }
    return best;
  }

  /* ── activities ── */
  private *rest(): Gen {
    const e = this.env, L = e.L;
    const p = this.pt();
    const here = this.visible(p) && this.restHeading(p) !== null;
    let th: number | undefined;
    if (!here || Math.random() < 0.35) {
      const sp = this.spot({ near: { x: this.x, z: this.z }, purpose: "rest", maxD: L * 4 }) ?? (here ? null : this.spot({ near: { x: this.x, z: this.z }, purpose: "rest" }));
      if (sp && !(yield* this.goTo(sp.s, sp.x, sp.z))) return false;
      th = sp?.th;
    }
    yield* this.settle(th);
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
  private *groom(): Gen {
    this.cool.groom = rand(40, 70);
    if (this.onWords()) { const ok = yield* this.stepOff(); if (!ok) return false; }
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
    yield* this.settle(sp.th);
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
      if (!e.calm && Math.random() < 0.5 && this.ballNear(L * 4)) yield* this.punt();
      if (!(yield* this.goTo(sp.s, sp.x, sp.z, e.calm || Math.random() < 0.45 ? {} : { gait: "trot" }))) return false;
      if (Math.random() < 0.6) yield* this.hop();
      if (!this.covered()) yield* this.wait(rand(0.4, 1.2), "idle");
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
      if (i && Math.random() < 0.5 && this.ballNear(L * 5)) yield* this.punt();
      if (!(yield* this.goTo(sp.s, sp.x, sp.z, { gait: "run" }))) return false;
      if (Math.random() < 0.8) yield* this.hop();
      if (!this.covered()) yield* this.wait(rand(0.2, 0.5), "idle");
    }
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

  /* ── the yarn ── */
  /** the ball lies still in view, close enough, where it can be played */
  private ballNear(maxD: number) {
    const e = this.env, b = this.ball, w = e.world;
    if (!b.s || !b.onSurface || b.speed > e.L * 0.3 || Math.hypot(b.x - this.x, b.z - this.z) > maxD) return false;
    const f = b.pts(w).foot;
    return this.ballSeen() && !w.inText(f.x, f.y - b.r);
  }
  /** the ball is on screen (clear of the header) */
  private ballSeen() {
    if (this.ball.away) return false;
    const e = this.env, f = this.ball.pts(e.world).foot;
    return f.y - this.ball.r * 1.6 > e.scrollY + e.world.headerBottom && f.y < e.scrollY + e.H;
  }
  /** pick a kick: of the directions within `cone` of th0 and a few strengths, the one that rolls
   *  longest without leaving the view (the ball's own physics, run ahead) */
  private aim(th0: number, cone: number, n = 5, lob = 0): { a: number; v: number; t: number; ok: boolean } {
    const e = this.env, L = e.L;
    let best = { a: th0, v: L * 2.4, t: 0, ok: false }, bs = -1e9;
    for (const sp of e.calm ? [[1.4, 2], [0.8]] : [[3.4, 4.6, 5.6], [2, 2.7], [1, 1.5]]) {
      const ks: { a: number; v: number }[] = [];
      for (let i = 0; i < n; i++) for (const v of sp) ks.push({ a: th0 + (n > 1 ? (i / (n - 1)) * 2 - 1 : 0) * cone + rand(-0.08, 0.08), v: v * L * rand(0.93, 1.07) });
      const res = this.ball.predict(e, ks.map(k => ({ vx: Math.cos(k.a) * k.v, vz: Math.sin(k.a) * k.v })), lob);
      res.forEach((r, i) => {
        const sc = (r.out ? -6 + r.t : r.t) + rand(0, 0.5) - 0.3 * Math.abs(wrap(ks[i].a - th0));
        if (sc > bs) { bs = sc; best = { a: ks[i].a, v: ks[i].v, t: r.t, ok: !r.out }; }
      });
      if (best.ok) break; // none of the hard ones stays in sight: softer
    }
    return best;
  }
  /** the paw sends the ball off, aimed within `cone` of th0 and faster than `over`. False: no way
   *  to send it on from here that keeps it in sight (a ball at rest is only nudged; a rolling one left) */
  private strike(th0: number, cone: number, lob = 0, over = 0) {
    const k = this.aim(th0, cone, 5, lob), L = this.env.L;
    if (k.ok && k.v > over) { this.ball.kick(Math.cos(k.a) * k.v, Math.sin(k.a) * k.v, lob); return true; }
    if (!over) this.ball.kick(Math.cos(k.a) * L * 0.5, Math.sin(k.a) * L * 0.5);
    return false;
  }
  /** run at the resting ball and through it, a forepaw sending it flying on the way past. If there
   *  is nowhere good to send it from this side, come round to the side that has first. True: hit */
  private *punt(): Gen {
    const e = this.env, L = e.L, b = this.ball;
    const moved = () => b.speed > L * 0.3 || !b.onSurface;
    let d = Math.hypot(b.x - this.x, b.z - this.z) || 1e-3;
    const th0 = Math.atan2(b.z - this.z, b.x - this.x);
    this.lookAt = b.pts(e.world).c;
    let lob: { a: number; v: number; vh: number } | null = null, hook: { a: number; v: number } | null = null;
    if (!e.calm && d > L * 0.5) {
      const k = this.aim(th0, 0.9);
      if (!k.ok || k.t < 1.6) {
        let g = this.aim(th0, Math.PI * 0.875, 8);
        if (!g.ok || g.t < 1.4) {
          // hemmed in by the words: scoop it up and over them, to the nearest open floor
          const sp = this.spot({ near: { x: b.x, z: b.z }, purpose: "ball", min: 0, maxD: L * 4.5 });
          const D = sp ? Math.hypot(sp.x - b.x, sp.z - b.z) : 0;
          if (sp && D > L * 0.8) {
            const T = clamp(D / (L * 4.2), 0.3, 0.75);
            lob = { a: Math.atan2(sp.z - b.z, sp.x - b.x), v: D / T, vh: (G * L * T) / 2 };
            g = { a: lob.a, v: lob.v, t: 9, ok: true };
          }
        }
        const R = L * 0.85;
        if (g.ok && (!k.ok || g.t > k.t + 0.7) && !lob && !this.visible(e.world.project(e.world.desk!, b.x - Math.cos(g.a) * R, b.z - Math.sin(g.a) * R))) {
          // the side to send it from is out of sight (under the header, off the bottom): reach
          // over it from here and hook it back instead
          hook = g;
        } else if (g.ok && (!k.ok || g.t > k.t + 0.7)) {
          const turn = wrap(g.a - th0);
          if (Math.abs(turn) > 1.9) {
            // it has to come back past us: round the side of it first
            const side = th0 + (wrap(turn + Math.PI) >= 0 ? 1 : -1) * Math.PI / 2;
            yield* this.walkTo(b.x + Math.cos(side) * R, b.z + Math.sin(side) * R, { gait: "trot", stop: L * 0.25, maxT: 3, keep: true, until: moved });
            if (moved()) { this.lookAt = null; return false; }
          }
          yield* this.walkTo(b.x - Math.cos(g.a) * R, b.z - Math.sin(g.a) * R, { gait: "trot", stop: L * 0.2, maxT: 3.5, keep: true, until: moved });
          if (moved()) { this.lookAt = null; return false; }
        }
      }
    }
    d = Math.hypot(b.x - this.x, b.z - this.z) || 1e-3;
    const ux = (b.x - this.x) / d, uz = (b.z - this.z) / d;
    let hit = false;
    yield* this.walkTo(b.x + ux * L * 0.5, b.z + uz * L * 0.5, { gait: e.calm ? "walk" : d > L * 1.6 ? "chase_ball" : "trot", stop: L * 0.1, maxT: 5, keep: true, until: () => {
      const paw = this.ahead(L * 0.3);
      if (b.onSurface && this.rate > 0.3 && Math.hypot(b.x - paw.x, b.z - paw.z) < b.r + L * 0.09) {
        if (lob && Math.abs(wrap(lob.a - this.th)) < 1.2) b.kick(Math.cos(lob.a) * lob.v, Math.sin(lob.a) * lob.v, lob.vh);
        else if (hook) b.kick(Math.cos(hook.a) * hook.v, Math.sin(hook.a) * hook.v);
        else this.strike(this.th, 0.9, !e.calm && Math.random() < 0.2 ? L * 1.4 : 0);
        hit = true;
      }
      return hit || moved();
    } });
    this.lookAt = null;
    if (!hit) this.halt();
    return hit;
  }
  /** stand so the ball sits where the paw comes down, and bat it: a dab, then the swat. True: hit */
  private *bat(): Gen {
    const e = this.env, L = e.L, w = e.world, b = this.ball;
    // the paw meets the ball 0.225 m ahead of the hips in bat_ball (0.31 L), for a 3 cm ball;
    // ours is bigger, so stand back by the difference
    const reach = L * 0.3125 + (b.r - L * 0.042);
    const moved = () => b.speed > L * 0.3;
    const d = Math.hypot(b.x - this.x, b.z - this.z) || 1e-3, ux = (b.x - this.x) / d, uz = (b.z - this.z) / d;
    const sx = b.x - ux * reach, sz = b.z - uz * reach;
    const off = () => Math.hypot(b.x - Math.cos(this.th) * reach - this.x, b.z - Math.sin(this.th) * reach - this.z);
    if (off() > L * 0.05) {
      // come in along the line through the ball so we arrive square to it
      if (Math.hypot(sx - this.x, sz - this.z) > L * 0.3 && !(yield* this.walkTo(sx - ux * L * 0.5, sz - uz * L * 0.5, { stop: L * 0.06, until: moved, maxT: 5 }))) return false;
      if (!(yield* this.walkTo(sx, sz, { gait: "walk", stop: L * 0.025, until: moved, maxT: 4 }))) return false;
      yield* this.face(this.headingTo(b.x, b.z));
      if (off() > L * 0.07 || moved()) return false;
    }
    if (this.behindMedia()) return false; // (not a stand-up swing from half behind a picture)
    const hits = e.clips.ev("bat_ball", "hit");
    this.setAct("bat");
    yield;
    let next = 0, hit = false;
    for (let s = 0; s < 3 && e.clipLeft() > 0.02; s += this.dt) {
      const ct = e.clipTime();
      if (ct.name === "bat_ball" && next < hits.length && ct.t >= hits[next]) {
        next++;
        const paw = this.ahead(reach);
        if (Math.hypot(b.x - paw.x, b.z - paw.z) < b.r * 0.6 + L * 0.06 && b.onSurface) {
          if (next < hits.length) {
            // a dab first: it only rocks under the paw
            const a = this.th + rand(-0.3, 0.3), f = rand(0.14, 0.2) * L;
            b.kick(Math.cos(a) * f, Math.sin(a) * f);
          } else {
            this.strike(this.th, 0.5, Math.random() < 0.3 && !e.calm ? L * 1.6 : 0);
            hit = true;
          }
        }
      }
      this.lookAt = b.pts(w).c;
      yield;
    }
    return hit;
  }
  /** notice the ball, stalk it and pounce, then keep it going: run it down and send it on as it
   *  slows, bat it when it lies close, until the game has had its time */
  private *yarn(): Gen {
    const e = this.env, L = e.L, w = e.world, b = this.ball;
    this.cool.yarn = rand(4, 8);
    const end = e.time + rand(30, 45);
    let hits = 0, misses = 0, first = true, lastKick = -9;
    const maxHits = 10 + ((Math.random() * 7) | 0);
    const inView = () => this.ballSeen();
    this.lookAt = b.pts(w).c;
    if (b.speed < L * 0.3 && !this.covered()) {
      yield* this.face(this.headingTo(b.x, b.z));
      this.emote("?");
      if (!this.covered()) yield* this.wait(0.3, "idle");
    }
    while (e.time < end && hits < maxHits && misses < 4) {
      yield;
      if (b.held) { yield* this.watchHeld(); continue; }
      this.lookAt = b.pts(w).c;
      if (!inView()) break;
      if (b.onSurface && b.speed < L * 0.05 && w.inText(b.pts(w).foot.x, b.pts(w).c.y)) break; // it came to rest on the words: leave it
      if (b.speed > L * 0.4 || !b.onSurface) {
        // rolling: after it flat out, re-aiming as it goes; a paw catching it up as it slows sends it on again
        for (let t0 = e.time, parked = false; (b.speed > L * 0.3 || !b.onSurface) && e.time - t0 < 8 && inView();) {
          let sent = false;
          // right on top of it and not yet time for another go: stand and watch it roll off
          const gap = Math.hypot(b.x + b.vx * 0.25 - this.x, b.z + b.vz * 0.25 - this.z);
          if (gap < L * (parked ? 0.6 : 0.27)) {
            if (!parked && this.covered()) yield* this.sidestep(); // (not from half behind something)
            else if (!parked && b.speed > L * 1.2 && Math.random() < 0.3) yield* this.hop(); // (a skip of excitement as it goes)
            parked = true; this.halt(); this.lookAt = b.pts(w).c; yield; continue;
          }
          parked = false;
          yield* this.walkTo(b.x + b.vx * 0.25, b.z + b.vz * 0.25, { gait: e.calm ? "walk" : "chase_ball", stop: L * 0.25, maxT: 0.25, keep: true, spin: !e.calm, until: () => {
            const paw = this.ahead(L * 0.3);
            if (!e.calm && b.onSurface && this.rate > 0.4 && e.time - lastKick > 0.9 && b.speed < L * 2.4 && Math.hypot(b.x - paw.x, b.z - paw.z) < b.r + L * 0.09) {
              if (this.strike(this.th, 0.9, 0, b.speed + L * 0.6)) hits++;
              lastKick = e.time; sent = true;
            }
            return sent || (b.speed < L * 0.3 && b.onSurface);
          } });
          this.lookAt = b.pts(w).c;
          yield;
        }
        continue;
      }
      const dx = b.x - this.x, dz = b.z - this.z, d = Math.hypot(dx, dz) || 1e-3;
      const ux = dx / d, uz = dz / d;
      const Ds = L * 1.05;
      const clearAt = (x: number, z: number) => { const bb = w.bodyBox(w.project(w.desk!, x, z), L, Math.atan2(uz, ux)); return w.textCover(bb) < 0.03 && w.blockCover(bb, null) === 0; };
      if ((first || Math.random() < 0.22) && !e.calm && d > Ds - L * 0.3 && d < L * 4 && Math.random() < 0.7 && clearAt(b.x - ux * Ds, b.z - uz * Ds) && w.surfAt(b.x - ux * Ds, b.z - uz * Ds) === b.s) {
        // stalk like prey: line up at a distance, creep in low, wiggle, pounce
        first = false;
        const still = () => b.speed > L * 0.2;
        if (d > Ds + L * 0.2 && !(yield* this.walkTo(b.x - ux * Ds, b.z - uz * Ds, { stop: L * 0.05, until: still, maxT: 6 }))) continue;
        yield* this.face(this.headingTo(b.x, b.z));
        yield* this.wait(rand(0.3, 0.5), "crouch");
        // creep in at the stalk clip's own speed
        const pr = L * 0.3; // the front paws land this far ahead of the hips at the end of the pounce
        const Dp = L * rand(0.85, 0.95);
        const h = this.headingTo(b.x, b.z);
        if (!(yield* this.walkTo(b.x - Math.cos(h) * Dp, b.z - Math.sin(h) * Dp, { gait: "stalk", stop: L * 0.03, until: still, maxT: 3 })) && still()) continue;
        this.setAct("crouch");
        for (let t = 0, wt = rand(0.4, 0.7); t < wt; t += this.dt) { this.wiggle = Math.min(1, t * 3); yield; }
        this.wiggle = 0;
        const h2 = this.headingTo(b.x, b.z);
        let got = false;
        yield* this.pounce(b.x - Math.cos(h2) * pr, b.z - Math.sin(h2) * pr, () => {
          const paw = this.ahead(pr);
          if (Math.hypot(b.x - paw.x, b.z - paw.z) < b.r + L * 0.12 && b.onSurface) {
            this.strike(this.th, 0.5);
            this.emote("✦");
            const c = b.pts(w).c;
            e.fx.sparkle(c.x, c.y, 3);
            hits++; lastKick = e.time; got = true;
          }
        });
        if (!got) misses++;
        continue;
      }
      first = false;
      // now and then something other than a swat: off with it in its mouth, or onto its back with it
      if (!e.calm && (this.cool.carry ?? 0) <= 0 && Math.random() < 0.3) { if (yield* this.carry(false)) { hits++; lastKick = e.time; } continue; }
      if (!e.calm && (this.cool.bunny ?? 0) <= 0 && Math.random() < 0.3) { if (yield* this.bunny()) { hits++; lastKick = e.time; } continue; }
      const reach = L * 0.3125 + (b.r - L * 0.042);
      // lying close by: a standing bat now and then; otherwise a run-up
      const got = (e.calm || (d > reach * 0.9 && d < L * 1.3 && Math.random() < 0.3)) && clearAt(b.x - ux * reach, b.z - uz * reach) && w.surfAt(b.x - ux * reach, b.z - uz * reach) === b.s
        ? yield* this.bat()
        : yield* this.punt();
      if (got) { hits++; lastKick = e.time; } else if (b.speed < L * 0.3) misses++;
    }
    this.lookAt = null;
    this.halt();
    if (hits >= 2) this.emote("✦");
    if (this.covered()) return yield* this.sidestep();
    if (Math.random() < 0.5) yield* this.hop();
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

  /** the pointer rests on the edge of a card or a picture in view */
  private onEdge() {
    const e = this.env, P = e.pointer;
    if (!P.inside || e.time - P.lastMove < 1.2 || P.sy < e.world.headerBottom) return false;
    for (const s of e.world.slabs) {
      const r = s.rect!;
      if (P.x < r.x0 - 14 || P.x > r.x1 + 14 || P.y < r.y0 - 14 || P.y > r.y1 + 14) continue;
      if (Math.min(Math.abs(P.x - r.x0), Math.abs(P.x - r.x1), Math.abs(P.y - r.y0), Math.abs(P.y - r.y1)) < 14) return true;
    }
    return false;
  }
  /** a hand resting on the edge of a card: come over and sit by it for a while */
  private *sitBy(): Gen {
    const e = this.env, L = e.L, P = e.pointer;
    this.cool.edge = rand(25, 45);
    const at = { x: P.x, y: P.y };
    const sp = this.spot({ near: null, purpose: "rest", doc: at });
    if (!sp) return false;
    const p = e.world.project(sp.s, sp.x, sp.z);
    if (Math.hypot(p.x - at.x, p.y - at.y) > L * 2.5) return false;
    const left = () => Math.hypot(P.x - at.x, P.y - at.y) > L * 0.5;
    if (!(yield* this.goTo(sp.s, sp.x, sp.z, { until: left }))) return false;
    yield* this.settle(sp.th);
    this.lookAt = at;
    yield* this.wait(1, "sit", left);
    if (!left()) yield* this.purr(rand(3, 5), "sit", left);
    this.lookAt = null;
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
    if (this.covered()) return yield* this.wait(rand(1.5, 3), "look"); // (no stalking from half behind something: the guard moves it on)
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
    {
      // only onto a place it can stand clear of the words
      const a1 = this.headingTo(t1.x, t1.z), lp = w.project(this.s!, t1.x - Math.cos(a1) * L * 0.3, t1.z - Math.sin(a1) * L * 0.3);
      if (w.textCover(w.bodyBox(lp, L, a1)) > 0.03 || w.blockCover(w.bodyBox(lp, L, a1), null) > 0) { this.emote("?"); return yield* this.wait(rand(1.5, 3), "look"); }
    }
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
    if (this.covered()) return yield* this.stepOff();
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
        if (box.x0 < L * 0.3 || box.x1 > e.W - L * 0.3 || w.textCover(box) > 0.03 || w.blockCover(w.bodyBox(p, L, 0), null) > 0) continue;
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

  /** the reader went somewhere else: after them. Left clean out of sight it comes running in from
   *  just outside the view (on the side it was left behind), and keeps doing so while they scroll on */
  private *follow(): Gen {
    const e = this.env, L = e.L, w = e.world;
    this.lookAt = null; this.wiggle = 0;
    this.arrived = false;
    // asleep or sitting, with some of it still showing: get up first
    if (!this.gone(this.pt()) && this.act !== "idle" && this.act !== "move" && this.act !== "land") yield* this.wait(0.2, "idle");
    let sp: { x: number; z: number; th: number } | null = null, spAt = -9, moved = false;
    const good = () => !!sp && this.visible(w.project(w.surfAt(sp.x, sp.z), sp.x, sp.z));
    for (let t0 = e.time; e.time - t0 < 30;) {
      // (where it is drawn: on a card it stands higher on the page than its spot on the desk)
      const p = this.pt(), out = this.behind({ x: p.x, y: p.y, k: 1 }), above = p.y < e.scrollY + e.H * 0.5;
      const edge = w.deskZ(above ? e.scrollY - L * 0.2 : e.scrollY + e.H + L * 0.6);
      if (!good() && e.time - spAt > 0.2) {
        spAt = e.time;
        const mid = e.scrollY + e.H * 0.5;
        sp = this.spot({ near: null, purpose: "follow", doc: { x: p.x, y: mid + (above ? -e.H * 0.15 : e.H * 0.25) }, from: out ? edge : undefined });
        moved = false;
      }
      if (out) {
        this.air = null;
        // straight in line with where it is going, the first time (nobody sees it change lanes out there)
        if (sp && !moved) { this.x = clamp(sp.x, w.desk!.x0 + L * 0.4, w.desk!.x1 - L * 0.4); moved = true; }
        this.z = clamp(edge, w.desk!.z0, w.desk!.z1);
        this.s = w.surfAt(this.x, this.z);
        // (on a slab it stands higher on the page: start as much further out)
        if (this.s.h) { this.z = clamp(edge + (this.s.h * w.cosE) / w.sinE, w.desk!.z0, w.desk!.z1); this.s = w.surfAt(this.x, this.z); }
        // and none of it showing where it now is, ears and all (it is about to run into view: a cat
        // that appears where another stood a frame ago has jumped)
        for (let i = 0; i < 4; i++) {
          const q = this.pt();
          const short = above ? q.y + L * 0.15 - (e.scrollY + w.headerBottom) : e.scrollY + e.H - (q.y - L * 0.6 * q.k);
          if (short <= 0.5) break;
          this.z = clamp(this.z + (above ? -short - 2 : short + 2) / w.sinE, w.desk!.z0, w.desk!.z1);
          this.s = w.surfAt(this.x, this.z);
        }
        this.th = above ? Math.PI / 2 : -Math.PI / 2;
        if (!e.calm) { this.gait = "run"; this.rate = Math.max(this.rate, 0.85); }
        this.setAct("move");
        // (and the first stride on the next frame, not in this one: this one may have come after a
        // long wait, and a stride that long would carry it into view in one step)
        yield;
        continue;
      }
      if (sp && good()) {
        const far = Math.hypot(sp.x - this.x, sp.z - this.z) > L * 0.9;
        if (yield* this.walkTo(sp.x, sp.z, { urgent: true, spin: true, keep: true, maxT: 8, gait: e.calm ? "walk" : far ? "run" : "trot", until: () => !good() || this.behind({ x: this.x, y: this.z * w.sinE, k: 1 }) })) {
          this.arrived = true;
          yield* this.settle(sp.th);
          break;
        }
      }
      yield;
    }
    this.halt();
    this.arrived = true;
    this.outFor = 0;
    if (this.onWords()) return true;
    return yield* this.wait(rand(0.3, 0.8), "idle");
  }

  private arrived = false;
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
