import * as THREE from "three";

/**
 * The cat's picture turned into glyphs on the GPU (engine.ts keeps the same thing on the CPU, as
 * `toGlyphs`, for the jar and as the fallback). Nothing is read back to draw a frame:
 *
 *   model render target (2 x 3 texels a cell)
 *     -> cells pass, one texel a cell, twice: the cell's colour and opacity; its glyph and flags
 *     -> page pass, one fragment a device pixel of the sprite canvas (the renderer's own canvas):
 *        shadow, backing, and the glyphs of the cells around it out of a glyph atlas
 *
 * The flags target is what the engine reads back a few times a second (which cells are cat, for
 * picking it up; how much of it is over words).
 */

/** the glyphs a cat is drawn with; the ramp first (engine.ts RAMP), then the outline strokes */
export const GLYPHS = " .,:;-~=+*x#%&@'_`)(\\/";
export const MAX_HIDE = 12;
/** loose hairs just outside the silhouette, in cells out of a hundred: low on the cat (belly, legs,
 *  tail) and on its back. A short-haired, sleek cat: none, the outline is the outline strokes alone */
export const FUR_LOW = 0, FUR_TOP = 0;
/** on paper: the brightest a glyph's ink gets (white fur is drawn in a mid grey), and the lightest
 *  glyph of the ramp used for it (0..1), so the white bib and paws are a body of strokes and not a gap */
export const INK_MAX = 112, INK_MIN_V = 0.5;

const VERT = /* glsl */ `
in vec3 position;
void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

/* one fragment a cell: the arithmetic of engine.ts toGlyphs, line for line */
const CELLS = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uRT;    // the model, 2 x 3 texels a cell, row 0 at the bottom
uniform sampler2D uMask;  // a cell: 1 over words, 2 near words (no loose hair), 4 behind a pane, 8 near a pane
uniform ivec2 uGrid;      // cols, rows
uniform ivec3 uFur;       // the cell of the feet (q, r), and how far above them the coat is shaggy
uniform vec2 uCell;       // cw, ch
uniform float uFade;
uniform int uLight;
uniform int uOut;         // 0: colour and opacity; 1: glyph and flags
out vec4 o;

vec3 enc(vec3 c) {
  c = clamp(c, 0.0, 1.0);
  return mix(c * 12.92, 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, step(vec3(0.0031308), c));
}
bool solid(int q, int r) {
  if (q < 0 || r < 0 || q >= uGrid.x || r >= uGrid.y) return false;
  int y = uGrid.y * 3 - 1 - (r * 3 + 1);
  return texelFetch(uRT, ivec2(q * 2, y), 0).a > 0.59 && texelFetch(uRT, ivec2(q * 2 + 1, y), 0).a > 0.59;
}
// (colours go in steps of eight and opacity in twentieths, as the 2D path's cache of colour strings has them)
vec4 colq(vec3 c, float a) {
  return vec4((floor(clamp(c, 0.0, 255.0) / 8.0) * 8.0 + 4.0) / 255.0, floor(clamp(a, 0.0, 1.0) * 20.0 + 0.5) / 20.0);
}
void emit(vec4 c, int g, int flags) {
  o = uOut == 0 ? c : vec4(float(g) / 255.0, float(flags) / 255.0, 0.0, 1.0);
}
void main() {
  int q = int(gl_FragCoord.x), r = int(gl_FragCoord.y);
  int m = int(texelFetch(uMask, ivec2(q, r), 0).r * 255.0 + 0.5);
  int RH = uGrid.y * 3;
  float A = 0.0, mx = 0.0, my = 0.0;
  vec3 C = vec3(0.0);
  for (int j = 0; j < 3; j++)
    for (int i = 0; i < 2; i++) {
      vec4 t = texelFetch(uRT, ivec2(q * 2 + i, RH - 1 - (r * 3 + j)), 0);
      float a = floor(t.a * 255.0 + 0.5) / 255.0;
      if (a <= 0.0) continue;
      A += a;
      C += floor(enc(t.rgb) * 255.0 + 0.5);
      mx += (float(i) - 0.5) * a;
      my += (float(j) - 1.0) * a;
    }
  bool light = uLight == 1;
  if (A < 0.35) {
    // just outside the coat: a loose hair here and there (by where the cell is on the cat)
    if (A > 0.0) { emit(vec4(0.0), 0, 0); return; }
    bool up = solid(q, r - 1), dn = solid(q, r + 1), lf = solid(q - 1, r), rt = solid(q + 1, r);
    if (!up && !dn && !lf && !rt) { emit(vec4(0.0), 0, 0); return; }
    int hq = q - uFur.x, hr = r - uFur.y;
    uint h = (((uint(hq) * 73856093u) ^ (uint(hr) * 19349663u)) * 2654435761u) >> 8u;
    bool low = hr > -uFur.z;
    if (h % 100u >= (low ? ${FUR_LOW}u : ${FUR_TOP}u) || (m & 10) != 0) { emit(vec4(0.0), 0, 0); return; }
    bool b8 = (h & 256u) != 0u, b9 = (h & 512u) != 0u;
    int g = dn ? (b8 ? 15 : 17) : up ? (b8 ? 2 : 1) : b8 ? 3 : b9 ? 15 : 1;
    emit(light ? colq(vec3(88.0, 86.0, 90.0), 0.7 * uFade) : colq(vec3(188.0, 190.0, 198.0), 0.72 * uFade), g, 0);
    return;
  }
  float over = (m & 1) != 0 ? 0.2 : 1.0;
  int flags = 4 + (over < 1.0 ? 8 : 0);
  if ((m & 4) != 0) { emit(vec4(0.0), 0, flags | 8); return; }
  float n = A / 6.0;
  if (over == 1.0 && n > 0.5) flags |= 1;
  if (over == 1.0 && n > 0.3) flags |= 2;
  C = C / A * (light ? 0.55 : 1.3);
  float lum = dot(C, vec3(0.299, 0.587, 0.114)) / 255.0;
  float tone = -1.0;
  if (!light) {
    float l2 = pow(clamp((lum - 0.34) / (0.72 - 0.34), 0.0, 1.0), 0.85);
    float top = 100.0 + 118.0 * l2, sc = top / max(max(C.r, C.g), max(C.b, 1.0));
    C = C * sc * 0.6 + top * vec3(0.4, 0.385, 0.37);
    tone = l2;
  }
  if (light) C *= min(1.0, ${INK_MAX.toFixed(1)} / max(max(C.r, C.g), max(C.b, 1.0)));
  float mid = (C.r + C.g + C.b) / 3.0;
  vec3 c2 = mid + (C - mid) * 1.2;
  float a = over * uFade;
  if (n > 0.8) {
    float v = light ? clamp(0.45 + (0.5 - lum) * 1.3, ${INK_MIN_V.toFixed(2)}, 1.0) : 0.36 + 0.64 * tone;
    emit(colq(c2, a), int(clamp(floor(v * 14.0 + 0.5), 2.0, 14.0)), flags);
    return;
  }
  float ax = mx / A, ay = my / A;
  int g;
  if (n < 0.3) g = ay > 0.25 ? 2 : ay < -0.25 ? 15 : 1;
  else if (abs(ay) * uCell.y > abs(ax) * uCell.x * 2.2) g = n > 0.55 ? 5 : ay > 0.0 ? 16 : 17;
  else if (abs(ax) * uCell.x * 2.0 > abs(ay) * uCell.y) g = n < 0.5 ? 3 : ax < 0.0 ? 18 : 19;
  else g = ax * ay > 0.0 ? 20 : 21;
  emit(colq(c2, (0.55 + 0.45 * n) * a), g, flags);
}
`;

/* one fragment a device pixel of the sprite */
const PAGE = /* glsl */ `
precision highp float;
precision highp int;
precision highp sampler2D;
uniform sampler2D uCol;
uniform sampler2D uInfo;
uniform sampler2D uAtlas;
uniform ivec2 uGrid;
uniform vec2 uCell;       // a cell, in device px
uniform float uH;         // the canvas, device px high
uniform int uToImage;     // 1: into a target read back as an image (top row first, colour not multiplied by opacity)
uniform float uDpr;
uniform vec2 uTile;       // a tile of the atlas, device px
uniform vec2 uAtlasSize;
uniform vec4 uPaper;      // rgb, opacity of the backing
uniform vec4 uShadow;     // centre x, y, radius (css px of the sprite)
uniform vec4 uShadowCol;  // rgb, opacity
uniform vec4 uHide[${MAX_HIDE}];   // panes the cat is behind (css px of the sprite)
uniform int uHideN;
out vec4 o;
void main() {
  vec2 p = vec2(gl_FragCoord.x, uToImage == 1 ? gl_FragCoord.y : uH - gl_FragCoord.y);
  vec2 pc = p / uDpr;
  for (int i = 0; i < ${MAX_HIDE}; i++) {
    if (i >= uHideN) break;
    vec4 h = uHide[i];
    if (pc.x >= h.x && pc.x < h.z && pc.y >= h.y && pc.y < h.w) { o = vec4(0.0); return; }
  }
  vec3 rgb = vec3(0.0);
  float a = 0.0;
  if (uShadowCol.a > 0.0) {
    float ry = uShadow.z * 0.42;
    float e = length((pc - uShadow.xy) / vec2(uShadow.z, ry));
    a = uShadowCol.a * clamp((1.0 - e) * ry * uDpr + 0.5, 0.0, 1.0);
    rgb = uShadowCol.rgb * a;
  }
  vec2 cf = p / uCell;
  ivec2 ci = ivec2(floor(cf));
  vec2 f = cf - floor(cf);
  if (ci.x < uGrid.x && ci.y < uGrid.y) {
    int flags = int(texelFetch(uInfo, ci, 0).g * 255.0 + 0.5);
    if ((flags & 1) != 0) {
      rgb = uPaper.rgb * uPaper.a + rgb * (1.0 - uPaper.a);
      a = uPaper.a + a * (1.0 - uPaper.a);
    }
  }
  // a glyph may reach a little out of its cell: this one's, and the nearer neighbours'
  ivec2 st = ivec2(f.x < 0.5 ? -1 : 1, f.y < 0.5 ? -1 : 1);
  for (int k = 3; k >= 0; k--) {
    ivec2 c = ci + ivec2((k & 1) * st.x, (k >> 1) * st.y);
    if (c.x < 0 || c.y < 0 || c.x >= uGrid.x || c.y >= uGrid.y) continue;
    vec4 col = texelFetch(uCol, c, 0);
    if (col.a <= 0.0) continue;
    // the glyph as the 2D canvas would rasterise it there: the atlas has it at each quarter-pixel
    // offset, and the one nearest this cell's middle is taken texel for pixel
    vec2 cen = (vec2(c) + 0.5) * uCell;
    vec2 base = floor(cen);
    vec2 ph = floor((cen - base) * 4.0 + 0.5);
    base += step(3.5, ph);
    ph = mod(ph, 4.0);
    vec2 d = p - base;
    if (abs(d.x) > uTile.x * 0.5 - 1.0 || abs(d.y) > uTile.y * 0.5 - 1.0) continue;
    float g = floor(texelFetch(uInfo, c, 0).r * 255.0 + 0.5);
    float cov = texelFetch(uAtlas, ivec2(vec2(g, ph.y * 4.0 + ph.x) * uTile + uTile * 0.5 + d), 0).a * col.a;
    rgb = col.rgb * cov + rgb * (1.0 - cov);
    a = cov + a * (1.0 - cov);
  }
  o = uToImage == 1 ? (a > 0.0 ? vec4(rgb / a, a) : vec4(0.0)) : vec4(rgb, a);
}
`;

export type GlyphDraw = {
  rt: THREE.WebGLRenderTarget;
  light: boolean;
  fade: number;
  /** the cell of the feet, and how many rows above them the coat is shaggy */
  furQ: number; furR: number; furLow: number;
  /** the page behind, 0..1 */
  paper: [number, number, number];
  /** contact shadow: centre and radius in css px of the sprite, colour 0..1, opacity (0: none) */
  shadow: { x: number; y: number; rx: number; r: number; g: number; b: number; a: number };
  /** x0, y0, x1, y1 a pane, css px of the sprite; cleared to nothing */
  hide: number[];
};

export function makeGlyphGpu(renderer: THREE.WebGLRenderer) {
  let ok = renderer.capabilities.isWebGL2 !== false;
  let cols = 1, rows = 1, cw = 3, ch = 6, dpr = 1;
  const opt = { depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false };
  const colRT = new THREE.WebGLRenderTarget(1, 1, opt);
  const infoRT = new THREE.WebGLRenderTarget(1, 1, opt);
  // the page pass's picture when it is not to go on the renderer's own canvas (see engine.ts `blit`)
  const pageRT = new THREE.WebGLRenderTarget(1, 1, opt);
  let toImage = false, pw = 1, ph = 1;
  let maskTex = new THREE.DataTexture(new Uint8Array(1), 1, 1, THREE.RedFormat, THREE.UnsignedByteType);
  let atlasTex: THREE.CanvasTexture | null = null;
  const atlasC = document.createElement("canvas");
  const mk = (frag: string, uniforms: Record<string, THREE.IUniform>) =>
    new THREE.RawShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: VERT, fragmentShader: frag, uniforms, depthTest: false, depthWrite: false, blending: THREE.NoBlending });
  const cellsMat = mk(CELLS, {
    uRT: { value: null }, uMask: { value: maskTex }, uGrid: { value: new THREE.Vector2(1, 1) }, uFur: { value: new THREE.Vector3() },
    uCell: { value: new THREE.Vector2(3, 6) }, uFade: { value: 1 }, uLight: { value: 0 }, uOut: { value: 0 },
  });
  const pageMat = mk(PAGE, {
    uCol: { value: colRT.texture }, uInfo: { value: infoRT.texture }, uAtlas: { value: null }, uGrid: { value: new THREE.Vector2(1, 1) },
    uCell: { value: new THREE.Vector2(3, 6) }, uH: { value: 1 }, uDpr: { value: 1 }, uTile: { value: new THREE.Vector2(8, 14) },
    uAtlasSize: { value: new THREE.Vector2(1, 1) }, uPaper: { value: new THREE.Vector4() }, uShadow: { value: new THREE.Vector4() },
    uShadowCol: { value: new THREE.Vector4() }, uHide: { value: Array.from({ length: MAX_HIDE }, () => new THREE.Vector4()) }, uHideN: { value: 0 }, uToImage: { value: 0 },
  });
  const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), cellsMat);
  quad.frustumCulled = false;
  const scene = new THREE.Scene();
  scene.add(quad);
  const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const prevErr = renderer.debug.onShaderError;
  renderer.debug.onShaderError = (gl, program, vs, fs) => {
    ok = false;
    console.warn("yarncat: glyph shader failed, drawing on the CPU", gl.getProgramInfoLog(program), gl.getShaderInfoLog(fs));
    prevErr?.(gl, program, vs, fs);
  };

  // three's async readback leaves its pixel-pack buffer bound until the answer is in, and a plain
  // readPixels fails while one is: take it off first (three binds its own again when it needs it)
  const unpack = () => { const gl = renderer.getContext() as WebGL2RenderingContext; gl.bindBuffer(gl.PIXEL_PACK_BUFFER, null); };
  return {
    ok: () => ok,
    fail() { ok = false; },
    /** one byte a cell, row 0 the top row: see uMask. Write into it, then `maskChanged()` */
    mask: new Uint8Array(1),
    maskChanged() { maskTex.needsUpdate = true; },
    /** the grid, and with it the sprite canvas (the renderer's): cols x rows cells of cw x ch css px */
    size(c: number, r: number, w: number, h: number, d: number, image = false) {
      toImage = image;
      pw = Math.ceil(c * w * d); ph = Math.ceil(r * h * d);
      cols = c; rows = r; cw = w; ch = h; dpr = d;
      colRT.setSize(c, r);
      infoRT.setSize(c, r);
      maskTex.dispose();
      this.mask = new Uint8Array(c * r);
      maskTex = new THREE.DataTexture(this.mask, c, r, THREE.RedFormat, THREE.UnsignedByteType);
      maskTex.unpackAlignment = 1;
      maskTex.needsUpdate = true;
      cellsMat.uniforms.uMask.value = maskTex;
      if (image) pageRT.setSize(pw, ph);
      else renderer.setSize(pw, ph, false);
    },
    /** the glyphs, drawn once: white on nothing, each in the middle of a tile two cells wide and high */
    // (the 2D path's fillText puts a glyph's middle at the cell's middle, a fraction of a pixel anywhere)
    atlas(font: string) {
      const tw = 2 * Math.ceil(cw * dpr) + 4, th = 2 * Math.ceil(ch * dpr) + 4; // (even: a tile's middle is on a pixel edge)
      atlasC.width = tw * GLYPHS.length;
      atlasC.height = th * 16;
      const c = atlasC.getContext("2d")!;
      c.clearRect(0, 0, atlasC.width, atlasC.height);
      c.font = font;
      c.textAlign = "center";
      c.textBaseline = "middle";
      c.fillStyle = "#fff";
      // every glyph at each quarter-pixel offset across and down (row = 4 * down + across)
      for (let k = 0; k < 16; k++)
        for (let i = 0; i < GLYPHS.length; i++) {
          c.save();
          c.beginPath();
          c.rect(i * tw, k * th, tw, th);
          c.clip();
          c.setTransform(dpr, 0, 0, dpr, i * tw + tw / 2 + (k & 3) / 4, k * th + th / 2 + (k >> 2) / 4);
          c.fillText(GLYPHS[i], 0, 0);
          c.restore();
        }
      atlasTex?.dispose();
      atlasTex = new THREE.CanvasTexture(atlasC);
      atlasTex.flipY = false;
      atlasTex.generateMipmaps = false;
      atlasTex.minFilter = THREE.NearestFilter;
      atlasTex.magFilter = THREE.NearestFilter;
      atlasTex.colorSpace = THREE.NoColorSpace;
      const u = pageMat.uniforms;
      u.uAtlas.value = atlasTex;
      u.uTile.value.set(tw, th);
      u.uAtlasSize.value.set(atlasC.width, atlasC.height);
    },
    /** the model picture in `d.rt` to glyphs on the renderer's canvas */
    draw(d: GlyphDraw) {
      if (!ok || !atlasTex) return;
      const u = cellsMat.uniforms;
      u.uRT.value = d.rt.texture;
      u.uGrid.value.set(cols, rows);
      u.uFur.value.set(d.furQ, d.furR, d.furLow);
      u.uCell.value.set(cw, ch);
      u.uFade.value = d.fade;
      u.uLight.value = d.light ? 1 : 0;
      quad.material = cellsMat;
      u.uOut.value = 0;
      renderer.setRenderTarget(colRT);
      renderer.render(scene, cam);
      u.uOut.value = 1;
      renderer.setRenderTarget(infoRT);
      renderer.render(scene, cam);
      const v = pageMat.uniforms;
      v.uGrid.value.set(cols, rows);
      v.uCell.value.set(cw * dpr, ch * dpr);
      v.uH.value = ph;
      v.uToImage.value = toImage ? 1 : 0;
      v.uDpr.value = dpr;
      v.uPaper.value.set(d.paper[0], d.paper[1], d.paper[2], 0.86 * d.fade);
      v.uShadow.value.set(d.shadow.x, d.shadow.y, Math.max(0.5, d.shadow.rx), 0);
      v.uShadowCol.value.set(d.shadow.r, d.shadow.g, d.shadow.b, d.shadow.a);
      const n = Math.min(MAX_HIDE, d.hide.length >> 2);
      for (let i = 0; i < n; i++) v.uHide.value[i].set(d.hide[i * 4], d.hide[i * 4 + 1], d.hide[i * 4 + 2], d.hide[i * 4 + 3]);
      v.uHideN.value = n;
      quad.material = pageMat;
      renderer.setRenderTarget(toImage ? pageRT : null);
      renderer.render(scene, cam);
    },
    /** after a draw: did glyphs come out of this picture? (null: no cat in it to judge by) */
    selfTest(rt: THREE.WebGLRenderTarget): boolean | null {
      const n = cols * rows;
      const m = new Uint8Array(n * 24), b = new Uint8Array(n * 4);
      unpack();
      renderer.readRenderTargetPixels(rt, 0, 0, cols * 2, rows * 3, m);
      let model = 0;
      for (let i = 3; i < m.length; i += 4) if (m[i] > 200) model++;
      if (model < 240) return null;
      renderer.readRenderTargetPixels(infoRT, 0, 0, cols, rows, b);
      let counted = 0, shown = 0;
      for (let i = 1; i < b.length; i += 4) { if (b[i] & 4) counted++; if (b[i] & 2) shown++; }
      if (!counted) return false;
      if (shown < 20) return null;
      const px = new Uint8Array(pw * ph * 4);
      if (toImage) renderer.readRenderTargetPixels(pageRT, 0, 0, pw, ph, px);
      else {
        const gl = renderer.getContext();
        renderer.setRenderTarget(null);
        gl.readPixels(0, 0, pw, ph, gl.RGBA, gl.UNSIGNED_BYTE, px);
      }
      let lit = 0;
      for (let i = 3; i < px.length; i += 4) if (px[i] > 40) lit++;
      return lit > shown;
    },
    /** the flags of the last draw, four bytes a cell (the second is the flags: 2 cat, 4 counted, 8 dimmed or hidden), row 0 the top row */
    /** the picture of the last draw (image mode), device pixels, top row first: at once, so that it
     *  goes on the page in the frame it was drawn for */
    readPage(buf: Uint8Array) {
      unpack();
      renderer.readRenderTargetPixels(pageRT, 0, 0, pw, ph, buf);
    },
    /** the same, without waiting for the GPU: the answer comes a frame or two later */
    readPageAsync(buf: Uint8Array) {
      return renderer.readRenderTargetPixelsAsync(pageRT, 0, 0, pw, ph, buf);
    },
    pageSize: () => [pw, ph] as const,
    readFlags(buf: Uint8Array) {
      return renderer.readRenderTargetPixelsAsync(infoRT, 0, 0, cols, rows, buf);
    },
    dispose() {
      colRT.dispose();
      pageRT.dispose();
      infoRT.dispose();
      maskTex.dispose();
      atlasTex?.dispose();
      cellsMat.dispose();
      pageMat.dispose();
      quad.geometry.dispose();
      renderer.debug.onShaderError = prevErr;
    },
  };
}

export type GlyphGpu = ReturnType<typeof makeGlyphGpu>;
