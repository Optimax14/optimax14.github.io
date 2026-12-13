import { lazy, Suspense, useEffect, useState } from "react";
import { useLocation } from "wouter";
import { useMode } from "@/lib/mode";
import { registerTerminal } from "./bus";

const Terminal = lazy(() => import("./Terminal"));

/** On pages other than home, terminal mode keeps a terminal one keystroke away. */
export default function TerminalDock() {
  const { mode, setMode, ready } = useMode();
  const [location] = useLocation();
  const [open, setOpen] = useState(false);
  const enabled = ready && mode === "terminal" && location !== "/";

  useEffect(() => {
    if (!enabled) return setOpen(false);
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (e.key === "`" && !/INPUT|TEXTAREA/.test(t.tagName)) (e.preventDefault(), setOpen(o => !o));
      else if (e.key === "Escape") setOpen(false);
    };
    addEventListener("keydown", onKey);
    return () => removeEventListener("keydown", onKey);
  }, [enabled]);

  // before the drawer has mounted its terminal, a run request just opens it
  useEffect(() => (enabled && !open ? registerTerminal(() => setOpen(true), "dock") : undefined), [enabled, open]);
  useEffect(() => setOpen(false), [location]);

  // on touch screens the button steps aside while reading down the page, and comes back on scroll up
  const [away, setAway] = useState(false);
  useEffect(() => {
    if (!enabled || !matchMedia("(pointer: coarse)").matches) return;
    let lastY = scrollY;
    const onScroll = () => {
      const y = scrollY, bottom = y + innerHeight >= document.documentElement.scrollHeight - 80;
      if (Math.abs(y - lastY) < 12) return;
      setAway(y > lastY && !bottom);
      lastY = y;
    };
    addEventListener("scroll", onScroll, { passive: true });
    return () => removeEventListener("scroll", onScroll);
  }, [enabled]);

  if (!enabled) return null;
  return (
    <>
      <button className={"dock-button" + (open ? " on" : "") + (away ? " away" : "")} onClick={() => setOpen(o => !o)} aria-expanded={open} aria-label="Open terminal">
        <span aria-hidden="true">›_</span> terminal <kbd>`</kbd>
      </button>
      {open && (
        <div className="dock-drawer" role="dialog" aria-label="Terminal">
          <Suspense fallback={null}>
            <Terminal kind="dock" autoplay={false} className="docked" onPlain={() => setMode("plain")} />
          </Suspense>
          <button className="dock-close" onClick={() => setOpen(false)} aria-label="Close terminal">
            esc
          </button>
        </div>
      )}
    </>
  );
}
