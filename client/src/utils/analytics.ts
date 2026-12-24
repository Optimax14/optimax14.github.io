// Google Analytics 4 helpers. GA4 itself is loaded in client/index.html.
//
// What is recorded (all as GA4 events):
//  - page_view on every client-side route change, carrying the visit's ref tag
//  - cv_download / cv_open, email_click, profile_click (GitHub, Scholar, LinkedIn),
//    outbound_click (papers, code, datasets, docs), video_play, plate_interact
//  - scroll_depth at 25/50/75/100 % per page, and engaged_time when a page is left
//  - section_view once a section has been on screen (≥40 %) for 1.5 s, and
//    page_summary when a page is left: seconds, and on-screen seconds per section ("dwell")
//  - terminal demos: demo_start, demo_touch (first click/drag/key), demo_end (seconds,
//    clicks, drags, which keys and how often, how it ended)
//  - the desk cat: cat_interact the first time a visitor does each thing (pick_up, pet,
//    yarn, treat, summon), and per-page counts in page_summary ("cat")
//
// Custom parameters (demo, keys, dwell, …) show up in GA4 reports once they are
// registered under Admin → Custom definitions; until then they are in DebugView/Explore.
//
// Application tracking: send links like https://optimax14.github.io/?ref=nvidia.
// The tag is kept for the whole visit, attached to every event as `ref`, set as
// the user property `ref`, and mapped to GA4's own campaign fields
// (utm_source=<ref>, utm_medium=application) so it appears under
// Reports → Acquisition → Traffic acquisition without any setup.

type Gtag = (...args: unknown[]) => void;
const gtag = (): Gtag | undefined =>
  typeof window === "undefined"
    ? undefined
    : (window as Window & { gtag?: Gtag }).gtag;

const REF_KEY = "visit_ref";
// short tags for links people post: optimax14.github.io/?ref=li
const ALIAS: Record<string, string> = { li: "linkedin", in: "linkedin", gh: "github", tw: "x", twitter: "x", dc: "discord", ig: "instagram" };
// these are social sites (GA4 medium "social"); any other ref is a job application
const SOCIAL = new Set(["linkedin", "github", "x", "discord", "instagram", "facebook", "reddit", "bluesky", "mastodon", "youtube"]);
let ref: string | null = null;

export function visitRef(): string | null {
  if (ref !== null || typeof window === "undefined") return ref;
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("ref") || params.get("utm_source");
  if (fromUrl) {
    ref = fromUrl.toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 40);
    ref = ALIAS[ref] ?? ref;
    try {
      sessionStorage.setItem(REF_KEY, ref);
    } catch {}
  } else {
    try {
      ref = sessionStorage.getItem(REF_KEY);
    } catch {}
  }
  return ref;
}

export function trackEvent(name: string, params: Record<string, unknown> = {}) {
  const r = visitRef();
  gtag()?.("event", name, r ? { ...params, ref: r } : params);
}

/** page_location with the ref mapped onto utm_* so GA4 attributes the session. */
function pageLocation() {
  const url = new URL(window.location.href);
  const r = visitRef();
  if (r && !url.searchParams.has("utm_source")) {
    url.searchParams.delete("ref");
    url.searchParams.set("utm_source", r);
    url.searchParams.set("utm_medium", SOCIAL.has(r) ? "social" : "application");
  }
  return url.toString();
}

let pageStart = 0;
let lastPath = "";
let depths = new Set<number>();

function flushEngagement() {
  if (!lastPath || !pageStart) return;
  const seconds = Math.round((performance.now() - pageStart) / 1000);
  if (seconds >= 2) {
    trackEvent("engaged_time", { page_path: lastPath, seconds });
    const s = summary();
    trackEvent("page_summary", { page_path: lastPath, seconds, ...s });
  }
  pageStart = 0;
}

/* ---- what is on screen, and for how long ---- */

let sectionObs: IntersectionObserver | null = null;
const onScreen = new Map<Element, number>(); // element → since (ms), while visible
const dwell = new Map<string, number>(); // section name → seconds on screen this page
const viewed = new Set<string>();
const viewTimers = new Map<Element, number>();

function sectionName(el: Element): string {
  return (
    el.getAttribute("data-section") ||
    el.getAttribute("aria-labelledby") ||
    el.id ||
    (el.classList.contains("terminal") ? "terminal" : "") ||
    el.querySelector("h1, h2")?.textContent?.trim().toLowerCase().replace(/\s+/g, "_").slice(0, 40) ||
    el.tagName.toLowerCase()
  );
}

function settle(el: Element, now = performance.now()) {
  const since = onScreen.get(el);
  if (since === undefined) return;
  const name = sectionName(el);
  dwell.set(name, (dwell.get(name) ?? 0) + (now - since) / 1000);
  onScreen.set(el, now);
}

function watchSections() {
  if (typeof IntersectionObserver === "undefined") return;
  sectionObs?.disconnect();
  onScreen.clear();
  viewTimers.forEach(t => clearTimeout(t));
  viewTimers.clear();
  sectionObs = new IntersectionObserver(
    entries => {
      const now = performance.now();
      for (const e of entries) {
        if (e.isIntersecting && e.intersectionRatio >= 0.4) {
          if (!onScreen.has(e.target) && !document.hidden) onScreen.set(e.target, now);
          if (!viewTimers.has(e.target))
            viewTimers.set(
              e.target,
              window.setTimeout(() => {
                const name = sectionName(e.target);
                if (!viewed.has(name)) {
                  viewed.add(name);
                  trackEvent("section_view", { section: name, page_path: lastPath });
                }
              }, 1500)
            );
        } else {
          settle(e.target, now);
          onScreen.delete(e.target);
          clearTimeout(viewTimers.get(e.target));
          viewTimers.delete(e.target);
        }
      }
    },
    { threshold: [0, 0.4] }
  );
  // the page renders after the route changes: look for sections a moment later
  setTimeout(() => {
    document
      .querySelectorAll("main section, main .terminal, main figure, [data-section]")
      .forEach(el => sectionObs!.observe(el));
  }, 600);
}

/* ---- counters that ride along on page_summary ---- */

const counts: Record<string, Map<string, number>> = {};
const firsts = new Set<string>();

/** count something; the first time per visit it is also sent on its own (as `event`) */
export function tally(group: string, action: string, event?: string, params: Record<string, unknown> = {}) {
  const m = (counts[group] ??= new Map());
  m.set(action, (m.get(action) ?? 0) + 1);
  const key = group + ":" + action;
  if (event && !firsts.has(key)) {
    firsts.add(key);
    trackEvent(event, { action, page_path: lastPath, ...params });
  }
}

const compact = (m: Map<string, number>, max = 100) =>
  [...m]
    .sort((a, b) => b[1] - a[1])
    .map(([k, v]) => k + ":" + Math.round(v))
    .join(" ")
    .slice(0, max);

function summary(): Record<string, string> {
  const now = performance.now();
  onScreen.forEach((_, el) => settle(el, now));
  const out: Record<string, string> = {};
  const d = new Map([...dwell].filter(([, v]) => v >= 1));
  if (d.size) out.dwell = compact(d);
  for (const [g, m] of Object.entries(counts)) if (m.size) out[g] = compact(m);
  dwell.clear();
  for (const m of Object.values(counts)) m.clear();
  return out;
}

/* ---- terminal demos ---- */

type DemoRun = { demo: string; t0: number; clicks: number; drags: number; wheels: number; keys: Map<string, number>; touched: boolean };
let demoRun: DemoRun | null = null;

export function demoStart(demo: string, via: string) {
  demoEnd("next");
  demoRun = { demo, t0: performance.now(), clicks: 0, drags: 0, wheels: 0, keys: new Map(), touched: false };
  trackEvent("demo_start", { demo, via, page_path: lastPath });
}

export function demoInput(kind: "click" | "drag" | "wheel" | "key", key?: string) {
  const r = demoRun;
  if (!r) return;
  if (kind === "click") r.clicks++;
  else if (kind === "drag") r.drags++;
  else if (kind === "wheel") r.wheels++;
  else if (key) {
    const k = key === " " ? "space" : key.replace(/^Arrow/, "").toLowerCase();
    r.keys.set(k, (r.keys.get(k) ?? 0) + 1);
  }
  if (!r.touched) {
    r.touched = true;
    trackEvent("demo_touch", { demo: r.demo, input: kind, key: key === " " ? "space" : key, page_path: lastPath });
  }
}

export function demoEnd(how: string) {
  const r = demoRun;
  if (!r) return;
  demoRun = null;
  trackEvent("demo_end", {
    demo: r.demo,
    ended_by: how,
    seconds: Math.round((performance.now() - r.t0) / 1000),
    touched: r.touched ? 1 : 0,
    clicks: r.clicks,
    drags: r.drags,
    wheels: r.wheels,
    keys: compact(r.keys),
    page_path: lastPath,
  });
}

export function trackPageView(path: string, title: string) {
  flushEngagement();
  lastPath = path;
  pageStart = performance.now();
  depths = new Set();
  viewed.clear();
  watchSections();
  const r = visitRef();
  if (r) gtag()?.("set", "user_properties", { ref: r });
  const loc = pageLocation();
  // later events (scrolls, clicks, demos) belong to this page, not the landing page
  gtag()?.("set", { page_location: loc, page_title: title });
  trackEvent("page_view", {
    page_path: path,
    page_title: title,
    page_location: loc,
  });
}

const PROFILES: [RegExp, string][] = [
  [/github\.com\/Optimax14\/?$/i, "github"],
  [/scholar\.google\./i, "google_scholar"],
  [/linkedin\.com/i, "linkedin"],
];

function onClick(e: MouseEvent) {
  const el = (e.target as Element | null)?.closest?.("a, button");
  if (!el) return;
  const label = (el.textContent || "").replace(/[↗↓→▶]/g, "").trim().slice(0, 80);
  const section =
    el.closest("section[aria-labelledby], section[id], header, footer")?.getAttribute("aria-labelledby") ||
    el.closest("section[id]")?.id ||
    el.closest("footer, header")?.tagName.toLowerCase() ||
    "page";
  const explicit = el.getAttribute("data-track");
  if (el.tagName === "BUTTON") {
    if (explicit) trackEvent(explicit, { label, section, page_path: lastPath });
    return;
  }
  const href = (el as HTMLAnchorElement).href;
  if (!href) return;
  if (explicit) return trackEvent(explicit, { label, section, page_path: lastPath });
  if (href.startsWith("mailto:"))
    return trackEvent("email_click", { section, page_path: lastPath });
  if (/\/cv\.pdf(#.*)?$/.test(href))
    return trackEvent("cv_download", { label, section, page_path: lastPath });
  const url = new URL(href);
  if (url.origin === window.location.origin) return;
  const profile = PROFILES.find(([re]) => re.test(href));
  if (profile)
    return trackEvent("profile_click", { profile: profile[1], section, page_path: lastPath });
  trackEvent("outbound_click", {
    label,
    link_domain: url.hostname,
    link_url: href.slice(0, 200),
    section,
    page_path: lastPath,
  });
}

function onScroll() {
  const doc = document.documentElement;
  const max = doc.scrollHeight - window.innerHeight;
  if (max <= 0) return;
  const pct = (window.scrollY / max) * 100;
  for (const mark of [25, 50, 75, 100])
    if (pct >= mark - 1 && !depths.has(mark)) {
      depths.add(mark);
      trackEvent("scroll_depth", { percent: mark, page_path: lastPath });
    }
}

let installed = false;
export function installAnalytics() {
  if (installed || typeof window === "undefined") return;
  installed = true;
  visitRef();
  document.addEventListener("click", onClick, { capture: true });
  let ticking = false;
  window.addEventListener(
    "scroll",
    () => {
      if (ticking) return;
      ticking = true;
      requestAnimationFrame(() => {
        ticking = false;
        onScroll();
      });
    },
    { passive: true }
  );
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "hidden") {
      demoEnd("left");
      flushEngagement();
      onScreen.clear();
    } else {
      if (!pageStart) pageStart = performance.now();
      // sections still on screen start counting again
      sectionObs?.takeRecords();
      const now = performance.now();
      document.querySelectorAll("main section, main .terminal, main figure, [data-section]").forEach(el => {
        const r = el.getBoundingClientRect();
        if (r.bottom > 0 && r.top < innerHeight) onScreen.set(el, now);
      });
    }
  });
}
