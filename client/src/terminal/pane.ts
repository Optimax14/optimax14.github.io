// A character-cell framebuffer drawn on a canvas. Demos write characters (and
// optional 2×4 sub-cell "braille" dots) with true colors; flush() paints them.

export const FONT_FAMILY = '"Plex Mono", ui-monospace, Menlo, monospace';

export type RGB = [number, number, number];

export const rgb = ([r, g, b]: RGB, k = 1) =>
  `rgb(${Math.min(255, r * k) | 0},${Math.min(255, g * k) | 0},${Math.min(255, b * k) | 0})`;

export class Pane {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
  cols = 0;
  rows = 0;
  cw = 8;
  ch = 16;
  fontSize: number;
  chars: string[] = [];
  colors: string[] = [];
  dots: Uint8Array = new Uint8Array(0);
  dotColors: string[] = [];
  bg = "#0f0f11";
  /** no background: flush clears to transparent so the page shows through (margin art) */
  transparent = false;
  /** device-pixel scale the backing store was sized with */
  dpr = 1;

  constructor(canvas: HTMLCanvasElement, rows: number, fontSize = 13) {
    this.canvas = canvas;
    this.ctx = canvas.getContext("2d", { alpha: false })!;
    this.rows = rows;
    this.fontSize = fontSize;
    this.resize();
  }

  resize() {
    const dpr = (this.dpr = Math.min(1.5, window.devicePixelRatio || 1));
    const ctx = this.ctx;
    ctx.font = `${this.fontSize}px ${FONT_FAMILY}`;
    this.cw = ctx.measureText("M").width;
    this.ch = Math.round(this.fontSize * 1.32);
    const width = this.canvas.parentElement?.clientWidth || 800;
    this.cols = Math.max(20, Math.floor(width / this.cw));
    const w = this.cols * this.cw,
      h = this.rows * this.ch;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.canvas.style.width = w + "px";
    this.canvas.style.height = h + "px";
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const n = this.cols * this.rows;
    this.prevChars = [];
    this.chars = new Array(n).fill(" ");
    this.colors = new Array(n).fill("");
    this.dots = new Uint8Array(n);
    this.dotColors = new Array(n).fill("");
  }

  clear() {
    this.chars.fill(" ");
    this.colors.fill("");
    this.dots.fill(0);
  }

  put(x: number, y: number, c: string, color: string) {
    if (x < 0 || y < 0 || x >= this.cols || y >= this.rows) return;
    const i = y * this.cols + x;
    this.chars[i] = c;
    this.colors[i] = color;
  }

  text(x: number, y: number, s: string, color: string) {
    for (let k = 0; k < s.length; k++) this.put(x + k, y, s[k], color);
  }

  /** Light one sub-cell dot; the grid is (2·cols) × (4·rows). */
  dot(px: number, py: number, color: string) {
    const x = px >> 1,
      y = py >> 2;
    if (px < 0 || py < 0 || x >= this.cols || y >= this.rows) return;
    const i = y * this.cols + x;
    this.dots[i] |= 1 << ((py & 3) * 2 + (px & 1));
    this.dotColors[i] = color;
  }

  /** In the light theme the whole terminal renders on paper: same hues, lightness flipped,
   *  so a bright glyph on black becomes a dark glyph on cream. */
  private lightCache = new Map<string, string>();
  private themeLight() {
    const d = document.documentElement.dataset;
    return d.theme === "light" && d.mode === "terminal";
  }
  private adapt(c: string) {
    let o = this.lightCache.get(c);
    if (o !== undefined) return o;
    o = flipLightness(c);
    this.lightCache.set(c, o);
    return o;
  }

  // what was painted last; a frame that writes the same cells is not painted again
  private prevChars: string[] = [];
  private prevColors: string[] = [];
  private prevDots = new Uint8Array(0);
  private prevDotColors: string[] = [];
  private prevLight = false;
  private same(light: boolean) {
    const n = this.chars.length;
    if (light !== this.prevLight || this.prevChars.length !== n) return false;
    const { chars, colors, dots, dotColors, prevChars, prevColors, prevDots, prevDotColors } = this;
    for (let i = 0; i < n; i++) {
      if (chars[i] !== prevChars[i] || dots[i] !== prevDots[i]) return false;
      if (chars[i] !== " " && colors[i] !== prevColors[i]) return false;
      if (dots[i] && dotColors[i] !== prevDotColors[i]) return false;
    }
    return true;
  }
  private remember(light: boolean) {
    this.prevChars = this.chars.slice();
    this.prevColors = this.colors.slice();
    this.prevDots = this.dots.slice();
    this.prevDotColors = this.dotColors.slice();
    this.prevLight = light;
  }

  flush() {
    const { ctx, cols, rows, cw, ch } = this;
    const light = this.themeLight();
    if (this.same(light)) return;
    this.remember(light);
    const bgWas = this.bg;
    if (this.transparent) {
      // cleared here, not by the caller: a skipped identical frame must keep its pixels
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, this.canvas.width, this.canvas.height);
      ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    } else {
      if (light) this.bg = "#f7f5ef";
      ctx.fillStyle = this.bg;
      ctx.fillRect(0, 0, cols * cw, rows * ch);
    }
    ctx.font = `${this.fontSize}px ${FONT_FAMILY}`;
    ctx.textBaseline = "middle";
    // Grouped by color: setting fillStyle parses a CSS color, and one fillText per cell is
    // thousands of calls a frame (slow in Firefox especially). So: one fillStyle per color,
    // dots as one path per color, and runs of same-colored ASCII drawn as one string
    // (the font is monospaced, so a run lands exactly on its cells).
    const dw = cw / 2,
      dh = ch / 4,
      r = Math.min(dw, dh) * 0.42;
    const { chars, colors, dots, dotColors } = this;
    const dotBy = new Map<string, number[]>();
    const textBy = new Map<string, (string | number)[]>();
    for (let y = 0; y < rows; y++) {
      const row = y * cols;
      let x = 0;
      while (x < cols) {
        const i = row + x;
        const m = dots[i];
        if (m) {
          const col = light ? this.adapt(dotColors[i]) : dotColors[i];
          let l = dotBy.get(col);
          if (!l) dotBy.set(col, (l = []));
          for (let b = 0; b < 8; b++) if (m & (1 << b)) l.push(x * cw + (b & 1) * dw + dw / 2 - r, y * ch + (b >> 1) * dh + dh / 2 - r);
        }
        const c = chars[i];
        if (c === " ") { x++; continue; }
        const raw = colors[i];
        let run = c, e = x + 1;
        if (c.charCodeAt(0) < 127)
          while (e < cols) {
            const j = row + e, d = chars[j];
            if (d === " " || colors[j] !== raw || d.charCodeAt(0) >= 127) break;
            if (dots[j]) break; // keep dot cells on the slow path so they are collected above
            run += d;
            e++;
          }
        const col = light ? this.adapt(raw) : raw;
        let l = textBy.get(col);
        if (!l) textBy.set(col, (l = []));
        l.push(run, x * cw, y * ch + ch / 2);
        x = e;
      }
    }
    const d2 = r * 2;
    for (const [col, l] of dotBy) {
      ctx.fillStyle = col;
      ctx.beginPath();
      for (let k = 0; k < l.length; k += 2) ctx.rect(l[k], l[k + 1], d2, d2);
      ctx.fill();
    }
    for (const [col, l] of textBy) {
      ctx.fillStyle = col;
      for (let k = 0; k < l.length; k += 3) ctx.fillText(l[k] as string, l[k + 1] as number, l[k + 2] as number);
    }
    this.bg = bgWas;
  }
}

/* ───────────── tiny 3D: rotate, project, rasterize into cells ───────────── */

export type Vec3 = [number, number, number];

export const RAMP = " .:-=+*#%";

export class Raster {
  depth: Float32Array;
  lum: Float32Array;
  tag: Int32Array;
  constructor(public pane: Pane) {
    const n = pane.cols * pane.rows;
    this.depth = new Float32Array(n);
    this.lum = new Float32Array(n);
    this.tag = new Int32Array(n);
  }
  reset() {
    const n = this.pane.cols * this.pane.rows;
    if (this.depth.length !== n) {
      this.depth = new Float32Array(n);
      this.lum = new Float32Array(n);
      this.tag = new Int32Array(n);
    }
    this.depth.fill(Infinity);
    this.tag.fill(-1);
  }
  /** Triangle from flat coordinates (no allocation). */
  tri9(ax: number, ay: number, az: number, bx: number, by: number, bz: number, cx: number, cy: number, cz: number, lum: number, tag: number) {
    const { cols, rows } = this.pane;
    const minX = Math.max(0, Math.floor(Math.min(ax, bx, cx))),
      maxX = Math.min(cols - 1, Math.ceil(Math.max(ax, bx, cx))),
      minY = Math.max(0, Math.floor(Math.min(ay, by, cy))),
      maxY = Math.min(rows - 1, Math.ceil(Math.max(ay, by, cy)));
    if (minX > maxX || minY > maxY) return;
    const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
    if (Math.abs(d) < 1e-9) return;
    const inv = 1 / d;
    const depth = this.depth;
    for (let y = minY; y <= maxY; y++) {
      const py = y + 0.5;
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5;
        const w0 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) * inv;
        if (w0 < -0.02) continue;
        const w1 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) * inv;
        if (w1 < -0.02) continue;
        const w2 = 1 - w0 - w1;
        if (w2 < -0.02) continue;
        const z = w0 * az + w1 * bz + w2 * cz;
        const i = y * cols + x;
        if (z < depth[i]) {
          depth[i] = z;
          this.lum[i] = lum;
          this.tag[i] = tag;
        }
      }
    }
  }
  /** Triangle in screen cell coordinates (x: col, y: row, z: depth). */
  tri(a: Vec3, b: Vec3, c: Vec3, lum: number, tag: number) {
    const { cols, rows } = this.pane;
    const minX = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))),
      maxX = Math.min(cols - 1, Math.ceil(Math.max(a[0], b[0], c[0]))),
      minY = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))),
      maxY = Math.min(rows - 1, Math.ceil(Math.max(a[1], b[1], c[1])));
    const d = (b[1] - c[1]) * (a[0] - c[0]) + (c[0] - b[0]) * (a[1] - c[1]);
    if (Math.abs(d) < 1e-9) return;
    for (let y = minY; y <= maxY; y++)
      for (let x = minX; x <= maxX; x++) {
        const px = x + 0.5,
          py = y + 0.5;
        const w0 = ((b[1] - c[1]) * (px - c[0]) + (c[0] - b[0]) * (py - c[1])) / d;
        const w1 = ((c[1] - a[1]) * (px - c[0]) + (a[0] - c[0]) * (py - c[1])) / d;
        const w2 = 1 - w0 - w1;
        if (w0 < -0.02 || w1 < -0.02 || w2 < -0.02) continue;
        const z = w0 * a[2] + w1 * b[2] + w2 * c[2];
        const i = y * cols + x;
        if (z < this.depth[i]) {
          this.depth[i] = z;
          this.lum[i] = lum;
          this.tag[i] = tag;
        }
      }
  }
}

export function rotY(v: Vec3, a: number): Vec3 {
  const c = Math.cos(a),
    s = Math.sin(a);
  return [c * v[0] + s * v[2], v[1], -s * v[0] + c * v[2]];
}
export function rotZ(v: Vec3, a: number): Vec3 {
  const c = Math.cos(a),
    s = Math.sin(a);
  return [c * v[0] - s * v[1], s * v[0] + c * v[1], v[2]];
}
export function rotX(v: Vec3, a: number): Vec3 {
  const c = Math.cos(a),
    s = Math.sin(a);
  return [v[0], c * v[1] - s * v[2], s * v[1] + c * v[2]];
}
export const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const cross = (a: Vec3, b: Vec3): Vec3 => [
  a[1] * b[2] - a[2] * b[1],
  a[2] * b[0] - a[0] * b[2],
  a[0] * b[1] - a[1] * b[0],
];
export const norm = (a: Vec3): Vec3 => {
  const l = Math.hypot(a[0], a[1], a[2]) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
};
export const dot3 = (a: Vec3, b: Vec3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** hue-preserving lightness flip, for drawing the dark-theme palette on paper */
export function flipLightness(c: string): string {
  let r = 0, g = 0, b = 0, a = 1;
  if (c.startsWith("#")) {
    const h = c.length === 4 ? c.slice(1).split("").map(x => x + x).join("") : c.slice(1, 7);
    r = parseInt(h.slice(0, 2), 16);
    g = parseInt(h.slice(2, 4), 16);
    b = parseInt(h.slice(4, 6), 16);
  } else {
    const m = c.match(/[\d.]+/g);
    if (!m) return c;
    [r, g, b] = m.slice(0, 3).map(Number);
    if (m[3] !== undefined) a = Number(m[3]);
  }
  r /= 255; g /= 255; b /= 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
  let h = 0, sat = 0;
  const l = (mx + mn) / 2;
  if (mx !== mn) {
    const d = mx - mn;
    sat = l > 0.5 ? d / (2 - mx - mn) : d / (mx + mn);
    h = mx === r ? (g - b) / d + (g < b ? 6 : 0) : mx === g ? (b - r) / d + 2 : (r - g) / d + 4;
    h /= 6;
  }
  const L = Math.min(0.9, Math.max(0.1, 1.02 - l * 0.98));
  const S = Math.min(1, sat * 1.1);
  const q = L < 0.5 ? L * (1 + S) : L + S - L * S, p2 = 2 * L - q;
  const f = (t: number) => {
    t = (t + 1) % 1;
    return t < 1 / 6 ? p2 + (q - p2) * 6 * t : t < 0.5 ? q : t < 2 / 3 ? p2 + (q - p2) * (2 / 3 - t) * 6 : p2;
  };
  const R = Math.round(f(h + 1 / 3) * 255), G = Math.round(f(h) * 255), B = Math.round(f(h - 1 / 3) * 255);
  return a < 1 ? `rgba(${R},${G},${B},${a})` : `rgb(${R},${G},${B})`;
}
