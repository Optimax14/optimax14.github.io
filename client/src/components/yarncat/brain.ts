import * as THREE from "three";
import type { Act, Ctl } from "./anim";
import type { Plat, Terrain } from "./terrain";

/**
 * The cat's body and mind, in document coordinates (x right, y down; L = body length in px).
 *
 * Body: it walks along platform tops with limited acceleration, turns around through a
 * three-quarter view, and jumps on real ballistic arcs (crouch, launch, fly, land with a squash).
 * Mind: a utility picker chooses an activity (chase the cursor, stalk and pounce, play with the
 * yarn, explore, nap, fidget, knock something, run through the side of the screen), each written
 * as a generator that yields once per frame, so behaviours read like little scripts and any of
 * them can be interrupted (scrolling away, a click, a fast cursor).
 */

export type Pointer = { x: number; y: number; sx: number; sy: number; speed: number; lastMove: number; inside: boolean };
export type Fx = {
  dust(x: number, y: number, n: number, spread?: number): void;
  sparkle(x: number, y: number, n: number): void;
  trail(x: number, y: number): void;
  say(x: number, y: number, text: string): void;
  knock(el: Element, dir: number): void;
};
export type Env = {
  terrain: Terrain;
  pointer: Pointer;
  fx: Fx;
  W: number;
  H: number;
  scrollY: number;
  scrollV: number;
  L: number;
  calm: boolean;
  time: number;
};

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const rand = (a: number, b: number) => a + Math.random() * (b - a);
const pick = <T,>(a: T[]) => a[(Math.random() * a.length) | 0];

/* ───────────────────────── the yarn ball ───────────────────────── */

export class Ball {
  x = 0; y = 0; vx = 0; vy = 0; r = 10;
  plat: Plat | null = null;
  spin = 0; // accumulated roll angle
  q = new THREE.Quaternion();
  lost = 0; // seconds out of view
  jumped = false; // teleported this frame (thread break)
  step(dt: number, env: Env) {
    const { terrain: T, L } = env;
    this.r = L * 0.085;
    const g = L * 15;
    this.jumped = false;
    const ox = this.x;
    if (this.plat) {
      // rolling: friction, then off the edge if it runs out of platform
      const sp = Math.abs(this.vx), dec = (L * 0.35 + sp * 0.9) * dt;
      this.vx = sp > dec ? this.vx - Math.sign(this.vx) * dec : 0;
      this.x += this.vx * dt;
      if (this.plat.kind === "floor") this.y = T.floor.y;
      if (!T.plats.includes(this.plat) && this.plat !== T.floor) this.plat = null;
      else if (this.x < this.plat.x0 || this.x > this.plat.x1) this.plat = null;
    } else {
      this.vy += g * dt;
      const ny = this.y + this.vy * dt;
      this.x += this.vx * dt;
      const p = this.vy > 0 ? T.hit(this.x, this.y, ny) : null;
      if (p) {
        this.y = p.y;
        if (this.vy > L * 2.2) {
          this.vy = -this.vy * 0.42;
          this.vx *= 0.85;
          if (!env.calm) env.fx.dust(this.x, this.y, 3, 0.4);
        } else { this.vy = 0; this.plat = p; }
      } else this.y = ny;
    }
    // walls
    if (this.x < this.r) { this.x = this.r; this.vx = Math.abs(this.vx) * 0.6; }
    if (this.x > env.W - this.r) { this.x = env.W - this.r; this.vx = -Math.abs(this.vx) * 0.6; }
    // roll in the page plane: rotate about the view axis
    const d = this.x - ox;
    if (d) this.q.premultiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0.12, 0.2, 1).normalize(), -d / this.r));
    // lost off screen for a while: it drops back in from the top of the viewport
    const sy = this.y - env.scrollY;
    this.lost = sy < -L || sy > env.H + L ? this.lost + dt : 0;
    if (this.lost > 1.5) this.drop(env, env.W * rand(0.1, 0.9));
  }
  drop(env: Env, x: number) {
    this.x = clamp(x, this.r, env.W - this.r);
    this.y = env.scrollY + env.terrain.headerBottom + this.r;
    this.vx = rand(-1, 1) * env.L;
    this.vy = 0;
    this.plat = null;
    this.lost = 0;
    this.jumped = true;
    if (!env.calm) env.fx.sparkle(this.x, this.y, 6);
  }
  kick(vx: number, vy: number) {
    this.vx = vx;
    if (vy < 0) { this.vy = vy; this.plat = null; }
  }
}

/* ───────────────────────── the cat ───────────────────────── */

type Step = { kind: "walk"; x: number } | { kind: "jump"; tx: number; to: Plat; lx: number };
type Gen = Generator<void, boolean | void, void>;
const YAW_R = -0.3, YAW_L = -Math.PI + 0.3; // three-quarter views, turning through the front

export class Cat {
  x = 0; y = 0; vx = 0; vy = 0;
  air = false;
  plat: Plat | null = null;
  facing = 1;
  yaw = YAW_R;
  yawV = 0;
  act: Act = "sit";
  actT = 0;
  ctl: Ctl = { act: "sit", t: 0, speed: 0, turn: 0, vy: 0, look: null, wiggle: 0 };
  lookAt: { x: number; y: number; z: number } | null = null;
  activity = "";
  private job: Gen | null = null;
  private dt = 0;
  private env!: Env;
  private cool: Record<string, number> = {};
  private lastNap = 0;
  private targetX: number | null = null;
  private vmax = 0;
  private wiggle = 0;
  private trailing = false;
  private forced = false;
  private landed = false;
  ball: Ball;
  constructor(ball: Ball) { this.ball = ball; }

  /* ── setup ── */
  place(env: Env) {
    this.env = env;
    const T = env.terrain;
    const vis = this.visiblePlats().filter(p => p.kind !== "floor");
    const p = vis.length ? pick(vis) : T.floor;
    this.plat = p;
    this.x = clamp(p.kind === "floor" ? env.W * 0.15 : (p.x0 + p.x1) / 2, Math.max(p.x0, env.L * 0.5), Math.min(p.x1, env.W - env.L * 0.5));
    this.y = p.y;
    this.ball.x = clamp(this.x + env.L * 0.8, 20, env.W - 20);
    this.ball.y = p.y;
    this.ball.plat = this.ball.x >= p.x0 && this.ball.x <= p.x1 ? p : null;
    this.setAct("sit");
  }

  /* ── per frame ── */
  update(dt: number, env: Env) {
    this.env = env;
    this.dt = dt;
    this.actT += dt;
    this.cool = Object.fromEntries(Object.entries(this.cool).map(([k, v]) => [k, v - dt]));
    this.lastNap += dt;
    this.interrupts();
    if (!this.job) this.job = this.choose();
    const r = this.job.next();
    if (r.done) { this.job = null; this.forced = false; this.activity = ""; }
    this.physics(dt);
    this.aim();
  }

  private setAct(a: Act) {
    if (a !== this.act) { this.act = a; this.actT = 0; }
  }

  private visiblePlats() {
    const { terrain: T, scrollY, H, L } = this.env;
    const top = scrollY + T.headerBottom + L * 0.8, bot = scrollY + H - L * 0.05;
    return [...T.plats.filter(p => p.y >= top && p.y <= bot), T.floor];
  }
  private visibleY(y: number) {
    const { terrain: T, scrollY, H, L } = this.env;
    return y >= scrollY + T.headerBottom + L * 0.6 && y <= scrollY + H + L * 0.1;
  }

  /* ── body ── */
  private physics(dt: number) {
    const { L, terrain: T, W } = this.env;
    if (this.air) {
      const g = L * 15;
      const oy = this.y;
      this.vy += g * dt;
      this.x += this.vx * dt;
      this.y += this.vy * dt;
      if (this.trailing && !this.env.calm) this.env.fx.trail(this.x, this.y - L * 0.35);
      if (this.vy > 0) {
        const p = T.hit(this.x, oy, this.y, this.skip);
        if (p) {
          this.y = p.y;
          this.plat = p;
          this.air = false;
          this.landed = true;
          const hard = this.vy > L * 4.5;
          this.vy = 0;
          this.vx *= 0.25;
          this.trailing = false;
          this.env.fx.dust(this.x, this.y, hard ? 8 : 4);
          if (hard && !this.env.calm) this.env.fx.sparkle(this.x, this.y - L * 0.1, 3);
        }
      }
      return;
    }
    // on the ground: follow the platform, chase the target x with limited accel
    if (this.plat === T.floor) this.y = T.floor.y;
    else if (this.plat && !T.plats.includes(this.plat)) {
      const p = T.under(this.x, this.plat.y, 6);
      if (p) this.plat = p;
      else this.fall();
    }
    const acc = L * 4.5, dec = L * 6;
    let want = 0;
    if (this.targetX !== null) {
      const d = this.targetX - this.x;
      const stop = Math.sqrt(2 * dec * Math.abs(d) * 0.9);
      want = Math.sign(d) * Math.min(this.vmax, stop);
      if (Math.abs(d) < 1.5 && Math.abs(this.vx) < L * 0.3) { want = 0; this.vx = 0; this.x = this.targetX; this.targetX = null; }
    }
    // only move the way we face; turning happens in place
    if (Math.sign(want) && Math.sign(want) !== this.facing) want = 0;
    const dv = want - this.vx;
    const a = Math.sign(dv) === Math.sign(this.vx) || this.vx === 0 ? acc : dec;
    const skid = Math.abs(this.vx) > L * 2.5 && Math.abs(dv) > L * 1.5 && Math.sign(dv) !== Math.sign(this.vx);
    this.vx += clamp(dv, -a * dt, a * dt);
    if (skid && !this.env.calm && Math.random() < dt * 30) this.env.fx.dust(this.x + this.facing * L * 0.3, this.y, 1, 0.3);
    this.x += this.vx * dt;
    // the floor goes all the way round: out one side, in the other
    if (this.plat === T.floor) {
      if (this.x < -L * 0.7) { this.x += W + L * 1.4; if (this.targetX !== null) this.targetX += W + L * 1.4; }
      else if (this.x > W + L * 0.7) { this.x -= W + L * 1.4; if (this.targetX !== null) this.targetX -= W + L * 1.4; }
    } else if (this.plat && (this.x < this.plat.x0 - 2 || this.x > this.plat.x1 + 2)) this.fall();
    // turning: the yaw swings through the three-quarter front view
    const yt = this.facing > 0 ? YAW_R : YAW_L;
    const ny = this.yaw + clamp(yt - this.yaw, -7 * dt, 7 * dt);
    this.yawV = (ny - this.yaw) / dt;
    this.yaw = ny;
  }
  private skip: Plat | null = null; // the platform being hopped down from, not to land on again
  private fall() {
    this.air = true;
    this.skip = this.plat;
    this.plat = null;
    this.vy = 0;
    this.setAct("air");
  }
  private launch(tx: number, ty: number, apex: number) {
    const { L } = this.env;
    const g = L * 15;
    const top = Math.min(this.y, ty) - apex;
    const vy0 = -Math.sqrt(2 * g * Math.max(1, this.y - top));
    const T = -vy0 / g + Math.sqrt((2 * Math.max(1, ty - top)) / g);
    this.vx = (tx - this.x) / T;
    this.vy = vy0;
    this.air = true;
    this.skip = ty > this.y + L * 0.2 ? this.plat : null;
    this.plat = null;
    this.landed = false;
    this.trailing = Math.abs(tx - this.x) > L * 2.5 || this.y - ty > L * 1.5;
    this.env.fx.dust(this.x, this.y, 3, 0.5);
  }

  /* ── where to look ── */
  private aim() {
    const { L, pointer: P, time } = this.env;
    const b = this.ball;
    let tx: number | null = null, ty = 0, tz = 0;
    const bd = Math.hypot(b.x - this.x, b.y - this.y);
    const recent = time - P.lastMove < 3 && P.inside;
    if (this.activity === "yarn" || (bd < L * 2.2 && !recent)) { tx = b.x; ty = b.y - b.r; }
    else if (recent && Math.hypot(P.x - this.x, P.y - this.y) < L * 6) { tx = P.x; ty = P.y; tz = 0.15; }
    else if (Math.sin(time * 0.23) > 0.85) { tx = this.x + this.facing * L * 0.3; ty = this.y - L * 0.55; tz = 1.2; } // glance at you
    if (tx === null) { this.lookAt = null; return; }
    this.lookAt = { x: tx, y: ty, z: tz };
  }

  /** what the animator needs this frame */
  control(): Ctl {
    const { L } = this.env;
    const c = this.ctl;
    c.act = this.air ? "air" : this.act;
    if (this.landed) { this.landed = false; this.setAct("land"); c.act = "land"; }
    c.t = this.actT;
    c.speed = Math.abs(this.vx) / L;
    c.turn = this.yawV;
    c.vy = -this.vy / L;
    c.wiggle = this.wiggle;
    if (this.lookAt) {
      const lx = ((this.lookAt.x - this.x) * this.facing) / L;
      const ly = (this.y - this.lookAt.y) / L;
      c.look = (c.look ?? new THREE.Vector3()).set(lx, ly, this.lookAt.z * this.facing);
    } else c.look = null;
    return c;
  }

  /* ───────────── mind ───────────── */

  private interrupts() {
    const { pointer: P, time, L, scrollY, H, terrain: T } = this.env;
    // fell way out of view (fast scroll): come back in with a leap from the edge
    if (!this.air) {
      const sy = this.y - scrollY;
      if (sy < T.headerBottom + L * 0.6 || sy > H + L * 0.1) {
        if (!this.forced) { this.forced = true; this.activity = "follow"; this.job = this.follow(); }
      }
    }
    if (this.forced) return;
    // a fast cursor is irresistible
    if (P.inside && P.speed > 900 && time - P.lastMove < 0.15 && this.activity !== "chase" && (this.cool.chase ?? 0) <= 0) {
      const sleepy = this.activity === "nap" || this.activity === "snooze";
      if (!sleepy || Math.hypot(P.x - this.x, P.y - this.y) < L * 2) { this.activity = "chase"; this.job = this.chase(); }
    }
  }

  /** clicks: a startle, or a friendly head-bump */
  poke(x: number, y: number) {
    const { L } = this.env;
    if (this.air || this.forced) return;
    if (Math.abs(x - this.x) > L * 0.7 || y > this.y + L * 0.1 || y < this.y - L * 1.0) return;
    const asleep = this.act === "sleep" || this.act === "loaf";
    this.activity = asleep || Math.random() < 0.4 ? "startle" : "bump";
    this.job = this.activity === "startle" ? this.startle() : this.bump();
  }

  private choose(): Gen {
    const { pointer: P, time, L, calm, terrain: T } = this.env;
    const near = Math.hypot(P.x - this.x, P.y - this.y);
    const idle = time - P.lastMove;
    const ballVis = this.visibleY(this.ball.y);
    const options: [string, number, () => Gen][] = [
      ["yarn", ballVis ? 3 : 0.5, () => this.yarn()],
      ["explore", 2.2, () => this.explore()],
      ["fidget", 1.3, () => this.fidget()],
      ["wrap", this.plat === T.floor && !calm ? 0.5 : 0, () => this.wrapRun()],
    ];
    if (P.inside && idle < 8 && idle > 0.6 && near < L * 3.5 && (this.cool.stalk ?? 0) <= 0) options.push(["stalk", 4, () => this.stalkCursor()]);
    if (P.inside && idle < 20) options.push(["watch", 1.2, () => this.watch()]);
    if (P.inside && idle > 25) options.push(["snooze", 6, () => this.nap(P.x)]);
    if (this.lastNap > rand(50, 110)) options.push(["nap", 3, () => this.nap(null)]);
    if (!calm && (this.cool.knock ?? 0) <= 0 && T.knock.length) options.push(["knock", 3.5, () => this.knockSomething()]);
    for (const o of options) if ((this.cool[o[0]] ?? 0) > 0) o[1] *= 0.15;
    let sum = 0;
    for (const o of options) sum += o[1];
    let r = Math.random() * sum;
    for (const o of options) {
      r -= o[1];
      if (r <= 0) { this.activity = o[0]; return o[2](); }
    }
    this.activity = "fidget";
    return this.fidget();
  }

  /* ── primitives ── */
  private *wait(t: number, act: Act, until?: () => boolean): Gen {
    this.setAct(act);
    this.targetX = null;
    for (let s = 0; s < t; s += this.dt) {
      if (until && until()) return false;
      yield;
    }
    return true;
  }
  private *face(dir: number): Gen {
    if (dir === this.facing || !dir) return true;
    this.targetX = null;
    // slow down before turning round (a skid if fast)
    while (Math.abs(this.vx) > this.env.L * 0.1) { this.setAct("move"); yield; }
    this.facing = dir;
    this.setAct("move");
    while (Math.abs(this.yaw - (dir > 0 ? YAW_R : YAW_L)) > 0.05) yield;
    return true;
  }
  private gait(d: number, urgent = false) {
    const { L, calm } = this.env;
    if (calm) return L * (d > L * 2 ? 1.0 : 0.75);
    if (urgent || d > L * 4) return L * 3.8;
    if (d > L * 1.6) return L * 2.0;
    return L * 0.95;
  }
  /** walk along the current platform to x */
  private *walk(x: number, v?: number): Gen {
    const p = this.plat;
    if (!p) return false;
    const { W, L } = this.env;
    if (p.kind !== "floor") x = clamp(x, p.x0 + L * 0.12, p.x1 - L * 0.12);
    else x = clamp(x, -L * 0.6, W + L * 0.6);
    const dir = Math.sign(x - this.x);
    if (Math.abs(x - this.x) < 2) return true;
    yield* this.face(dir);
    this.vmax = v ?? this.gait(Math.abs(x - this.x));
    this.targetX = x;
    this.setAct("move");
    while (this.targetX !== null && !this.air) {
      if (this.plat !== p && this.plat?.kind !== "floor") return false;
      yield;
    }
    return !this.air;
  }
  /** crouch, launch, fly, land */
  private *jump(tx: number, ty: number, apexK = 1): Gen {
    const { L, calm } = this.env;
    yield* this.face(Math.sign(tx - this.x) || this.facing);
    this.targetX = null;
    while (Math.abs(this.vx) > L * 0.5) { this.setAct("move"); yield; }
    this.vx = 0;
    const big = Math.abs(tx - this.x) > L * 1.5 || this.y - ty > L;
    yield* this.wait(big ? rand(0.22, 0.36) : 0.14, "crouch");
    const rise = Math.max(0, this.y - ty);
    const apex = (calm ? 0.2 : 0.3) * L + rise * 0.15 + Math.abs(tx - this.x) * 0.12 * apexK;
    this.launch(tx, ty, apex);
    while (this.air) yield;
    yield* this.wait(0.24, "land");
    return true;
  }
  /** shortest way to stand at x on platform `to`, via walks and jumps */
  private plan(to: Plat, x: number): Step[] | null {
    const { L, terrain: T } = this.env;
    const from = this.plat;
    if (!from) return null;
    if (from === to) return [{ kind: "walk", x }];
    const nodes = [...new Set([from, ...this.visiblePlats(), to])];
    const dist = new Map<Plat, number>(), prev = new Map<Plat, { p: Plat; s: Step[] }>(), at = new Map<Plat, number>();
    dist.set(from, 0);
    at.set(from, this.x);
    const open = new Set<Plat>([from]);
    const m = L * 0.25;
    while (open.size) {
      let u: Plat | null = null;
      for (const n of open) if (!u || dist.get(n)! < dist.get(u)!) u = n;
      open.delete(u!);
      const P = u!;
      if (P === to) break;
      const px = at.get(P)!;
      for (const Q of nodes) {
        if (Q === P) continue;
        const rise = P.y - Q.y; // >0: Q is higher
        if (rise > L * 2.8 || -rise > this.env.H * 1.3) continue;
        const o0 = Math.max(P.x0, Q.x0) + m, o1 = Math.min(P.x1, Q.x1) - m;
        let tx: number, lx: number;
        if (o1 > o0) {
          // overlapping spans: hop straight up or down (or step) where they overlap
          tx = clamp(px, o0, o1);
          lx = clamp(tx + (Math.sign(Q.x0 + Q.x1 - P.x0 - P.x1) || 1) * L * 0.3, Q.x0 + m, Q.x1 - m);
        } else {
          const right = Q.x0 >= P.x1 - m;
          const gap = right ? Q.x0 - P.x1 : P.x0 - Q.x1;
          if (gap > L * 3.2 && P !== T.floor && Q !== T.floor) continue;
          tx = P === T.floor ? (right ? Q.x0 - L * 0.6 : Q.x1 + L * 0.6) : right ? P.x1 - L * 0.12 : P.x0 + L * 0.12;
          lx = Q === T.floor ? (right ? P.x1 + L * 0.7 : P.x0 - L * 0.7) : right ? Q.x0 + L * 0.4 : Q.x1 - L * 0.4;
          if (Q !== T.floor) lx = clamp(lx, Q.x0 + m, Q.x1 - m);
          if (P !== T.floor) tx = clamp(tx, P.x0 + L * 0.1, P.x1 - L * 0.1);
          if (Math.abs(lx - tx) > L * 3.6) continue;
        }
        const cost = dist.get(P)! + Math.abs(tx - px) + L * 0.8 + Math.abs(rise) * 0.6 + Math.abs(lx - tx) * 0.5;
        if (cost < (dist.get(Q) ?? Infinity)) {
          dist.set(Q, cost);
          at.set(Q, lx);
          prev.set(Q, { p: P, s: [{ kind: "walk", x: tx }, { kind: "jump", tx, to: Q, lx }] });
          open.add(Q);
        }
      }
    }
    if (!prev.has(to)) return null;
    const steps: Step[] = [{ kind: "walk", x }];
    for (let q: Plat = to; q !== from; ) {
      const e = prev.get(q)!;
      steps.unshift(...e.s);
      q = e.p;
    }
    return steps;
  }
  private *go(to: Plat, x: number, urgent = false): Gen {
    for (let tries = 0; tries < 3; tries++) {
      const steps = this.plan(to, x);
      if (!steps) return false;
      let ok = true;
      for (const s of steps) {
        if (s.kind === "walk") {
          const left = Math.abs(s.x - this.x);
          if (!(yield* this.walk(s.x, this.gait(left, urgent)))) { ok = false; break; }
        } else {
          yield* this.jump(s.lx, s.to.y);
          if (this.plat !== s.to) { ok = false; break; }
        }
      }
      if (ok && this.plat === to) return true;
      yield;
    }
    return false;
  }
  /** the platform to stand on to be near a page point */
  private platBelow(x: number, y: number): Plat {
    const { L, terrain: T } = this.env;
    const vis = this.visiblePlats();
    let best = T.floor, bd = Infinity;
    for (const p of vis) {
      if (p === T.floor) continue;
      if (x < p.x0 - L * 0.3 || x > p.x1 + L * 0.3 || p.y < y - L * 0.2) continue;
      const d = p.y - y;
      if (d < bd) { bd = d; best = p; }
    }
    return best;
  }

  /* ── activities ── */
  private *follow(): Gen {
    const { L, scrollY, H, terrain: T, W } = this.env;
    const sy = this.y - scrollY;
    const far = sy < -H * 0.6 || sy > H * 1.8;
    if (far) {
      // it was left far behind: bound in from the edge it went out of
      const fromTop = sy < 0;
      this.x = clamp(this.x, L * 0.5, W - L * 0.5);
      this.air = true;
      this.plat = null;
      this.trailing = true;
      this.skip = null;
      if (fromTop) { this.y = scrollY + T.headerBottom; this.vy = L * 2; this.vx = this.facing * L * 0.5; }
      else { this.y = scrollY + H + L * 0.2; this.vy = -L * 7.5; this.vx = this.facing * L; }
      this.setAct("air");
      while (this.air) yield;
      yield* this.wait(0.24, "land");
      return true;
    }
    // close: hurry to somewhere visible
    const vis = this.visiblePlats().filter(p => p !== T.floor);
    const near = vis.sort((a, b) => Math.abs((a.x0 + a.x1) / 2 - this.x) + Math.abs(a.y - this.y) * 0.5 - (Math.abs((b.x0 + b.x1) / 2 - this.x) + Math.abs(b.y - this.y) * 0.5));
    for (const p of near.slice(0, 3)) {
      if (yield* this.go(p, clamp(this.x, p.x0 + L * 0.3, p.x1 - L * 0.3), true)) return true;
    }
    // no route: one big leap to the floor (or up to it)
    const tx = clamp(this.x + this.facing * L, L * 0.5, W - L * 0.5);
    yield* this.jump(tx, T.floor.y, 1.5);
    return true;
  }

  private *chase(): Gen {
    const { L, pointer: P } = this.env;
    this.cool.chase = 0.5;
    let still = 0;
    while (still < 1.2) {
      const env = this.env;
      still = env.time - P.lastMove > 0.25 ? still + this.dt : 0;
      if (!P.inside) break;
      const dx = P.x - this.x, dy = this.y - P.y;
      // leap at it if it's within reach above
      if (!this.env.calm && Math.abs(dx) < L * 1.6 && dy > L * 0.4 && dy < L * 2.2 && Math.random() < 0.06) {
        const land = this.platBelow(P.x, P.y);
        yield* this.jump(P.x, Math.min(P.y + L * 0.2, land.y), 0.5);
        if (Math.random() < 0.5) yield* this.wait(0.55, "swat");
        continue;
      }
      const p = this.platBelow(P.x, P.y);
      if (p === this.plat) {
        const tx = P.x - Math.sign(dx || 1) * L * 0.45;
        if (Math.abs(tx - this.x) > L * 0.15) {
          yield* this.face(Math.sign(tx - this.x));
          this.vmax = this.gait(Math.abs(tx - this.x), true);
          this.targetX = clamp(tx, p.x0 + L * 0.1, p.x1 - L * 0.1);
          this.setAct("move");
          yield;
        } else { this.setAct("look"); yield* this.face(Math.sign(dx) || this.facing); yield; }
      } else {
        const g = this.go(p, P.x, true);
        // re-plan every so often while the cursor keeps moving
        for (let t = 0; t < 0.7; t += this.dt) { const r = g.next(); if (r.done) break; yield; }
      }
    }
    this.targetX = null;
    if (Math.hypot(P.x - this.x, P.y - this.y) < L * 3) return yield* this.stalkCursor();
    return true;
  }

  private *stalkCursor(): Gen {
    const { L, pointer: P } = this.env;
    this.cool.stalk = rand(5, 9);
    const p = this.platBelow(P.x, P.y);
    if (p !== this.plat) { if (!(yield* this.go(p, P.x - this.facing * L * 0.9))) return false; }
    const dir = Math.sign(P.x - this.x) || this.facing;
    yield* this.face(dir);
    // creep a little closer, crouched low
    const tx = P.x - dir * L * 0.85;
    if (Math.abs(tx - this.x) > L * 0.2 && this.plat) {
      this.vmax = L * 0.35;
      this.targetX = clamp(tx, this.plat.x0 + L * 0.1, this.plat.x1 - L * 0.1);
      this.setAct("crouch");
      while (this.targetX !== null && !this.air) { if (this.env.time - P.lastMove < 0.1 && P.speed > 500) return false; yield; }
    }
    // the wiggle
    this.setAct("crouch");
    const wt = rand(0.7, 1.6);
    for (let t = 0; t < wt; t += this.dt) {
      this.wiggle = Math.min(1, t * 2);
      if (Math.hypot(P.x - this.x, P.y - this.y) > L * 3.5) { this.wiggle = 0; return false; }
      yield;
    }
    this.wiggle = 0;
    // pounce: land where the cursor is (or the surface below it)
    const land = this.platBelow(P.x, P.y);
    const ty = Math.min(land.y, Math.max(P.y, this.y - L * 2));
    yield* this.jump(P.x, ty, 0.8);
    if (!this.env.calm) this.env.fx.sparkle(this.x, this.y - L * 0.2, 4);
    yield* this.wait(0.55, "swat");
    return true;
  }

  private *watch(): Gen {
    const { pointer: P } = this.env;
    yield* this.face(Math.sign(P.x - this.x) || this.facing);
    return yield* this.wait(rand(3, 7), "sit", () => this.env.time - P.lastMove < 0.1 && P.speed > 400);
  }

  private *yarn(): Gen {
    const { L } = this.env;
    const b = this.ball;
    const end = this.env.time + rand(10, 22);
    while (this.env.time < end) {
      if (!this.visibleY(b.y)) break;
      // get within reach of the ball
      if (b.plat === null) { yield* this.wait(0.2, "look"); continue; }
      if (b.plat !== this.plat || Math.abs(b.x - this.x) > L * 0.8) {
        const side = b.x > this.x ? -1 : 1;
        const ok = yield* this.go(b.plat, b.x + side * L * 0.62);
        if (!ok) { yield* this.wait(0.4, "look"); if (Math.random() < 0.3) break; continue; }
        if (Math.abs(b.vx) > L * 0.6) continue;
      }
      const dir = Math.sign(b.x - this.x) || this.facing;
      yield* this.face(dir);
      if (Math.random() < 0.3) {
        // stalk it like prey
        yield* this.wait(rand(0.5, 1.1), "crouch");
        this.wiggle = 1;
        yield* this.wait(rand(0.3, 0.6), "crouch");
        this.wiggle = 0;
        yield* this.jump(b.x - dir * L * 0.25, b.y, 0.6);
        b.kick(dir * rand(1.2, 2.6) * L * this.speedK(), -rand(1.5, 4) * L * this.speedK());
      } else {
        this.setAct("swat");
        for (let t = 0; t < 0.55; t += this.dt) {
          if (t > 0.3 && Math.abs(b.x - this.x) < L * 0.95) {
            const up = Math.random() < 0.35 ? -rand(2, 5) * L : 0;
            b.kick(dir * rand(1.5, 3.5) * L * this.speedK(), up * this.speedK());
            t = 0.42;
          }
          yield;
        }
      }
      yield* this.wait(rand(0.3, 0.8), "look");
    }
    this.cool.yarn = rand(6, 14);
    return true;
  }
  private speedK() { return this.env.calm ? 0.35 : 1; }

  private *explore(): Gen {
    const { L, terrain: T } = this.env;
    const vis = this.visiblePlats().filter(p => p !== this.plat);
    if (!vis.length) return yield* this.fidget();
    const w = vis.map(p => (p.kind === "media" ? 3 : p.kind === "box" ? 2 : p === T.floor ? 0.8 : 1.2) * (0.4 + Math.min(1, Math.abs((p.x0 + p.x1) / 2 - this.x) / (L * 4))));
    let r = Math.random() * w.reduce((a, b) => a + b, 0), i = 0;
    while ((r -= w[i]) > 0 && i < vis.length - 1) i++;
    const p = vis[i];
    const x = p === T.floor ? rand(L, this.env.W - L) : rand(p.x0 + L * 0.35, Math.max(p.x0 + L * 0.35, p.x1 - L * 0.35));
    if (!(yield* this.go(p, x))) { this.cool.explore = 2; return false; }
    this.cool.explore = rand(4, 10);
    const r2 = Math.random();
    if (r2 < 0.45) return yield* this.wait(rand(2, 5), "look");
    if (r2 < 0.75) return yield* this.wait(rand(2, 4), "sit");
    return true;
  }

  private *fidget(): Gen {
    const r = Math.random();
    this.cool.fidget = rand(4, 9);
    if (r < 0.3) { yield* this.wait(rand(1.2, 2), "sit"); return yield* this.wait(rand(2.5, 4), "groom"); }
    if (r < 0.45) { yield* this.wait(rand(1, 1.6), "sit"); return yield* this.wait(rand(1.2, 2), "scratch"); }
    if (r < 0.6) return yield* this.wait(1.5, "stretch");
    if (r < 0.75) { yield* this.wait(1, "sit"); return yield* this.wait(1.7, "yawn"); }
    return yield* this.wait(rand(2, 4), "look");
  }

  private *nap(nearX: number | null): Gen {
    const { L, pointer: P, terrain: T } = this.env;
    const spots = this.visiblePlats().filter(p => p.nap && p.kind !== "floor");
    let spot: Plat | null = null;
    if (nearX !== null) spot = this.platBelow(nearX, P.y);
    if (!spot || (!spot.nap && spot !== T.floor)) spot = spots.length ? pick(spots) : null;
    if (spot && spot !== this.plat) {
      const x = nearX !== null ? nearX + (Math.random() < 0.5 ? -1 : 1) * L * 0.7 : rand(spot.x0 + L * 0.4, Math.max(spot.x0 + L * 0.4, spot.x1 - L * 0.4));
      if (!(yield* this.go(spot, x))) { this.cool.nap = 10; return false; }
    }
    this.lastNap = 0;
    this.cool.nap = 60;
    this.cool.snooze = 40;
    // turn round a couple of times, then down
    yield* this.face(-this.facing);
    yield* this.face(-this.facing);
    yield* this.wait(1.4, "loaf");
    const t0 = this.env.time;
    const dur = rand(20, 60);
    const woke = () => {
      const e = this.env;
      return Math.abs(e.scrollV) > 700 || (e.time - P.lastMove < 0.1 && Math.hypot(P.x - this.x, P.y - this.y) < L * 1.1);
    };
    this.setAct("sleep");
    while (this.env.time - t0 < dur) {
      if (woke()) break;
      if (Math.random() < this.dt / 1.6) this.env.fx.say(this.x + this.facing * L * 0.2, this.y - L * 0.45, "z");
      yield;
    }
    yield* this.wait(1.2, "stretch");
    yield* this.wait(1.6, "yawn");
    return true;
  }

  private *knockSomething(): Gen {
    const { L, terrain: T, scrollY } = this.env;
    this.cool.knock = rand(20, 40);
    const cands = T.knock.filter(el => {
      const r = el.getBoundingClientRect();
      const y = r.bottom + scrollY;
      return this.visibleY(y) && Math.abs(r.left + r.width / 2 - this.x) < L * 6;
    });
    if (!cands.length) return false;
    const el = pick(cands);
    const r = el.getBoundingClientRect();
    const dir = Math.random() < 0.5 ? 1 : -1; // knock it from the left (pushing right) or the right
    const ex = dir > 0 ? r.left : r.right, ey = r.top + scrollY + r.height / 2;
    const p = this.platBelow(ex, ey);
    if (p.y - ey > L * 0.9) return false; // out of paw's reach
    if (!(yield* this.go(p, ex - dir * L * 0.55))) return false;
    yield* this.face(dir);
    yield* this.wait(rand(0.4, 0.9), "look");
    this.setAct("swat");
    for (let t = 0; t < 0.55; t += this.dt) {
      if (t >= 0.3 && t - this.dt < 0.3) this.env.fx.knock(el, dir);
      yield;
    }
    yield* this.wait(rand(1, 2), "sit");
    return true;
  }

  private *wrapRun(): Gen {
    const { L, W } = this.env;
    this.cool.wrap = rand(25, 50);
    const dir = this.x < W / 2 ? -1 : 1;
    yield* this.face(dir);
    this.vmax = L * 3.8;
    this.targetX = dir < 0 ? -L * 0.9 : W + L * 0.9; // past the edge; physics wraps it
    this.setAct("move");
    const start = this.x;
    let gone = false;
    while (this.targetX !== null && !this.air) {
      if (Math.abs(this.x - start) > W * 0.5 && !gone) {
        gone = true;
        this.targetX = dir < 0 ? W - L * rand(1, 3) : L * rand(1, 3);
      }
      yield;
    }
    return true;
  }

  private *startle(): Gen {
    const { L } = this.env;
    this.setAct("startle");
    yield* this.wait(0.15, "startle");
    this.launch(this.x - this.facing * L * 0.3, this.y, L * 0.45);
    if (!this.env.calm) this.env.fx.sparkle(this.x, this.y - L * 0.6, 3);
    while (this.air) yield;
    yield* this.wait(0.24, "land");
    yield* this.face(-this.facing);
    return yield* this.wait(1.2, "startle");
  }

  private *bump(): Gen {
    this.env.fx.say(this.x + this.facing * this.env.L * 0.45, this.y - this.env.L * 0.65, "mrrp");
    return yield* this.wait(0.95, "bump");
  }
}
