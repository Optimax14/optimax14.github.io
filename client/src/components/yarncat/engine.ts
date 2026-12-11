import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { flipLightness } from "@/terminal/pane";
import { asset } from "@/data/research";
import { makeCat, type CatAnim, type Sidecar } from "./anim";
import { Terrain } from "./terrain";
import { Ball, Cat, type Env, type Fx, type Pointer } from "./brain";

/**
 * YarnCat: a 3D cat that lives on the page. The page layout is its terrain (see terrain.ts),
 * its behaviour is in brain.ts, its skeleton is driven by anim.ts. Here: the frame loop, the
 * three.js render into small offscreen targets, the conversion of those pixels into coloured
 * glyphs (render realistically first, then ASCII-ise), the yarn thread it leaves across the page
 * (document coordinates, kept per route), the little effects, and the lifecycle.
 */

const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const rand = (a: number, b: number) => a + Math.random() * (b - a);

const MODEL = "cat/cat.glb";
const RAMP = " .,:;-~=+*x#%&@";
const ELEV = (7 * Math.PI) / 180;
const YARN = [224, 87, 74];

/** threads per page: x, y pairs in document space; NaN pairs split strands */
const threads = new Map<string, number[]>();

type Part = { x: number; y: number; vx: number; vy: number; life: number; max: number; ch: string; kind: number; size: number };

export function startYarnCat(backCanvas: HTMLCanvasElement, canvas: HTMLCanvasElement, getPath: () => string, calm: boolean): () => void {
  const ctx = canvas.getContext("2d")!;
  const bctx = backCanvas.getContext("2d")!;
  const mono = getComputedStyle(document.documentElement).getPropertyValue("--mono").trim() || "ui-monospace, monospace";
  let light = document.documentElement.dataset.theme === "light";
  let alive = true;

  /* ───────── glyph colours (light theme flips lightness, as the terminal does) ───────── */
  const cache = new Map<number, string>();
  const colorStr = (r: number, g: number, b: number, a = 1) => {
    const R = clamp(r, 0, 255) >> 3, G = clamp(g, 0, 255) >> 3, B = clamp(b, 0, 255) >> 3, A = Math.round(clamp(a, 0, 1) * 10);
    const key = (((R << 10) | (G << 5) | B) << 4) | A;
    let s = cache.get(key);
    if (!s) {
      const base = `rgba(${R * 8 + 4},${G * 8 + 4},${B * 8 + 4},${(A / 10).toFixed(2)})`;
      s = light ? flipLightness(base) : base;
      cache.set(key, s);
    }
    return s;
  };
  const bucket = new Map<string, { xy: number[]; c: string[] }>();
  const put = (x: number, y: number, c: string, col: string) => {
    let a = bucket.get(col);
    if (!a) bucket.set(col, (a = { xy: [], c: [] }));
    a.xy.push(x, y);
    a.c.push(c);
  };
  const flush = (c: CanvasRenderingContext2D = ctx) => {
    for (const [col, a] of bucket) {
      if (!a.c.length) continue;
      c.fillStyle = col;
      for (let i = 0; i < a.c.length; i++) c.fillText(a.c[i], a.xy[2 * i], a.xy[2 * i + 1]);
      a.xy.length = 0;
      a.c.length = 0;
    }
  };

  /* ───────── layout ───────── */
  let W = 0, H = 0, dpr = 1, fs = 5.5, cw = 3.3, ch = 5.6, font = "", L = 240;
  const layout = () => {
    dpr = Math.min(2, devicePixelRatio || 1);
    W = document.documentElement.clientWidth || innerWidth;
    H = innerHeight;
    for (const c of [canvas, backCanvas]) {
      c.width = Math.round(W * dpr);
      c.height = Math.round(H * dpr);
      c.style.width = W + "px";
    }
    bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const small = W < 640;
    fs = small ? 4.5 : 5.5;
    font = `${fs}px ${mono}`;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.font = font;
    cw = ctx.measureText("M").width || fs * 0.6;
    ch = fs * 1.02;
    L = clamp(W * 0.18, 110, 290) * (small ? 0.85 : 1);
    sizePass(catPass, L * 1.9, L * 1.4);
    sizePass(ballPass, L * 0.3, L * 0.3);
    terrain.invalidate();
  };

  /* ───────── three ───────── */
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ alpha: true, antialias: false, powerPreference: "low-power" });
  } catch {
    return () => {};
  }
  renderer.setPixelRatio(1);
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene();
  scene.add(new THREE.HemisphereLight(0xdfe6ff, 0x3a3026, 1.3));
  const key = new THREE.DirectionalLight(0xfff1de, 2.6);
  key.position.set(-0.5, 1.1, 0.9);
  scene.add(key);
  const rim = new THREE.DirectionalLight(0xc8d8ff, 1.7);
  rim.position.set(0.7, 0.7, -1.0);
  scene.add(rim);
  const camera = new THREE.PerspectiveCamera(24, 1, 1, 6000);

  type Snap = { ax: number; ay: number; withBall: boolean };
  type Pass = { rt: THREE.WebGLRenderTarget; buf: Uint8Array; back: Uint8Array; cols: number; rows: number; pending: boolean; has: boolean; px: number; py: number; snap: Snap | null; gen: number };
  const mkPass = (): Pass => ({ rt: new THREE.WebGLRenderTarget(2, 3), buf: new Uint8Array(24), back: new Uint8Array(24), cols: 1, rows: 1, pending: false, has: false, px: 0, py: 0, snap: null, gen: 0 });
  const catPass = mkPass(), ballPass = mkPass();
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

  // the yarn: wound strands in three families, so it reads as a ball of yarn not a sphere
  const yarnMat = new THREE.MeshStandardMaterial({ color: new THREE.Color(`rgb(${YARN})`), roughness: 0.75, metalness: 0 });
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
  float crest = 0.5 + 0.5 * cos(lat * 44.0);
  float seam = smoothstep(0.0, 0.08, b1 - b2);
  vec4 diffuseColor = vec4( diffuse * (0.45 + 0.55 * crest) * mix(0.55, 1.0, seam), opacity );`,
      );
  };
  const ballMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 40, 28), yarnMat);
  scene.add(ballMesh);

  /* ───────── world ───────── */
  const terrain = new Terrain(canvas);
  void backCanvas;
  const ball = new Ball();
  const cat = new Cat(ball);
  let anim: CatAnim | null = null;
  const pointer: Pointer = { x: -1e4, y: -1e4, sx: -1e4, sy: -1e4, speed: 0, lastMove: -1e4, inside: false };
  const parts: Part[] = [];
  const fx: Fx = {
    dust(x, y, n, spread = 1) {
      for (let i = 0; i < n; i++)
        spawn(x + rand(-0.12, 0.12) * L * spread, y - rand(0, 4), rand(-0.5, 0.5) * L * spread, -rand(0.05, 0.3) * L, rand(0.35, 0.7), ".,`'"[(Math.random() * 4) | 0], 0);
    },
    sparkle(x, y, n) {
      if (calm) return;
      for (let i = 0; i < n; i++)
        spawn(x + rand(-0.3, 0.3) * L, y + rand(-0.25, 0.1) * L, rand(-0.15, 0.15) * L, -rand(0.05, 0.25) * L, rand(0.6, 1.1), "*+.'"[(Math.random() * 4) | 0], 3);
    },
    trail(x, y) {
      if (calm || Math.random() > 0.6) return;
      spawn(x + rand(-0.15, 0.15) * L, y + rand(-0.1, 0.1) * L, 0, 0, rand(0.4, 0.8), Math.random() < 0.3 ? "*" : ".", 4);
    },
    say(x, y, text) {
      spawn(x, y, rand(-0.02, 0.05) * L, -0.12 * L, text === "z" ? 2.6 : 1.4, text, text === "z" ? 2 : 1, text === "z" ? 1 : 1.3);
    },
    knock(el, dir) {
      if (calm || !(el instanceof HTMLElement || el instanceof SVGElement)) return;
      el.animate(
        [
          { transform: "translate(0,0) rotate(0deg)" },
          { transform: `translate(${dir * 7}px,-3px) rotate(${dir * 4}deg)`, offset: 0.18 },
          { transform: `translate(${-dir * 2}px,0) rotate(${-dir * 1.5}deg)`, offset: 0.5 },
          { transform: `translate(${dir * 1}px,0) rotate(${dir * 0.6}deg)`, offset: 0.75 },
          { transform: "translate(0,0) rotate(0deg)" },
        ],
        { duration: 1100, easing: "cubic-bezier(.2,.7,.3,1)", composite: "add" },
      );
      const r = el.getBoundingClientRect();
      fx.dust(dir > 0 ? r.left : r.right, r.bottom + scrollY, 3, 0.3);
    },
  };
  function spawn(x: number, y: number, vx: number, vy: number, life: number, c: string, kind: number, size = 1) {
    if (parts.length < 80) parts.push({ x, y, vx, vy, life, max: life, ch: c, kind, size });
  }
  let scrollV = 0, lastScroll = scrollY, time = 0;
  const env: Env = { terrain, pointer, fx, W: 0, H: 0, scrollY: 0, scrollV: 0, L: 0, calm, time: 0 };
  const syncEnv = () => {
    env.W = W; env.H = H; env.scrollY = scrollY; env.scrollV = scrollV; env.L = L; env.time = time;
    pointer.x = pointer.sx;
    pointer.y = pointer.sy + scrollY;
  };

  /* ───────── thread ───────── */
  const thread = () => {
    const k = getPath();
    let t = threads.get(k);
    if (!t) threads.set(k, (t = []));
    return t;
  };
  const recordThread = () => {
    const t = thread();
    if (ball.jumped && t.length && !Number.isNaN(t[t.length - 1])) t.push(NaN, NaN);
    const n = t.length, lx = t[n - 2], ly = t[n - 1];
    const y = ball.y - ball.r * 0.2;
    if (!n || Number.isNaN(lx) || Math.hypot(ball.x - lx, y - ly) > 6) {
      t.push(ball.x, y);
      if (t.length > 6000) t.splice(0, t.length - 5000);
    }
  };
  const drawThread = () => {
    const t = thread();
    const top = scrollY - 10, bot = scrollY + H + 10;
    const box = terrain.text.filter(b => b.y1 > top && b.y0 < bot);
    const under = (x: number, y: number) => {
      for (const b of box) if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) return true;
      return false;
    };
    const cMargin = colorStr(YARN[0] * 0.85, YARN[1] * 0.85, YARN[2] * 0.85, 0.5);
    const cText = colorStr(YARN[0] * 0.85, YARN[1] * 0.85, YARN[2] * 0.85, 0.15);
    let run = 0;
    for (let i = 2; i < t.length; i += 2) {
      const ax = t[i - 2], ay = t[i - 1], bx = t[i], by = t[i + 1];
      if (Number.isNaN(ax) || Number.isNaN(bx)) continue;
      if ((ay < top && by < top) || (ay > bot && by > bot)) continue;
      const len = Math.hypot(bx - ax, by - ay);
      if (len > 160) continue;
      const a = Math.atan2((by - ay) / ch, (bx - ax) / cw);
      const s = Math.abs(Math.sin(a)), c = Math.abs(Math.cos(a));
      const g = s < 0.38 ? (Math.sin(run * 0.05) > 0 ? "~" : "-") : c < 0.38 ? "|" : Math.sin(a) * Math.cos(a) < 0 ? "/" : "\\";
      for (let u = 0; u < len; u += cw * 1.05) {
        const x = ax + ((bx - ax) * u) / len, y = ay + ((by - ay) * u) / len;
        const w = Math.sin((run + u) * 0.17) * 1.2;
        put(Math.round((x) / cw) * cw, Math.round((y + w - scrollY) / ch) * ch, g, under(x, y) ? cText : cMargin);
      }
      run += len;
    }
  };

  /* ───────── render one pass, turn it into glyphs ───────── */
  const ndc = new THREE.Vector3();
  const renderPass = (p: Pass, ax: number, ay: number, lookUp: number, withCat: boolean, withBall: boolean, sync: boolean) => {
    if (!anim || (p.pending && !sync)) return;
    const wpx = p.cols * cw, hpx = p.rows * ch;
    const D = hpx / (2 * Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)));
    camera.aspect = wpx / hpx;
    camera.position.set(0, lookUp + D * Math.sin(ELEV), D * Math.cos(ELEV));
    camera.lookAt(0, lookUp, 0);
    camera.updateProjectionMatrix();
    camera.updateMatrixWorld();
    anim.object.visible = withCat;
    ballMesh.visible = withBall;
    anim.object.position.set(cat.x - ax, ay - cat.y, 0);
    anim.object.rotation.set(0, cat.yaw, 0);
    anim.object.scale.setScalar(L);
    ballMesh.position.set(ball.x - ax, ay - ball.y + ball.r, 0);
    ballMesh.scale.setScalar(ball.r);
    ballMesh.quaternion.copy(ball.q);
    renderer.setRenderTarget(p.rt);
    renderer.clear();
    renderer.render(scene, camera);
    renderer.setRenderTarget(null);
    ndc.set(0, 0, 0).project(camera);
    const px = ax - ((ndc.x + 1) / 2) * wpx, py = ay - ((1 - ndc.y) / 2) * hpx;
    const snap: Snap = { ax, ay, withBall };
    const done = () => {
      const t = p.buf; p.buf = p.back; p.back = t;
      p.px = px; p.py = py; p.snap = snap; p.has = true; p.pending = false;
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
  const toGlyphs = (p: Pass) => {
    const RW = p.cols * 2, RH = p.rows * 3, b = p.buf;
    const sx = p.px, sy = p.py - scrollY;
    // words behind the cat: draw it lighter there so the text stays readable
    const x1 = p.px + p.cols * cw, y1 = p.py + p.rows * ch;
    const box = terrain.text.filter(t => t.x1 > p.px && t.x0 < x1 && t.y1 > p.py && t.y0 < y1);
    for (let r = 0; r < p.rows; r++) {
      const Y = sy + (r + 0.5) * ch;
      if (Y < -ch || Y > H + ch) continue;
      const docY = Y + scrollY;
      const rowBox = box.filter(t => docY >= t.y0 && docY <= t.y1);
      for (let c = 0; c < p.cols; c++) {
        let A = 0, R = 0, G = 0, B = 0, mx = 0, my = 0;
        for (let j = 0; j < 3; j++)
          for (let i = 0; i < 2; i++) {
            const k = ((RH - 1 - (r * 3 + j)) * RW + c * 2 + i) * 4;
            const a = b[k + 3] / 255;
            if (!a) continue;
            A += a; R += b[k]; G += b[k + 1]; B += b[k + 2];
            mx += (i - 0.5) * a; my += (j - 1) * a;
          }
        if (A < 0.35) continue;
        const n = A / 6;
        const gain = light ? 1.12 : 1.38;
        R = (R / A) * gain; G = (G / A) * gain; B = (B / A) * gain;
        const X = sx + (c + 0.5) * cw;
        let behind = false;
        for (const t of rowBox) if (X >= t.x0 && X <= t.x1) { behind = true; break; }
        const lum = (0.299 * R + 0.587 * G + 0.114 * B) / 255;
        const m = (R + G + B) / 3;
        const r2 = (m + (R - m) * 1.25) * 1.05, g2 = (m + (G - m) * 1.25) * 1.05, b2 = (m + (B - m) * 1.25) * 1.05;
        const fade = behind ? 0.32 : 1;
        let glyph: string;
        if (n > 0.8) {
          const v = clamp((lum - 0.1) / 0.62, 0, 1);
          glyph = RAMP[clamp(Math.round(v * (RAMP.length - 1)), 2, RAMP.length - 1)];
          put(X, Y, glyph, colorStr(r2, g2, b2, fade));
        } else {
          const ax = mx / A, ay = my / A;
          if (n < 0.3) glyph = ay > 0.25 ? "," : ay < -0.25 ? "'" : ".";
          else if (Math.abs(ay) * ch > Math.abs(ax) * cw * 2.2) glyph = n > 0.55 ? "-" : ay > 0 ? "_" : "`";
          else if (Math.abs(ax) * cw * 2 > Math.abs(ay) * ch) glyph = n < 0.5 ? ":" : ax < 0 ? ")" : "(";
          else glyph = ax * ay > 0 ? "\\" : "/";
          put(X, Y, glyph, colorStr(r2, g2, b2, (0.55 + 0.45 * n) * fade));
        }
      }
    }
  };
  /** a soft contact shadow on whatever surface is below */
  const shadow = (x: number, y: number, half: number, k: number) => {
    const sy = y - scrollY;
    if (sy < -ch || sy > H + ch || k <= 0.02) return;
    const Y = Math.round(sy / ch) * ch + ch * 0.1;
    for (let X = Math.floor((x - half) / cw) * cw; X < x + half; X += cw) {
      const u = (X - x) / half, t = k * (1 - u * u);
      if (t <= 0.05) continue;
      put(X + cw / 2, Y, t > 0.55 ? "=" : t > 0.3 ? "-" : ".", colorStr(30, 28, 34, Math.min(1, t * 1.3)));
    }
  };
  const groundBelow = (x: number, y: number) => {
    const p = terrain.hit(x, y, y + H * 2);
    return p ? p.y : terrain.floor.y;
  };

  const drawParticles = () => {
    for (const q of parts) {
      const a = clamp(Math.min(q.life / q.max, (q.max - q.life) / 0.15 + 0.2), 0, 1);
      ctx.font = q.size === 1 ? font : `600 ${(fs * q.size * (q.kind === 2 ? 1.6 : 1.4)).toFixed(1)}px ${mono}`;
      const t = time * 6 + q.x * 0.05;
      ctx.fillStyle =
        q.kind === 0 ? colorStr(140, 132, 122, 0.8 * a)
          : q.kind === 2 ? colorStr(170, 190, 232, 0.85 * a)
            : q.kind === 3 ? colorStr(255, 214 + 30 * Math.sin(t), 140 + 90 * Math.sin(t * 1.3), a)
              : q.kind === 4 ? colorStr(150, 180, 255, 0.55 * a)
                : colorStr(240, 170, 150, a);
      ctx.fillText(q.ch, q.x, q.y - scrollY);
    }
    ctx.font = font;
  };
  const stepParticles = (dt: number) => {
    for (let i = parts.length - 1; i >= 0; i--) {
      const q = parts[i];
      q.life -= dt;
      if (q.life <= 0) { parts.splice(i, 1); continue; }
      q.x += q.vx * dt;
      q.y += q.vy * dt;
      if (q.kind === 0) { q.vy += L * 1.6 * dt; q.vx *= Math.exp(-4 * dt); }
      else if (q.kind === 2) { q.x += Math.sin(q.life * 2.5) * 6 * dt; const age = 1 - q.life / q.max; q.ch = age > 0.45 ? "Z" : "z"; q.size = 1 + age * 0.9; }
      else if (q.kind === 3) { q.vx *= Math.exp(-2 * dt); q.vy *= Math.exp(-2 * dt); if (Math.random() < dt * 8) q.ch = "*+.'"[(Math.random() * 4) | 0]; }
    }
  };

  let sync = false;
  const render = () => {
    for (const c of [ctx, bctx]) {
      c.setTransform(dpr, 0, 0, dpr, 0, 0);
      c.clearRect(0, 0, W, H);
      c.font = font;
      c.textAlign = "center";
      c.textBaseline = "middle";
    }
    drawThread();
    flush(bctx);
    if (!anim) return;
    const near = Math.abs(ball.x - cat.x) < L * 0.85 && ball.y > cat.y - L * 0.9 && ball.y < cat.y + L * 0.35;
    renderPass(catPass, cat.x, cat.y, L * 0.42, true, near, sync);
    if (!near) renderPass(ballPass, ball.x, ball.y, ball.r, false, true, sync);
    // shadows from the live state (cheap), glyphs from the images on hand
    const gy = cat.air ? groundBelow(cat.x, cat.y) : cat.y;
    shadow(cat.x, gy, L * 0.36, clamp(1 - (gy - cat.y) / (L * 1.6), 0.15, 0.9));
    const by = ball.plat ? ball.y : groundBelow(ball.x, ball.y);
    shadow(ball.x, by, ball.r * 1.2, clamp(1 - (by - ball.y) / (L * 1.2), 0.1, 0.8));
    flush();
    if (catPass.has) toGlyphs(catPass);
    if (!near && ballPass.has && !(catPass.snap?.withBall)) toGlyphs(ballPass);
    flush();
    drawParticles();
  };

  /* ───────── pointer ───────── */
  let lastPt = 0;
  const interactive = (t: EventTarget | null) =>
    t instanceof Element && !!t.closest("a,button,input,textarea,select,label,summary,[role=button],[contenteditable]");
  const onMove = (e: PointerEvent) => {
    const now = performance.now();
    const dt = Math.max(8, now - lastPt) / 1000;
    const sp = Math.hypot(e.clientX - pointer.sx, e.clientY - pointer.sy) / dt;
    pointer.speed = lastPt ? pointer.speed * 0.5 + sp * 0.5 : 0;
    lastPt = now;
    const ox = pointer.sx, oy = pointer.sy;
    pointer.sx = e.clientX;
    pointer.sy = e.clientY;
    pointer.lastMove = time;
    pointer.inside = true;
    // flick the yarn by sweeping through it
    const bx = ball.x, byy = ball.y - scrollY - ball.r;
    if (Math.hypot(e.clientX - bx, e.clientY - byy) < ball.r + 10 && pointer.speed > 300) {
      const k = calm ? 0.35 : 1;
      ball.kick(clamp((e.clientX - ox) / dt, -L * 6, L * 6) * 0.6 * k, Math.min(0, (e.clientY - oy) / dt) * 0.5 * k - L * 1.5 * k);
    }
  };
  const onLeave = () => (pointer.inside = false);
  const onDown = (e: PointerEvent) => {
    if (interactive(e.target)) return;
    cat.poke(e.clientX, e.clientY + scrollY);
  };

  /* ───────── lifecycle ───────── */
  let raf = 0, last = 0;
  const frame = (now: number) => {
    raf = requestAnimationFrame(frame);
    if (document.hidden || !anim) { last = 0; return; }
    const dt = last ? Math.min(1 / 30, (now - last) / 1000) : 1 / 60;
    last = now;
    time += dt;
    const sv = (scrollY - lastScroll) / dt;
    lastScroll = scrollY;
    scrollV += (sv - scrollV) * (1 - Math.exp(-8 * dt));
    if (pointer.inside && time - pointer.lastMove > 0.1) pointer.speed *= Math.exp(-10 * dt);
    if (terrain.update(now, scrollY, W, H, L)) syncEnv();
    syncEnv();
    cat.update(dt, env);
    ball.step(dt, env);
    recordThread();
    anim.setEyeGlow(light ? 0 : 1);
    anim.update(dt, cat.control());
    stepParticles(dt);
    render();
  };
  const onResize = () => layout();
  const mo = new MutationObserver(() => {
    light = document.documentElement.dataset.theme === "light";
    cache.clear();
  });

  layout();
  const loader = new GLTFLoader();
  const url = asset(MODEL);
  Promise.all([
    loader.loadAsync(url),
    fetch(url.replace(/\.glb$/, ".json")).then(r => (r.ok ? (r.json() as Promise<Sidecar>) : null)).catch(() => null),
  ])
    .then(([g, side]) => {
      if (!alive) return;
      anim = makeCat(g, side);
      scene.add(anim.object);
      terrain.update(performance.now(), scrollY, W, H, L);
      syncEnv();
      cat.place(env);
      raf = requestAnimationFrame(frame);
      addEventListener("pointermove", onMove, { passive: true });
      addEventListener("pointerdown", onDown, { passive: true });
      document.documentElement.addEventListener("pointerleave", onLeave);
      if (import.meta.env.DEV) {
        (window as unknown as Record<string, unknown>).__yarncat = { cat, ball, terrain, env, threads, sync: () => { sync = true; render(); sync = false; } };
      }
    })
    .catch(() => {
      /* no cat today */
    });
  mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  addEventListener("resize", onResize);
  return () => {
    alive = false;
    cancelAnimationFrame(raf);
    mo.disconnect();
    terrain.dispose();
    removeEventListener("resize", onResize);
    removeEventListener("pointermove", onMove);
    removeEventListener("pointerdown", onDown);
    document.documentElement.removeEventListener("pointerleave", onLeave);
    anim?.dispose();
    renderer.dispose();
    catPass.rt.dispose();
    ballPass.rt.dispose();
  };
}
