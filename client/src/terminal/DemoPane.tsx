import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Pane, flipLightness } from "./pane";
import type { Demo } from "./demos/types";
import { idleSeconds, onWake, poke } from "../lib/idle";
import { perfLevel, reportFrame } from "../lib/perf";
import { Pacer } from "../lib/pace";
import { demoInput } from "@/utils/analytics";

/** Hosts one demo: a canvas grid plus a status bar. Only the active pane animates;
 *  stopped panes keep their last frame. */
export default function DemoPane({ demo, active, onKey }: { demo: Demo; active: boolean; onKey?: (e: KeyboardEvent<HTMLDivElement>) => void }) {
  const box = useRef<HTMLDivElement>(null);
  const [focused, setFocused] = useState(false);
  const canvas = useRef<HTMLCanvasElement>(null);
  const status = useRef<HTMLSpanElement>(null);
  const side = useRef<HTMLDivElement>(null);
  const pane = useRef<Pane | null>(null);
  const visible = useRef(true);
  const holding = useRef(false);
  const keysId = useId();
  // with reduced motion a demo shows a still frame until someone clicks, focuses or keys into it
  const [calm] = useState(() => typeof matchMedia !== "undefined" && matchMedia("(prefers-reduced-motion: reduce)").matches);
  const [engaged, setEngaged] = useState(false);
  const still = calm && !engaged;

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
    if (still) {
      // a short warm-up so the still frame shows the demo doing something, then stop
      const p = pane.current;
      if (p) for (let i = 0; i < 24 && !demo.done?.(); i++) demo.frame(p, 1 / 30);
      if (status.current) status.current.textContent = demo.status();
      return;
    }
    let raf = 0,
      last = performance.now(),
      unwake: (() => boolean) | null = null;
    // full rate while someone is around; after 20 s idle, 12 fps; after 60 s, stop until they move.
    // A demo that just started counts as activity.
    const IDLE_SLOW = 20, IDLE_STOP = 60;
    const pacer = new Pacer();
    poke();
    const loop = (t: number) => {
      const idle = idleSeconds();
      if (idle > IDLE_STOP) {
        unwake = onWake(() => {
          unwake = null;
          last = performance.now();
          raf = requestAnimationFrame(loop);
        });
        return;
      }
      // ASCII at 30 fps reads the same as 60 and costs half; full rate only while dragging in it
      // 30 fps reads the same as 60 for ASCII and costs half; 60 while dragging in it
      const target = idle > IDLE_SLOW ? 1000 / 12 : holding.current && perfLevel() === 2 ? 1000 / 60 : perfLevel() === 0 ? 1000 / 20 : 1000 / 30;
      if (!pacer.tick(t, target)) {
        raf = requestAnimationFrame(loop);
        return;
      }
      const dt = Math.max(0, Math.min(0.05, (t - last) / 1000));
      last = t;
      if (visible.current && pane.current && !document.hidden) {
        const w0 = performance.now();
        demo.frame(pane.current, dt);
        reportFrame(performance.now() - w0, "demo", target);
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
    return () => {
      cancelAnimationFrame(raf);
      unwake?.();
    };
  }, [demo, active, still]);

  useEffect(() => {
    const c = canvas.current!;
    let down = false,
      moved = 0,
      lx = 0,
      ly = 0;
    const cell = (e: PointerEvent) => {
      const r = c.getBoundingClientRect(),
        p = pane.current!;
      return [(e.clientX - r.left) / p.cw, (e.clientY - r.top) / p.ch];
    };
    const onDown = (e: PointerEvent) => {
      if (!active) return;
      setEngaged(true);
      down = true;
      holding.current = true;
      lx = e.clientX;
      ly = e.clientY;
      moved = 0;
      demoInput("click");
      // clicking the demo hands it the keyboard (its letter keys); esc or typing gives it back
      box.current?.focus({ preventScroll: true });
      c.setPointerCapture(e.pointerId);
      const [x, y] = cell(e);
      demo.onDown?.(x, y, pane.current!, e.button);
      e.preventDefault();
    };
    const onMove = (e: PointerEvent) => {
      if (!down || !active) return;
      const [x, y] = cell(e);
      demo.onDrag?.(e.clientX - lx, e.clientY - ly, x, y, pane.current!);
      if (moved < 6 && (moved += Math.abs(e.clientX - lx) + Math.abs(e.clientY - ly)) >= 6) demoInput("drag");
      lx = e.clientX;
      ly = e.clientY;
    };
    const onUp = () => {
      if (down) demo.onUp?.();
      down = false;
      holding.current = false;
    };
    const onWheel = (e: WheelEvent) => {
      if (!active || !demo.onWheel || !e.ctrlKey) return;
      e.preventDefault();
      demo.onWheel(e.deltaY);
      demoInput("wheel");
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
    <div
      ref={box}
      className={"demo" + (active ? " live" : "")}
      tabIndex={active ? 0 : -1}
      role={active ? "group" : undefined}
      aria-label={active ? "Live demo" : undefined}
      aria-describedby={active ? keysId : undefined}
      onKeyDown={active ? e => (setEngaged(true), onKey?.(e)) : undefined}
      onFocus={() => (setFocused(true), active && setEngaged(true))}
      onBlur={() => setFocused(false)}
    >
      <div className="demo-canvas">
        <canvas ref={canvas} aria-label={demo.status()} role="img" />
        {demo.side && <div className="demo-side" ref={side} aria-hidden="true" />}
      </div>
      <div className="demo-status">
        <span ref={status}>{demo.status()}</span>
        {active && (
          <span className="demo-keys" id={keysId}>
            {still ? "paused for reduced motion · click the demo to play · " + demo.keys.replace(/\s*·\s*q(: quit)?$/, "") : focused ? demo.keys.replace(/\s*·\s*q(: quit)?$/, "") + " · q/esc: back to typing" : "click the demo to use its keys · " + demo.keys.replace(/\s*·\s*q(: quit)?$/, "")}
          </span>
        )}
      </div>
    </div>
  );
}
