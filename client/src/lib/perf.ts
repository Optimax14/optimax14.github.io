// How much this machine can afford: 2 = full, 1 = reduced, 0 = minimal. Starts from a guess
// (few cores → reduced) and steps down when the animation work measured per frame stays too
// heavy for a few seconds. Kept for the visit, so a slow laptop isn't re-tested on every page.
const KEY = "perf-level";
let level = 2;
try {
  const s = sessionStorage.getItem(KEY);
  if (s !== null) level = +s;
  else if ((navigator.hardwareConcurrency || 8) <= 4) level = 1;
} catch {}

// one meter per animation (the cat, a terminal demo): a heavy demo frame says nothing about the cat
const meters = new Map<string, { ema: number; over: number }>();
const listeners = new Set<(l: number) => void>();

export const perfLevel = () => level;

export function onPerfLevel(fn: (l: number) => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** report the ms one animation frame of work took (script only, not the browser's painting).
 *  `everyMs` is how often that animation runs: work over 60 % of it, held for ~90 frames, steps down. */
export function reportFrame(ms: number, who = "?", everyMs = 1000 / 60) {
  let m = meters.get(who);
  if (!m) meters.set(who, (m = { ema: 0, over: 0 }));
  m.ema = m.ema ? m.ema * 0.95 + ms * 0.05 : ms;
  // budget: 60 % of the animation's interval, but never under 12 ms of script a frame, and
  // held for ~4 s, so one heavy moment (or a deliberately heavy demo) doesn't slow the whole site
  m.over = m.ema > Math.max(12, everyMs * 0.6) ? m.over + 1 : 0;
  if (m.over > 240 && level > 0) {
    level--;
    meters.clear();
    try {
      sessionStorage.setItem(KEY, String(level));
      sessionStorage.setItem("perf-why", `${who} ${ms.toFixed(1)}ms of ${everyMs.toFixed(0)}`);
    } catch {}
    for (const f of listeners) f(level);
  }
}
