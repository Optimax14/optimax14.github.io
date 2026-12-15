import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { loadClips } from "./clips";
import { asset } from "@/data/research";
import { makeCat, type CatAnim, type Sidecar } from "./anim";
import { World, type Rect } from "./world";
import { Ball, Cat, Jar, Treat, type Clips, type Env, type Fx, type Pointer } from "./brain";
import { idleSeconds, onWake } from "@/lib/idle";
import { tally } from "@/utils/analytics";
import { onPerfLevel, perfLevel, reportFrame } from "@/lib/perf";
import { FUR_LOW, FUR_TOP, INK_MAX, INK_MIN_V, makeGlyphGpu, MAX_HIDE, type GlyphGpu } from "./glyphgpu";

/**
 * YarnCat: a 3D cat (and its ball of yarn) living in a world made of the page (world.ts), with its
 * behaviour in brain.ts and its skeleton in anim.ts. This file: the layers, the frame loop, the
 * three.js renders turned into coloured glyphs, the floor grid / slab sides, the thread.
 *
 * Scrolling: every layer is an absolutely positioned canvas inside the document, so the browser
 * scrolls it together with the content (no lag, no jitter). The cat and the ball are small sprite
 * canvases moved to their document position; the static scenery (slab sides and shadows, the floor
 * grid, the thread) is a viewport-and-a-half tall band canvas that is re-placed and redrawn only
 * when the reader scrolls near its edge.
 */

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

const MODEL = "cat/cat.glb";
const CLIPS = "cat/anim.bin"; // (the model's clips, apart from it and small: scripts/cat/pack)
const SIDECAR = "cat/clips.json";
const RAMP = " .,:;-~=+*x#%&@";
const YARN = [214, 30, 40];
const THREAD_LIFE = 45;
const TONE_LO = 0.34, TONE_HI = 0.72;

/** thread per page: document points with a birth time; NaN x breaks the line */
const threads = new Map<string, { x: number; y: number; t: number }[]>();

type Part = { x: number; y: number; vx: number; vy: number; life: number; max: number; ch: string; kind: number; size: number };

export function startYarnCat(layer: HTMLElement, getPath: () => string, calm: boolean): () => void {
  if (perfLevel() === 0) return () => {}; // a machine with nothing to spare: no cat
  const band = document.createElement("div"); // (the thread's strips: see placeBand)
  const catC = document.createElement("canvas");
  const ballC = document.createElement("canvas");
  const jarC = document.createElement("canvas");
  const treatC = document.createElement("canvas");
  const xn = { band: 0, resize: 0, grow: 0, mask: 0, ball: 0 };
  let xskip = "";
  const profOn = /[?&]catprof\b/.test(location.search); // (measuring, ?catprof: parts of a frame's work left out, to see what each costs)
  band.className = "yarn-band";
  catC.className = "yarn-sprite";
  ballC.className = "yarn-sprite";
  jarC.className = "yarn-sprite";
  treatC.className = "yarn-sprite";
  layer.append(band, jarC, ballC, catC, treatC);
  band.style.cssText = "position:absolute;top:0;left:0;width:100%;height:0;pointer-events:none;z-index:-1"; // (as wide as the page: canvases are held to their parent's width)
  catC.style.zIndex = "15";
  ballC.style.zIndex = "16";
  jarC.style.zIndex = "13";
  jarC.style.display = "none";
  treatC.style.display = "none";
  const cctx = catC.getContext("2d")!;
  const lctx = ballC.getContext("2d")!;
  const jctx = jarC.getContext("2d")!;
  const tctx = treatC.getContext("2d")!;
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--mono").trim() || "ui-monospace, monospace";
  let light = document.documentElement.dataset.theme === "light";
  let alive = true;
  const cleanup: (() => void)[] = [() => { band.remove(); catC.remove(); ballC.remove(); jarC.remove(); treatC.remove(); }];

  /* ───────── colour strings, cached ───────── */
  const cache = new Map<number, string>();
  const col = (r: number, g: number, b: number, a = 1) => {
    const R = clamp(r, 0, 255) >> 3, G = clamp(g, 0, 255) >> 3, B = clamp(b, 0, 255) >> 3, A = Math.round(clamp(a, 0, 1) * 20);
    const key = (((R << 10) | (G << 5) | B) << 5) | A;
    let s = cache.get(key);
    if (!s) cache.set(key, (s = `rgba(${R * 8 + 4},${G * 8 + 4},${B * 8 + 4},${(A / 20).toFixed(2)})`));
    return s;
  };
  const bucket = new Map<string, { xy: number[]; c: string[] }>();
  const put = (x: number, y: number, c: string, colr: string) => {
    let a = bucket.get(colr);
    if (!a) bucket.set(colr, (a = { xy: [], c: [] }));
    a.xy.push(x, y);
    a.c.push(c);
  };
  const flush = (c: CanvasRenderingContext2D) => {
    for (const [k, a] of bucket) {
      if (!a.c.length) continue;
      c.fillStyle = k;
      for (let i = 0; i < a.c.length; i++) c.fillText(a.c[i], a.xy[2 * i], a.xy[2 * i + 1]);
      a.xy.length = 0;
      a.c.length = 0;
    }
  };

  /* ───────── sizes ───────── */
  let W = 0, H = 0, dpr = 1, fs = 5.5, cw = 3.3, ch = 5.6, font = "", L = 260;
  const world = new World();
  const sprite = { cat: { w: 0, h: 0, head: 0 }, ball: { w: 0, h: 0, head: 0 }, jar: { w: 0, h: 0, head: 0 } };
  let paper = "#0e0e10";
  const layout = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = document.documentElement.clientWidth || innerWidth;
    H = innerHeight;
    const small = W < 1000;
    fs = small ? 5 : 6;
    font = `${fs}px ${mono}`;
    cctx.font = font;
    cw = cctx.measureText("M").width || fs * 0.6;
    ch = fs * 1.02;
    L = clamp(W * 0.185, 180, 280);
    sizePass(catPass, L * 1.7, L * 1.45);
    sizePass(ballPass, L * 0.46, L * 0.46);
    sizePass(jarPass, L * 0.66, L * 0.72);
    sprite.cat = { w: catPass.cols * cw, h: catPass.rows * ch, head: Math.round(L * 0.7 * dpr) / dpr }; // (whole device px: the picture may be put under it as an image)
    sprite.ball = { w: ballPass.cols * cw, h: ballPass.rows * ch, head: L * 0.1 };
    sprite.jar = { w: jarPass.cols * cw, h: jarPass.rows * ch, head: 0 };
    for (const [c, s, x] of [[catC, sprite.cat, cctx], [ballC, sprite.ball, lctx], [jarC, sprite.jar, jctx]] as const) {
      c.width = Math.ceil(s.w * dpr);
      c.height = Math.ceil((s.h + s.head) * dpr);
      // (shown at exactly its own pixels: a canvas a fraction of a pixel wider than its box is resampled)
      c.style.width = c.width / dpr + "px";
      c.style.height = c.height / dpr + "px";
      x.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    ball.r = L * 0.15;
    jar.r = L * 0.115;
    jar.h = L * 0.33;
    treatC.width = Math.ceil(TW * dpr);
    treatC.height = Math.ceil(TH * dpr);
    treatC.style.width = TW + "px";
    treatC.style.height = TH + "px";
    treatDrawn = "";
    paper = getComputedStyle(document.body).backgroundColor;
    if (!paper || /rgba\(.*, 0\)|transparent/.test(paper)) paper = light ? "#f7f5ef" : "#0e0e10";
    parsePaper();
    if (gg) {
      gg.size(catPass.cols, catPass.rows, cw, ch, dpr, blit);
      if (blit) { const [pw, ph] = gg.pageSize(); blitImg = new ImageData(pw, ph); blitBuf = new Uint8Array(blitImg.data.buffer); blitHas = false; }
      flagsBuf = new Uint8Array(catPass.cols * catPass.rows * 4);
      atlasDirty = true;
    }
    glC.style.width = glC.width / dpr + "px";
    glC.style.height = glC.height / dpr + "px";
    setGpu(gpu);
    world.invalidate();
    bandTop = -1e9; // re-place and redraw the scenery
  };

  /* ───────── three ───────── */
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: "low-power" });
  } catch {
    cleanup.forEach(f => f());
    return () => {};
  }
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x4a4036, 2.0));
  const key = new THREE.DirectionalLight(0xfff1de, 3.0);
  key.position.set(-0.5, 1.2, 0.9);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xc8d8ff, 1.4);
  rim.position.set(0.7, 0.7, -1.0);
  scene.add(rim);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 20000);
  const E = world.E;
  const camDir = new THREE.Vector3(0, Math.sin(E), Math.cos(E));
  // held up in the air the cat is seen from the side: a dangling cat reads best so
  const HELD_E = 0.12;
  const heldDir = new THREE.Vector3();
  let passE = E;

  /** a picture's pose: where its window, feet and scruff were, and the shadow that goes with it
   *  (shx, shy, shr: document px; shk: strength, 0 for none). Everything drawn for that picture
   *  (glyphs, shadow, the sprite's place) comes from here, never from a later frame of the cat */
  type Snap = { ox: number; oy: number; fade: number; fx: number; fy: number; hand: boolean; sx: number; sy: number; shx: number; shy: number; shr: number; shk: number };
  type Pass = { rt: THREE.WebGLRenderTarget; buf: Uint8Array; back: Uint8Array; cols: number; rows: number; pending: boolean; has: boolean; snap: Snap | null; gen: number; fresh: boolean };
  const mkPass = (): Pass => ({ rt: new THREE.WebGLRenderTarget(2, 3), buf: new Uint8Array(24), back: new Uint8Array(24), cols: 1, rows: 1, pending: false, has: false, snap: null, gen: 0, fresh: false });
  const catPass = mkPass(), ballPass = mkPass(), jarPass = mkPass();
  const TW = 56, TH = 30;
  let treatDrawn = "";

  /* ───────── the cat's glyphs on the GPU (glyphgpu.ts): the renderer's own canvas is the cat's
   * sprite, and the 2D sprite over it carries only the reactions. `toGlyphs` below is the same thing
   * on the CPU: the jar's, and the cat's too where the GPU path is not to be had ───────── */
  const glC = renderer.domElement;
  glC.className = "yarn-sprite";
  glC.style.zIndex = "15";
  glC.style.display = "none";
  layer.insertBefore(glC, catC);
  cleanup.push(() => glC.remove());
  let gg: GlyphGpu | null = null;
  let gpu = false;
  // Where the glyphs go: the renderer's own canvas is the sprite, in every browser. (Firefox shows a
  // WebGL canvas's new picture on its own clock, a frame after the page's new layout at times; that
  // no longer shows: while the cat moves its picture is drawn in a window that moves with it, so a
  // picture a frame late is the same picture in the same place with the last pose. Reading the
  // finished pixels back for a 2D sprite instead, as was done there, waits on the GPU every tick.)
  // "cat-gpu" = "blit" still does that; "0" draws the glyphs on the CPU.
  const gpuPref = (() => { try { return localStorage.getItem("cat-gpu"); } catch { return null; } })();
  const blit = gpuPref === "blit";
  let blitImg: ImageData | null = null, blitBuf = new Uint8Array(4), blitHas = false, blitNew = false;
  try {
    if (localStorage.getItem("cat-gpu") !== "0") { gg = makeGlyphGpu(renderer); gpu = gg.ok(); }
  } catch { gg = null; }
  let atlasDirty = true, maskKey = "", flagsAt = -1e9, flagsPending = false, flagsBuf = new Uint8Array(4), gpuTests = 0, gpuTestAt = 0, partsShown = true;
  let paperRGB: [number, number, number] = [0.055, 0.055, 0.063];
  const parsePaper = () => {
    const m = paper.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)/), h = paper.match(/^#([0-9a-f]{6})$/i);
    if (m) paperRGB = [+m[1] / 255, +m[2] / 255, +m[3] / 255];
    else if (h) { const v = parseInt(h[1], 16); paperRGB = [(v >> 16) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255]; }
  };
  /** which path draws the cat (the GPU one only if it is there and has not failed) */
  const setGpu = (on: boolean) => {
    const was = gpu;
    gpu = on && !!gg && gg.ok();
    const d = gpu && !blit ? "block" : "none";
    if (was === gpu && glC.style.display === d) return;
    glC.style.display = d;
    partsShown = true; // (the 2D sprite may still have the glyphs on it)
    blitHas = false;
    catC.style.display = "";
    catPass.has = false; catPass.fresh = false;
    maskKey = "";
    flagsAt = -1e9;
  };
  /** the cat's two sprites (reactions over glyphs), put with the top left of the reactions' at (x, y) */
  const placeCat = (x: number, y: number, glide = false) => {
    if (xskip.includes("place")) return;
    // at rest on whole device pixels (a canvas between two is resampled, and its glyphs soften);
    // on the way anywhere, wherever it is: a step rounded to pixels is uneven from frame to frame
    if (!glide || xskip.includes("round")) { x = Math.round(x * dpr) / dpr; y = Math.round(y * dpr) / dpr; }
    else { x = Math.round(x * 64) / 64; y = Math.round(y * 64) / 64; }
    catC.style.transform = `translate3d(${x}px,${y}px,0)`;
    if (gpu && !blit) glC.style.transform = `translate3d(${x}px,${y + sprite.cat.head}px,0)`;
  };
  /** the panes a pass at `s` is behind (none for what is in the hand) */
  const panesOver = (p: Pass, s: Snap, head: number) => {
    const sw = p.cols * cw, sh = p.rows * ch;
    return s.hand ? [] : world.blocks.filter(t => t.x1 > s.ox && t.x0 < s.ox + sw && t.y1 > s.oy - head && t.y0 < s.oy + sh);
  };
  /** the cat's picture (just rendered into its pass) to glyphs, on the GPU */
  const gpuGlyphs = (p: Pass, s: Snap) => {
    const g2 = gg!;
    if (atlasDirty) { atlasDirty = false; g2.atlas(`${light ? 700 : 600} ${fs}px ${mono}`); }
    const head = sprite.cat.head, C = p.cols, Rr = p.rows, sw = C * cw, sh = Rr * ch;
    const hide = panesOver(p, s, head);
    // what of the page is under each cell: only looked up again when the window or the page moved
    const key = `${s.ox}|${s.oy}|${world.version}|${s.hand}`;
    if (key !== maskKey) {
      maskKey = key;
      const m = g2.mask;
      m.fill(0);
      // (the cells whose middle is inside)
      const mark = (x0: number, x1: number, y0: number, y1: number, bit: number) => {
        const q0 = Math.max(0, Math.ceil((x0 - s.ox) / cw - 0.5)), q1 = Math.min(C - 1, Math.floor((x1 - s.ox) / cw - 0.5));
        const r0 = Math.max(0, Math.ceil((y0 - s.oy) / ch - 0.5)), r1 = Math.min(Rr - 1, Math.floor((y1 - s.oy) / ch - 0.5));
        for (let r = r0; r <= r1; r++) for (let q = q0, i = r * C + q0; q <= q1; q++, i++) m[i] |= bit;
      };
      for (const t of world.text) {
        if (!(t.x1 > s.ox - cw && t.x0 < s.ox + sw + cw && t.y1 > s.oy && t.y0 < s.oy + sh)) continue;
        if (!s.hand) mark(t.x0, t.x1, t.y0, t.y1, 1);
        mark(t.x0 - cw, t.x1 + cw, t.y0, t.y1, 2);
      }
      for (const t of hide) {
        mark(t.x0 - cw / 2, t.x1 + cw / 2, t.y0 - ch / 2, t.y1 + ch / 2, 4);
        mark(t.x0 - cw, t.x1 + cw, t.y0 - ch / 2, t.y1 + ch / 2, 8);
      }
      g2.maskChanged();
    }
    const shx = s.shx, shy = s.shy, shr = s.shr, shk = s.shk;
    let sa = shk <= 0.02 ? 0 : shk * (light ? 0.07 : 0.4);
    if (sa && world.inText(shx, shy)) sa *= 0.25;
    if (sa <= 0.01) sa = 0;
    const OY = s.oy - head, hpx: number[] = [];
    for (const t of hide) {
      if (hpx.length >= MAX_HIDE * 4) break;
      hpx.push(Math.floor(t.x0 - s.ox) - 1, Math.floor(t.y0 - OY) - 1 - head, Math.ceil(t.x1 - s.ox) + 1, Math.ceil(t.y1 - OY) + 1 - head);
    }
    g2.draw({
      rt: p.rt, light, fade: s.fade, paper: paperRGB, hide: hpx,
      furQ: Math.round((s.fx - s.ox) / cw), furR: Math.round((s.fy - s.oy) / ch), furLow: Math.round((L * 0.2) / ch),
      shadow: { x: shx - s.ox, y: shy - s.oy, rx: shr, r: light ? 60 / 255 : 0, g: light ? 45 / 255 : 0, b: light ? 25 / 255 : 0, a: sa },
    });
    const now = performance.now();
    // once (or a few times, until there is a cat in the picture to judge by): did glyphs come out?
    if (gpuTests < 12 && now - gpuTestAt > 400) {
      gpuTestAt = now;
      const r = g2.selfTest(p.rt);
      if (r === null) gpuTests++;
      else if (r) gpuTests = 99;
      else g2.fail();
    }
    if (!g2.ok()) { setGpu(false); return; }
    if (blit) {
      // the finished pixels, without making the page wait for the GPU: they are on the sprite a frame
      // or two later, together with the pose they were drawn from (the sprite itself is carried
      // along with the cat at every frame meanwhile, see placeNow)
      p.pending = true;
      const gen = p.gen;
      g2.readPageAsync(blitBuf).then(() => {
        p.pending = false;
        if (gen !== p.gen || !alive || !gpu) return;
        p.snap = s; p.has = true;
        blitHas = true; blitNew = true;
      }).catch(() => { p.pending = false; });
    }
    // which cells are cat (for picking it up) and how much of it is over words: read back now and
    // then, never for drawing
    if (!flagsPending && now - flagsAt > (prof.busy ? 250 : 1000)) {
      flagsAt = now;
      flagsPending = true;
      const gen = p.gen, buf = flagsBuf;
      g2.readFlags(buf).then(() => {
        flagsPending = false;
        if (gen !== p.gen || !alive || !gpu) return;
        const n = C * Rr;
        if (catMask.bits.length !== n) catMask.bits = new Uint8Array(n);
        const bits = catMask.bits;
        let cells = 0, dim = 0;
        for (let i = 0; i < n; i++) {
          const f = buf[i * 4 + 1];
          bits[i] = (f >> 1) & 1;
          if (f & 4) { cells++; if (f & 8) dim++; }
        }
        catMask.ox = s.ox; catMask.oy = s.oy; catMask.cols = C; catMask.rows = Rr; catMask.fx = s.fx; catMask.fy = s.fy;
        prof.faded = cells ? dim / cells : 0;
        prof.cells = cells;
      }).catch(() => { flagsPending = false; });
    }
  };
  /** the reactions (and nothing else) on the cat's 2D sprite, while the GPU draws the cat */
  const gpuParts = () => {
    const s = catPass.snap;
    if (!s) return;
    const head = sprite.cat.head, OX = s.ox, OY = s.oy - head;
    if (blit) {
      // the picture (as pixels) and the reactions over it, whenever either changed
      if (!blitNew && !parts.length && !partsShown) return;
      blitNew = false;
      cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      if (parts.length || partsShown) cctx.clearRect(0, 0, catC.width / dpr + 1, catC.height / dpr + 1);
      if (blitHas && blitImg && !xskip.includes("blit")) cctx.putImageData(blitImg, 0, Math.round(head * dpr));
      partsShown = parts.length > 0;
    } else {
      if (!parts.length && !partsShown) return;
      cctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      cctx.clearRect(0, 0, catC.width / dpr + 1, catC.height / dpr + 1);
      partsShown = parts.length > 0;
      // (an empty canvas is still a layer for the compositor to carry: out of the way with it)
      const d = partsShown ? "" : "none";
      if (catC.style.display !== d) catC.style.display = d;
    }
    if (!partsShown) return;
    drawParts(cctx, OX, OY, sprite.cat.w, sprite.cat.h + head);
    for (const t of panesOver(catPass, s, head)) { const x = Math.floor(t.x0 - OX) - 1, y = Math.floor(t.y0 - OY) - 1; cctx.clearRect(x, y, Math.ceil(t.x1 - OX) + 1 - x, Math.ceil(t.y1 - OY) + 1 - y); }
  };
  function sizePass(p: Pass, wpx: number, hpx: number) {
    p.cols = Math.ceil(wpx / cw);
    p.rows = Math.ceil(hpx / ch);
    p.rt.setSize(p.cols * 2, p.rows * 3);
    p.rt.texture.colorSpace = THREE.SRGBColorSpace;
    p.buf = new Uint8Array(p.cols * 2 * p.rows * 3 * 4);
    p.back = new Uint8Array(p.buf.length);
    p.has = false;
    p.gen++;
  }

  // the yarn: strands wound round six axes, a patch of the ball each. The pass does not carry a
  // picture of it but what the glyphs need: which way the strand under each cell runs on screen
  // (as a doubled angle, so that it averages) in red and green, and how brightly it is lit in blue

  // the treat jar: a glass cylinder (unit radius, height JH), a lid on a hinge, a few fish inside
  const JH = 2.5;
  const jarMesh = new THREE.Group();
  const mat = (c: number, o = 1) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.8, metalness: 0, transparent: o < 1, opacity: o, depthWrite: o >= 1 });
  const glass = new THREE.Mesh(new THREE.CylinderGeometry(1, 0.94, JH, 28, 1, true), mat(0xbdd6ea, 0.4));
  glass.position.y = JH / 2;
  glass.renderOrder = 2;
  const base = new THREE.Mesh(new THREE.CylinderGeometry(0.96, 0.9, 0.16, 28), mat(0xa9c6dc));
  base.position.y = 0.08;
  const jarRim = new THREE.Mesh(new THREE.TorusGeometry(1, 0.09, 8, 28), mat(0xd9e8f2));
  jarRim.rotation.x = Math.PI / 2;
  jarRim.position.y = JH;
  const hinge = new THREE.Group();
  hinge.position.set(1, JH + 0.06, 0);
  const lidMat = mat(0x3f9a94);
  const lid = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.1, 0.42, 28), lidMat);
  lid.position.set(-1, 0.21, 0);
  const knob = new THREE.Mesh(new THREE.SphereGeometry(0.3, 12, 8), lidMat);
  knob.position.set(-1, 0.56, 0);
  hinge.add(lid, knob);
  const fishMats = [mat(0xf08a4b), mat(0xe9b266), mat(0xf2a07a)];
  const fishes: THREE.Group[] = [];
  for (let i = 0; i < 6; i++) {
    const f = new THREE.Group();
    const b = new THREE.Mesh(new THREE.SphereGeometry(0.34, 10, 8), fishMats[i % 3]);
    b.scale.set(1.25, 0.62, 0.45);
    const t = new THREE.Mesh(new THREE.ConeGeometry(0.24, 0.34, 4), fishMats[i % 3]);
    t.rotation.z = -Math.PI / 2;
    t.scale.z = 0.4;
    t.position.x = -0.5;
    f.add(b, t);
    const a = i * 2.4;
    f.position.set(Math.cos(a) * 0.42, 0.34 + (i >> 1) * 0.36, Math.sin(a) * 0.42);
    f.rotation.set(Math.sin(i * 1.7) * 0.5, a * 1.3, Math.cos(i * 2.3) * 0.7);
    fishes.push(f);
  }
  jarMesh.add(base, ...fishes, glass, jarRim, hinge);
  jarMesh.visible = false;
  scene.add(jarMesh);

  /* ───────── the world ───────── */
  const ball = new Ball();
  const cat = new Cat(ball);
  const jar = new Jar();
  const treat = new Treat();
  cat.jar = jar;
  cat.treat = treat;
  let anim: CatAnim | null = null;
  let side: Sidecar | null = null;
  const pointer: Pointer = { x: -1e4, y: -1e4, sx: -1e4, sy: -1e4, speed: 0, lastMove: -1e4, inside: false };
  const parts: Part[] = [];
  const spawn = (x: number, y: number, vx: number, vy: number, life: number, c: string, kind: number, size = 1) => {
    if (parts.length < 60) parts.push({ x, y, vx, vy, life, max: life, ch: c, kind, size });
  };
  const fx: Fx = {
    dust(x, y, n) {
      for (let i = 0; i < n; i++) spawn(x + rand(-0.1, 0.1) * L, y - rand(0, 3), rand(-0.35, 0.35) * L, -rand(0.05, 0.2) * L, rand(0.3, 0.55), ".,`'"[(Math.random() * 4) | 0], 0);
    },
    sparkle(x, y, n) {
      if (calm) return;
      for (let i = 0; i < n; i++) spawn(x + rand(-0.2, 0.2) * L, y + rand(-0.2, 0.05) * L, rand(-0.12, 0.12) * L, -rand(0.05, 0.2) * L, rand(0.5, 0.9), "*+.'"[(Math.random() * 4) | 0], 3);
    },
    say(x, y, text) {
      spawn(x, y, rand(-0.02, 0.05) * L, -0.1 * L, text === "z" ? 2.6 : 1.5, text, text === "z" ? 2 : 1, text === "z" ? 1 : 1.3);
    },
    emote(g, x, y) { spawn(x, y, 0, -0.05 * L, g === "✦" ? 0.9 : 1.4, g, 5, 1); },
    bubble(x, y) {
      if (parts.some(q => q.kind === 6)) return;
      spawn(x, y, 0, 0, rand(2.6, 3.6), "o", 6, 1);
    },
  };
  const clipInfo = (n: string) => side?.clips?.find(c => c.name === n);
  const clips: Clips = {
    speed: g => anim?.speedOf(g) ?? 0.4,
    dur: n => clipInfo(n)?.duration ?? 1,
    ev: (n, k) => { const v = clipInfo(n)?.events?.[k]; return v === undefined ? [] : Array.isArray(v) ? v : [v]; },
    metres: m => anim?.metres(m) ?? m / 0.72,
  };
  let scrollV = 0, lastScroll = scrollY, time = 0;
  const muzzlePt = { x: 0, y: 0 }, _m = new THREE.Vector3();
  const env: Env = {
    world, pointer, fx, W: 0, H: 0, scrollY: 0, scrollV: 0, L: 0, calm, time: 0, clips,
    clipLeft: () => anim?.left() ?? 0,
    clipTime: () => anim?.clipTime() ?? { name: "", t: 0 },
    muzzle: () => muzzlePt,
    faded: () => prof.faded,
  };
  const syncEnv = () => {
    env.lazy = perfLevel() <= 1;
    env.drowsy = env.lazy || idleSeconds() > 120;
    env.W = W; env.H = H; env.scrollY = scrollY; env.scrollV = scrollV; env.L = L; env.time = time;
    pointer.x = pointer.sx;
    pointer.y = pointer.sy + scrollY;
  };

  /* ───────── the band: scenery and thread, in document space ───────── */
  let bandOn = true;
  let bandTop = -1e9, bandDirty = true, bandVersion = -1, threadDrawn = 0, threadN = 0, threadGrew = false;
  /* The thread is drawn on strips of canvas fixed to the document, a few dozen glyph rows each,
   * cut on the rows of the lattice (a glyph never straddles two), and only where the thread is.
   * A canvas that changes is handed to the compositor whole: one band 1.8 viewports tall, touched for
   * a few new glyphs at the yarn's end, cost a missed refresh on a fast display every time; and one
   * that followed the view had to be drawn again every time the reader scrolled. Strips stay where
   * they are: scrolling moves them for free, and only the strip the thread grows in is touched. */
  type Strip = { c: HTMLCanvasElement; x: CanvasRenderingContext2D; r0: number; r1: number; top: number; ink: boolean };
  const strips = new Map<number, Strip>();
  let fadeQ: Strip[] = []; // the strips still to redraw in this round of the thread's fading
  let bandW = 0, bandDpr = 0, layerH = "";
  const per = () => Math.max(8, Math.round(150 / ch));
  const stripAt = (k: number) => {
    let st = strips.get(k);
    if (st) return st;
    const c = document.createElement("canvas");
    c.style.display = "none";
    band.append(c);
    st = { c, x: c.getContext("2d")!, r0: k * per(), r1: (k + 1) * per(), top: 0, ink: false };
    st.top = Math.floor(st.r0 * ch * dpr) / dpr; // (on a device pixel)
    const wpx = Math.ceil(W * dpr), hpx = Math.ceil((st.r1 * ch - st.top) * dpr) + 1;
    c.width = wpx;
    c.height = hpx;
    c.style.width = wpx / dpr + "px";
    c.style.height = hpx / dpr + "px";
    c.style.maxWidth = "none";
    c.style.transform = `translate3d(0,${st.top}px,0)`;
    strips.set(k, st);
    return st;
  };
  /** the strips (block indices) rows r0..r1 of the lattice touch */
  const stripKeys = (r0: number, r1: number, into: Set<number>) => {
    const p = per();
    for (let k = Math.floor(Math.max(0, r0) / p); k <= Math.floor(Math.max(0, r1) / p); k++) into.add(k);
  };
  const placeBand = () => {
    const docH = world.docH || document.documentElement.scrollHeight;
    const lh = docH + "px";
    if (lh !== layerH) { layerH = lh; layer.style.height = lh; }
    if (bandTop > -1e8 && bandW === W && bandDpr === dpr) return false;
    // (a new size of page or of glyph: all of them again)
    bandTop = 0; bandW = W; bandDpr = dpr;
    for (const st of strips.values()) st.c.remove();
    strips.clear();
    fadeQ = [];
    xn.resize++;
    return true;
  };
  const thread = () => {
    const k = getPath();
    let t = threads.get(k);
    if (!t) threads.set(k, (t = []));
    return t;
  };
  const recordThread = () => {
    const t = thread();
    // drawn only while the ball rolls on a surface; it breaks when the ball flies
    const last = t[t.length - 1];
    if (!ball.onSurface || !ball.rolling) {
      if (last && !Number.isNaN(last.x)) t.push({ x: NaN, y: NaN, t: time });
      return;
    }
    const f = ball.pts(world).foot;
    if (!last || Number.isNaN(last.x) || Math.hypot(f.x - last.x, f.y - last.y) > 5) {
      t.push({ x: f.x, y: f.y - 1, t: time });
      threadGrew = true;
    }
    while (t.length && time - t[0].t > THREAD_LIFE) t.shift();
    if (t.length > 3000) t.splice(0, t.length - 3000);
  };
  /** a strip's part of the thread: all of it (`from` 1, over a cleared strip) or its new end.
   *  False if there was nothing to do. */
  const drawStrip = (st: Strip, from: number) => {
    const n = threadCells(st.r0, st.r1, from);
    if (!n && (from > 1 || !st.ink)) return false;
    const c = st.x;
    c.setTransform(dpr, 0, 0, dpr, 0, -st.top * dpr);
    if (from <= 1) c.clearRect(0, st.top - 1, W + 2, st.c.height / dpr + 2);
    paintCells(c, from > 1);
    st.ink = n > 0 || (from > 1 && st.ink);
    const d = st.ink ? "" : "none";
    if (st.c.style.display !== d) st.c.style.display = d;
    return true;
  };
  /** the rows of the lattice the thread's points from `from` on lie in (with a row to spare) */
  const threadKeys = (from: number) => {
    const t = thread(), ks = new Set<number>();
    for (let i = Math.max(0, from - 1); i < t.length; i++) if (!Number.isNaN(t[i].y)) { const r = Math.floor(t[i].y / ch); stripKeys(r - 1, r + 1, ks); }
    return ks;
  };
  /** all of the thread, on the strips it is in (the page changed under it); strips it has left go */
  const drawBand = () => {
    xn.band++;
    const ks = threadKeys(1);
    for (const [k, st] of strips) if (!ks.has(k)) { st.c.remove(); strips.delete(k); }
    for (const k of ks) drawStrip(stripAt(k), 1);
    threadN = thread().length;
    threadDrawn = time;
    fadeQ = [];
  };
  /** the new end of the thread, on the strip (or two) it is in */
  const growBand = () => {
    const t = thread(), from = Math.max(2, Math.min(threadN, t.length) - 1);
    for (const k of threadKeys(from)) drawStrip(stripAt(k), from);
    threadN = t.length;
  };
  /** the thread, in glyphs on the page's glyph lattice: strokes that follow the way it runs, one
   *  cell wide and no more, fading as it ages; faint where it crosses words.
   *  `from`: the first point to draw (a whole redraw starts at 1; while it only grows, the new end) */
  const cells = new Map<number, number>(); // lattice cell -> glyph code | age step << 8 | faint << 12
  const STEPS = 9;
  /** the thread's cells in rows r0 (inclusive) to r1, into `cells`; how many */
  const threadCells = (r0: number, r1: number, from: number) => {
    const t = thread();
    cells.clear();
    if (t.length < 2) return 0;
    const mark = (x: number, y: number, g: number, step: number) => {
      const q = Math.floor(x / cw), r = Math.floor(y / ch);
      if (q < 0 || q > 4000 || r < r0 || r >= r1) return;
      // a run along the row sits high, middle or low in its cell, so a shallow slant steps down
      // by thirds of a row and not a whole row at a time
      if (g === 0) { const f = y / ch - r; g = f < 0.34 ? 4 : f > 0.66 ? 5 : 0; }
      cells.set(r * 4096 + q, g | (step << 8));
    };
    // one cell for each step along it, never two side by side: a single strand, as thin as a
    // glyph gets. Shallow runs go a column at a time (high, middle or low in the row), the rest a
    // row at a time
    let lr = -1e9, lq = -1e9;
    for (let i = Math.max(1, from); i < t.length; i++) {
      const a = t[i - 1], p = t[i];
      if (Number.isNaN(a.x) || Number.isNaN(p.x)) { lr = lq = -1e9; continue; }
      const age = clamp((time - p.t) / THREAD_LIFE, 0, 1), step = Math.min(STEPS - 1, Math.floor(age * STEPS));
      const dx = p.x - a.x, dy = p.y - a.y, len = Math.hypot(dx, dy) || 1;
      const sx = Math.abs(dx) / cw, sy = Math.abs(dy) / ch; // (in cells)
      const flat = sy < sx * 0.75, steep = sx < sy * 0.45;
      const g = flat ? 0 : steep ? 1 : dx * dy < 0 ? 2 : 3;
      const n = Math.max(1, Math.ceil(len / (cw * 0.8)));
      for (let k = 0; k <= n; k++) {
        const x = a.x + (dx * k) / n, y = a.y + (dy * k) / n;
        const q = Math.floor(x / cw), r = Math.floor(y / ch);
        if (flat ? q === lq : r === lr) continue;
        lq = q; lr = r;
        mark(x, y, g, step);
      }
    }
    return cells.size;
  };
  const paintCells = (c: CanvasRenderingContext2D, over: boolean) => {
    c.font = `400 ${fs}px ${mono}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const [key, v] of cells) {
      const q = key % 4096, r = (key - q) / 4096, g = v & 255, step = v >> 8;
      const X = (q + 0.5) * cw, Y = (r + 0.5) * ch;
      if (over) c.clearRect(X - cw / 2, Y - ch / 2, cw, ch); // growing: over what was there
      const fresh = 1 - (step + 0.5) / STEPS;
      const a = (light ? 0.9 : 0.8) * (0.18 + 0.82 * fresh) * (world.inText(X, Y) ? 0.3 : 1);
      const ch1 = g === 0 ? "-" : g === 1 ? (step > 5 ? ":" : "|") : g === 2 ? "/" : g === 3 ? "\\" : g === 4 ? "\u00af" : "_";
      const k = light ? 0.8 : 0.95;
      put(X, Y, ch1, col(YARN[0] * k, YARN[1] * k, YARN[2] * k, a));
    }
    flush(c);
    c.font = font;
  };

  /* ───────── render a pass around a foot point, read it back ───────── */
  const renderPass = (p: Pass, fxp: number, fyp: number, ox: number, oy: number, fade: number, what: "cat" | "ball" | "jar", sync: boolean) => {
    const withCat = what === "cat";
    if (!anim || (p.pending && !sync)) return;
    const wpx = p.cols * cw, hpx = p.rows * ch;
    camera.left = ox - fxp;
    camera.right = ox + wpx - fxp;
    camera.top = fyp - oy;
    camera.bottom = fyp - (oy + hpx);
    passE = withCat ? E + (HELD_E - E) * cat.lifted() : E;
    heldDir.set(0, Math.sin(passE), Math.cos(passE));
    camera.position.copy(heldDir).multiplyScalar(5000);
    camera.up.set(0, 1, 0);
    camera.lookAt(0, 0, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    anim.object.visible = withCat;
    jarMesh.visible = what === "jar";
    renderer.setRenderTarget(p.rt);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    if (withCat) {
      anim.muzzle(_m);
      // the render camera looks at the foot from elevation E: world (x, y, z) -> screen (x, z sinE - y cosE)
      muzzlePt.x = fxp + _m.x;
      muzzlePt.y = fyp + _m.z * Math.sin(passE) - _m.y * Math.cos(passE);
    }
    const snap: Snap = { ox, oy, fade, fx: fxp, fy: fyp, hand: withCat && cat.held(), sx: 0, sy: 0, shx: 0, shy: 0, shr: 1, shk: 0 };
    if (withCat) {
      const g = cat.ground(), u = cat.under();
      if (u) { snap.shx = u.x; snap.shy = u.y; snap.shr = L * (0.24 - 0.06 * cat.lifted()) * g.k; snap.shk = u.a * (0.9 - 0.45 * cat.lifted()); }
      else if (!cat.held()) { snap.shx = g.x; snap.shy = g.y; snap.shr = L * 0.24 * g.k; snap.shk = cat.air ? 0.5 : 0.9; }
      // where the scruff is in this picture: held, that point of the sprite is kept under the hand
      anim.scruff(_m);
      snap.sx = fxp + _m.x;
      snap.sy = fyp + _m.z * Math.sin(passE) - _m.y * Math.cos(passE);
    }
    if (withCat && gpu) {
      // glyphs straight from the picture, on the GPU: nothing to wait for (but for the pixels
      // themselves where they go on the 2D sprite: the pose is theirs once they are in)
      if (!blit) { p.snap = snap; p.has = true; }
      p.fresh = false;
      gpuGlyphs(p, snap);
      return;
    }
    const done = () => {
      if (p === catPass && gpu) { p.pending = false; return; } // (a late answer from before the GPU took over)
      const t = p.buf; p.buf = p.back; p.back = t;
      p.snap = snap; p.has = true; p.pending = false; p.fresh = true;
    };
    if (sync) {
      renderer.readRenderTargetPixels(p.rt, 0, 0, p.cols * 2, p.rows * 3, p.back);
      done();
      return;
    }
    p.pending = true;
    const gen = p.gen;
    renderer
      .readRenderTargetPixelsAsync(p.rt, 0, 0, p.cols * 2, p.rows * 3, p.back)
      .then(() => { if (gen === p.gen && alive) done(); else p.pending = false; })
      .catch(() => { p.pending = false; });
  };

  /** turn a pass into glyphs on its sprite canvas, and put the sprite where the pass was taken */
  const toGlyphs = (p: Pass, c: CanvasRenderingContext2D, el: HTMLCanvasElement, head: number, extra: () => void) => {
    const s = p.snap!;
    const RW = p.cols * 2, RH = p.rows * 3, b = p.buf;
    const sw = p.cols * cw, sh = p.rows * ch;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, el.width / dpr + 1, el.height / dpr + 1); // all of it (the canvas is a part of a pixel taller than the rows)
    c.font = font;
    c.textAlign = "center";
    c.textBaseline = "middle";
    // the sprite's own origin in the document, with headroom for reactions above the cat
    const OX = s.ox, OY = s.oy - head;
    const text = world.text.filter(t => t.x1 > s.ox && t.x0 < s.ox + sw && t.y1 > s.oy && t.y0 < s.oy + sh);
    // cards, pictures and videos hide what passes behind them (a cat in the hand is in front of everything)
    const hide = p === catPass && s.hand || p === ballPass && ball.held ? [] : world.blocks.filter(t => t.x1 > s.ox && t.x0 < s.ox + sw && t.y1 > s.oy - head && t.y0 < s.oy + sh);
    const gain = light ? 0.55 : 1.3;
    const backs: number[] = []; // a backing under the solid cells (runs: x, y, width), so what's behind doesn't show through
    const glassy = p === jarPass;
    const furry = p === catPass;
    const inHand = p === catPass && s.hand;
    const mask = p === catPass ? catMask : null;
    let cells = 0, dim = 0;
    if (mask) {
      if (mask.bits.length !== p.cols * p.rows) mask.bits = new Uint8Array(p.cols * p.rows);
      else mask.bits.fill(0);
      mask.ox = s.ox; mask.oy = s.oy; mask.cols = p.cols; mask.rows = p.rows; mask.fx = s.fx; mask.fy = s.fy;
    }
    // (is that cell well inside the picture's silhouette? by the middle of it)
    const solid = (q: number, r: number) => b[((RH - 1 - (r * 3 + 1)) * RW + q * 2) * 4 + 3] > 150 && b[((RH - 1 - (r * 3 + 1)) * RW + q * 2 + 1) * 4 + 3] > 150;
    const furQ = Math.round((s.fx - s.ox) / cw), furR = Math.round((s.fy - s.oy) / ch), furLow = Math.round((L * 0.2) / ch);
    for (let r = 0; r < p.rows; r++) {
      const docY = s.oy + (r + 0.5) * ch;
      const rowT = text.filter(t => docY >= t.y0 && docY <= t.y1);
      const rowH = hide.filter(t => docY >= t.y0 - ch / 2 && docY <= t.y1 + ch / 2);
      for (let q = 0; q < p.cols; q++) {
        let A = 0, R = 0, G = 0, B = 0, mx = 0, my = 0;
        for (let j = 0; j < 3; j++)
          for (let i = 0; i < 2; i++) {
            const k = ((RH - 1 - (r * 3 + j)) * RW + q * 2 + i) * 4;
            const a = b[k + 3] / 255;
            if (!a) continue;
            A += a;
            R += b[k]; G += b[k + 1]; B += b[k + 2];
            mx += (i - 0.5) * a; my += (j - 1) * a;
          }
        if (A < 0.35) {
          // just outside the coat: a loose hair here and there, so the outline is fur and not a cut.
          // Which cells have one goes by where the cell is on the CAT (not on the page: it must
          // travel with the cat, and stay put while the cat does)
          if (!furry || A > 0) continue;
          const up = r > 0 && solid(q, r - 1), dn = r < p.rows - 1 && solid(q, r + 1), lf = q > 0 && solid(q - 1, r), rt = q < p.cols - 1 && solid(q + 1, r);
          if (!up && !dn && !lf && !rt) continue;
          const hq = q - furQ, hr = r - furR, h = Math.imul(hq * 73856093 ^ hr * 19349663, 2654435761) >>> 8;
          const low = hr > -furLow; // (belly, legs and tail are shaggier than the back)
          if (h % 100 >= (low ? FUR_LOW : FUR_TOP)) continue;
          const fx2 = s.ox + (q + 0.5) * cw;
          let clear = true;
          for (const t of rowT) if (fx2 >= t.x0 - cw && fx2 <= t.x1 + cw) { clear = false; break; }
          if (clear) for (const t of rowH) if (fx2 >= t.x0 - cw && fx2 <= t.x1 + cw) { clear = false; break; }
          if (!clear) continue;
          const g2 = dn ? (h & 256 ? "'" : "`") : up ? (h & 256 ? "," : ".") : h & 256 ? ":" : h & 512 ? "'" : ".";
          put(fx2 - OX, docY - OY, g2, light ? col(88, 86, 90, 0.7 * s.fade) : col(188, 190, 198, 0.72 * s.fade));
          continue;
        }
        const docX = s.ox + (q + 0.5) * cw;
        let over = 1;
        // over words the cat is only passing, faintly (in the hand it's in front of everything)
        if (!inHand) for (const t of rowT) if (docX >= t.x0 && docX <= t.x1) { over = 0.2; break; }
        cells++;
        if (over < 1) dim++;
        let hid = false;
        for (const t of rowH) if (docX >= t.x0 - cw / 2 && docX <= t.x1 + cw / 2) { hid = true; break; }
        if (hid) { if (over === 1) dim++; continue; }
        const n = A / 6;
        if (over === 1 && n > 0.5) {
          const bx = docX - OX - cw / 2, by = docY - OY - ch / 2, e = backs.length;
          if (e && backs[e - 2] === by && Math.abs(backs[e - 3] + backs[e - 1] - bx) < 0.01) backs[e - 1] += cw;
          else backs.push(bx, by, cw);
        }
        if (mask && over === 1 && n > 0.3) mask.bits[r * p.cols + q] = 1;
        R = (R / A) * gain; G = (G / A) * gain; B = (B / A) * gain;
        const lum = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
        let tone = -1;
        if (furry && !light) {
          // the coat is dark and even: stretch it so the stripes and the shading read, and lift it
          // into the range the page's own text lives in, keeping a little of its tint
          const l2 = Math.pow(clamp((lum - TONE_LO) / (TONE_HI - TONE_LO), 0, 1), 0.85);
          const top = 100 + 118 * l2, sc = top / Math.max(R, G, B, 1);
          R = R * sc * 0.6 + top * 0.4; G = G * sc * 0.6 + top * 0.385; B = B * sc * 0.6 + top * 0.37;
          tone = l2;
        }
        if (furry && light) { const k = Math.min(1, INK_MAX / Math.max(R, G, B, 1)); R *= k; G *= k; B *= k; } // (white fur on paper: grey ink)
        const m = (R + G + B) / 3;
        const r2 = m + (R - m) * 1.2, g2 = m + (G - m) * 1.2, b2 = m + (B - m) * 1.2;
        const a = over * s.fade;
        const X = docX - OX, Y = docY - OY;
        let glyph: string;
        if (n > 0.8) {
          // on dark, light is ink; on paper, shade is ink (dense glyphs where the fur is dark)
          const v = light ? clamp(0.45 + (0.5 - lum) * 1.3, furry ? INK_MIN_V : 0.35, 1) : tone >= 0 ? 0.36 + 0.64 * tone : clamp((lum - 0.05) / 0.5, 0, 1);
          glyph = RAMP[clamp(Math.round(v * (RAMP.length - 1)), 2, RAMP.length - 1)];
          put(X, Y, glyph, col(r2, g2, b2, a));
        } else {
          const ax = mx / A, ay = my / A;
          if (glassy && Math.abs(ax) < 0.07 && Math.abs(ay) < 0.1) glyph = (r + q) % 2 ? ":" : ".";
          else if (n < 0.3) glyph = ay > 0.25 ? "," : ay < -0.25 ? "'" : ".";
          else if (Math.abs(ay) * ch > Math.abs(ax) * cw * 2.2) glyph = n > 0.55 ? "-" : ay > 0 ? "_" : "`";
          else if (Math.abs(ax) * cw * 2 > Math.abs(ay) * ch) glyph = n < 0.5 ? ":" : ax < 0 ? ")" : "(";
          else glyph = ax * ay > 0 ? "\\" : "/";
          put(X, Y, glyph, col(r2, g2, b2, (0.55 + 0.45 * n) * a));
        }
      }
    }
    if (furry) { prof.faded = cells ? dim / cells : 0; prof.cells = cells; } // how much of the cat is over the words, and how much of it was drawn (dev checks)
    if (backs.length) {
      c.fillStyle = paper;
      c.globalAlpha = 0.86 * s.fade;
      for (let i = 0; i < backs.length; i += 3) c.fillRect(backs[i] - 0.25, backs[i + 1] - 0.25, backs[i + 2] + 0.5, ch + 0.5);
      c.globalAlpha = 1;
    }
    c.font = `${light ? 700 : 600} ${fs}px ${mono}`; // a heavier stroke carries the shading (on paper most of all)
    flush(c);
    c.font = font;
    extra();
    // (and the shadow and the reactions with it)
    for (const t of hide) { const x = Math.floor(t.x0 - OX) - 1, y = Math.floor(t.y0 - OY) - 1; c.clearRect(x, y, Math.ceil(t.x1 - OX) + 1 - x, Math.ceil(t.y1 - OY) + 1 - y); }
    el.style.transform = `translate3d(${OX}px,${OY}px,0)`;
  };

  /** bytes of an sRGB render target back to the linear values the shader wrote */

  /** the cat's last drawn silhouette, cell by cell, for picking it up (document coords) */
  const catMask = { ox: 0, oy: 0, cols: 0, rows: 0, fx: 0, fy: 0, bits: new Uint8Array(0) };
  const INTERACTIVE = "a,button,input,textarea,select,label,summary,[role=button],[contenteditable]:not([contenteditable=false]),[tabindex]:not([tabindex=\"-1\"])";
  /** is the visible cat under this document point (and nothing on the page above it there)? */
  const hitCat = (x: number, y: number, target: EventTarget | null) => {
    if (!anim || !catMask.cols) return false;
    if ((target as Element | null)?.closest?.(INTERACTIVE)) return false;
    if (world.inText(x, y)) return false;
    // the silhouette drawn may be a frame old: follow the cat since
    const cp = cat.pt();
    const q0 = Math.floor((x - (cp.x - catMask.fx) - catMask.ox) / cw), r0 = Math.floor((y - (cp.y - catMask.fy) - catMask.oy) / ch);
    for (let r = r0 - 1; r <= r0 + 1; r++)
      for (let q = q0 - 1; q <= q0 + 1; q++)
        if (r >= 0 && q >= 0 && r < catMask.rows && q < catMask.cols && catMask.bits[r * catMask.cols + q]) return true;
    return false;
  };

  /** a soft contact shadow, drawn into a sprite (document coords in, sprite coords out) */
  const shadow = (c: CanvasRenderingContext2D, OX: number, OY: number, x: number, y: number, rx: number, k: number) => {
    if (k <= 0.02) return;
    let a = k * (light ? 0.07 : 0.4);
    if (world.inText(x, y)) a *= 0.25;
    if (a <= 0.01) return;
    c.fillStyle = light ? `rgba(60,45,25,${a.toFixed(3)})` : `rgba(0,0,0,${a.toFixed(3)})`;
    c.beginPath();
    c.ellipse(x - OX, y - OY, rx, rx * 0.42, 0, 0, Math.PI * 2);
    c.fill();
  };

  const EMOTE: Record<string, number[]> = { "!": [255, 122, 61], "?": [140, 190, 255], "♪": [240, 150, 190], "~": [220, 200, 170], "#": [235, 80, 70], "✦": [255, 214, 120] };
  /** particles near a sprite, drawn into it */
  const drawParts = (c: CanvasRenderingContext2D, OX: number, OY: number, w: number, h: number) => {
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const q of parts) {
      const x = q.x - OX, y = q.y - OY;
      if (x < -20 || x > w + 20 || y < -20 || y > h + 20) continue;
      if (q.kind === 5) {
        // springy pop: overshoot, settle, float, fade
        const age = 1 - q.life / q.max;
        const sc = age < 0.12 ? (age / 0.12) * 1.45 : 1.45 - 0.35 * clamp((age - 0.12) / 0.2, 0, 1);
        const a = clamp(q.life / (q.max * 0.35), 0, 1);
        const e = EMOTE[q.ch] ?? [230, 230, 230];
        c.font = `700 ${(fs * 4.2 * sc).toFixed(1)}px ${mono}`;
        c.fillStyle = col(e[0] * (light ? 0.75 : 1), e[1] * (light ? 0.75 : 1), e[2] * (light ? 0.75 : 1), a);
        c.fillText(q.ch, x + Math.sin(age * 9) * 1.5, y);
        continue;
      }
      if (q.kind === 6) {
        // a bubble that slowly swells with the breathing, then pops
        const age = 1 - q.life / q.max;
        const r = (2 + age * L * 0.05) * (1 + Math.sin(age * 18) * 0.06);
        c.strokeStyle = light ? col(70, 110, 170, 0.8) : col(200, 225, 255, 0.75);
        c.lineWidth = 1.4;
        c.beginPath();
        c.arc(x, y - r, r, 0, Math.PI * 2);
        c.stroke();
        continue;
      }
      const a = clamp(Math.min(q.life / q.max, (q.max - q.life) / 0.15 + 0.2), 0, 1);
      c.font = q.size === 1 && q.kind !== 2 ? font : `600 ${(fs * q.size * (q.kind === 2 ? 3.2 : 1.5)).toFixed(1)}px ${mono}`;
      const t = time * 6 + q.x * 0.05;
      c.fillStyle =
        q.kind === 0 ? (light ? col(120, 110, 95, 0.7 * a) : col(140, 132, 122, 0.7 * a))
          : q.kind === 2 ? (light ? col(70, 100, 160, 0.95 * a) : col(205, 220, 255, 0.9 * a))
            : q.kind === 3 ? col(255, 214 + 30 * Math.sin(t), 140 + 90 * Math.sin(t * 1.3), a)
              : light ? col(150, 80, 60, a) : col(240, 170, 150, a);
      c.fillText(q.ch, x, y);
    }
    c.font = font;
  };
  const stepParts = (dt: number) => {
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      q.life -= dt;
      if (q.life <= 0) {
        parts.splice(i, 1);
        if (q.kind === 6) for (let k = 0; k < 4; k++) spawn(q.x + rand(-6, 6), q.y - L * 0.05, rand(-0.15, 0.15) * L, -rand(0, 0.12) * L, 0.35, k ? "." : "*", 3);
        continue;
      }
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      if (q.kind === 0) { q.vy += L * 1.6 * dt; q.vx *= Math.exp(-4 * dt); }
      else if (q.kind === 2) { q.x += Math.sin(q.life * 2.5) * 6 * dt; const age = 1 - q.life / q.max; q.ch = age > 0.45 ? "Z" : "z"; q.size = 1 + age * 1.1; }
      else if (q.kind === 3) { q.vx *= Math.exp(-2 * dt); q.vy *= Math.exp(-2 * dt); }
    }
  };

  /* ───────── the jar: where it may come in, and when ───────── */
  let nextJar = rand(70, 150), calmFor = 0, lastPath = "", lastActivity = "";
  /** a spot near the cat's part of the page with a clear run in from the side */
  const jarSpot = () => {
    const cp = cat.pt();
    const lo = scrollY + world.headerBottom + L * 0.7, hi = scrollY + H - L * 0.12;
    const clear = (x: number, y: number, k: number) => {
      const box = { x0: x - L * 0.17 * k, y0: y - L * 0.42 * k, x1: x + L * 0.17 * k, y1: y + L * 0.05 * k };
      return world.textCover(box) === 0 && world.contentCover(box) === 0 && world.avoidCover(box) === 0;
    };
    let best: { s: NonNullable<typeof cat.s>; x: number; z: number; from: number; c: number } | null = null;
    for (let i = 0; i < 80; i++) {
      const side = Math.random() < 0.5 ? -1 : 1;
      const s = world.desk!;
      const z = world.deskZ(clamp(cp.y + rand(-1.2, 1.2) * L, lo, hi));
      const inset = rand(0.75, 1.7) * L; // room for the cat on either side of it
      const edge = side < 0 ? -L * 0.5 : W + L * 0.5;
      const x = side < 0 ? inset : W - inset;
      if (x < s.x0 + L * 0.1 || x > s.x1 - L * 0.1) continue;
      const p = world.project(s, x, z);
      if (p.y < lo || p.y > hi) continue;
      let ok = true;
      for (let X = side < 0 ? 0 : W; ok && (side < 0 ? X <= p.x : X >= p.x); X -= side * L * 0.2) ok = clear(X, p.y, p.k);
      if (!ok || !clear(p.x, p.y, p.k)) continue;
      if (world.slabAt(x, z)) continue;
      const d = Math.hypot(p.x - cp.x, p.y - cp.y);
      if (d < L * 0.8) continue;
      const c = Math.abs(d - L * 1.8) + Math.random() * L * 0.3;
      if (!best || c < best.c) best = { s, x, z, from: edge, c };
    }
    return best;
  };
  const sendJar = () => {
    if (jar.state !== "away" || !anim || cat.held()) return false;
    const sp = jarSpot();
    if (!sp) return false;
    jar.come(sp.s, sp.x, sp.z, sp.from);
    treat.state = "none";
    cat.offer();
    return true;
  };
  const drawTreat = () => {
    if (treat.state === "none") { if (treatC.style.display !== "none") treatC.style.display = "none"; return; }
    const sc = (treat.state === "held" ? 1 : treat.k) * (L / 260);
    const key = `${light}|${sc.toFixed(2)}`;
    if (key !== treatDrawn) {
      treatDrawn = key;
      tctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      tctx.clearRect(0, 0, TW, TH);
      tctx.font = `700 ${(15 * sc).toFixed(1)}px ${mono}`;
      tctx.textAlign = "center";
      tctx.textBaseline = "middle";
      tctx.fillStyle = light ? "rgba(247,245,239,0.9)" : "rgba(12,12,14,0.9)";
      tctx.beginPath();
      tctx.ellipse(TW / 2, TH / 2, 15 * sc, 7.5 * sc, 0, 0, Math.PI * 2);
      tctx.fill();
      tctx.fillStyle = light ? "#c2571f" : "#f39a5c";
      tctx.fillText("><>", TW / 2, TH / 2 + 0.5);
    }
    if (treatC.style.display !== "block") treatC.style.display = "block";
    treatC.style.zIndex = treat.state === "held" || treat.state === "fall" || treat.state === "mouth" ? "18" : "14";
    treatC.style.transform = `translate3d(${(treat.x - TW / 2).toFixed(1)}px,${(treat.y - TH / 2).toFixed(1)}px,0)`;
  };

  /* ───────── frame ───────── */
  // headless test browsers render in software, where async readback lags: let tests opt out
  const sync = import.meta.env.DEV && localStorage.getItem("cat-sync") === "1";
  const prof = {
    sim: 0, gl: 0, glyph: 0, band: 0, frames: 0, worst: 0, faded: 0, cells: 0,
    // for measuring and comparing the two paths on a production build (?catprof)
    act: "", busy: false, freeze: false, ticks: 0, skip: (v: string) => { xskip = v; }, n: xn, face: 0, clip: "", th: () => cat.th, activity: () => cat.activity, gait: () => cat.gait, gpu: () => gpu, blit: () => gpu && blit, setGpu: (on: boolean) => setGpu(on),
    force: (name: string, arg = 0) => { cat.force(name, arg); wake(); }, at: () => cat.pt(),
    snap: () => catPass.snap, disp: () => dispMs, ground: () => cat.ground(), held: () => cat.held(), ballAt: () => ball.pts(world).c,
  };
  let raf = 0, last = 0, frameN = 0, lastRender = -1, lastJarRender = -1, jarSig = "";
  const near = (y0: number, y1: number) => y1 > scrollY - H * 0.3 && y0 < scrollY + H * 1.3;
  const restful = new Set(["sit", "look", "sitwrap", "sleep", "loaf", "idle", "groom", "lookup", "knead"]);
  // frame budget: full rate only while something is really moving. A cat that sits, grooms or sleeps
  // is drawn a few times a second, and a sleeping one with nobody at the page twice a second.
  let lastTick = 0, dispMs = 1000 / 60, prevRaf = 0, frameSkip = 0;
  /** a sprite's origin: on the glyph lattice (so a still cat's glyphs stay put), then on a whole
   *  device pixel (so the canvas is not resampled where a css px is not a whole number of them) */
  /* Where the cat is SHOWN. The world ticks at most 60 times a second (fewer on a struggling
   * machine), the display may refresh 165 times: between ticks the sprite is carried, rigidly (picture
   * and shadow as one image), from where the cat was shown to where the last tick put it, a whole
   * device pixel at a time. Only the pose changes at the tick rate. */
  const shown = { x0: 0, y0: 0, x1: 0, y1: 0, at: 0, ms: 16, ok: false };
  const shownAt = (now: number) => {
    const u = clamp((now - shown.at) / shown.ms, 0, 1);
    return { x: shown.x0 + (shown.x1 - shown.x0) * u, y: shown.y0 + (shown.y1 - shown.y0) * u };
  };
  const aimShown = (now: number, x: number, y: number, ms: number, cut: boolean) => {
    const p = shown.ok && !cut && Math.hypot(x - shown.x1, y - shown.y1) < 90 ? shownAt(now) : { x, y };
    shown.x0 = p.x; shown.y0 = p.y; shown.x1 = x; shown.y1 = y; shown.at = now; shown.ms = clamp(ms, 6, 70); shown.ok = true;
  };
  /** the sprite, where the picture it holds belongs now (not for a cat in the hand: slideHeld) */
  const placeNow = (now: number) => {
    const s = catPass.snap;
    if (!s || cat.drag || !shown.ok) return;
    const p = shownAt(now);
    placeCat(s.ox + p.x - s.fx, s.oy - sprite.cat.head + p.y - s.fy, now - shown.at < shown.ms + 40 && (shown.x0 !== shown.x1 || shown.y0 !== shown.y1));
  };
  let movedAt = { x: 0, y: 0 }, tickAt = 0;
  const snapX = (v: number) => Math.round(Math.round(v / cw) * cw * dpr) / dpr;
  const snapY = (v: number) => Math.round(Math.round(v / ch) * ch * dpr) / dpr;
  const sleepy = new Set(["sleep", "loaf"]);
  let drowsyCheck = 0;
  // Below the full rate the next frame is not asked of the browser at every refresh (each one is a
  // main-thread frame of its own, cat or no cat) but when it is due; anything the reader does
  // (lib/idle) or the page asks of the cat ends the wait at once.
  let napT = 0, offWake: (() => void) | null = null;
  const wake = () => {
    if (!napT) return;
    clearTimeout(napT);
    napT = 0;
    offWake?.();
    offWake = null;
    if (alive) raf = requestAnimationFrame(frame);
  };
  const nap = (ms: number) => {
    napT = window.setTimeout(wake, Math.max(1, ms));
    offWake = onWake(wake);
  };
  cleanup.push(() => { clearTimeout(napT); offWake?.(); });
  const frame = (now: number) => {
    if (document.hidden) { raf = requestAnimationFrame(frame); last = now; return; }
    const busy = dragId >= 0 || ballDrag >= 0 || ball.held || ball.speed > 0.02 || !ball.onSurface || jar.state !== "away" || treat.state !== "none"
      || parts.length > 0 || cat.air || cat.held() || !restful.has(cat.act);
    // (the reader scrolling is not by itself a reason for the full rate: the cat and its thread are in
    // the page and go with it for nothing, and a cat that has to come after the reader is moving)
    const idle = idleSeconds();
    // (a struggling machine, lib/perf level 1: half the rate while busy)
    // Never a choppy cat: whenever the page has slowed down (no input for 2 min, or a struggling
    // machine) it goes and curls up to sleep (at a smooth 60 on the way), and a sleeping cat barely
    // moves, so its low rate doesn't show.
    if (now - drowsyCheck > 1000) {
      drowsyCheck = now;
      const user = dragId >= 0 || ballDrag >= 0 || ball.held || cat.held() || cat.air || jar.state !== "away" || treat.state !== "none";
      if ((perfLevel() <= 1 || idle > 120) && !user && cat.activity !== "nap" && cat.activity !== "enter" && cat.activity !== "dropped") cat.force("nap");
    }
    const fps = busy ? (perfLevel() <= 1 && !(dragId >= 0 || ball.held) ? 30 : 60) : sleepy.has(cat.act) ? 15 : 30;
    prof.busy = !!busy;
    prof.act = cat.act;
    // Pacing. While anything moves the cat runs on the browser's frames, at most `fps` times a
    // second, by COUNTING frames: every k-th one, k from the display's own interval (165 Hz: every
    // third, 55 a second; 120: every second; 60: every one), so the cadence is even on any display
    // and a fast display does not mean more work. At rest (2-6 a second) it is a timer, then a frame.
    const dRaf = now - prevRaf;
    prevRaf = now;
    if (dRaf > 1 && dRaf < 60) dispMs += (dRaf - dispMs) * (dRaf < dispMs ? 0.3 : 0.03); // (dropped frames barely count)
    if (fps >= 30) { // (smooth rates run on the display's frames; only the slow resting rates use a timer)
      raf = requestAnimationFrame(frame);
      const k = Math.max(1, Math.ceil(1000 / fps / dispMs - 0.3));
      // (and never later than it is due: a display that is itself dropping frames is not a fast one)
      if (++frameSkip < k && now - lastTick < 1000 / fps - 1) {
        // not a tick, but a frame of the display: the cat's picture is carried along
        if (gpu && blit && blitNew) gpuParts();
        placeNow(now);
        return;
      }
      frameSkip = 0;
    } else {
      if (now - lastTick < 1000 / fps - 4) { nap(lastTick + 1000 / fps - 4 - now); return; }
      nap(1000 / fps - 4);
    }
    lastTick = now;
    prof.ticks++;
    // throttled ticks may step further, so a resting cat's timers still run near real time
    const dt = Math.min(fps < 60 ? 0.15 : 0.05, last ? (now - last) / 1000 : 1 / 60);
    last = now;
    time += dt;
    frameN++;
    const sy = scrollY;
    scrollV = (sy - lastScroll) / dt;
    lastScroll = sy;
    const t0 = performance.now();
    if (world.update(now, L, W, dragId >= 0 || ballDrag >= 0)) { bandDirty = true; }
    if (world.version !== bandVersion) { bandVersion = world.version; bandDirty = true; }
    if (placeBand()) bandDirty = true;
    syncEnv();
    const path = getPath();
    if (path !== lastPath) { lastPath = path; jar.state = "away"; treat.state = "none"; }
    if (!prof.freeze) {
    if (dragId >= 0) cat.dragTo(pointer.sx, pointer.sy + scrollY); // the hand, even while the page scrolls
    if (ball.held) ball.hold(world, pointer.x, pointer.y, L);
    ball.step(dt, env);
    recordThread();
    cat.update(dt, env);
    anim?.update(dt, cat.control());
    if (anim && cat.drag) {
      // the hand holds the scruff: put the feet wherever that leaves them
      const k = cat.pt().k;
      anim.object.position.set(0, 0, 0);
      anim.object.rotation.set(0, -cat.th, 0);
      anim.object.scale.setScalar(L * k);
      anim.object.updateMatrixWorld(true);
      anim.scruff(_m);
      cat.dragFoot.x = cat.drag.x - _m.x;
      const e2 = E + (HELD_E - E) * cat.lifted();
      cat.dragFoot.y = cat.drag.y - (_m.z * Math.sin(e2) - _m.y * Math.cos(e2)) - L * 0.035 * k;
    }
    // the jar of treats, now and then: only on a reader who's settled (and never straight away)
    calmFor = Math.abs(scrollV) < 60 ? calmFor + dt : 0;
    if (cat.activity !== lastActivity) {
      if (cat.activity === "pet") tally("cat", "pet", "cat_interact");
      lastActivity = cat.activity;
    }
    if (jar.state === "away" && time > nextJar) {
      const quietCat = !cat.held() && !cat.air && cat.act !== "sleep" && cat.act !== "loaf" && cat.activity !== "yarn" && cat.activity !== "cursor" && cat.activity !== "follow";
      if (calmFor > 2.5 && time - pointer.lastMove < 20 && quietCat && near(cat.pt().y, cat.pt().y) && sendJar()) nextJar = time + rand(200, 380);
      else nextJar = time + 6;
    }
    const jarWas = jar.state;
    jar.step(dt, env, treat.state !== "none");
    if (jarWas !== "away" && jar.state === "away") { nextJar = Math.max(nextJar, time + rand(200, 380)); jarC.style.display = "none"; }
    treat.step(dt, env, pointer, muzzlePt);
    if (treat.state !== "held" && treatHand) { treatHand = false; root.classList.remove("yarn-dragging"); }
    stepParts(dt);
    }
    const t1 = performance.now();
    prof.sim += t1 - t0;
    // the thread fades slowly: a redraw a second is plenty, more while it grows
    // the thread fades slowly: the whole of it is redrawn once a second or so; while it only grows,
    // just the new end is added
    // (and once all of it has faded as far as it goes, there is nothing to redraw; with no thread
    // on this page the band, a canvas bigger than the window, is not shown at all)
    const thr = thread(), thrOn = thr.length > 1;
    if (thrOn !== bandOn) { bandOn = thrOn; band.style.display = thrOn ? "" : "none"; }
    const fading = thrOn && time - thr[thr.length - 1].t < THREAD_LIFE + 3;
    if (xskip.includes("band")) { /* nothing */ }
    else if (bandDirty && time - threadDrawn > 0.12) { drawBand(); bandDirty = false; threadGrew = false; }
    else {
      // (the fading: a strip a tick, the round of them every second or so; never two strips in a
      // tick. A strip the thread has gone from entirely is cleared once and then let go)
      if (!fadeQ.length && time - threadDrawn > 1.2 && (fading || thr.length !== threadN)) { fadeQ = [...strips.values()]; threadDrawn = time; }
      if (threadGrew) { threadGrew = false; xn.grow++; growBand(); }
      else {
        while (fadeQ.length) {
          const st = fadeQ.shift()!;
          if (!strips.has(Math.floor(st.r0 / per())) || strips.get(Math.floor(st.r0 / per())) !== st) continue;
          const drew = drawStrip(st, 1);
          if (!st.ink) { st.c.remove(); strips.delete(Math.floor(st.r0 / per())); }
          if (drew) break;
        }
      }
    }
    const t2 = performance.now();
    prof.band += t2 - t1;
    if (!anim) return;

    // the cat: skip work when it's far off screen; idle poses at 20 fps
    const cp = cat.pt();
    const moving = cat.held() || Math.hypot(cp.x - movedAt.x, cp.y - movedAt.y) > 0.05;
    aimShown(now, cp.x, cp.y, now - tickAt, !!cat.drag);
    movedAt = { x: cp.x, y: cp.y };
    tickAt = now;
    if (near(cp.y - L, cp.y + L * 0.3)) {
      const k = cp.k;
      anim.object.position.set(0, 0, 0);
      anim.object.rotation.set(0, -cat.th, 0);
      anim.object.scale.setScalar(L * k);
      // the window, snapped to the glyph lattice so a still cat's glyphs stay put
      const sw = catPass.cols * cw, shh = catPass.rows * ch;
      const up = 0.8;
      // (the window: on the glyph lattice for a cat at rest, so its glyphs stay put; with the cat
      // while it moves, so the glyphs travel with it and do not swim over its body)
      const ox = moving ? cp.x - sw / 2 : snapX(cp.x - sw / 2), oyRaw = cp.y - shh * (up + (0.56 - up) * cat.lifted()), oy = moving ? oyRaw : snapY(oyRaw);
      const fade = cat.held() ? 1 : 0.94;
      if (!xskip.includes("render")) renderPass(catPass, cp.x, cp.y, ox, oy, fade, "cat", sync);
      if (profOn) { prof.face = anim.facing(); const c = anim.clipTime(); prof.clip = c.name + "@" + c.t.toFixed(2); }
      lastRender = time;
    }
    const bp = ball.pts(world);
    if (ball.away) { if (ballSig !== "away") { ballSig = "away"; lctx.setTransform(1, 0, 0, 1, 0, 0); lctx.clearRect(0, 0, ballC.width, ballC.height); } }
    else if (near(bp.c.y - L, bp.c.y + L)) {
      const k = bp.c.k;
      // the ball is drawn straight onto its sprite, cell by cell (no render pass, nothing read back);
      // only when it has moved or turned, so at rest it does not shimmer
      const sw = ballPass.cols * cw, shh = ballPass.rows * ch;
      const ox = snapX(bp.foot.x - sw / 2), oy = snapY(bp.foot.y - shh * 0.75);
      const sig = `${ox}|${oy}|${k.toFixed(3)}|${ball.q.x.toFixed(3)}|${ball.q.y.toFixed(3)}|${ball.q.z.toFixed(3)}|${ball.q.w.toFixed(3)}|${light}|${ball.held}|${ball.onSurface}|${world.version}`;
      if (sig !== ballSig) { ballSig = sig; xn.ball++; drawBall(bp, ox, oy); }
    }
    let jf: { x: number; y: number; k: number } | null = null;
    if (jar.state !== "away") {
      jf = jar.foot(world);
      const sig = `${jf.x.toFixed(1)}|${jf.y.toFixed(1)}|${jar.tilt.toFixed(3)}|${jar.lid.toFixed(3)}|${jar.left}|${jar.alpha.toFixed(2)}|${light}`;
      if (near(jf.y - L, jf.y + L) && (sig !== jarSig || time - lastJarRender > 1)) {
        jarSig = sig;
        lastJarRender = time;
        const k = jf.k;
        jarMesh.position.set(0, 0, 0);
        jarMesh.scale.setScalar(jar.r * k);
        jarMesh.rotation.z = -jar.tilt;
        hinge.rotation.z = -jar.lid * 1.05;
        hinge.position.y = JH + 0.06 + Math.max(0, jar.lid) * 0.3;
        fishes.forEach((f, i) => (f.visible = i < jar.left * 2));
        const sw = jarPass.cols * cw, shh = jarPass.rows * ch;
        const ox = snapX(jf.x - sw / 2), oy = snapY(jf.y - shh * 0.86);
        renderPass(jarPass, jf.x, jf.y, ox, oy, 0.95 * jar.alpha, "jar", sync);
      }
    }
    const t3 = performance.now();
    prof.gl += t3 - t2;
    if (gpu) gpuParts();
    else if (catPass.has && (catPass.fresh || parts.length)) {
      catPass.fresh = false;
      const s = catPass.snap!;
      toGlyphs(catPass, cctx, catC, sprite.cat.head, () => {
        const OX = s.ox, OY = s.oy - sprite.cat.head;
        // (the shadow of the pose in the picture, not of where the cat has got to since)
        cctx.globalCompositeOperation = "destination-over";
        shadow(cctx, OX, OY, s.shx, s.shy, s.shr, s.shk);
        cctx.globalCompositeOperation = "source-over";
        drawParts(cctx, OX, OY, sprite.cat.w, sprite.cat.h + sprite.cat.head);
      });
    }
    // in front of or behind the cat, by depth
    const zb = ball.held ? "18" : bp.foot.y > cp.y ? "16" : "14";
    if (ballC.style.zIndex !== zb) ballC.style.zIndex = zb;
    if (jf && jarPass.has && jarPass.fresh) {
      jarPass.fresh = false;
      const s = jarPass.snap!;
      if (jarC.style.display !== "block") jarC.style.display = "block";
      toGlyphs(jarPass, jctx, jarC, 0, () => {
        jctx.globalCompositeOperation = "destination-over";
        shadow(jctx, s.ox, s.oy, s.fx, s.fy, jar.r * 1.25 * jf!.k, 0.8 * jar.alpha);
        jctx.globalCompositeOperation = "source-over";
      });
    }
    if (jf) {
      const zj = jf.y > cp.y ? "16" : "13";
      if (jarC.style.zIndex !== zj) jarC.style.zIndex = zj;
    }
    drawTreat();
    // held or falling, the glyphs drawn may be a frame or two old: slide the sprite with the hand
    // in the hand it's in front of everything; back in its world once it lands
    const zc = cat.held() ? "17" : "15";
    if (catC.style.zIndex !== zc) { catC.style.zIndex = zc; glC.style.zIndex = zc; }
    if (catPass.snap && cat.drag) slideHeld(cat.drag.x, cat.drag.y);
    else placeNow(now);
    const t4 = performance.now();
    prof.glyph += t4 - t3;
    prof.frames++;
    if (t4 - t0 > prof.worst) prof.worst = t4 - t0;
    // (our own script only: the time inside the GL calls is mostly the driver and the GPU being
    // waited for, which says nothing about how much this machine can afford)
    reportFrame(t4 - t0 - Math.max(0, t3 - t2 - 2), "cat");
    // the yarn got lost off screen while the cat wants to play: a fresh toss
    if (ball.lost > 6 && Math.abs(cp.y - (scrollY + H / 2)) < H) { ball.toss(env, rand(0.2, 0.8) * W); }
  };
  let ballSig = "";
  /* the yarn: a ball wound of strands. Five wraps of yarn, each round a great circle of the ball
   * and each three strands wide, lie over one another; every glyph cell inside the ball's disc is
   * traced back to the point of the sphere it shows, turned into the ball's own frame, and takes the
   * topmost band passing there: its glyph is the stroke that runs the way that strand runs on the
   * screen, its red one of three by how the surface faces the light. Between bands the page shows. */
  const BANDS = [[0.2, 0.5, 0.84], [0.85, 0.5, 0.1], [-0.55, 0.8, 0.25], [0.6, -0.35, 0.72], [0.05, 0.95, -0.3]].map(v => new THREE.Vector3(v[0], v[1], v[2]).normalize());
  const _p = new THREE.Vector3(), _t = new THREE.Vector3(), _qi = new THREE.Quaternion();
  const drawBall = (bp: { foot: { x: number; y: number; k: number }; c: { x: number; y: number } }, ox: number, oy: number) => {
    const c = lctx, head = sprite.ball.head, OX = ox, OY = oy - head;
    const R = ball.r * bp.foot.k, cx = bp.c.x, cy = bp.c.y, sE = Math.sin(E), cE = Math.cos(E);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, ballC.width / dpr + 1, ballC.height / dpr + 1);
    c.font = `700 ${fs}px ${mono}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    const hide = ball.held ? [] : world.blocks.filter(t => t.x1 > cx - R * 1.4 && t.x0 < cx + R * 1.4 && t.y1 > cy - R * 1.4 && t.y0 < cy + R * 1.4);
    const hidden = (X: number, Y: number) => { for (const t of hide) if (X >= t.x0 - cw / 2 && X <= t.x1 + cw / 2 && Y >= t.y0 - ch / 2 && Y <= t.y1 + ch / 2) return true; return false; };
    _qi.copy(ball.q).invert();
    // a wrap is three strands side by side with a dark gap between them; five wraps cross over a
    // darker core of older windings. Each strand keeps one of three reds, stepped once by the light
    const PITCH = 0.2, HALF = 1.5 * PITCH;
    const reds = light ? [[0.8, 0.55, 0.6], [0.62, 0.3, 0.36], [0.95, 1.2, 1.2]] : [[1.2, 1.7, 1.6], [1.0, 1.0, 1.1], [1.2, 3.6, 3.2]];
    const core = light ? [0.52, 0.3, 0.34] : [0.56, 0.6, 0.66];
    const q0 = Math.floor((cx - R * 1.3 - ox) / cw), q1 = Math.ceil((cx + R * 1.3 - ox) / cw), r0 = Math.floor((cy - R * 1.3 - oy) / ch), r1 = Math.ceil((cy + R * 1.3 - oy) / ch);
    const qc = Math.round(cx / cw), rc = Math.round(cy / ch);
    for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) {
      const X = ox + (q + 0.5) * cw, Y = oy + (r + 0.5) * ch;
      if (hidden(X, Y)) continue;
      const dx = (X - cx) / R, dy = (Y - cy) / R, d2 = dx * dx + dy * dy;
      const fadeT = world.inText(X, Y) ? 0.25 : 1;
      const h = Math.imul((q - qc) * 73856093 ^ (r - rc) * 19349663, 2654435761) >>> 0;
      if (d2 > 1) {
        // stray fibres just off the edge (the same ones while it lies still)
        if (d2 < 1.45 && h % 100 < (d2 < 1.2 ? 16 : 6)) {
          const g = Math.abs(dy) > Math.abs(dx) * 1.2 ? (dy < 0 ? (h & 1024 ? "'" : "`") : ",") : dx * dy < 0 ? (h & 1024 ? "/" : "'") : h & 1024 ? "\\" : ",";
          put(X - OX, Y - OY, g, col(YARN[0] * reds[0][0], YARN[1] * reds[0][1], YARN[2] * reds[0][2], 0.6 * fadeT));
        }
        continue;
      }
      // the point of the sphere under this cell: across, up the screen, and towards the eye
      const vz = Math.sqrt(1 - d2), vy = -dy;
      _p.set(dx, vy * cE + vz * sE, -vy * sE + vz * cE).applyQuaternion(_qi);
      let best = -1, bs = 0, edge = false;
      for (let i = 0; i < BANDS.length; i++) {
        const s = _p.dot(BANDS[i]);
        if (s <= -HALF - 0.07 || s >= HALF + 0.07) continue;
        if (s <= -HALF || s >= HALF) { edge = true; break; } // (the shade a wrap casts beside itself)
        const u = (s + HALF) / PITCH, f = u - Math.floor(u);
        if (f < 0.3) { edge = true; break; } // (the gap between two strands of a wrap)
        best = i; bs = Math.floor(u);
        break;
      }
      // (between strands and beside a wrap, the dark of the windings beneath shows: no stroke, a speck)
      if (edge) { if (h % 4) put(X - OX, Y - OY, h & 512 ? ":" : ".", col(YARN[0] * core[0], YARN[1] * core[1], YARN[2] * core[2], fadeT)); continue; }
      // (under them all, the windings beneath: dark, and all one way)
      const under = best < 0;
      if (under) best = BANDS.length - 1;
      // which way that strand runs, on the screen
      _t.crossVectors(BANDS[best], _p).applyQuaternion(ball.q);
      const tx = _t.x, ty = -(_t.y * cE - _t.z * sE);
      const ax = Math.abs(tx) / cw, ay = Math.abs(ty) / ch;
      const rim = d2 > 0.72;
      const g = ay < ax * 0.5 ? ((bs + (h & 3) === 1) ? "~" : "\u2500") : ax < ay * 0.5 ? (rim && dx < 0 ? "(" : rim && dx > 0 ? ")" : "\u2502") : tx * ty < 0 ? "/" : "\\";
      // lit from up and to the left, in front
      const lam = dx * -0.42 + vy * 0.55 + vz * 0.72;
      const tn = under ? core : lam > 0.82 && (bs + best) % 3 !== 1 ? reds[2] : reds[(bs + best * 2) % 2 === 0 ? 0 : 1];
      const k2 = under ? 1 : lam < 0.25 ? 0.72 : 1;
      put(X - OX, Y - OY, g, col(YARN[0] * tn[0] * k2, YARN[1] * tn[1] * k2, YARN[2] * tn[2] * k2, fadeT));
    }
    // the loose end: off the edge of the ball towards the thread it trails
    const th = thread();
    for (let i = th.length - 1; i >= 0 && i > th.length - 40; i--) {
      const p = th[i];
      if (Number.isNaN(p.x)) break;
      const ex = p.x - cx, ey = p.y - cy, el = Math.hypot(ex, ey);
      if (el < R * 1.2) continue;
      // a curl: it leaves the ball a little round from where the thread lies and swings out to it
      const a0 = Math.atan2(ey, ex), seen = new Set<number>();
      let px = 0, py = 0;
      for (let k = 0; k <= 14; k++) {
        const s = k / 14, a = a0 + 1.0 * (1 - s) * (1 - s), rr = R * (0.97 + 0.5 * s);
        const x = cx + Math.cos(a) * rr, y = cy + Math.sin(a) * rr;
        if (k) {
          const dx = x - px, dy = y - py, flat = Math.abs(dy) * 2.4 < Math.abs(dx), steep = Math.abs(dx) * 2.4 < Math.abs(dy);
          const g = flat ? "~" : steep ? "|" : dx * dy < 0 ? "/" : "\\";
          const q = Math.floor((x - ox) / cw), r = Math.floor((y - oy) / ch), X = ox + (q + 0.5) * cw, Y = oy + (r + 0.5) * ch;
          if (!seen.has(r * 4096 + q) && !hidden(X, Y)) { seen.add(r * 4096 + q); put(X - OX, Y - OY, g, col(YARN[0] * reds[0][0], YARN[1] * reds[0][1], YARN[2] * reds[0][2], 1)); }
        }
        px = x; py = y;
      }
      break;
    }
    flush(c);
    c.globalCompositeOperation = "destination-over";
    shadow(c, OX, OY, bp.foot.x, bp.foot.y, ball.r * 1.1 * bp.foot.k, ball.onSurface ? 0.8 : 0.4);
    c.globalCompositeOperation = "source-over";
    c.font = font;
    ballC.style.transform = `translate3d(${OX}px,${OY}px,0)`;
  };
  /** in the hand: the picture we have of the cat (a frame or two old) is put with its scruff under
   *  the hand, now: (x, y) is the hand, in document px. A transform, and nothing is read */
  const slideHeld = (x: number, y: number) => {
    const s = catPass.snap;
    if (!s || !s.hand) return;
    placeCat(s.ox + x - s.sx, s.oy - sprite.cat.head + y - L * 0.035 * cat.pt().k - s.sy, true);
  };

  /* ───────── input and the little API ───────── */
  let lastPx = 0, lastPy = 0, lastPt = 0, pvx = 0, pvy = 0, ballDrag = -1;
  /** the pointer's velocity over the last few hundredths of a second (px/s; nothing once it has stopped) */
  const pVel = () => (performance.now() / 1000 - lastPt > 0.09 ? { x: 0, y: 0 } : { x: pvx, y: pvy });
  /** the pointer swept from (x0, y0) to (x1, y1) (viewport px): if that ran into the yarn, it is pushed along */
  const pushBall = (x0: number, y0: number, x1: number, y1: number) => {
    if (!anim || ball.held || ball.away || !ball.onSurface || dragId >= 0 || treat.state === "held" || cat.held()) return;
    const c = ball.pts(world).c, cy = c.y - scrollY, R = ball.r * 1.5;
    const sx = x1 - x0, sy = y1 - y0, sl = sx * sx + sy * sy;
    const u = sl > 0 ? clamp(((c.x - x0) * sx + (cy - y0) * sy) / sl, 0, 1) : 0;
    const qx = x0 + sx * u, qy = y0 + sy * u;
    if (Math.hypot(c.x - qx, cy - qy) > R) return;
    const sp = Math.hypot(pvx, pvy);
    if (sp < 25) return; // (a hand at rest pushes nothing)
    // on the desk plane: across is across, up the screen is away
    const sE = world.sinE, vx = pvx, vz = pvy / sE, v = Math.hypot(vx, vz);
    let nx = c.x - qx, nz = (cy - qy) / sE;
    const nl = Math.hypot(nx, nz);
    if (nl < 1) { nx = vx / v; nz = vz / v; } else { nx /= nl; nz /= nl; }
    if (vx * nx + vz * nz <= 0) return; // (moving away from it)
    // mostly the way the hand goes, and off the point of contact
    let tx = vx * 0.8 + nx * (v * 0.2 + L * 0.35), tz = vz * 0.8 + nz * (v * 0.2 + L * 0.35);
    const cap = L * (calm ? 2.2 : 6.5), tl = Math.hypot(tx, tz);
    if (tl > cap) { tx *= cap / tl; tz *= cap / tl; }
    if (ball.vx * nx + ball.vz * nz >= tx * nx + tz * nz) return; // (already leaving faster than that)
    ball.kick(tx, tz);
    ball.userT = time;
  };
  const hitBall = (x: number, y: number, target: EventTarget | null) => {
    if (!anim || ball.held || ball.away) return false;
    if ((target as Element | null)?.closest?.(INTERACTIVE) || world.inText(x, y)) return false;
    const c = ball.pts(world).c;
    return Math.hypot(x - c.x, y - c.y) < ball.r * 1.2;
  };
  const dropBall = () => {
    if (ballDrag < 0) return;
    ballDrag = -1;
    root.classList.remove("yarn-dragging");
    const v = pVel(), sE = world.sinE;
    let vx = v.x, vz = v.y / sE;
    const cap = L * (calm ? 2.2 : 6.5), l = Math.hypot(vx, vz);
    if (l > cap) { vx *= cap / l; vz *= cap / l; }
    ball.held = false;
    ball.kick(vx, vz);
    ball.userT = time;
  };
  const onMove = (e: PointerEvent) => {
    const t = performance.now() / 1000;
    const d = Math.hypot(e.clientX - lastPx, e.clientY - lastPy), dtm = Math.max(0.008, t - lastPt);
    pointer.speed = pointer.speed * 0.6 + (d / dtm) * 0.4;
    if (t - lastPt < 0.25) {
      const k = Math.min(1, dtm / 0.06);
      pvx += ((e.clientX - lastPx) / dtm - pvx) * k; pvy += ((e.clientY - lastPy) / dtm - pvy) * k;
      pushBall(lastPx, lastPy, e.clientX, e.clientY);
    } else pvx = pvy = 0;
    lastPx = e.clientX; lastPy = e.clientY; lastPt = t;
    pointer.sx = e.clientX;
    pointer.sy = e.clientY;
    pointer.lastMove = time;
    pointer.inside = true;
    // the cat in the hand goes with the hand at once, not at the next frame
    if (dragId >= 0 && cat.drag && !(import.meta.env.DEV && (window as unknown as Record<string, unknown>).__catOldSlide)) slideHeld(e.clientX, e.clientY + scrollY);
  };
  const onLeave = () => { pointer.inside = false; setHover(false); };
  /* picking the cat up: hover shows a hand, press lifts it by the scruff. The jar: press takes a treat */
  const root = document.documentElement;
  let hovering = false, dragId = -1, treatHand = false, took: { t: number; x: number; y: number } | null = null;
  const setHover = (v: boolean, onCat = v) => {
    cat.hovered = onCat;
    if (v === hovering) return;
    hovering = v;
    root.classList.toggle("yarn-grab", v);
  };
  const hitJar = (x: number, y: number, target: EventTarget | null) => {
    if (jar.state !== "idle" || jar.left <= 0 || treat.state !== "none") return false;
    if ((target as Element | null)?.closest?.(INTERACTIVE)) return false;
    const f = jar.foot(world);
    return Math.abs(x - f.x) < (jar.r + 9) * f.k && y < f.y + 6 && y > f.y - jar.h * 1.35 * f.k;
  };
  const noMenu = (e: Event) => { if (dragId >= 0 || ballDrag >= 0) e.preventDefault(); };
  const startDrag = (id: number, cx: number, cy: number) => {
    dragId = id;
    tally("cat", "pick_up", "cat_interact");
    syncEnv();
    cat.grab(cx, cy + scrollY);
    cat.dragTo(cx, cy + scrollY);
    setHover(false);
    root.classList.add("yarn-dragging");
    getSelection()?.removeAllRanges();
  };
  const endDrag = () => {
    if (dragId < 0) return;
    dragId = -1;
    root.classList.remove("yarn-dragging");
    cat.release();
  };
  const dropTreat = () => {
    if (treat.state !== "held") return;
    syncEnv();
    treat.x = pointer.x; treat.y = pointer.y;
    treat.drop(env);
    treatHand = false;
    root.classList.remove("yarn-dragging");
  };
  const onHoverMove = (e: PointerEvent) => {
    if (dragId >= 0 || ballDrag >= 0 || e.pointerType === "touch" || treat.state === "held") return;
    const y = e.clientY + scrollY;
    const onCat = !cat.held() && hitCat(e.clientX, y, e.target);
    // moving over the coat with nothing pressed is a stroke
    if (onCat && !e.buttons) cat.stroke(Math.min(60, Math.hypot(e.movementX, e.movementY)));
    setHover(onCat || hitJar(e.clientX, y, e.target) || ballDrag < 0 && hitBall(e.clientX, y, e.target), onCat);
  };
  const onDown = (e: PointerEvent) => {
    if (e.button > 0 || e.pointerType === "touch") return;
    onMove(e);
    if (treat.state === "held") { if (treat.carried) dropTreat(); return; }
    if (dragId >= 0 || cat.held()) return;
    const y = e.clientY + scrollY;
    if (hitJar(e.clientX, y, e.target)) {
      e.preventDefault();
      syncEnv();
      if (jar.take()) {
        treat.hold(pointer.x, pointer.y);
        took = { t: performance.now(), x: e.clientX, y: e.clientY };
        tally("cat", "treat", "cat_interact");
        treatHand = true;
        setHover(false);
        root.classList.add("yarn-dragging");
        getSelection()?.removeAllRanges();
      }
      return;
    }
    if (hitCat(e.clientX, y, e.target)) {
      e.preventDefault(); // no text selection starting under the cat
      startDrag(e.pointerId, e.clientX, e.clientY);
      return;
    }
    if (hitBall(e.clientX, y, e.target)) {
      e.preventDefault(); // (nor under the yarn)
      ballDrag = e.pointerId;
      tally("cat", "yarn", "cat_interact");
      syncEnv();
      ball.held = true;
      ball.carried = false; // (out of the cat's mouth, if that is where it was)
      ball.userT = time;
      ball.hold(world, pointer.x, pointer.y, L);
      setHover(false);
      root.classList.add("yarn-dragging");
      getSelection()?.removeAllRanges();
      return;
    }
    if ((e.target as Element | null)?.closest?.(INTERACTIVE)) return;
    syncEnv();
    cat.poke(e.clientX, y);
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId === dragId) endDrag();
    if (e.pointerId === ballDrag) dropBall();
    if (treat.state === "held" && !treat.carried) {
      // a plain click on the jar leaves the treat with the cursor; a press-and-drag drops it on release
      if (took && performance.now() - took.t < 320 && Math.hypot(e.clientX - took.x, e.clientY - took.y) < 9) treat.carried = true;
      else dropTreat();
      took = null;
    }
  };
  const onBlur = () => { endDrag(); dropTreat(); dropBall(); };
  const onResize = () => { layout(); wake(); };
  /*   dispatchEvent(new CustomEvent("yarncat:summon", { detail: { x, y } }))  come here (viewport px;
   *     default: the terminal on screen, else the lower middle), sit and meow
   *   dispatchEvent(new CustomEvent("yarncat:yarn"))    toss in a fresh ball of yarn
   *   dispatchEvent(new CustomEvent("yarncat:treats"))  the treat jar slides in now */
  const onSummon = (e: Event) => {
    tally("cat", "summon", "cat_interact");
    const d = (e as CustomEvent<{ x?: number; y?: number } | undefined>).detail;
    let x = d?.x, y = d?.y;
    if (x === undefined || y === undefined) {
      const t = [...document.querySelectorAll(".terminal")].map(el => el.getBoundingClientRect()).find(r => r.bottom > 0 && r.top < H && r.width > 0);
      x = t ? Math.min(W - L * 0.6, t.right + L * 0.4) : W * 0.8;
      y = t ? clamp(t.bottom, world.headerBottom + L, H - 4) : H - 4;
    }
    syncEnv();
    cat.summon(x, y);
    wake();
  };
  const onYarn = () => {
    syncEnv();
    ball.toss(env, W * rand(0.2, 0.8));
    threads.set(getPath(), []);
    bandDirty = true;
    wake();
  };
  const onTreats = () => {
    syncEnv();
    if (!sendJar()) nextJar = Math.min(nextJar, time + 1.5); // no room just here: as soon as there is
    wake();
  };
  const mo = new MutationObserver(() => {
    light = document.documentElement.dataset.theme === "light";
    cache.clear();
    bandDirty = true;
    treatDrawn = "";
    paper = getComputedStyle(document.body).backgroundColor || paper;
    parsePaper();
    atlasDirty = true;
    catPass.fresh = catPass.has && !gpu;
    wake();
  });

  layout();
  const loader = new GLTFLoader();
  loader.setMeshoptDecoder(MeshoptDecoder);
  Promise.all([
    // (model and clips are fetched side by side; the clips need the model's nodes to bind to)
    (() => { const clips = fetch(asset(CLIPS)); clips.catch(() => {}); return loader.loadAsync(asset(MODEL)).then(async g => { g.animations = await loadClips(clips, g, MeshoptDecoder); return g; }); })(),
    fetch(asset(SIDECAR)).then(r => (r.ok ? (r.json() as Promise<Sidecar>) : null)).catch(() => null),
  ])
    .then(([g, sc]) => {
      if (!alive) return;
      side = sc;
      anim = makeCat(g, side);
      scene.add(anim.object);
      world.update(performance.now(), L, W);
      placeBand();
      syncEnv();
      lastPath = getPath();
      cat.place(env);
      // once a visit, it walks in from the side (not for those who asked for less motion)
      try { if (!calm && !sessionStorage.getItem("yarncat-entered")) { sessionStorage.setItem("yarncat-entered", "1"); cat.enter(); } } catch { /* no storage: no entrance */ }
      if (calm) cat.force("sit", 6); // (less motion asked for: it is simply there, sitting)
      raf = requestAnimationFrame(frame);
      addEventListener("pointermove", onMove, { passive: true });
      addEventListener("pointerdown", onDown, { capture: true });
      addEventListener("pointermove", onHoverMove, { passive: true });
      addEventListener("pointerup", onUp, { passive: true });
      addEventListener("pointercancel", onUp, { passive: true });
      addEventListener("contextmenu", noMenu);
      addEventListener("blur", onBlur);
      document.documentElement.addEventListener("pointerleave", onLeave);
      addEventListener("yarncat:summon", onSummon);
      addEventListener("yarncat:yarn", onYarn);
      addEventListener("yarncat:treats", onTreats);
      // (timings for measuring a production build: only when asked for with ?catprof)
      if (/[?&]catprof\b/.test(location.search)) (window as unknown as Record<string, unknown>).__catprof = prof;
      if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__yarncat = { cat, ball, jar, treat, world, env, threads, prof, parts, anim, hit: hitCat, sendJar, catPass, catC, sprite };
    })
    .catch(() => { /* no cat today */ });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  // the glyph atlas is drawn once: again when the page's fonts have come in
  const onFonts = () => { atlasDirty = true; };
  document.fonts?.ready.then(onFonts).catch(() => {});
  document.fonts?.addEventListener?.("loadingdone", onFonts);
  cleanup.push(() => document.fonts?.removeEventListener?.("loadingdone", onFonts));
  addEventListener("resize", onResize);
  const stop = () => {
    if (!alive) return;
    alive = false;
    offPerf();
    cancelAnimationFrame(raf);
    mo.disconnect();
    world.dispose();
    removeEventListener("resize", onResize);
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerdown", onDown, { capture: true });
    removeEventListener("pointermove", onHoverMove);
    removeEventListener("pointerup", onUp);
    removeEventListener("pointercancel", onUp);
    removeEventListener("contextmenu", noMenu);
    removeEventListener("blur", onBlur);
    root.classList.remove("yarn-grab", "yarn-dragging");
    document.documentElement.removeEventListener("pointerleave", onLeave);
    removeEventListener("yarncat:summon", onSummon);
    removeEventListener("yarncat:yarn", onYarn);
    removeEventListener("yarncat:treats", onTreats);
    anim?.dispose();
    gg?.dispose();
    renderer.dispose();
    catPass.rt.dispose();
    ballPass.rt.dispose();
    jarPass.rt.dispose();
    cleanup.forEach(f => f());
    if (import.meta.env.DEV) delete (window as unknown as Record<string, unknown>).__yarncat;
  };
  // (and if the machine turns out to have nothing to spare mid-visit, the cat goes)
  const offPerf = onPerfLevel(l => { if (l === 0) stop(); });
  return stop;
}

export type { Rect };
