import { useEffect, useRef } from "react";

/** A quiet field of dots behind the page. A slow flow drifts through it and the
 *  pointer leaves a faint warm wake. Pauses when hidden; static with reduced motion. */
export default function Ambient() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current!;
    const ctx = c.getContext("2d")!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)").matches;
    const dark = matchMedia("(prefers-color-scheme: dark)");
    let w = 0, h = 0, dpr = 1, raf = 0, last = 0, t = Math.random() * 100;
    let mx = -1e4, my = -1e4, heat = 0;
    const GAP = 26;
    const resize = () => {
      dpr = Math.min(2, devicePixelRatio || 1);
      w = innerWidth;
      h = innerHeight;
      c.width = w * dpr;
      c.height = h * dpr;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    };
    const field = (x: number, y: number) =>
      Math.sin(x * 0.006 + t * 0.21) * Math.cos(y * 0.008 - t * 0.17) +
      0.6 * Math.sin((x + y) * 0.004 + t * 0.13) +
      0.35 * Math.sin(x * 0.017 - y * 0.011 + t * 0.4);
    const draw = () => {
      ctx.clearRect(0, 0, w, h);
      const ink = document.documentElement.dataset.theme === "dark" ? "236,231,220" : "23,22,15";
      const base = document.documentElement.dataset.theme === "dark" ? 0.07 : 0.035;
      const oy = -(scrollY * 0.15) % GAP;
      for (let y = oy; y < h + GAP; y += GAP)
        for (let x = GAP / 2; x < w; x += GAP) {
          const f = field(x, y + scrollY * 0.15);
          const v = Math.max(0, f) ** 2;
          const d = Math.hypot(x - mx, y - my);
          const near = heat * Math.max(0, 1 - d / 180) ** 2;
          const a = base * 0.35 + base * 1.6 * v + near * 0.35;
          if (a < 0.012) continue;
          const r = 0.8 + 0.9 * v + near * 1.2;
          ctx.fillStyle = near > 0.05 ? `rgba(255,107,44,${Math.min(0.5, a)})` : `rgba(${ink},${a})`;
          ctx.beginPath();
          ctx.arc(x + Math.sin(t * 0.3 + y * 0.01) * 2 * v, y, r, 0, 6.283);
          ctx.fill();
        }
    };
    const loop: FrameRequestCallback & { ambient?: boolean } = (now: number) => {
      raf = requestAnimationFrame(loop);
      if (document.hidden || now - last < 40) return;
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      t += dt;
      heat = Math.max(0, heat - dt * 0.6);
      draw();
    };
    loop.ambient = true;
    const onMove = (e: PointerEvent) => {
      mx = e.clientX;
      my = e.clientY;
      heat = Math.min(1, heat + 0.08);
    };
    resize();
    draw();
    addEventListener("resize", resize);
    if (!reduce) {
      raf = requestAnimationFrame(loop);
      addEventListener("pointermove", onMove, { passive: true });
    } else addEventListener("scroll", draw, { passive: true });
    return () => {
      cancelAnimationFrame(raf);
      removeEventListener("resize", resize);
      removeEventListener("pointermove", onMove);
      removeEventListener("scroll", draw);
    };
  }, []);
  return <canvas ref={ref} className="ambient" aria-hidden="true" />;
}
