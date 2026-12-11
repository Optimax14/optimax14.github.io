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
    sizePass(ballPass, L * 0.38, L * 0.38);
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
    ball.r = L * 0.112;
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

  type Snap = { ox: number; oy: number; fade: number; fx: number; fy: number; hand: boolean };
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

  // the yarn: wound strands in three families, so it reads as a ball of yarn and not a sphere
  const yarnMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(`rgb(${YARN})`), roughness: 0.7, metalness: 0 });
  yarnMat.onBeforeCompile = sh => {
    sh.vertexShader = sh.vertexShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vN0;")
      .replace("#include <begin_vertex>", "#include <begin_vertex>\nvN0 = normalize(position);");
    sh.fragmentShader = sh.fragmentShader
      .replace("#include <common>", "#include <common>\nvarying vec3 vN0;")
      .replace(
        "vec4 diffuseColor = vec4( diffuse, opacity );",
        `vec3 A0 = normalize(vec3(0.35,0.82,0.45)), A1 = normalize(vec3(-0.78,0.18,0.6)), A2 = normalize(vec3(0.52,-0.42,0.74));
  vec3 C0 = vec3(0.1,0.75,0.65), C1 = vec3(-0.8,-0.2,0.55), C2 = vec3(0.75,-0.35,0.55);
  vec3 n = vN0; float w0 = dot(n,C0), w1 = dot(n,C1), w2 = dot(n,C2);
  vec3 A = w0 > w1 && w0 > w2 ? A0 : (w1 > w2 ? A1 : A2);
  float b1 = max(w0, max(w1, w2)), b2 = w0 + w1 + w2 - b1 - min(w0, min(w1, w2));
  float lat = asin(clamp(dot(n, A), -1.0, 1.0));
  float crest = 0.5 + 0.5 * cos(lat * 38.0);
  float seam = smoothstep(0.0, 0.08, b1 - b2);
  vec4 diffuseColor = vec4( diffuse * (0.4 + 0.6 * crest) * mix(0.5, 1.0, seam), opacity );`,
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
  };
  const syncEnv = () => {
    env.W = W; env.H = H; env.scrollY = scrollY; env.scrollV = scrollV; env.L = L; env.time = time;
    pointer.x = pointer.sx;
    pointer.y = pointer.sy + scrollY;
  };

  /* ───────── the band: scenery and thread, in document space ───────── */
  let bandTop = -1e9, bandH = 0, bandDirty = true, bandVersion = -1, threadDrawn = 0;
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
      bandDirty = true;
    }
    while (t.length && time - t[0].t > THREAD_LIFE) t.shift();
    if (t.length > 3000) t.splice(0, t.length - 3000);
  };
  const drawBand = () => {
    const c = bctx;
    c.setTransform(dpr, 0, 0, dpr, 0, -bandTop * dpr);
    c.clearRect(0, bandTop, W, bandH);
    const y0 = bandTop, y1 = bandTop + bandH;
    // nothing of the world is drawn: the page looks like the page (slabs only carry the cat)
    drawThread(c, y0, y1);
    threadDrawn = time;
  };
  const drawThread = (c: CanvasRenderingContext2D, y0: number, y1: number) => {
    const t = thread();
    if (t.length < 2) return;
    c.lineWidth = 1.3;
    c.lineCap = "round";
    const steps = 9;
    for (let b = 0; b < steps; b++) {
      c.beginPath();
      let any = false;
      for (let i = 1; i < t.length; i++) {
        const a = t[i - 1], p = t[i];
        if (Number.isNaN(a.x) || Number.isNaN(p.x)) continue;
        if ((a.y < y0 && p.y < y0) || (a.y > y1 && p.y > y1)) continue;
        const age = clamp((time - p.t) / THREAD_LIFE, 0, 1);
        if (Math.min(steps - 1, Math.floor(age * steps)) !== b) continue;
        c.moveTo(a.x, a.y);
        c.lineTo(p.x, p.y);
        any = true;
      }
      if (any) {
        const a = (light ? 0.6 : 0.5) * (1 - (b + 0.5) / steps);
        c.strokeStyle = col(YARN[0] * (light ? 0.9 : 0.85), YARN[1], YARN[2], a);
        c.stroke();
      }
    }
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
    ballMesh.visible = what === "ball";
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
    const snap: Snap = { ox, oy, fade, fx: fxp, fy: fyp, hand: withCat && cat.held() };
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
    c.clearRect(0, 0, sw, sh + head);
    c.font = font;
    c.textAlign = "center";
    c.textBaseline = "middle";
    // the sprite's own origin in the document, with headroom for reactions above the cat
    const OX = s.ox, OY = s.oy - head;
    const text = world.text.filter(t => t.x1 > s.ox && t.x0 < s.ox + sw && t.y1 > s.oy && t.y0 < s.oy + sh);
    const gain = light ? 0.55 : 1.3;
    const backs: number[] = []; // a backing under the solid cells (runs: x, y, width), so what's behind doesn't show through
    const glassy = p === jarPass;
    const furry = p === catPass;
    const inHand = p === catPass && s.hand;
    const mask = p === catPass ? catMask : null;
    if (mask) {
      if (mask.bits.length !== p.cols * p.rows) mask.bits = new Uint8Array(p.cols * p.rows);
      else mask.bits.fill(0);
      mask.ox = s.ox; mask.oy = s.oy; mask.cols = p.cols; mask.rows = p.rows; mask.fx = s.fx; mask.fy = s.fy;
    }
    for (let r = 0; r < p.rows; r++) {
      const docY = s.oy + (r + 0.5) * ch;
      const rowT = text.filter(t => docY >= t.y0 && docY <= t.y1);
      for (let q = 0; q < p.cols; q++) {
        let A = 0, R = 0, G = 0, B = 0, mx = 0, my = 0;
        for (let j = 0; j < 3; j++)
          for (let i = 0; i < 2; i++) {
            const k = ((RH - 1 - (r * 3 + j)) * RW + q * 2 + i) * 4;
            const a = b[k + 3] / 255;
            if (!a) continue;
            A += a; R += b[k]; G += b[k + 1]; B += b[k + 2];
            mx += (i - 0.5) * a; my += (j - 1) * a;
          }
        if (A < 0.35) continue;
        const docX = s.ox + (q + 0.5) * cw;
        let over = 1;
        // over words the cat is only passing, faintly (in the hand it's in front of everything)
        if (!inHand) for (const t of rowT) if (docX >= t.x0 && docX <= t.x1) { over = 0.2; break; }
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
    el.style.transform = `translate3d(${OX}px,${OY}px,0)`;
  };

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
  const prof = { sim: 0, gl: 0, glyph: 0, band: 0, frames: 0, worst: 0 };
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
    if (world.update(now, L, W)) { bandDirty = true; }
    if (world.version !== bandVersion) { bandVersion = world.version; bandDirty = true; }
    if (placeBand()) bandDirty = true;
    syncEnv();
    const path = getPath();
    if (path !== lastPath) { lastPath = path; jar.state = "away"; treat.state = "none"; }
    if (dragId >= 0) cat.dragTo(pointer.sx, pointer.sy + scrollY); // the hand, even while the page scrolls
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
    if (bandDirty && time - threadDrawn > 0.12) { drawBand(); bandDirty = false; }
    else if (time - threadDrawn > 1 && thread().length) drawBand();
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
      ballMesh.position.set(0, ball.r * k, 0);
      ballMesh.scale.setScalar(ball.r * k);
      ballMesh.quaternion.copy(ball.q);
      // the ball pass is centred on the ball's centre
      const sw = ballPass.cols * cw, shh = ballPass.rows * ch;
      const ox = Math.round((bp.foot.x - sw / 2) / cw) * cw, oy = Math.round((bp.foot.y - shh * 0.75) / ch) * ch;
      const sig = `${ox}|${oy}|${k.toFixed(3)}|${ball.q.x.toFixed(3)}|${ball.q.y.toFixed(3)}|${ball.q.w.toFixed(3)}|${light}`;
      if (sig !== ballSig || !ballPass.has) { ballSig = sig; renderPass(ballPass, bp.foot.x, bp.foot.y, ox, oy, 1, "ball", sync); }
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
    if (ballPass.has && ballPass.fresh) {
      ballPass.fresh = false;
      const s = ballPass.snap!;
      toGlyphs(ballPass, lctx, ballC, sprite.ball.head, () => {
        const OX = s.ox, OY = s.oy - sprite.ball.head;
        lctx.globalCompositeOperation = "destination-over";
        shadow(lctx, OX, OY, bp.foot.x, bp.foot.y, ball.r * 1.1 * bp.foot.k, ball.onSurface ? 0.8 : 0.4);
        lctx.globalCompositeOperation = "source-over";
      });
    }
    // in front of or behind the cat, by depth
    const zb = bp.foot.y > cp.y ? "16" : "14";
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
      catC.style.transform = `translate3d(${s.ox + c2.x - s.fx}px,${s.oy - sprite.cat.head + c2.y - s.fy}px,0)`;
    }
    const t4 = performance.now();
    prof.glyph += t4 - t3;
    prof.frames++;
    if (t4 - t0 > prof.worst) prof.worst = t4 - t0;
    // the yarn got lost off screen while the cat wants to play: a fresh toss
    if (ball.lost > 9 && Math.abs(cp.y - (scrollY + H / 2)) < H) { ball.toss(env, rand(0.2, 0.8) * W); }
  };
  let ballSig = "";

  /* ───────── input and the little API ───────── */
  let lastPx = 0, lastPy = 0, lastPt = 0;
  const onMove = (e: PointerEvent) => {
    const t = performance.now() / 1000;
    const d = Math.hypot(e.clientX - lastPx, e.clientY - lastPy), dtm = Math.max(0.008, t - lastPt);
    pointer.speed = pointer.speed * 0.6 + (d / dtm) * 0.4;
    lastPx = e.clientX; lastPy = e.clientY; lastPt = t;
    pointer.sx = e.clientX;
    pointer.sy = e.clientY;
    pointer.lastMove = time;
    pointer.inside = true;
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
  const noMenu = (e: Event) => { if (dragId >= 0) e.preventDefault(); };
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
    if (dragId >= 0 || e.pointerType === "touch" || treat.state === "held") return;
    const y = e.clientY + scrollY;
    const onCat = !cat.held() && hitCat(e.clientX, y, e.target);
    setHover(onCat || hitJar(e.clientX, y, e.target), onCat);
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
    if ((e.target as Element | null)?.closest?.(INTERACTIVE)) return;
    syncEnv();
    cat.poke(e.clientX, y);
  };
  const onUp = (e: PointerEvent) => {
    if (e.pointerId === dragId) endDrag();
    if (treat.state === "held" && !treat.carried) {
      // a plain click on the jar leaves the treat with the cursor; a press-and-drag drops it on release
      if (took && performance.now() - took.t < 320 && Math.hypot(e.clientX - took.x, e.clientY - took.y) < 9) treat.carried = true;
      else dropTreat();
      took = null;
    }
  };
  const onBlur = () => { endDrag(); dropTreat(); };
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
      if (import.meta.env.DEV) (window as unknown as Record<string, unknown>).__yarncat = { cat, ball, jar, treat, world, env, threads, prof, parts, anim, hit: hitCat, sendJar };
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
