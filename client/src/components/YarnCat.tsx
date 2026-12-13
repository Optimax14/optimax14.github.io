import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

/** Fun-mode cat (in the workshop). A 3D cat and its ball of yarn living on the page as if it were
 *  a desk seen from above, rendered as coloured ASCII. Its layers sit in the
 *  document itself, so they scroll with the content. The engine (and three.js) loads once the page
 *  is idle; see ./yarncat/engine.ts. */
export default function YarnCat({ path }: { path: string }) {
  const layer = useRef<HTMLDivElement>(null);
  const pathRef = useRef(path);
  pathRef.current = path;
  useEffect(() => {
    let stop: (() => void) | null = null;
    let dead = false;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const go = () =>
      import("./yarncat/engine")
        .then(m => {
          if (!dead && layer.current) stop = m.startYarnCat(layer.current, () => pathRef.current, calm);
        })
        .catch(() => {});
    // Not before the page has settled: its load event, a moment more, then the browser's next idle
    // stretch. The engine, three.js and the model (some 0.7 MB in all) never compete with first render.
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    let timer = 0, idleId = 0;
    const whenIdle = () => {
      if (w.requestIdleCallback) idleId = w.requestIdleCallback(go, { timeout: 4000 });
      else timer = window.setTimeout(go, 800);
    };
    const settled = () => { timer = window.setTimeout(whenIdle, 1500); };
    if (document.readyState === "complete") settled();
    else addEventListener("load", settled, { once: true });
    return () => {
      dead = true;
      removeEventListener("load", settled);
      clearTimeout(timer);
      if (idleId && w.cancelIdleCallback) w.cancelIdleCallback(idleId);
      stop?.();
    };
  }, []);
  return createPortal(<div ref={layer} className="yarn-layer yarn-desk" aria-hidden="true" />, document.body);
}
