/** Is the desk cat around? On by default for desktop visitors in fun mode.
 *  ?cat=off turns it off for this browser (remembered in localStorage "cat-dev" = "off"),
 *  ?cat=on (or the old ?cat=desk / ?cat=diorama) turns it back on. Never on narrow or touch-first screens. */
export function catAllowed(): boolean {
  try {
    const q = new URLSearchParams(location.search).get("cat");
    if (q !== null) {
      if (q === "off" || q === "0" || q === "no") localStorage.setItem("cat-dev", "off");
      else localStorage.removeItem("cat-dev");
    }
    if (window.innerWidth < 768 || window.matchMedia("(pointer: coarse)").matches) return false;
    return localStorage.getItem("cat-dev") !== "off";
  } catch {
    return false;
  }
}
