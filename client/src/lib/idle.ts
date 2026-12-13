// Seconds since the visitor last did anything (moved, clicked, typed, scrolled).
// Animations read it to slow down, then stop, when nobody is watching closely.
let last = typeof performance !== "undefined" ? performance.now() : 0;
const wakers = new Set<() => void>();

if (typeof window !== "undefined") {
  const p = () => poke();
  for (const ev of ["pointermove", "pointerdown", "keydown", "wheel", "scroll", "touchstart", "focus"])
    window.addEventListener(ev, p, { passive: true, capture: true });
  document.addEventListener("visibilitychange", () => !document.hidden && poke());
}

/** count as activity (a demo starting on its own, say) */
export function poke() {
  last = performance.now();
  if (wakers.size) for (const w of [...wakers]) w();
}

export const idleSeconds = () => (performance.now() - last) / 1000;

/** call `fn` once, at the next sign of activity */
export function onWake(fn: () => void) {
  const w = () => (wakers.delete(w), fn());
  wakers.add(w);
  return () => wakers.delete(w);
}
