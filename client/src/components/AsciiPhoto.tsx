import { useEffect, useRef } from "react";
import { asset } from "@/data/research";
import { Pacer } from "@/lib/pace";

const RAMP = " .:-=+*#%@";
// 70 tones, sparse to dense: for the high-fidelity (masked) portraits
const FINE = " .'`^\",:;Il!i><~+_-?][}{1)(|/tfjrxnuvczXYUJCLQ0OZmwqpdbkhao*#MW&8%B@$";
// one clock per gallery row, so a single wipe sweeps left→right across every photo in it
const SWEEP = 2.6, PHOTO_HOLD = 8, ASCII_HOLD = 4;
const PERIOD = 2 * SWEEP + PHOTO_HOLD + ASCII_HOLD;
const clocks = new WeakMap<Element, { t0: number }>();
/** Loop phase for a cell at threshold t (0 = left edge of the row, 1 = right): ASCII opacity. */
function loopAlpha(phase: number, t: number) {
  const ramp = (v: number) => Math.max(0, Math.min(1, v));
  if (phase < ASCII_HOLD) return 1;
  const a = phase - ASCII_HOLD;
  if (a < SWEEP + PHOTO_HOLD) return ramp((t - (a / SWEEP) * 1.4 + 0.2) * 5 + 1);
  const b = a - SWEEP - PHOTO_HOLD;
  return ramp((((b / SWEEP) * 1.4 - 0.2) - t) * 5);
}
const FONT = '"Plex Mono", ui-monospace, Menlo, monospace';

/** A photo shown as colored ASCII (sampled from the photo itself). Photos in the same row
 *  share one loop: a wipe sweeps left→right across the row into the real photos, holds,
 *  then sweeps the ASCII back in. Hover or focus reveals one photo on its own. */
export default function AsciiPhoto({
  src,
  mask,
  alt,
  ratio = 3 / 4,
  loop: autoLoop = true,
  fine = !!mask,
}: {
  src: string;
  mask?: string;
  alt: string;
  ratio?: number;
  /** join the row-wide ASCII ↔ photo loop */
  loop?: boolean;
  /** small cells and the 70-tone ramp (default for masked portraits) */
  fine?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const cv = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const el = box.current!, c = cv.current!;
    const ctx = c.getContext("2d")!;
    const img = new Image();
    // optional subject mask (white = subject): only the subject is drawn in ASCII
    const mimg = mask ? new Image() : null;
    // fetch the photo (and mask) only once it comes near the screen, like the lazy <img>
    const near = new IntersectionObserver(
      ([e]) => {
        if (!e.isIntersecting) return;
        near.disconnect();
        img.src = asset(src);
        if (mimg) mimg.src = asset(mask!);
      },
      { rootMargin: "600px 0px" }
    );
    near.observe(el);
    let cells: { ch: string; col: string; t: number; gt: number; m: number }[] = [];
    let wash: string[] = [];
    let sample: HTMLCanvasElement | null = null, washAlpha = 0;
    let cols = 0, rows = 0, cw = 0, chH = 0, raf = 0, dpr = 1;
    let p = 0, target = 0, last = 0;
    const group = el.parentElement?.closest(".photos, .ab-gallery, .ab-photos") ?? el.parentElement!;
    let gx0 = 0, gxw = 1; // this photo's left edge and width as fractions of the row
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;

    const build = () => {
      if (!img.complete || !img.naturalWidth) return;
      if (mimg && (!mimg.complete || !mimg.naturalWidth)) return;
      const W = el.clientWidth, H = el.clientHeight;
      dpr = Math.min(2, devicePixelRatio || 1);
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      const fs = Math.max(3.2, W / (fine ? 120 : 40));
      ctx.font = `${fs}px ${FONT}`;
      cw = ctx.measureText("M").width;
      chH = fs * 1.18;
      cols = Math.ceil(W / cw);
      rows = Math.ceil(H / chH);
      // sample the photo with object-fit: cover
      const s = document.createElement("canvas");
      s.width = cols;
      s.height = rows;
      const sx = s.getContext("2d", { willReadFrequently: true })!;
      const ir = img.naturalWidth / img.naturalHeight, br = (cols * cw) / (rows * chH);
      let w = img.naturalWidth, h = img.naturalHeight, x0 = 0, y0 = 0;
      if (ir > br) (w = h * br), (x0 = (img.naturalWidth - w) / 2);
      else (h = w / br), (y0 = (img.naturalHeight - h) / 2);
      sx.drawImage(img, x0, y0, w, h, 0, 0, cols, rows);
      const d = sx.getImageData(0, 0, cols, rows).data;
      sample = s;
      let md: Uint8ClampedArray | null = null;
      if (mimg) {
        sx.clearRect(0, 0, cols, rows);
        sx.drawImage(mimg, x0 * (mimg.naturalWidth / img.naturalWidth), y0 * (mimg.naturalHeight / img.naturalHeight), w * (mimg.naturalWidth / img.naturalWidth), h * (mimg.naturalHeight / img.naturalHeight), 0, 0, cols, rows);
        md = sx.getImageData(0, 0, cols, rows).data;
      }
      const dark = document.documentElement.dataset.theme === "dark";
      const gr = group.getBoundingClientRect(), er = el.getBoundingClientRect();
      gx0 = (er.left - gr.left) / Math.max(1, gr.width);
      gxw = er.width / Math.max(1, gr.width);
      cells = [];
      wash = [];
      layer = null;
      cancelAnimationFrame(more);
      more = 0;
      // stretch each photo's own luminance range (2nd–98th percentile) to the full ramp
      const lums: number[] = [];
      for (let i = 0; i < cols * rows; i++) lums.push((0.2126 * d[4 * i] + 0.7152 * d[4 * i + 1] + 0.0722 * d[4 * i + 2]) / 255);
      const sorted = (md ? lums.filter((_, i) => md![4 * i] > 128) : [...lums]).sort((a, b) => a - b);
      if (!sorted.length) sorted.push(0, 1);
      const lo = sorted[Math.floor(sorted.length * 0.02)], hi = sorted[Math.floor(sorted.length * 0.98)];
      const span = Math.max(0.05, hi - lo);
      for (let i = 0; i < cols * rows; i++) {
        const r = d[4 * i], g = d[4 * i + 1], b = d[4 * i + 2];
        const L = Math.max(0, Math.min(1, (lums[i] - lo) / span)) ** 0.9;
        // dark page: bright pixels get dense glyphs; light page: dark pixels do
        const k = dark ? L : 1 - L;
        const R = fine ? FINE : RAMP;
        // inside a subject mask every cell gets at least a light glyph, so dark clothing still reads
        const kk = mimg ? 0.12 + 0.88 * k : k;
        const ch = R[Math.min(R.length - 1, Math.round(kk * (R.length - 1)))];
        // saturate, then pull toward the page so glyphs read on it: brighter on dark, deeper on light
        const m = (r + g + b) / 3, sat = 1.5;
        const f = (v: number) => {
          let o = m + (v - m) * sat;
          o = dark ? (fine && !mimg ? 40 + o * 1.0 : 70 + o * 0.8) : fine && !mimg ? o * 0.55 : o * 0.72;
          return Math.max(0, Math.min(255, Math.round(o)));
        };
        const col = `rgb(${f(r)},${f(g)},${f(b)})`;
        // a faint wash of the pixel's own color behind its glyph, so the photo reads at a glance
        washAlpha = md ? 0 : dark ? (fine ? 0.42 : 0.3) : fine ? 0.5 : 0.2;
        // a smooth diagonal wipe, with a little grain at the edge
        const x = i % cols, y = Math.floor(i / cols);
        // hover wipe (this photo only) and the row-wide loop threshold
        const t = 0.88 * ((x / cols) * 0.4 + (y / rows) * 0.6) + 0.12 * Math.random();
        const gt = 0.9 * (gx0 + gxw * (x / cols)) + 0.06 * (y / rows) + 0.04 * Math.random();
        const mv = md ? md[4 * i] / 255 : 1;
        cells.push({ ch: mv < 0.5 ? " " : ch, col, t, gt, m: mv });
      }
      draw();
    };

    let phase = 0, loop = false;
    // the full ASCII image is rendered once into an offscreen layer; each frame only copies
    // runs of cells from it at their current opacity (a few drawImage calls instead of
    // thousands of fillText calls), so the loop stays cheap while the page scrolls
    let layer: HTMLCanvasElement | null = null;
    const cellRect = (x: number, y: number, n = 1) => {
      const rx = Math.round(x * cw * dpr) / dpr, ry = Math.round(y * chH * dpr) / dpr;
      return [rx, ry, Math.round((x + n) * cw * dpr) / dpr - rx, Math.round((y + 1) * chH * dpr) / dpr - ry];
    };
    // The layer is built a few rows at a time (≈6 ms of work per frame), so a big portrait
    // never freezes the page: it scans in instead. Background and color wash are one call each.
    let layerRow = 0, layerCtx: CanvasRenderingContext2D | null = null, more = 0;
    const startLayer = () => {
      layer = document.createElement("canvas");
      layer.width = c.width;
      layer.height = c.height;
      const lc = (layerCtx = layer.getContext("2d")!);
      lc.setTransform(dpr, 0, 0, dpr, 0, 0);
      lc.font = ctx.font;
      lc.textBaseline = "top";
      lc.fillStyle = getComputedStyle(el).getPropertyValue("--ap-bg").trim() || "#000";
      lc.fillRect(0, 0, cols * cw, rows * chH);
      if (washAlpha && sample) {
        lc.globalAlpha = washAlpha;
        lc.imageSmoothingEnabled = false;
        lc.drawImage(sample, 0, 0, cols, rows, 0, 0, cols * cw, rows * chH);
        lc.globalAlpha = 1;
      }
      layerRow = 0;
    };
    const renderSome = (budget: number) => {
      const lc = layerCtx!, t0 = performance.now();
      let lastCol = "";
      while (layerRow < rows) {
        const y = layerRow++;
        for (let x = 0; x < cols; x++) {
          const cell = cells[y * cols + x];
          if (!cell || cell.ch === " ") continue;
          lc.globalAlpha = Math.min(1, cell.m * 1.4);
          if (cell.col !== lastCol) lc.fillStyle = lastCol = cell.col;
          lc.fillText(cell.ch, x * cw, y * chH);
        }
        if (performance.now() - t0 > budget) break;
      }
      lc.globalAlpha = 1;
      return layerRow >= rows;
    };
    const draw = () => {
      if (!layer) startLayer();
      if (layerRow < rows && !renderSome(6) && !more) more = requestAnimationFrame(() => ((more = 0), draw()));
      const W = el.clientWidth, H = el.clientHeight;
      ctx.clearRect(0, 0, W, H);
      for (let y = 0; y < rows; y++) {
        let x0 = 0, q0 = -1;
        const flush = (x1: number) => {
          if (q0 <= 0 || x1 <= x0) return;
          const [rx, ry, rw, rh] = cellRect(x0, y, x1 - x0);
          ctx.globalAlpha = q0;
          ctx.drawImage(layer!, rx * dpr, ry * dpr, rw * dpr, rh * dpr, rx, ry, rw, rh);
        };
        for (let x = 0; x < cols; x++) {
          const cell = cells[y * cols + x];
          if (!cell) break;
          // each cell fades out over a short window around its own threshold
          const a = Math.min(Math.max(0, Math.min(1, (cell.t - p) * 5 + 1)), loop ? loopAlpha(phase, cell.gt) : 1);
          const q = Math.round(a * 16) / 16;
          if (q !== q0) {
            flush(x);
            x0 = x;
            q0 = q;
          }
        }
        flush(cols);
      }
      ctx.globalAlpha = 1;
    };

    const tick = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000 || 0);
      last = now;
      const speed = target > p ? 1.1 : 1.6;
      p += Math.sign(target - p) * Math.min(Math.abs(target - p), dt * speed);
      draw();
      if (p !== target) raf = requestAnimationFrame(tick);
    };
    const go = (to: number) => {
      target = to;
      if (reduce) {
        p = to;
        draw();
        return;
      }
      cancelAnimationFrame(raf);
      last = performance.now();
      raf = requestAnimationFrame(tick);
    };

    // the row-wide loop: runs while the row is on screen
    let hovered = false, visible = false, loopRaf = 0, lastKey = "";
    const sweepPace = new Pacer();
    const clock = () => {
      let c = clocks.get(group);
      if (!c) clocks.set(group, (c = { t0: performance.now() - (ASCII_HOLD - 1.5) * 1000 }));
      return c;
    };
    const loopTick = (now: number) => {
      if (!visible) return;
      phase = (((now - clock().t0) / 1000) % PERIOD + PERIOD) % PERIOD;
      // redraw during sweeps, and once at each hold
      const inHold = phase < ASCII_HOLD || (phase > ASCII_HOLD + SWEEP && phase < ASCII_HOLD + SWEEP + PHOTO_HOLD);
      const key = inHold ? (phase < ASCII_HOLD ? "a" : "p") : "s";
      // during sweeps redraw at most ~60 times a second, evenly, whatever the display rate
      if (key !== lastKey || ((!inHold || p !== target) && sweepPace.tick(now, 1000 / 60))) draw();
      lastKey = key;
      loopRaf = requestAnimationFrame(loopTick);
    };
    const enter = () => {
      hovered = true;
      go(1.3);
    };
    const leave = () => {
      hovered = false;
      go(0);
    };
    el.addEventListener("pointerenter", enter);
    el.addEventListener("pointerleave", leave);
    el.addEventListener("focusin", enter);
    el.addEventListener("focusout", leave);
    const io = new IntersectionObserver(([e]) => {
      visible = e.isIntersecting;
      cancelAnimationFrame(loopRaf);
      if (visible && !reduce && autoLoop) {
        loop = true;
        loopRaf = requestAnimationFrame(loopTick);
      }
    });
    io.observe(el);
    img.onload = build;
    if (mimg) mimg.onload = build;
    if (img.complete) build();
    const ro = new ResizeObserver(build);
    ro.observe(el);
    // rebuild on theme change
    const mo = new MutationObserver(build);
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
    return () => {
      cancelAnimationFrame(raf);
      cancelAnimationFrame(loopRaf);
      el.removeEventListener("pointerenter", enter);
      el.removeEventListener("pointerleave", leave);
      el.removeEventListener("focusin", enter);
      el.removeEventListener("focusout", leave);
      io.disconnect();
      near.disconnect();
      ro.disconnect();
      mo.disconnect();
    };
  }, [src, mask, autoLoop, fine]);

  return (
    <div ref={box} className="ascii-photo" style={{ aspectRatio: String(ratio) }} tabIndex={0} role="img" aria-label={alt}>
      <img src={asset(src)} alt={alt} loading="lazy" decoding="async" />
      <canvas ref={cv} aria-hidden="true" />
    </div>
  );
}
