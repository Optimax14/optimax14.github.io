// Fig. 3: a toy frontier-based explorer. A robot with a 2-D lidar maps a floor
// plan it cannot see, always driving (BFS on known-free cells) to the nearest
// frontier: a known-free cell next to unknown space. Click to send it somewhere.

const W = 64,
  H = 40;
const UNKNOWN = 0,
  FREE = 1,
  WALL = 2;
const RAYS = 120,
  RANGE = 11,
  SPEED = 7; // cells per second

export type ExploreStats = { explored: number; frontier: number; planMs: number };
type Palette = { ink: string; accent: string; wash: string; ray: string; dot: string; path: string };

function floorPlan(): Uint8Array {
  const g = new Uint8Array(W * H);
  const wall = (x: number, y: number) => {
    if (x >= 0 && y >= 0 && x < W && y < H) g[y * W + x] = 1;
  };
  const hline = (y: number, x0: number, x1: number, doors: number[] = []) => {
    for (let x = x0; x <= x1; x++)
      if (!doors.some(d => x >= d && x < d + 3)) wall(x, y);
  };
  const vline = (x: number, y0: number, y1: number, doors: number[] = []) => {
    for (let y = y0; y <= y1; y++)
      if (!doors.some(d => y >= d && y < d + 3)) wall(x, y);
  };
  hline(0, 0, W - 1);
  hline(H - 1, 0, W - 1);
  vline(0, 0, H - 1);
  vline(W - 1, 0, H - 1);
  // corridor along y = 17..22, rooms above and below
  hline(16, 0, W - 1, [6, 22, 38, 54]);
  hline(23, 0, W - 1, [10, 30, 46, 58]);
  vline(16, 0, 16, [6]);
  vline(32, 0, 16);
  vline(48, 0, 16, [9]);
  vline(20, 23, H - 1, [30]);
  vline(40, 23, H - 1);
  // furniture
  for (const [x, y, w, h] of [
    [5, 5, 5, 3],
    [24, 4, 4, 6],
    [38, 8, 6, 2],
    [54, 4, 3, 3],
    [8, 30, 6, 3],
    [28, 28, 5, 5],
    [50, 30, 7, 2],
  ])
    for (let yy = y; yy < y + h; yy++) for (let xx = x; xx < x + w; xx++) wall(xx, yy);
  return g;
}

export class ExplorePlate {
  private ctx: CanvasRenderingContext2D;
  private truth = floorPlan();
  private known = new Uint8Array(W * H);
  private seenAt = new Float32Array(W * H);
  private robot = { x: 4.5, y: 19.5, th: 0 };
  private path: number[] = [];
  private goal = -1;
  private raf = 0;
  private running = false;
  private last = 0;
  private time = 0;
  private finishedAt = -1;
  private planMs = 0;
  private cell = 8;
  private dpr = 1;
  private w = 0;
  private h = 0;

  constructor(
    private canvas: HTMLCanvasElement,
    private palette: () => Palette,
    private onStats: (s: ExploreStats) => void,
    private reducedMotion: boolean
  ) {
    this.ctx = canvas.getContext("2d")!;
    this.reset();
  }

  reset() {
    this.known.fill(UNKNOWN);
    this.seenAt.fill(0);
    const starts = [
      [4.5, 19.5],
      [60.5, 20.5],
      [8.5, 34.5],
    ];
    const [x, y] = starts[Math.floor(Math.random() * starts.length)];
    this.robot = { x, y, th: 0 };
    this.path = [];
    this.goal = -1;
    this.finishedAt = -1;
    this.time = 0;
    this.scan();
    if (this.reducedMotion) {
      // show a finished map instead of animating
      for (let i = 0; i < W * H; i++) this.known[i] = this.truth[i] ? WALL : FREE;
      this.draw();
      this.report();
    }
  }

  resize() {
    const rect = this.canvas.getBoundingClientRect();
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = rect.width;
    this.h = rect.height;
    this.canvas.width = Math.round(this.w * this.dpr);
    this.canvas.height = Math.round(this.h * this.dpr);
    this.cell = Math.min(this.w / W, this.h / H);
    this.draw();
  }

  click(px: number, py: number) {
    const ox = (this.w - this.cell * W) / 2,
      oy = (this.h - this.cell * H) / 2;
    const x = Math.floor((px - ox) / this.cell),
      y = Math.floor((py - oy) / this.cell);
    if (x < 0 || y < 0 || x >= W || y >= H) return;
    const target = y * W + x;
    if (this.known[target] !== FREE) return;
    this.goal = target;
    this.path = this.bfs(c => c === target);
  }

  start() {
    if (this.running || this.reducedMotion) return;
    this.running = true;
    this.last = performance.now();
    const loop = (now: number) => {
      if (!this.running) return;
      const dt = Math.min(0.05, (now - this.last) / 1000);
      this.last = now;
      this.update(dt);
      this.draw();
      this.raf = requestAnimationFrame(loop);
    };
    this.raf = requestAnimationFrame(loop);
  }

  stop() {
    this.running = false;
    cancelAnimationFrame(this.raf);
  }

  private scan() {
    const { x, y } = this.robot;
    for (let r = 0; r < RAYS; r++) {
      const a = (r / RAYS) * Math.PI * 2;
      const dx = Math.cos(a),
        dy = Math.sin(a);
      for (let s = 0; s < RANGE; s += 0.35) {
        const cx = Math.floor(x + dx * s),
          cy = Math.floor(y + dy * s);
        if (cx < 0 || cy < 0 || cx >= W || cy >= H) break;
        const i = cy * W + cx;
        if (this.known[i] === UNKNOWN) this.seenAt[i] = this.time;
        if (this.truth[i]) {
          this.known[i] = WALL;
          break;
        }
        this.known[i] = FREE;
      }
    }
  }

  private isFrontier(i: number) {
    if (this.known[i] !== FREE) return false;
    const x = i % W,
      y = (i / W) | 0;
    return (
      (x > 0 && this.known[i - 1] === UNKNOWN) ||
      (x < W - 1 && this.known[i + 1] === UNKNOWN) ||
      (y > 0 && this.known[i - W] === UNKNOWN) ||
      (y < H - 1 && this.known[i + W] === UNKNOWN)
    );
  }

  // Breadth-first search over known-free cells, keeping a one-cell margin from walls.
  private bfs(isGoal: (c: number) => boolean): number[] {
    const t0 = performance.now();
    const start = Math.floor(this.robot.y) * W + Math.floor(this.robot.x);
    const prev = new Int32Array(W * H).fill(-1);
    prev[start] = start;
    const queue = [start];
    let found = -1;
    const nearWall = (i: number) => {
      const x = i % W,
        y = (i / W) | 0;
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const xx = x + dx,
            yy = y + dy;
          if (xx >= 0 && yy >= 0 && xx < W && yy < H && this.known[yy * W + xx] === WALL)
            return true;
        }
      return false;
    };
    for (let q = 0; q < queue.length; q++) {
      const c = queue[q];
      if (c !== start && isGoal(c)) {
        found = c;
        break;
      }
      const x = c % W,
        y = (c / W) | 0;
      for (const [dx, dy] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ]) {
        const xx = x + dx,
          yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        const nIdx = yy * W + xx;
        if (prev[nIdx] !== -1 || this.known[nIdx] !== FREE) continue;
        if (nearWall(nIdx) && !isGoal(nIdx)) continue;
        prev[nIdx] = c;
        queue.push(nIdx);
      }
    }
    this.planMs = performance.now() - t0;
    if (found < 0) return [];
    const path: number[] = [];
    for (let c = found; c !== start; c = prev[c]) path.push(c);
    return path.reverse();
  }

  private update(dt: number) {
    this.time += dt;
    if (this.finishedAt >= 0) {
      if (this.time - this.finishedAt > 2.5) this.reset();
      return;
    }
    if (!this.path.length) {
      this.goal = -1;
      this.path = this.bfs(c => this.isFrontier(c));
      if (!this.path.length) {
        this.finishedAt = this.time;
        this.report();
        return;
      }
    }
    // drive toward the next waypoint
    let budget = SPEED * dt;
    while (budget > 0 && this.path.length) {
      const c = this.path[0];
      const tx = (c % W) + 0.5,
        ty = ((c / W) | 0) + 0.5;
      const dx = tx - this.robot.x,
        dy = ty - this.robot.y,
        d = Math.hypot(dx, dy);
      if (d < 1e-6) {
        this.path.shift();
        continue;
      }
      this.robot.th = Math.atan2(dy, dx);
      const s = Math.min(d, budget);
      this.robot.x += (dx / d) * s;
      this.robot.y += (dy / d) * s;
      budget -= s;
      if (s === d) this.path.shift();
    }
    this.scan();
    // replan when the target frontier has been seen
    const end = this.path[this.path.length - 1];
    if (this.goal < 0 && end !== undefined && !this.isFrontier(end)) this.path = [];
    if (Math.floor(this.time * 4) !== Math.floor((this.time - dt) * 4)) this.report();
  }

  private report() {
    let free = 0,
      known = 0,
      frontier = 0;
    for (let i = 0; i < W * H; i++) {
      if (!this.truth[i]) free++;
      if (this.known[i] === FREE) known++;
      if (this.isFrontier(i)) frontier++;
    }
    this.onStats({ explored: known / free, frontier, planMs: this.planMs });
  }

  draw() {
    const g = this.ctx,
      p = this.palette(),
      c = this.cell;
    g.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    g.clearRect(0, 0, this.w, this.h);
    const ox = (this.w - c * W) / 2,
      oy = (this.h - c * H) / 2;
    g.fillStyle = p.dot;
    for (let y = 0; y < H; y++)
      for (let x = 0; x < W; x++) {
        const i = y * W + x,
          k = this.known[i];
        if (k === UNKNOWN) {
          if ((x + y) % 2 === 0) g.fillRect(ox + x * c + c / 2 - 0.6, oy + y * c + c / 2 - 0.6, 1.2, 1.2);
        }
      }
    g.fillStyle = p.wash;
    for (let i = 0; i < W * H; i++)
      if (this.known[i] === FREE) g.fillRect(ox + (i % W) * c, oy + ((i / W) | 0) * c, c + 0.5, c + 0.5);
    g.fillStyle = p.ink;
    for (let i = 0; i < W * H; i++)
      if (this.known[i] === WALL) {
        const fresh = this.time - this.seenAt[i] < 0.6;
        g.globalAlpha = fresh ? 0.55 : 1;
        g.fillRect(ox + (i % W) * c + 0.5, oy + ((i / W) | 0) * c + 0.5, c - 1, c - 1);
      }
    g.globalAlpha = 1;
    const rx = ox + this.robot.x * c,
      ry = oy + this.robot.y * c;
    // lidar fan
    if (this.running) {
      g.strokeStyle = p.ray;
      g.lineWidth = 1;
      g.beginPath();
      for (let r = 0; r < RAYS; r += 4) {
        const a = (r / RAYS) * Math.PI * 2;
        let s = 0;
        for (; s < RANGE; s += 0.35) {
          const cx = Math.floor(this.robot.x + Math.cos(a) * s),
            cy = Math.floor(this.robot.y + Math.sin(a) * s);
          if (cx < 0 || cy < 0 || cx >= W || cy >= H || this.truth[cy * W + cx]) break;
        }
        g.moveTo(rx, ry);
        g.lineTo(rx + Math.cos(a) * s * c, ry + Math.sin(a) * s * c);
      }
      g.stroke();
    }
    // planned path
    if (this.path.length) {
      g.strokeStyle = p.path;
      g.setLineDash([3, 3]);
      g.lineWidth = 1.5;
      g.beginPath();
      g.moveTo(rx, ry);
      for (const cc of this.path) g.lineTo(ox + ((cc % W) + 0.5) * c, oy + (((cc / W) | 0) + 0.5) * c);
      g.stroke();
      g.setLineDash([]);
    }
    // robot
    g.fillStyle = p.accent;
    g.beginPath();
    g.arc(rx, ry, c * 0.9, 0, Math.PI * 2);
    g.fill();
    g.strokeStyle = "#fff";
    g.lineWidth = 1.5;
    g.beginPath();
    g.moveTo(rx, ry);
    g.lineTo(rx + Math.cos(this.robot.th) * c * 0.9, ry + Math.sin(this.robot.th) * c * 0.9);
    g.stroke();
  }
}
