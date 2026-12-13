import { idleSeconds, onWake } from "./idle";

// DEV ONLY. Records what the real browser does each frame (refresh gaps, the cat's state and
// where its sprite really is) and posts it to the dev server every 2 s, so glitches seen on
// the owner's screen can be examined afterwards. Never part of a production build.
type Rec = (number | string | null)[];
const buf: Rec[] = [];
let lastT = 0;
const session = Math.random().toString(36).slice(2, 8);

const t0 = performance.now();
const MAX_MS = 10 * 60 * 1000; // ten minutes of recording per tab, no more

function sample(t: number) {
  // only while someone is at the page, and only for a while: this is a probe, not a logger
  if (t - t0 > MAX_MS) return;
  if (document.hidden || idleSeconds() > 30) {
    lastT = 0;
    onWake(() => requestAnimationFrame(sample));
    return;
  }
  const gap = lastT ? t - lastT : 0;
  lastT = t;
  const yc = (window as unknown as { __yarncat?: Record<string, any> }).__yarncat;
  let cat: Rec = [];
  if (yc?.cat) {
    try {
      const c = yc.cat, pt = c.pt?.();
      const el: HTMLElement | undefined = yc.catC;
      const r = el?.getBoundingClientRect();
      cat = [
        pt ? +pt.x.toFixed(1) : null, pt ? +pt.y.toFixed(1) : null, pt ? +pt.k.toFixed(3) : null,
        c.act ?? null, c.activity ?? null, c.gait ?? null, +(c.th ?? 0).toFixed(3),
        r ? Math.round(r.x) : null, r ? Math.round(r.y + scrollY) : null, r ? Math.round(r.width) : null, r ? Math.round(r.height) : null,
        el ? el.style.opacity || "" : null,
        yc.ball ? +yc.ball.x?.toFixed?.(3) : null,
      ];
    } catch { /* shape changed: skip */ }
  }
  buf.push([+t.toFixed(1), +gap.toFixed(1), Math.round(scrollY), ...cat]);
  requestAnimationFrame(sample);
}

function flush() {
  if (!buf.length) return;
  const rows = buf.splice(0);
  const meta = {
    s: session, url: location.pathname + location.search, ua: navigator.userAgent.slice(0, 80), dpr: devicePixelRatio,
    w: innerWidth, h: innerHeight, perf: sessionStorage.getItem("perf-level"), perfWhy: sessionStorage.getItem("perf-why"), gpu: localStorage.getItem("cat-gpu"),
    cols: "t,gap,scrollY,catX,catY,k,act,activity,gait,th,spriteX,spriteY,spriteW,spriteH,opacity,ballX",
  };
  fetch("/__telemetry", { method: "POST", body: JSON.stringify({ meta, rows }), keepalive: true }).catch(() => {});
}

export function startTelemetry() {
  requestAnimationFrame(sample);
  setInterval(flush, 2000);
  addEventListener("pagehide", flush);
  try {
    new PerformanceObserver(l => l.getEntries().forEach(e => buf.push(["longtask", +e.startTime.toFixed(0), +e.duration.toFixed(0)]))).observe({ type: "longtask" });
  } catch { /* Firefox: no longtask */ }
}
