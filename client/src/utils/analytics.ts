// Google Analytics 4 helpers. GA4 itself is loaded in client/index.html.
//
// What is recorded (all as GA4 events):
//  - page_view on every client-side route change, carrying the visit's ref tag
//  - cv_download / cv_open, email_click, profile_click (GitHub, Scholar, LinkedIn),
//    outbound_click (papers, code, datasets, docs), video_play, plate_interact
//  - scroll_depth at 25/50/75/100 % per page, and engaged_time when a page is left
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
let ref: string | null = null;

export function visitRef(): string | null {
  if (ref !== null || typeof window === "undefined") return ref;
  const params = new URLSearchParams(window.location.search);
  const fromUrl = params.get("ref") || params.get("utm_source");
  if (fromUrl) {
    ref = fromUrl.toLowerCase().replace(/[^a-z0-9._-]/g, "").slice(0, 40);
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
    url.searchParams.set("utm_medium", "application");
  }
  return url.toString();
}

let pageStart = 0;
let lastPath = "";
let depths = new Set<number>();

function flushEngagement() {
  if (!lastPath || !pageStart) return;
  const seconds = Math.round((performance.now() - pageStart) / 1000);
  if (seconds >= 2)
    trackEvent("engaged_time", { page_path: lastPath, seconds });
  pageStart = 0;
}

export function trackPageView(path: string, title: string) {
  flushEngagement();
  lastPath = path;
  pageStart = performance.now();
  depths = new Set();
  const r = visitRef();
  if (r) gtag()?.("set", "user_properties", { ref: r });
  trackEvent("page_view", {
    page_path: path,
    page_title: title,
    page_location: pageLocation(),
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
    if (document.visibilityState === "hidden") flushEngagement();
    else if (!pageStart) pageStart = performance.now();
  });
}
