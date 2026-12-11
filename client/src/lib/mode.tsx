import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";
import { trackEvent } from "@/utils/analytics";

export type Mode = "terminal" | "plain";
export type Theme = "light" | "dark";
const KEY = "site-mode";
const Ctx = createContext<{ mode: Mode; setMode: (m: Mode) => void; ready: boolean; theme: Theme; setTheme: (t: Theme) => void }>({
  mode: "plain",
  setMode: () => {},
  ready: false,
  theme: "light",
  setTheme: () => {},
});

const initialTheme = (): Theme => {
  if (typeof document === "undefined") return "light";
  const t = document.documentElement.dataset.theme;
  return t === "dark" ? "dark" : "light";
};

/** The prerendered HTML is the plain site. After hydration, visitors on a wide
 *  screen (or who chose it before) get the terminal. */
export function ModeProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<Mode>("plain");
  const [ready, setReady] = useState(false);
  const [theme, setThemeState] = useState<Theme>("light");
  useEffect(() => setThemeState(initialTheme()), []);
  const setTheme = useCallback((t: Theme) => {
    setThemeState(t);
    document.documentElement.dataset.theme = t;
    try {
      localStorage.setItem("site-theme", t);
    } catch {
      /* ignore */
    }
    trackEvent("theme_switch", { theme: t });
  }, []);
  useEffect(() => {
    let m: Mode = "plain";
    try {
      const saved = localStorage.getItem(KEY);
      if (innerWidth < 760) m = "plain";
      else if (saved === "terminal" || saved === "plain") m = saved;
      else m = innerWidth >= 900 && !matchMedia("(pointer: coarse)").matches ? "terminal" : "plain";
    } catch {
      /* storage blocked */
    }
    setModeState(m);
    setReady(true);
    document.documentElement.dataset.mode = m;
  }, []);
  const setMode = useCallback((m: Mode) => {
    setModeState(m);
    document.documentElement.dataset.mode = m;
    try {
      localStorage.setItem(KEY, m);
    } catch {
      /* ignore */
    }
    trackEvent("mode_switch", { mode: m });
  }, []);
  return <Ctx.Provider value={{ mode, setMode, ready, theme, setTheme }}>{children}</Ctx.Provider>;
}

export const useMode = () => useContext(Ctx);
