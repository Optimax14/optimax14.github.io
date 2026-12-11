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
    const w = window as Window & { requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number; cancelIdleCallback?: (id: number) => void };
    const id = w.requestIdleCallback ? w.requestIdleCallback(go, { timeout: 2500 }) : window.setTimeout(go, 1200);
    return () => {
      dead = true;
      if (w.cancelIdleCallback) w.cancelIdleCallback(id);
      else clearTimeout(id);
      stop?.();
    };
  }, []);
  return createPortal(<div ref={layer} className="yarn-layer yarn-desk" aria-hidden="true" />, document.body);
}
