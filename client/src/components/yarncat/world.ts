/**
 * The cat's world, built from the page layout and anchored to the document (x right, y down the
 * page, in CSS px), so it scrolls with the content exactly. The page is a desk seen from above at
 * ~38 degrees. Images, cards and the terminal are thick slabs standing on it; the dark background
 * is the desk top. The cat walks anywhere on the desk (x, z) and hops onto slabs.
 *
 * Positions on a surface are (x, z) in true units (px; z grows towards the viewer) plus a height h
 * above the surface; `project` turns them into document coordinates.
 */

export type Rect = { x0: number; y0: number; x1: number; y1: number };
export type SurfKind = "desk" | "slab";
export type Surf = {
  id: number;
  kind: SurfKind;
  x0: number;
  x1: number;
  z0: number;
  z1: number;
  /** the top's height above the desk (slabs) */
  h: number;
  /** the element a slab stands for */
  rect: Rect | null;
  nap: boolean;
};
export type Pt = { x: number; y: number; k: number };

const BLOCK = "img,video,canvas,svg,picture,figure,pre,table,.tile,.card,.terminal,article,section,li,footer";
const TEXT = "p,li,h1,h2,h3,h4,h5,figcaption,blockquote,dd,dt,td,th,pre,label,small,.mono";
const SKIP = ".site-header,.t-dock,.yarn-layer";
const BLOCK_PARENTS = "figure,picture,.tile,.card,.terminal,.ascii-photo";
/** the opening of a page: no naps here */
const INTRO = ".site-header,.stage-head,.rs-head,.ab-head,.page > h1,main h1";

export class World {
  surfs: Surf[] = [];
  blocks: Rect[] = [];
  text: Rect[] = [];
  /** decorative things in the margins (other animations): not for sitting in front of */
  avoid: Rect[] = [];
  desk: Surf | null = null;
  slabs: Surf[] = [];
  headerBottom = 0;
  docH = 0;
  W = 0;
  /** camera elevation the model is rendered from */
  E = (38 * Math.PI) / 180;
  sinE = Math.sin(this.E);
  cosE = Math.cos(this.E);
  /** slab thickness */
  T = 0;
  version = 0;
  private L = 300;
  private dirty = true;
  private stamp = -1e9;
  private ro: ResizeObserver;
  private mo: MutationObserver;
  private nextId = 1;
  constructor() {
    this.ro = new ResizeObserver(() => { this.dirty = true; this.born = performance.now(); });
    this.ro.observe(document.body);
    const root = document.getElementById("root");
    if (root) this.ro.observe(root);
    const main = document.getElementById("main");
    if (main) this.ro.observe(main);
    this.mo = new MutationObserver(() => { this.dirty = true; this.born = performance.now(); });
    this.mo.observe(document.getElementById("main") ?? document.body, { childList: true, subtree: false });
  }
  invalidate() { this.dirty = true; this.born = performance.now(); }
  /** when the page last changed shape that we heard of: it is looked over often for a while after
   *  (fonts and lazy parts settling), then only now and then (a look costs a few milliseconds) */
  private born = performance.now();
  /** what the last look over the page cost, ms */
  scanMs = 0;
  private hdr: Element | null = null;
  private docHSeen = 0;
  private checked = 0;
  dispose() { this.ro.disconnect(); this.mo.disconnect(); }

  /** document position (and scale) of a point on a surface */
  project(s: Surf, x: number, z: number, h = 0): Pt {
    return { x, y: z * this.sinE - (s.h + h) * this.cosE, k: 1 };
  }
  /** where on the desk a document point is (h = 0) */
  deskZ(docY: number) { return docY / this.sinE; }

  /** rebuild from the layout when it changed (at most every 300 ms) */
  private seenSy = 0;
  private seenAt = 0;
  private scanSy = 0;
  /** `busy`: something is being dragged; no reading of the layout meanwhile (it would stall the hand) */
  update(now: number, L: number, W: number, busy = false) {
    if (busy && this.stamp > -1e8 && W === this.W) return false;
    if (W !== this.W || Math.abs(L - this.L) > 1) this.dirty = true;
    // layout changes we may not hear about (lazy parts, fonts): look again every few seconds while
    // the page is new, seldom after; sooner if the page has grown or shrunk meanwhile
    if (now - this.stamp > (now - this.born < 12000 ? 3000 : 15000)) this.dirty = true;
    else if (now - this.checked > 3000) {
      this.checked = now;
      const h = document.documentElement.scrollHeight;
      if (h !== this.docHSeen) { this.docHSeen = h; this.dirty = true; }
    }
    // sticky parts (the research tree) sit elsewhere on the page once a scroll settles: look again then
    const sy = window.scrollY;
    if (sy !== this.seenSy) { this.seenSy = sy; this.seenAt = now; }
    else if (sy !== this.scanSy && now - this.seenAt > 350) this.dirty = true;
    if (!this.dirty || now - this.stamp < 300) return false;
    this.dirty = false;
    this.stamp = now;
    this.L = L;
    this.W = W;
    this.scanSy = sy;
    const t0 = performance.now();
    // (the header is fixed: where it ends is read with the rest, not every frame)
    if (!this.hdr || !this.hdr.isConnected) this.hdr = document.querySelector(".site-header");
    this.headerBottom = this.hdr ? Math.max(0, this.hdr.getBoundingClientRect().bottom) : 0;
    this.scan();
    this.scanMs = performance.now() - t0;
    this.version++;
    return true;
  }

  private scan() {
    const L = this.L, W = this.W, sy = scrollY;
    // the content's height, not counting our own layer (it must never make the page longer)
    let docH = 0;
    for (const c of document.body.children) {
      if (c.classList.contains("yarn-layer")) continue;
      const r = c.getBoundingClientRect();
      if (r.height) docH = Math.max(docH, r.bottom + sy);
    }
    this.docH = Math.round(docH || document.documentElement.scrollHeight);
    const intro: Rect[] = [];
    for (const e of document.querySelectorAll(INTRO)) {
      const r = e.getBoundingClientRect();
      if (r.width && r.height) intro.push({ x0: r.left, y0: r.top + sy, x1: r.right, y1: r.bottom + sy });
    }
    const inIntro = (r: Rect) => intro.some(i => r.y0 < i.y1 && r.y1 > i.y0 && r.x0 < i.x1 && r.x1 > i.x0);

    // opaque panes: media, and things with a background or a frame. Outermost only.
    const blocks: (Rect & { el: Element })[] = [];
    this.avoid = [];
    for (const el of document.querySelectorAll(BLOCK)) {
      if (el.closest(SKIP)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 48 || r.height < 32) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || cs.position === "fixed" || +cs.opacity < 0.2) continue;
      const tag = el.tagName.toLowerCase();
      if (cs.position === "sticky") continue;
      // decorative overlays (margin animations and the like) aren't things to stand on
      if ((tag === "canvas" || tag === "svg") && (cs.pointerEvents === "none" || el.closest("[aria-hidden=true]") || el.parentElement?.style.position === "absolute" || getComputedStyle(el.parentElement ?? el).position === "absolute")) {
        if (!el.closest(BLOCK_PARENTS)) this.avoid.push({ x0: r.left, y0: r.top + sy, x1: r.right, y1: r.bottom + sy });
        continue;
      }
      const media = /^(img|video|canvas|svg|picture|figure)$/.test(tag) || el.classList.contains("tile") || el.classList.contains("terminal");
      // a pane has a fill or a frame all round (a rule above a section is not a frame)
      const framed = (cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") || (parseFloat(cs.borderTopWidth) > 0 && parseFloat(cs.borderBottomWidth) > 0 && parseFloat(cs.borderLeftWidth) > 0);
      if (!media && !framed && tag !== "pre" && tag !== "table") continue;
      if (tag === "section" && !framed) continue;
      blocks.push({ x0: r.left, y0: r.top + sy, x1: r.right, y1: r.bottom + sy, el });
    }
    const footer = document.querySelector("footer.site-footer")?.getBoundingClientRect();
    const footY = footer && footer.height ? footer.top + sy : 1e9;
    const outer = blocks.filter(b => !blocks.some(o => o !== b && o.el.contains(b.el)));
    this.blocks = outer.map(({ x0, y0, x1, y1 }) => ({ x0, y0, x1, y1 }));

    this.text = [];
    for (const el of document.querySelectorAll(TEXT)) {
      if (el.closest(SKIP)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 6 || r.height < 6) continue;
      this.text.push({ x0: r.left - 2, y0: r.top + sy - 2, x1: r.right + 2, y1: r.bottom + sy + 2 });
    }
    // and any other words on the page (trees, spans in plain divs): the text nodes themselves
    const main = document.getElementById("root");
    if (main) {
      // (not into what is skipped, what was just measured as a paragraph, or the panes: those are
      // kept clear as a whole, and a terminal can hold thousands of text nodes)
      const panes = new Set<Element>(outer.map(b => b.el));
      const tw = document.createTreeWalker(main, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
        acceptNode: nd => nd.nodeType === 3 ? NodeFilter.FILTER_ACCEPT
          : panes.has(nd as Element) || (nd as Element).matches(SKIP) || (nd as Element).matches(TEXT) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_SKIP,
      });
      const range = document.createRange();
      let n: Node | null;
      let count = 0;
      while ((n = tw.nextNode()) && count < 4000) {
        if (!n.nodeValue || !n.nodeValue.trim()) continue;
        count++;
        range.selectNodeContents(n);
        const r = range.getBoundingClientRect();
        if (r.width < 4 || r.height < 4) continue;
        this.text.push({ x0: r.left - 2, y0: r.top + sy - 2, x1: r.right + 2, y1: r.bottom + sy + 2 });
      }
    }
    // keep the nav and page title free too
    for (const e of document.querySelectorAll(".site-header nav, .site-header")) {
      const r = e.getBoundingClientRect();
      if (r.width) this.text.push({ x0: r.left, y0: r.top + sy, x1: r.right, y1: r.bottom + sy });
    }

    const keep = (old: Surf[], fresh: Omit<Surf, "id">[], same: (a: Surf, b: Omit<Surf, "id">) => boolean) =>
      fresh.map(f => {
        const o = old.find(s => same(s, f));
        if (o) { Object.assign(o, f); return o; }
        return { ...f, id: this.nextId++ };
      });

    // media and cards lie flat in the desk: nothing climbs them (the cat passes behind them, the
    // ball bounces off their sides)
    const T = (this.T = 0);
    const zOf = (docY: number, h: number) => (docY + h * this.cosE) / this.sinE;
    const desk: Omit<Surf, "id"> = { kind: "desk", x0: L * 0.2, x1: W - L * 0.2, z0: zOf(this.headerBottom + sy * 0, 0), z1: zOf(this.docH - 4, 0), h: 0, rect: null, nap: true };
    this.desk = keep(this.desk ? [this.desk] : [], [desk], () => true)[0];
    const slabs = outer
      .filter(b => b.x1 - b.x0 >= L * 0.6 && b.y1 - b.y0 >= L * 0.3 && b.y0 < footY - 4)
      .map(b => ({ kind: "slab" as const, x0: b.x0, x1: b.x1, z0: zOf(b.y0, T), z1: zOf(b.y1, T), h: T, rect: { x0: b.x0, y0: b.y0, x1: b.x1, y1: b.y1 }, nap: !inIntro(b) }));
    this.slabs = keep(this.slabs, slabs, (a, b) => !!a.rect && !!b.rect && Math.abs(a.rect.y0 - b.rect.y0) < 6 && Math.abs(a.rect.x0 - b.rect.x0) < 6);
    this.surfs = [this.desk, ...this.slabs];
  }

  /** how much of a box (document coords) is over text */
  textCover(r: Rect) {
    let a = 0;
    for (const t of this.text) {
      const w = Math.min(r.x1, t.x1) - Math.max(r.x0, t.x0), h = Math.min(r.y1, t.y1) - Math.max(r.y0, t.y0);
      if (w > 0 && h > 0) a += w * h;
    }
    return a / Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0));
  }
  /** how much of a box is over the margin decorations */
  avoidCover(r: Rect) {
    let a = 0;
    for (const t of this.avoid) {
      const w = Math.min(r.x1, t.x1) - Math.max(r.x0, t.x0), h = Math.min(r.y1, t.y1) - Math.max(r.y0, t.y0);
      if (w > 0 && h > 0) a += w * h;
    }
    return Math.min(1, a / Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0)));
  }
  /** the nearest point to document (x, y) where something may land (within maxR), if any */
  nearLanding(x: number, y: number, L: number, maxR: number): { s: Surf; x: number; z: number; d: number } | null {
    const here = this.landAt(x, y, L);
    if (here) return { ...here, d: 0 };
    for (let r = L * 0.12; r <= maxR; r += L * 0.12) {
      const n = Math.max(8, Math.round((2 * Math.PI * r) / (L * 0.15)));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2;
        const hit = this.landAt(x + Math.cos(a) * r, y + Math.sin(a) * r * 0.7, L);
        if (hit) return { ...hit, d: r };
      }
    }
    return null;
  }
  /** how much of a box is over any content (text or panes) */
  contentCover(r: Rect) {
    let a = 0;
    for (const t of [...this.text, ...this.blocks]) {
      const w = Math.min(r.x1, t.x1) - Math.max(r.x0, t.x0), h = Math.min(r.y1, t.y1) - Math.max(r.y0, t.y0);
      if (w > 0 && h > 0) a += w * h;
    }
    return Math.min(1, a / Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0)));
  }
  inText(x: number, y: number) {
    for (const t of this.text) if (x >= t.x0 && x <= t.x1 && y >= t.y0 && y <= t.y1) return true;
    return false;
  }
  inBlock(x: number, y: number) {
    for (const t of this.blocks) if (x >= t.x0 && x <= t.x1 && y >= t.y0 && y <= t.y1) return true;
    return false;
  }
  /** the slab whose footprint holds (x, z), if any */
  slabAt(x: number, z: number): Surf | null {
    for (const s of this.slabs) if (x >= s.x0 && x <= s.x1 && z >= s.z0 && z <= s.z1) return s;
    return null;
  }
  /** the surface a point of the desk plane is on */
  surfAt(_x: number, _z: number): Surf { return this.desk!; }
  /** the screen rectangle (document coords) a cat of length L standing at a point covers */
  catBox(p: Pt, L: number): Rect {
    // a sitting or turning cat: compact; the spot test uses this
    const w = L * 0.32 * p.k, h = L * 0.46 * p.k;
    return { x0: p.x - w, y0: p.y - h, x1: p.x + w, y1: p.y + L * 0.06 * p.k };
  }
  /** the screen rectangle the body of a cat standing at a point with heading th covers (the tip of
   *  the tail left out): long in profile, narrow end-on */
  bodyBox(p: Pt, L: number, th: number): Rect {
    const c = Math.cos(th), s = Math.sin(th), a = -0.5 * c, b = 0.37 * c, as = Math.abs(s);
    return { x0: p.x + L * (Math.min(a, b) - 0.14), x1: p.x + L * (Math.max(a, b) + 0.14), y0: p.y - L * (0.44 + 0.12 * as), y1: p.y + L * (0.06 + (s < 0 ? 0.2 : 0.08) * as) };
  }
  /** how much of a box is over the panes, not counting one of them (the slab stood on) */
  blockCover(r: Rect, except: Rect | null) {
    let a = 0;
    for (const t of this.blocks) {
      if (except && Math.abs(t.x0 - except.x0) < 2 && Math.abs(t.y0 - except.y0) < 2) continue;
      const w = Math.min(r.x1, t.x1) - Math.max(r.x0, t.x0), h = Math.min(r.y1, t.y1) - Math.max(r.y0, t.y0);
      if (w > 0 && h > 0) a += w * h;
    }
    return Math.min(1, a / Math.max(1, (r.x1 - r.x0) * (r.y1 - r.y0)));
  }
  /** a dropped cat's feet are at document (x, y): the surface point there, if it may land on it
   *  (a slab's top or the desk; never on words) */
  landAt(x: number, y: number, L: number): { s: Surf; x: number; z: number } | null {
    if (x < L * 0.3 || x > this.W - L * 0.3) return null;
    if (this.inText(x, y) || this.inText(x, y - L * 0.2)) return null;
    if (this.inBlock(x, y) || this.blockCover(this.catBox({ x, y, k: 1 }, L), null) > 0) return null;
    return { s: this.desk!, x, z: this.deskZ(y) };
  }
}
