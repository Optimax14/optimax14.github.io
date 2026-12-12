import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { asset } from "@/data/research";
import { makeCat, type CatAnim, type Sidecar } from "./anim";
import { World, type Rect } from "./world";
import { Ball, Cat, Jar, Treat, type Clips, type Env, type Fx, type Pointer } from "./brain";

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
const SIDECAR = "cat/clips.json";
const RAMP = " .,:;-~=+*x#%&@";
const YARN = [214, 30, 40];
const THREAD_LIFE = 45;
const TONE_LO = 0.34, TONE_HI = 0.72;

/** thread per page: document points with a birth time; NaN x breaks the line */
const threads = new Map<string, { x: number; y: number; t: number }[]>();

type Part = { x: number; y: number; vx: number; vy: number; life: number; max: number; ch: string; kind: number; size: number };

export function startYarnCat(layer: HTMLElement, getPath: () => string, calm: boolean): () => void {
  const band = document.createElement("canvas");
  const catC = document.createElement("canvas");
  const ballC = document.createElement("canvas");
  const jarC = document.createElement("canvas");
  const treatC = document.createElement("canvas");
  band.className = "yarn-band";
  catC.className = "yarn-sprite";
  ballC.className = "yarn-sprite";
  jarC.className = "yarn-sprite";
  treatC.className = "yarn-sprite";
  layer.append(band, jarC, ballC, catC, treatC);
  band.style.zIndex = "-1";
  catC.style.zIndex = "15";
  ballC.style.zIndex = "16";
  jarC.style.zIndex = "13";
  jarC.style.display = "none";
  treatC.style.display = "none";
  const bctx = band.getContext("2d")!;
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
    sprite.cat = { w: catPass.cols * cw, h: catPass.rows * ch, head: L * 0.7 };
    sprite.ball = { w: ballPass.cols * cw, h: ballPass.rows * ch, head: L * 0.1 };
    sprite.jar = { w: jarPass.cols * cw, h: jarPass.rows * ch, head: 0 };
    for (const [c, s, x] of [[catC, sprite.cat, cctx], [ballC, sprite.ball, lctx], [jarC, sprite.jar, jctx]] as const) {
      c.width = Math.ceil(s.w * dpr);
      c.height = Math.ceil((s.h + s.head) * dpr);
      c.style.width = s.w + "px";
      c.style.height = s.h + s.head + "px";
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

  type Snap = { ox: number; oy: number; fade: number; fx: number; fy: number; hand: boolean; sx: number; sy: number };
  type Pass = { rt: THREE.WebGLRenderTarget; buf: Uint8Array; back: Uint8Array; cols: number; rows: number; pending: boolean; has: boolean; snap: Snap | null; gen: number; fresh: boolean };
  const mkPass = (): Pass => ({ rt: new THREE.WebGLRenderTarget(2, 3), buf: new Uint8Array(24), back: new Uint8Array(24), cols: 1, rows: 1, pending: false, has: false, snap: null, gen: 0, fresh: false });
  const catPass = mkPass(), ballPass = mkPass(), jarPass = mkPass();
  const TW = 56, TH = 30;
  let treatDrawn = "";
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
  const yarnMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.75, metalness: 0 });
  yarnMat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vN0;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvN0 = normalize(position);");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vN0;\nuniform mat4 modelViewMatrix;")
      .replace(
        "#include <dithering_fragment>",
        `#include <dithering_fragment>
  {
    vec3 n = normalize(vN0);
    vec3 C[6]; vec3 A[6];
    C[0] = vec3(0.10, 0.75, 0.65); A[0] = vec3(0.35, 0.82, 0.45);
    C[1] = vec3(-0.80, -0.20, 0.55); A[1] = vec3(-0.78, 0.18, 0.60);
    C[2] = vec3(0.75, -0.35, 0.55); A[2] = vec3(0.52, -0.42, 0.74);
    C[3] = vec3(-0.15, -0.70, -0.70); A[3] = vec3(0.60, 0.50, -0.62);
    C[4] = vec3(0.80, 0.30, -0.52); A[4] = vec3(-0.20, 0.90, 0.38);
    C[5] = vec3(-0.70, 0.45, -0.55); A[5] = vec3(0.30, -0.25, -0.92);
    float best = -2.0; vec3 ax = A[0];
    for (int i = 0; i < 6; i++) { float w = dot(n, normalize(C[i])); if (w > best) { best = w; ax = normalize(A[i]); } }
    vec3 t = mat3(modelViewMatrix) * cross(ax, n);
    float l = length(t.xy) / max(1e-4, length(t));
    vec2 d = l > 1e-3 ? normalize(t.xy) : vec2(1.0, 0.0);
    vec2 d2 = vec2(d.x * d.x - d.y * d.y, 2.0 * d.x * d.y) * l;
    float lum = clamp(dot(gl_FragColor.rgb, vec3(0.3333)) * 0.9, 0.0, 1.0);
    gl_FragColor = vec4(0.5 + 0.5 * d2.x, 0.5 + 0.5 * d2.y, lum, gl_FragColor.a);
  }`,
      );
  };
  const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), yarnMat);
  scene.add(ballMesh);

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
    env.W = W; env.H = H; env.scrollY = scrollY; env.scrollV = scrollV; env.L = L; env.time = time;
    pointer.x = pointer.sx;
    pointer.y = pointer.sy + scrollY;
  };

  /* ───────── the band: scenery and thread, in document space ───────── */
  let bandTop = -1e9, bandH = 0, bandDirty = true, bandVersion = -1, threadDrawn = 0, threadN = 0, threadGrew = false;
  const placeBand = () => {
    const docH = world.docH || document.documentElement.scrollHeight;
    layer.style.height = docH + "px";
    const want = Math.min(docH, Math.round(H * 1.8));
    const inside = scrollY >= bandTop + H * 0.1 && scrollY + H <= bandTop + bandH - H * 0.1;
    const atEnds = (bandTop <= 0 && scrollY < H * 0.1) || (bandTop + bandH >= docH - 1 && scrollY + H > bandTop + bandH - H * 0.1);
    if (want === bandH && (inside || atEnds) && bandTop > -1e8) return false;
    bandH = want;
    bandTop = clamp(Math.round(scrollY - (want - H) / 2), 0, Math.max(0, docH - want));
    band.width = Math.ceil(W * dpr);
    band.height = Math.ceil(bandH * dpr);
    band.style.width = W + "px";
    band.style.height = bandH + "px";
    band.style.transform = `translate3d(0,${bandTop}px,0)`;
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
  const drawBand = () => {
    const c = bctx;
    c.setTransform(dpr, 0, 0, dpr, 0, -bandTop * dpr);
    c.clearRect(0, bandTop, W, bandH);
    // nothing of the world is drawn: the page looks like the page (slabs only carry the cat)
    drawThread(c, bandTop, bandTop + bandH, 1);
    threadDrawn = time;
  };
  /** the thread, in glyphs on the page's glyph lattice: strokes that follow the way it runs, two
   *  cells wide while fresh, thinning and fading as it ages; faint where it crosses words.
   *  `from`: the first point to draw (a whole redraw starts at 1; while it only grows, the new end) */
  const cells = new Map<number, number>(); // lattice cell -> glyph code | age step << 8 | faint << 12
  const STEPS = 9;
  const drawThread = (c: CanvasRenderingContext2D, y0: number, y1: number, from: number) => {
    const t = thread();
    threadN = t.length;
    if (t.length < 2) return;
    cells.clear();
    const mark = (x: number, y: number, g: number, step: number) => {
      const q = Math.floor(x / cw), r = Math.floor(y / ch);
      if (q < 0 || q > 4000 || y < y0 || y > y1) return;
      // a run along the row sits high, middle or low in its cell, so a shallow slant steps down
      // by thirds of a row and not a whole row at a time
      if (g === 0) { const f = y / ch - r; g = f < 0.34 ? 4 : f > 0.66 ? 5 : 0; }
      cells.set(r * 4096 + q, g | (step << 8));
    };
    for (let i = Math.max(1, from); i < t.length; i++) {
      const a = t[i - 1], p = t[i];
      if (Number.isNaN(a.x) || Number.isNaN(p.x)) continue;
      if ((a.y < y0 && p.y < y0) || (a.y > y1 && p.y > y1)) continue;
      const age = clamp((time - p.t) / THREAD_LIFE, 0, 1), step = Math.min(STEPS - 1, Math.floor(age * STEPS));
      const dx = p.x - a.x, dy = p.y - a.y, len = Math.hypot(dx, dy) || 1;
      // the stroke for this run of it: along the row, up or down it, or on a slant
      const flat = Math.abs(dy) * 2.4 < Math.abs(dx), steep = Math.abs(dx) * 2.4 < Math.abs(dy);
      const g = flat ? 0 : steep ? 1 : dx * dy < 0 ? 2 : 3;
      const n = Math.max(1, Math.ceil(len / (cw * 0.8)));
      for (let k = 0; k <= n; k++) {
        const x = a.x + (dx * k) / n, y = a.y + (dy * k) / n;
        mark(x, y, g, step);
      }
    }
    c.font = `500 ${fs}px ${mono}`;
    c.textAlign = "center";
    c.textBaseline = "middle";
    for (const [key, v] of cells) {
      const q = key % 4096, r = (key - q) / 4096, g = v & 255, step = v >> 8;
      const X = (q + 0.5) * cw, Y = (r + 0.5) * ch;
      if (from > 1) c.clearRect(X - cw / 2, Y - ch / 2, cw, ch); // growing: over what was there
      const fresh = 1 - (step + 0.5) / STEPS;
      const a = (light ? 0.95 : 0.9) * (0.18 + 0.82 * fresh) * (world.inText(X, Y) ? 0.3 : 1);
      const ch1 = g === 0 ? "-" : g === 1 ? (step > 5 ? ":" : "|") : g === 2 ? "/" : g === 3 ? "\\" : g === 4 ? "\u00af" : "_";
      const k = light ? 0.78 : 1.05;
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
    ballMesh.visible = false; // (the yarn is drawn by drawBall)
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
    const snap: Snap = { ox, oy, fade, fx: fxp, fy: fyp, hand: withCat && cat.held(), sx: 0, sy: 0 };
    if (withCat) {
      // where the scruff is in this picture: held, that point of the sprite is kept under the hand
      anim.scruff(_m);
      snap.sx = fxp + _m.x;
      snap.sy = fyp + _m.z * Math.sin(passE) - _m.y * Math.cos(passE);
    }
    const done = () => {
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
    const yarny = p === ballPass;
    const mask = p === catPass ? catMask : null;
    let cells = 0, dim = 0;
    if (mask) {
      if (mask.bits.length !== p.cols * p.rows) mask.bits = new Uint8Array(p.cols * p.rows);
      else mask.bits.fill(0);
      mask.ox = s.ox; mask.oy = s.oy; mask.cols = p.cols; mask.rows = p.rows; mask.fx = s.fx; mask.fy = s.fy;
    }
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
            if (yarny) { R += LIN[b[k]] * a; G += LIN[b[k + 1]] * a; B += LIN[b[k + 2]] * a; }
            else { R += b[k]; G += b[k + 1]; B += b[k + 2]; }
            mx += (i - 0.5) * a; my += (j - 1) * a;
          }
        if (A < 0.35) continue;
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
        if (yarny) {
          // wound yarn: the glyph follows the strand under the cell, the red carries the light
          const dx2 = (R / A) * 2 - 1, dy2 = (G / A) * 2 - 1, sh = clamp(B / A, 0, 1);
          const coh = Math.hypot(dx2, dy2), ang = 0.5 * Math.atan2(dy2, dx2); // -pi/2..pi/2, 0 = along the row, + = rising to the right
          const lit = light ? 0.4 + 0.55 * sh : 0.62 + 0.9 * sh, hi = light ? 0 : 70 * sh * sh;
          const a2 = over * s.fade * (n > 0.8 ? 1 : 0.55 + 0.45 * n);
          const X = docX - OX, Y = docY - OY;
          let g: string;
          if (n <= 0.8) {
            // the rim: round brackets and strokes by where the cell's covered part lies
            const ax = mx / A, ay = my / A;
            if (n < 0.3) g = ay > 0.25 ? "," : ay < -0.25 ? "'" : ".";
            else if (Math.abs(ay) * ch > Math.abs(ax) * cw * 2.2) g = n > 0.55 ? "-" : ay > 0 ? "_" : "`";
            else g = ax < 0 ? ")" : "(";
          } else if (coh < 0.3) g = sh > 0.5 ? "@" : "%"; // strands crossing (or running at us): a knot of them
          else {
            const t = Math.abs(ang);
            if (t < 0.36) g = sh > 0.55 ? "=" : (q + r) % 2 ? "~" : "-";
            else if (t > 1.2) g = docX < s.fx ? "(" : ")";
            else g = ang > 0 ? "/" : "\\";
            if (sh < 0.16 && (q + r) % 3 === 0) g = "#"; // deep in the shade the winding closes up
          }
          put(X, Y, g, col(YARN[0] * lit + hi, YARN[1] * lit + hi, YARN[2] * lit + hi * 0.8, a2));
          continue;
        }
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
        const m = (R + G + B) / 3;
        const r2 = m + (R - m) * 1.2, g2 = m + (G - m) * 1.2, b2 = m + (B - m) * 1.2;
        const a = over * s.fade;
        const X = docX - OX, Y = docY - OY;
        let glyph: string;
        if (n > 0.8) {
          // on dark, light is ink; on paper, shade is ink (dense glyphs where the fur is dark)
          const v = light ? clamp(0.45 + (0.5 - lum) * 1.3, 0.35, 1) : tone >= 0 ? 0.36 + 0.64 * tone : clamp((lum - 0.05) / 0.5, 0, 1);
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
    if (furry) prof.faded = cells ? dim / cells : 0; // how much of the cat is over the words (dev checks)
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
  const LIN = new Float32Array(256);
  for (let i = 0; i < 256; i++) { const v = i / 255; LIN[i] = v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }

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
  let nextJar = rand(70, 150), calmFor = 0, lastPath = "";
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
  const prof = { sim: 0, gl: 0, glyph: 0, band: 0, frames: 0, worst: 0, faded: 0 };
  let raf = 0, last = 0, frameN = 0, lastRender = -1, lastJarRender = -1, jarSig = "";
  const near = (y0: number, y1: number) => y1 > scrollY - H * 0.3 && y0 < scrollY + H * 1.3;
  const restful = new Set(["sit", "look", "sitwrap", "sleep", "loaf", "idle", "groom", "lookup", "knead"]);
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (document.hidden) { last = now; return; }
    const dt = Math.min(0.05, last ? (now - last) / 1000 : 1 / 60);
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
    const t1 = performance.now();
    prof.sim += t1 - t0;
    // the thread fades slowly: a redraw a second is plenty, more while it grows
    // the thread fades slowly: the whole of it is redrawn once a second or so; while it only grows,
    // just the new end is added
    if (bandDirty && time - threadDrawn > 0.12) { drawBand(); bandDirty = false; threadGrew = false; }
    else if (time - threadDrawn > 1.2 && (thread().length || threadN)) { drawBand(); threadGrew = false; }
    else if (threadGrew) {
      threadGrew = false;
      bctx.setTransform(dpr, 0, 0, dpr, 0, -bandTop * dpr);
      drawThread(bctx, bandTop, bandTop + bandH, Math.max(2, Math.min(threadN, thread().length) - 1));
    }
    const t2 = performance.now();
    prof.band += t2 - t1;
    if (!anim) return;

    // the cat: skip work when it's far off screen; idle poses at 20 fps
    const cp = cat.pt();
    const quiet = restful.has(cat.act) && !cat.air && !parts.length && time - lastRender < 0.05;
    if (near(cp.y - L, cp.y + L * 0.3) && !quiet) {
      const k = cp.k;
      anim.object.position.set(0, 0, 0);
      anim.object.rotation.set(0, -cat.th, 0);
      anim.object.scale.setScalar(L * k);
      // the window, snapped to the glyph lattice so a still cat's glyphs stay put
      const sw = catPass.cols * cw, shh = catPass.rows * ch;
      const up = 0.8;
      const ox = Math.round((cp.x - sw / 2) / cw) * cw, oy = Math.round((cp.y - shh * (up + (0.56 - up) * cat.lifted())) / ch) * ch;
      const fade = cat.held() ? 1 : 0.94;
      renderPass(catPass, cp.x, cp.y, ox, oy, fade, "cat", sync);
      lastRender = time;
    }
    const bp = ball.pts(world);
    if (near(bp.c.y - L, bp.c.y + L)) {
      const k = bp.c.k;
      // the ball is drawn straight onto its sprite, cell by cell (no render pass, nothing read back);
      // only when it has moved or turned, so at rest it does not shimmer
      const sw = ballPass.cols * cw, shh = ballPass.rows * ch;
      const ox = Math.round((bp.foot.x - sw / 2) / cw) * cw, oy = Math.round((bp.foot.y - shh * 0.75) / ch) * ch;
      const sig = `${ox}|${oy}|${k.toFixed(3)}|${ball.q.x.toFixed(3)}|${ball.q.y.toFixed(3)}|${ball.q.z.toFixed(3)}|${ball.q.w.toFixed(3)}|${light}|${ball.held}|${ball.onSurface}|${world.version}`;
      if (sig !== ballSig) { ballSig = sig; drawBall(bp, ox, oy); }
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
        const ox = Math.round((jf.x - sw / 2) / cw) * cw, oy = Math.round((jf.y - shh * 0.86) / ch) * ch;
        renderPass(jarPass, jf.x, jf.y, ox, oy, 0.95 * jar.alpha, "jar", sync);
      }
    }
    const t3 = performance.now();
    prof.gl += t3 - t2;
    if (catPass.has && (catPass.fresh || parts.length)) {
      catPass.fresh = false;
      const s = catPass.snap!;
      toGlyphs(catPass, cctx, catC, sprite.cat.head, () => {
        const OX = s.ox, OY = s.oy - sprite.cat.head;
        const g = cat.ground();
        cctx.globalCompositeOperation = "destination-over";
        const u = cat.under();
        if (u) shadow(cctx, OX, OY, u.x, u.y, L * (0.24 - 0.06 * cat.lifted()) * g.k, u.a * (0.9 - 0.45 * cat.lifted()));
        else if (!cat.held()) shadow(cctx, OX, OY, g.x, g.y, L * 0.24 * g.k, cat.air ? 0.5 : 0.9);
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
    if (catC.style.zIndex !== zc) catC.style.zIndex = zc;
    if (catPass.snap && cat.held()) {
      const s = catPass.snap, c2 = cat.pt();
      if (cat.drag && !(import.meta.env.DEV && (window as unknown as Record<string, unknown>).__catOldSlide)) slideHeld(cat.drag.x, cat.drag.y);
      else catC.style.transform = `translate3d(${s.ox + c2.x - s.fx}px,${s.oy - sprite.cat.head + c2.y - s.fy}px,0)`;
    }
    const t4 = performance.now();
    prof.glyph += t4 - t3;
    prof.frames++;
    if (t4 - t0 > prof.worst) prof.worst = t4 - t0;
    // the yarn got lost off screen while the cat wants to play: a fresh toss
    if (ball.lost > 6 && Math.abs(cp.y - (scrollY + H / 2)) < H) { ball.toss(env, rand(0.2, 0.8) * W); }
  };
  let ballSig = "";
  /* the yarn: a ball wound of strands. Seven bands of yarn, each round a great circle of the ball
   * and each a few strands wide, lie over one another; every glyph cell inside the ball's disc is
   * traced back to the point of the sphere it shows, turned into the ball's own frame, and takes the
   * topmost band passing there: its glyph is the stroke that runs the way that strand runs on the
   * screen, its red one of three by how the surface faces the light. Between bands the page shows. */
  const BANDS = [[1, 0.1, 0.05], [0.05, 1, 0.2], [0.15, -0.1, 1], [0.7, 0.72, -0.1], [0.62, -0.5, 0.6], [-0.5, 0.35, 0.8], [0.3, 0.75, -0.6]].map(v => new THREE.Vector3(v[0], v[1], v[2]).normalize());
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
    const W = 0.24, tone = light ? [[0.98, 1.5, 1.4], [0.82, 0.6, 0.6], [0.6, 0.3, 0.32]] : [[1.2, 3.6, 3.1], [1.14, 1.6, 1.55], [0.95, 1, 1.05]];
    const q0 = Math.floor((cx - R * 1.25 - ox) / cw), q1 = Math.ceil((cx + R * 1.25 - ox) / cw), r0 = Math.floor((cy - R * 1.25 - oy) / ch), r1 = Math.ceil((cy + R * 1.25 - oy) / ch);
    const qc = Math.round(cx / cw), rc = Math.round(cy / ch);
    for (let r = r0; r <= r1; r++) for (let q = q0; q <= q1; q++) {
      const X = ox + (q + 0.5) * cw, Y = oy + (r + 0.5) * ch;
      if (hidden(X, Y)) continue;
      const dx = (X - cx) / R, dy = (Y - cy) / R, d2 = dx * dx + dy * dy;
      const fadeT = world.inText(X, Y) ? 0.25 : 1;
      if (d2 > 1) {
        // a stray fibre or two just off the edge (the same ones while it lies still)
        if (d2 < 1.3) { const h = Math.imul((q - qc) * 73856093 ^ (r - rc) * 19349663, 2654435761) >>> 0; if (h % 100 < 7) put(X - OX, Y - OY, h & 1024 ? "," : "'", col(YARN[0] * tone[1][0], YARN[1] * tone[1][1], YARN[2] * tone[1][2], 0.7 * fadeT)); }
        continue;
      }
      // the point of the sphere under this cell: across, up the screen, and towards the eye
      const vz = Math.sqrt(1 - d2), vy = -dy;
      _p.set(dx, vy * cE + vz * sE, -vy * sE + vz * cE).applyQuaternion(_qi);
      let best = -1, bs = 0;
      for (let i = 0; i < BANDS.length; i++) {
        const s = _p.dot(BANDS[i]) / W;
        if (s <= -1 || s >= 1) continue;
        const u = s + 1, f = u - Math.floor(u);
        if (f < 0.13) continue; // (the gap between two strands of a band)
        best = i; bs = Math.floor(u);
        break;
      }
      // (under them all, the windings beneath: dimmer, and all one way)
      const under = best < 0;
      if (under) { best = BANDS.length - 1; bs = Math.floor(_p.dot(BANDS[best]) * 4.2 + 8); if ((q + r) % 5 === 0) continue; }
      // which way that strand runs, on the screen
      _t.crossVectors(BANDS[best], _p).applyQuaternion(ball.q);
      const tx = _t.x, ty = -(_t.y * cE - _t.z * sE);
      const ax = Math.abs(tx), ay = Math.abs(ty);
      const g = ay < ax * 0.45 ? ((bs + best) & 1 ? "~" : "-") : ax < ay * 0.45 ? (dx < -0.72 ? "(" : dx > 0.72 ? ")" : "|") : tx * ty < 0 ? "/" : "\\";
      // three flat reds: lit from up and to the left, in front
      const lam = dx * -0.42 + vy * 0.55 + vz * 0.72;
      const lv = under ? 2 : lam > 0.8 ? 0 : lam > 0.3 ? 1 : 2, tn = tone[lv], k2 = under ? 0.8 : (bs + best) % 3 === 0 ? 0.9 : 1;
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
          if (!seen.has(r * 4096 + q) && !hidden(X, Y)) { seen.add(r * 4096 + q); put(X - OX, Y - OY, g, col(YARN[0] * tone[0][0], YARN[1] * tone[0][1] * 0.6, YARN[2] * tone[0][2] * 0.6, 1)); }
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
    catC.style.transform = `translate3d(${s.ox + x - s.sx}px,${s.oy - sprite.cat.head + y - L * 0.035 * cat.pt().k - s.sy}px,0)`;
  };

  /* ───────── input and the little API ───────── */
  let lastPx = 0, lastPy = 0, lastPt = 0, pvx = 0, pvy = 0, ballDrag = -1;
  /** the pointer's velocity over the last few hundredths of a second (px/s; nothing once it has stopped) */
  const pVel = () => (performance.now() / 1000 - lastPt > 0.09 ? { x: 0, y: 0 } : { x: pvx, y: pvy });
  /** the pointer swept from (x0, y0) to (x1, y1) (viewport px): if that ran into the yarn, it is pushed along */
  const pushBall = (x0: number, y0: number, x1: number, y1: number) => {
    if (!anim || ball.held || !ball.onSurface || dragId >= 0 || treat.state === "held" || cat.held()) return;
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
    if (!anim || ball.held) return false;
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
  const onResize = () => layout();
  /*   dispatchEvent(new CustomEvent("yarncat:summon", { detail: { x, y } }))  come here (viewport px;
   *     default: the terminal on screen, else the lower middle), sit and meow
   *   dispatchEvent(new CustomEvent("yarncat:yarn"))    toss in a fresh ball of yarn
   *   dispatchEvent(new CustomEvent("yarncat:treats"))  the treat jar slides in now */
  const onSummon = (e: Event) => {
    const d = (e as CustomEvent<{ x?: number; y?: number } | undefined>).detail;
    let x = d?.x, y = d?.y;
    if (x === undefined || y === undefined) {
      const t = [...document.querySelectorAll(".terminal")].map(el => el.getBoundingClientRect()).find(r => r.bottom > 0 && r.top < H && r.width > 0);
      x = t ? Math.min(W - L * 0.6, t.right + L * 0.4) : W * 0.8;
      y = t ? clamp(t.bottom, world.headerBottom + L, H - 4) : H - 4;
    }
    syncEnv();
    cat.summon(x, y);
  };
  const onYarn = () => {
    syncEnv();
    ball.toss(env, W * rand(0.2, 0.8));
    threads.set(getPath(), []);
    bandDirty = true;
  };
  const onTreats = () => {
    syncEnv();
    if (!sendJar()) nextJar = Math.min(nextJar, time + 1.5); // no room just here: as soon as there is
  };
  const mo = new MutationObserver(() => {
    light = document.documentElement.dataset.theme === "light";
    cache.clear();
    bandDirty = true;
    treatDrawn = "";
    paper = getComputedStyle(document.body).backgroundColor || paper;
    catPass.fresh = catPass.has;
  });

  layout();
  const loader = new GLTFLoader();
  Promise.all([
    loader.loadAsync(asset(MODEL)),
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
      if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__yarncat = { cat, ball, jar, treat, world, env, threads, prof, parts, anim, hit: hitCat, sendJar, catPass, catC, sprite };
    })
    .catch(() => { /* no cat today */ });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  addEventListener("resize", onResize);
  return () => {
    alive = false;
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
    renderer.dispose();
    catPass.rt.dispose();
    ballPass.rt.dispose();
    jarPass.rt.dispose();
    cleanup.forEach(f => f());
    if (import.meta.env.DEV) delete (window as unknown as Record<string, unknown>).__yarncat;
  };
}

export type { Rect };
