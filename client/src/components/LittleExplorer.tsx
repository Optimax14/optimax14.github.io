import { useEffect, useRef } from "react";
import { ExplorePlate } from "@/lib/plates/explore";
import { trackEvent } from "@/utils/analytics";

const css = (name: string) =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim();

// A small frontier-exploring robot drawn straight onto the page, next to the
// paragraph about exploration. Runs only while on screen.
export default function LittleExplorer() {
  const canvas = useRef<HTMLCanvasElement>(null);
  const plate = useRef<ExplorePlate | null>(null);
  useEffect(() => {
    const c = canvas.current!;
    const p = new ExplorePlate(
      c,
      () => ({
        ink: css("--ink"),
        accent: css("--red"),
        wash: css("--wash"),
        ray: css("--ray"),
        dot: css("--faint"),
        path: css("--link"),
      }),
      () => {},
      matchMedia("(prefers-reduced-motion: reduce)").matches
    );
    plate.current = p;
    p.resize();
    const ro = new ResizeObserver(() => p.resize());
    ro.observe(c);
    const io = new IntersectionObserver(([e]) =>
      e.isIntersecting && !document.hidden ? p.start() : p.stop()
    );
    io.observe(c);
    return () => {
      ro.disconnect();
      io.disconnect();
      p.stop();
    };
  }, []);
  return (
    <aside className="side figure-side">
    <figure className="explorer">
      <canvas
        ref={canvas}
        role="img"
        aria-label="A small simulated robot mapping a floor plan it cannot see. Click a mapped spot to send it there."
        onClick={e => {
          const r = e.currentTarget.getBoundingClientRect();
          plate.current?.click(e.clientX - r.left, e.clientY - r.top);
          trackEvent("plate_interact", { plate: "explore", action: "goal" });
        }}
      />
      <figcaption>
        A toy version: this robot maps a floor plan it can't see, always heading
        for the edge of what it knows. Click somewhere it has already mapped to
        send it there.
      </figcaption>
    </figure>
    </aside>
  );
}
