import { useEffect, useRef } from "react";
import { Pane, flipLightness } from "./pane";
import type { Demo } from "./demos/types";

/** Hosts one demo: a canvas grid plus a status bar. Only the active pane animates;
 *  stopped panes keep their last frame. */
export default function DemoPane({ demo, active }: { demo: Demo; active: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const pane = useRef<Pane | null>(null);
  const visible = useRef(true);

  useEffect(() => {
    const c = canvas.current!;
    const p = (pane.current = new Pane(c, demo.rows, demo.fontSize ?? 13));
    demo.frame(p, 0);
    const ro = new ResizeObserver(() => {
      const cols = p.cols;
      p.resize();
      if (p.cols !== cols) demo.frame(p, 0);
    });
    ro.observe(c.parentElement!);
    const io = new IntersectionObserver(([e]) => (visible.current = e.isIntersecting));
    io.observe(c);
    return () => (ro.disconnect(), io.disconnect());
  }, [demo]);

  useEffect(() => {
    if (!active) return;
    let raf = 0,
      last = performance.now();
    const loop = (t: number) => {
      const dt = Math.max(0, Math.min(0.05, (t - last) / 1000));
      last = t;
      if (visible.current && pane.current && !document.hidden) {
        demo.frame(pane.current, dt);
        if (status.current) status.current.textContent = demo.status();
        if (side.current && demo.side) {
          // side colors are written for the dark theme; on paper, flip them like the canvas does
          const d = document.documentElement.dataset;
          const light = d.theme === "light" && d.mode === "terminal";
          const html = demo
            .side()
            .map(([t, c]) => `<div${c ? ` style="color:${light ? flipLightness(c) : c}"` : ""}>${t.replace(/&/g, "&amp;").replace(/</g, "&lt;") || "&nbsp;"}</div>`)
            .join("");
          if (side.current.innerHTML !== html) side.current.innerHTML = html;
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [demo, active]);

  useEffect(() => {
    const c = canvas.current!;
    let down = false,
      lx = 0,
      ly = 0;
    const cell = (e: PointerEvent) => {
      const r = c.getBoundingClientRect(),
        p = pane.current!;
      return [(e.clientX - r.left) / p.cw, (e.clientY - r.top) / p.ch];
    };
    const onDown = (e: PointerEvent) => {
      if (!active) return;
      down = true;
      lx = e.clientX;
      ly = e.clientY;
      c.setPointerCapture(e.pointerId);
      const [x, y] = cell(e);
      demo.onDown?.(x, y, pane.current!, e.button);
      e.preventDefault();
    };
    const onMove = (e: PointerEvent) => {
      if (!down || !active) return;
      const [x, y] = cell(e);
      demo.onDrag?.(e.clientX - lx, e.clientY - ly, x, y, pane.current!);
      lx = e.clientX;
      ly = e.clientY;
    };
    const onUp = () => {
      if (down) demo.onUp?.();
      down = false;
    };
    const onWheel = (e: WheelEvent) => {
      if (!active || !demo.onWheel || !e.ctrlKey) return;
      e.preventDefault();
      demo.onWheel(e.deltaY);
    };
    c.addEventListener("pointerdown", onDown);
    c.addEventListener("pointermove", onMove);
    c.addEventListener("pointerup", onUp);
    c.addEventListener("pointercancel", onUp);
    c.addEventListener("wheel", onWheel, { passive: false });
    c.addEventListener("contextmenu", e => active && e.preventDefault());
    return () => {
      c.removeEventListener("pointerdown", onDown);
      c.removeEventListener("pointermove", onMove);
      c.removeEventListener("pointerup", onUp);
      c.removeEventListener("pointercancel", onUp);
      c.removeEventListener("wheel", onWheel);
    };
  }, [demo, active]);

  return (
    <div className={"demo" + (active ? " live" : "")}>
      <div className="demo-canvas">
        <canvas ref={canvas} aria-label={demo.status()} role="img" />
        {demo.side && <div className="demo-side" ref={side} aria-hidden="true" />}
      </div>
      <div className="demo-status">
        <span ref={status}>{demo.status()}</span>
        {active && <span className="demo-keys">{demo.keys}</span>}
      </div>
    </div>
  );
}
