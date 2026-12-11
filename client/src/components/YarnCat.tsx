import { useEffect, useRef } from "react";

/** Fun-mode cat: a 3D cat that roams the page, rendered as coloured ASCII. Two layers: the yarn
 *  thread behind the content, the cat itself above it (pointer-events none, lighter over text).
 *  The engine (and three.js) loads once the page is idle; see ./yarncat/engine.ts. */
export default function YarnCat({ path }: { path: string }) {
  const back = useRef<HTMLCanvasElement>(null);
  const front = useRef<HTMLCanvasElement>(null);
  const pathRef = useRef(path);
  pathRef.current = path;
  useEffect(() => {
    let stop: (() => void) | null = null;
    let dead = false;
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const go = () =>
      import("./yarncat/engine")
        .then(m => {
          if (!dead && back.current && front.current) stop = m.startYarnCat(back.current, front.current, () => pathRef.current, calm);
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
  return (
    <>
      <canvas ref={back} className="ambient yarn-thread" aria-hidden="true" />
      <canvas ref={front} className="yarn-cat-fg" aria-hidden="true" />
    </>
  );
}
