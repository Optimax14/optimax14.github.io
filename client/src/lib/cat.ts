/** Is the desk cat around? On by default for desktop visitors in fun mode.
 *  ?cat=off turns it off for this browser (remembered in localStorage "cat-dev" = "off"),
 *  ?cat=on (or the old ?cat=desk / ?cat=diorama) turns it back on (remembered as "on").
 *  Never on narrow or touch-first screens. Visitors who prefer reduced motion don't get it
 *  unless they asked for it with ?cat=on. */
export function catAllowed(): boolean {
  try {
    const q = new URLSearchParams(location.search).get("cat");
    if (q !== null) localStorage.setItem("cat-dev", q === "off" || q === "0" || q === "no" ? "off" : "on");
    if (window.innerWidth < 768 || window.matchMedia("(pointer: coarse)").matches) return false;
    const pref = localStorage.getItem("cat-dev");
    if (pref === "off") return false;
    if (pref === null && window.matchMedia("(prefers-reduced-motion: reduce)").matches) return false;
    return true;
  } catch {
    return false;
  }
}
