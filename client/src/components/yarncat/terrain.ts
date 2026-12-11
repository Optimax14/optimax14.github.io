/**
 * The page as terrain. Top edges of things the eye reads as solid (images, cards, tiles, framed
 * entries, headings, the footer) become platforms the cat can walk along, jump between and nap
 * on; text blocks are recorded so the cat can be drawn lighter where it passes behind words.
 * Everything is in document coordinates (x right, y down the page).
 */

export type PlatKind = "floor" | "media" | "box" | "text";
export type Plat = {
  id: number;
  x0: number;
  x1: number;
  y: number;
  kind: PlatKind;
  nap: boolean; // fine to curl up on
  el: Element | null;
};
export type Box = { x0: number; y0: number; x1: number; y1: number };

const SOLID = "img,video,picture,figure,canvas,svg,pre,.tile,.card,article,section,button,footer,li,h1,h2,h3,table";
const TEXT = "p,li,h1,h2,h3,h4,figcaption,blockquote,dd,dt,td,pre,.mono";
/** the opening of a page: headline, intro, nav. No naps, no knocking here */
const INTRO = ".site-header,.stage-head,.rs-head,.ab-head,.page > h1,.page > h1 + p,main h1";
const KNOCK = "main h2,main h3,main li a,main p a,.rs-stats li,.sticker";

export class Terrain {
  plats: Plat[] = [];
  text: Box[] = [];
  knock: Element[] = [];
  floor: Plat = { id: 0, x0: -1e5, x1: 1e5, y: 0, kind: "floor", nap: false, el: null };
  headerBottom = 0;
  private stamp = 0;
  private dirty = true;
  private ro: ResizeObserver | null = null;
  private mo: MutationObserver | null = null;
  constructor(private ignore: Element) {
    this.ro = new ResizeObserver(() => (this.dirty = true));
    this.ro.observe(document.body);
    this.mo = new MutationObserver(() => (this.dirty = true));
    const main = document.getElementById("main") ?? document.body;
    this.mo.observe(main, { childList: true, subtree: true });
  }
  invalidate() { this.dirty = true; }
  /** rebuild if the layout may have changed, or every so often while scrolling */
  update(now: number, scrollY: number, W: number, H: number, catLen: number) {
    const hdr = document.querySelector(".site-header");
    this.headerBottom = hdr ? Math.max(0, hdr.getBoundingClientRect().bottom) : 0;
    this.floor.y = scrollY + H - 2;
    this.floor.x0 = -catLen * 2;
    this.floor.x1 = W + catLen * 2;
    if (!this.dirty && now - this.stamp < 700) return false;
    this.dirty = false;
    this.stamp = now;
    this.scan(scrollY, H, W, catLen);
    return true;
  }
  private scan(sy: number, H: number, W: number, L: number) {
    const lo = sy - H * 1.2, hi = sy + H * 2.2;
    const raw: Plat[] = [];
    const intro = new Set<Element>();
    for (const e of document.querySelectorAll(INTRO)) intro.add(e);
    const inIntro = (e: Element) => {
      for (const i of intro) if (i === e || i.contains(e)) return true;
      return false;
    };
    let id = 1;
    for (const el of document.querySelectorAll(SOLID)) {
      if (el === this.ignore || el.closest(".site-header,.t-dock,.yarn-thread,.yarn-cat-fg")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < L * 0.55 || r.height < 12) continue;
      const y = r.top + sy;
      if (y < lo || y > hi) continue;
      const cs = getComputedStyle(el);
      if (cs.visibility === "hidden" || cs.display === "none" || cs.position === "fixed" || +cs.opacity < 0.2) continue;
      const tag = el.tagName.toLowerCase();
      const media = /^(img|video|picture|figure|canvas|svg)$/.test(tag) || el.classList.contains("tile");
      const heading = /^h[1-3]$/.test(tag);
      const framed =
        (cs.backgroundColor !== "rgba(0, 0, 0, 0)" && cs.backgroundColor !== "transparent") ||
        parseFloat(cs.borderTopWidth) > 0 || el.classList.contains("card");
      if (!media && !heading && !framed && tag !== "footer" && tag !== "pre") continue;
      if (tag === "li" && !framed) continue;
      const kind: Plat["kind"] = media ? "media" : heading ? "text" : "box";
      raw.push({ id: id++, x0: r.left, x1: r.right, y, kind, nap: !inIntro(el) && tag !== "button", el });
    }
    // merge edges at the same height that touch, prefer the more solid kind
    raw.sort((a, b) => a.y - b.y || a.x0 - b.x0);
    const out: Plat[] = [];
    for (const p of raw) {
      const q = out.find(o => Math.abs(o.y - p.y) < 4 && p.x0 <= o.x1 + 6 && p.x1 >= o.x0 - 6);
      if (q) {
        q.x0 = Math.min(q.x0, p.x0); q.x1 = Math.max(q.x1, p.x1);
        if (p.kind === "media") { q.kind = "media"; q.el = p.el; }
        q.nap = q.nap && p.nap;
      } else out.push({ ...p });
    }
    // clamp to the page width so nothing sticks out of the viewport
    for (const p of out) { p.x0 = Math.max(0, p.x0); p.x1 = Math.min(W, p.x1); }
    this.plats = out.filter(p => p.x1 - p.x0 >= L * 0.55);
    this.text = [];
    for (const el of document.querySelectorAll(TEXT)) {
      if (el.closest(".site-header,.t-dock")) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 8 || r.height < 8 || r.bottom + sy < lo || r.top + sy > hi) continue;
      this.text.push({ x0: r.left, y0: r.top + sy, x1: r.right, y1: r.bottom + sy });
    }
    this.knock = [];
    for (const el of document.querySelectorAll(KNOCK)) {
      if (inIntro(el)) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 10 || r.width > 520 || r.bottom + sy < lo || r.top + sy > hi) continue;
      if (getComputedStyle(el).display === "inline") continue; // transforms don't apply
      this.knock.push(el);
    }
  }
  /** the platform an object standing at (x, y) is on, if any */
  under(x: number, y: number, tol = 3): Plat | null {
    if (Math.abs(y - this.floor.y) <= tol) return this.floor;
    for (const p of this.plats) if (Math.abs(p.y - y) <= tol && x >= p.x0 && x <= p.x1) return p;
    return null;
  }
  /** first surface crossed going from y0 down to y1 at x (one-way platforms) */
  hit(x: number, y0: number, y1: number, skip: Plat | null = null): Plat | null {
    let best: Plat | null = null;
    for (const p of this.plats) if (p !== skip && x >= p.x0 && x <= p.x1 && p.y >= y0 - 0.5 && p.y <= y1 && (!best || p.y < best.y)) best = p;
    if (!best && this.floor.y >= y0 - 0.5 && this.floor.y <= y1) best = this.floor;
    return best;
  }
  textAt(x: number, y: number) {
    for (const b of this.text) if (x >= b.x0 && x <= b.x1 && y >= b.y0 && y <= b.y1) return true;
    return false;
  }
  dispose() { this.ro?.disconnect(); this.mo?.disconnect(); }
}
