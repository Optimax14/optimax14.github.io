import AsciiPhoto from "@/components/AsciiPhoto";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import DemoPane from "./DemoPane";
import { COMMANDS, run, type Line, type Seg } from "./commands";
import type { Demo } from "./demos/types";
import { demoEnd, demoInput, demoStart, trackEvent } from "@/utils/analytics";
import { useLocation } from "wouter";
import { registerTerminal } from "./bus";

type Entry =
  | { id: number; kind: "echo"; text: string }
  | { id: number; kind: "line"; line: Line }
  | { id: number; kind: "figure"; figure: { src: string; mask?: string; alt: string; ratio?: number }; lines: Line[] }
  | { id: number; kind: "demo"; demo: Demo; name: string };

let uid = 0;
const SUGGEST = [...COMMANDS, "open emendo", "open gpu-ordering", "open pathpack", "open sheaves", "open min-degree", "open armor", "open rpx"];

function Segs({ line, onCmd }: { line: Line; onCmd: (c: string) => void }) {
  return (
    <>
      {line.map((s: Seg, i) => {
        if (typeof s === "string") return <span key={i}>{s}</span>;
        if (s.cmd)
          return (
            <button key={i} className="t-cmd" onClick={() => onCmd(s.cmd!)}>
              {s.t}
            </button>
          );
        if (s.href)
          return (
            <a key={i} className="t-link" href={s.href} target={s.href.startsWith("mailto:") ? undefined : "_blank"} rel="noreferrer">
              {s.t}
            </a>
          );
        return (
          <span key={i} className={"t-" + (s.c ?? "w")}>
            {s.t}
          </span>
        );
      })}
    </>
  );
}

const INTROS = ["cloth", "nd knot", "fleet", "armor"];

export default function Terminal({
  onPlain,
  autoplay = true,
  kind = "primary",
  className = "",
  bare = false,
}: {
  onPlain: () => void;
  autoplay?: boolean;
  kind?: "primary" | "dock";
  className?: string;
  /** no window chrome: for the home page stage */
  bare?: boolean;
}) {
  const [, navigate] = useLocation();
  const root = useRef<HTMLDivElement>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [value, setValue] = useState("");
  const [typing, setTyping] = useState(false);
  const history = useRef<string[]>([]);
  const hIdx = useRef(0);
  const screen = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const touched = useRef(false);
  const activeDemo = useRef<Demo | null>(null);
  const [activeId, setActiveId] = useState(-1);

  const push = useCallback((...e: Entry[]) => setEntries(prev => [...prev, ...e]), []);

  // a demo asked for but not built yet (see exec); a newer command cancels it
  const pendingDemo = useRef(-1);

  const stopDemo = useCallback((how = "command") => {
    pendingDemo.current = -1;
    const d = activeDemo.current;
    if (!d) return;
    demoEnd(how);
    d.dispose?.();
    activeDemo.current = null;
    setActiveId(-1);
    const s = d.summary?.();
    if (s) push({ id: uid++, kind: "line", line: [{ t: "└ " + s, c: "d" }] });
  }, [push]);

  const execRef = useRef<((raw: string, typed?: boolean, via?: string) => void) | null>(null);
  const exec = useCallback(
    (raw: string, typed = true, via = typed ? "typed" : "auto") => {
      const text = raw.trim();
      // "q" on its own just closes the running demo
      if (activeDemo.current && /^(q|quit)$/i.test(text)) return stopDemo("q");
      stopDemo();
      push({ id: uid++, kind: "echo", text });
      if (!text) return;
      history.current.push(text);
      hIdx.current = history.current.length;
      if (typed) trackEvent("terminal_command", { command: text.split(/\s+/).slice(0, 2).join(" "), via });
      const r = run(text);
      if (r.action === "clear") return setEntries([]);
      if (r.action === "plain") return onPlain();
      if (r.action === "nav" && r.href) {
        if (r.lines) push(...r.lines.map(line => ({ id: uid++, kind: "line" as const, line })));
      if (r.async) {
        const wait = uid++;
        push({ id: wait, kind: "line", line: [{ t: "thinking…", c: "d" }] });
        r.async().then(({ lines, next }) => {
          setEntries(prev => {
            const i = prev.findIndex(e => e.id === wait);
            const add = lines.map(line => ({ id: uid++, kind: "line" as const, line }));
            return i < 0 ? [...prev, ...add] : [...prev.slice(0, i), ...add, ...prev.slice(i + 1)];
          });
          if (next) setTimeout(() => execRef.current?.(next, false), 450);
        });
      }
        setTimeout(() => navigate(r.href!), 250);
        return;
      }
      if (r.action === "history")
        return push(...history.current.map((h, i) => ({ id: uid++, kind: "line" as const, line: [{ t: String(i + 1).padStart(4) + "  ", c: "d" }, h] as Line })));
      if (r.figure) push({ id: uid++, kind: "figure", figure: r.figure, lines: r.lines ?? [] });
      else if (r.lines) push(...r.lines.map(line => ({ id: uid++, kind: "line" as const, line })));
      if (r.async) {
        const wait = uid++;
        push({ id: wait, kind: "line", line: [{ t: "thinking…", c: "d" }] });
        r.async().then(({ lines, next }) => {
          setEntries(prev => {
            const i = prev.findIndex(e => e.id === wait);
            const add = lines.map(line => ({ id: uid++, kind: "line" as const, line }));
            return i < 0 ? [...prev, ...add] : [...prev.slice(0, i), ...add, ...prev.slice(i + 1)];
          });
          if (next) setTimeout(() => execRef.current?.(next, false), 450);
        });
      }
      if (r.demo) {
        // Building a demo (meshes, factorizations, its first frame) is real work. Let the echo
        // paint first, then build it in a task of its own, so the two never add up to a long task.
        const make = r.demo;
        const id = uid++;
        pendingDemo.current = id;
        const build = () => {
          if (pendingDemo.current !== id) return;
          pendingDemo.current = -1;
          const demo = make();
          activeDemo.current = demo;
          demoStart(text.split(/\s+/).slice(0, 2).join(" "), via);
          setActiveId(id);
          push({ id, kind: "demo", demo, name: text });
        };
        requestAnimationFrame(() => setTimeout(build, 0));
        setTimeout(build, 120); // in case frames are throttled (background tab)
      }
    },
    [onPlain, push, stopDemo]
  );
  execRef.current = exec;

  // keep the newest output in view
  useEffect(() => {
    const s = screen.current;
    if (s) s.scrollTop = s.scrollHeight;
  }, [entries, value]);


  // intro: type a couple of commands, as if someone just sat down
  const started = useRef(false);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (!autoplay) {
      push({ id: uid++, kind: "line", line: [{ t: "type ", c: "d" }, { t: "help", cmd: "help" }, { t: " or click anything underlined.", c: "d" }] });
      return;
    }
    let cancelled = false;
    const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
    const typeOut = async (cmd: string) => {
      setTyping(true);
      for (let i = 1; i <= cmd.length; i++) {
        if (cancelled || touched.current) return false;
        setValue(cmd.slice(0, i));
        await sleep(110 + Math.random() * 70);
      }
      await sleep(650);
      if (cancelled || touched.current) return false;
      setValue("");
      setTyping(false);
      exec(cmd, false);
      return true;
    };
    (async () => {
      push({ id: uid++, kind: "line", line: [{ t: "Last login: " + new Date().toDateString() + " on ttys001", c: "d" }] });
      push({ id: uid++, kind: "line", line: [{ t: "# a live terminal. type a command, ask a question in plain English, or click anything underlined.", c: "d" }] });
      await sleep(1600);
      if (!(await typeOut("whoami"))) return setTyping(false);
      // let the portrait land before moving on
      await sleep(4500);
      if (!(await typeOut(INTROS[Math.floor(Math.random() * INTROS.length)]))) return setTyping(false);
    })();
    return () => {
      if (import.meta.env.PROD) cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const suggestion = value && !typing ? SUGGEST.find(c => c.startsWith(value) && c !== value) : undefined;

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    touched.current = true;
    if (typing) setTyping(false);
    // Letters always type here, so a running demo never swallows a question. With the box
    // empty, the keys that can't start a sentence still reach the demo (space, ←/→, [ ], Enter);
    // a demo's letter keys work once the demo itself is clicked (see paneKey).
    const demo = activeDemo.current;
    if (demo) {
      if (e.key === "Escape") return e.preventDefault(), stopDemo("esc");
      const plain = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (plain && !value && DEMO_KEYS.has(e.key) && demo.onKey?.(e.key)) return e.preventDefault(), demoInput("key", e.key);
    }
    if (e.key === "Enter") {
      exec(value);
      setValue("");
    } else if (e.key === "Tab" || (e.key === "ArrowRight" && suggestion && input.current?.selectionStart === value.length)) {
      e.preventDefault();
      if (suggestion) setValue(suggestion);
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      hIdx.current = Math.max(0, hIdx.current - 1);
      setValue(history.current[hIdx.current] ?? "");
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      hIdx.current = Math.min(history.current.length, hIdx.current + 1);
      setValue(history.current[hIdx.current] ?? "");
    } else if (e.ctrlKey && e.key === "c") {
      e.preventDefault();
      push({ id: uid++, kind: "echo", text: value + "^C" });
      setValue("");
      stopDemo("ctrl-c");
    } else if (e.ctrlKey && e.key === "l") {
      e.preventDefault();
      stopDemo();
      setEntries([]);
    }
  };

  // other parts of the page can run commands here
  useEffect(
    () =>
      registerTerminal(c => {
        if (kind === "primary") {
          const r = root.current?.getBoundingClientRect();
          if (r && (r.top < 0 || r.bottom > innerHeight)) root.current!.scrollIntoView({ behavior: "smooth", block: "center" });
        }
        clickCmdRef.current(c, "link");
      }, kind),
    [kind]
  );
  const clickCmdRef = useRef<(c: string, via?: string) => void>(() => {});
  // leaving the page ends whatever demo was running
  useEffect(() => () => {
    pendingDemo.current = -1;
    if (activeDemo.current) demoEnd("left"), activeDemo.current.dispose?.(), (activeDemo.current = null);
  }, []);

  // keys pressed while the demo itself has focus (after clicking it)
  const paneKey = (e: React.KeyboardEvent<HTMLDivElement>) => {
    const demo = activeDemo.current;
    if (!demo || e.ctrlKey || e.metaKey || e.altKey) return;
    touched.current = true;
    if (e.key === "Escape" || e.key === "q") {
      e.preventDefault();
      stopDemo(e.key === "q" ? "q" : "esc");
      return input.current?.focus({ preventScroll: true });
    }
    if (e.key === "Tab") return;
    if (demo.onKey?.(e.key)) return e.preventDefault(), demoInput("key", e.key);
    // anything the demo doesn't use goes to the prompt, so typing just works
    if (e.key.length === 1 || e.key === "Backspace") {
      e.preventDefault();
      setTyping(false);
      setValue(v => (e.key === "Backspace" ? v.slice(0, -1) : v + e.key));
      input.current?.focus({ preventScroll: true });
    } else if (e.key === "Enter") {
      e.preventDefault();
      input.current?.focus({ preventScroll: true });
    }
  };

  const clickCmd = (c: string, via = "click") => {
    touched.current = true;
    setTyping(false);
    setValue("");
    exec(c, true, via);
    input.current?.focus({ preventScroll: true });
  };

  clickCmdRef.current = clickCmd;

  const prompt: ReactNode = (
    <span className="t-prompt">
      <span className="t-user">itay</span>
      <span className="t-d">@</span>
      <span className="t-user">gatas</span>
      <span className="t-d"> ~ </span>
      <span className="t-c">❯</span>
    </span>
  );

  return (
    <div ref={root} className={"terminal " + (bare ? "bare " : "") + className} onClick={e => {
      if ((e.target as HTMLElement).closest("a,button,canvas")) return;
      if (!getSelection()?.toString()) input.current?.focus({ preventScroll: true });
    }}>
      {!bare && <div className="t-bar">
        <span className="t-title">itay@gatas — ~ — zsh</span>
        <span className="t-hint">
          <button className="t-cmd" onClick={() => clickCmd("help")}>help</button>
        </span>
      </div>}
      <div className="t-screen" ref={screen}>
        {entries.map(e =>
          e.kind === "echo" ? (
            <div key={e.id} className="t-line t-echo">
              {prompt} {e.text}
            </div>
          ) : e.kind === "line" ? (
            <div key={e.id} className="t-line">
              <Segs line={e.line} onCmd={clickCmd} />
            </div>
          ) : e.kind === "figure" ? (
            <div key={e.id} className="t-figure">
              <AsciiPhoto src={e.figure.src} mask={e.figure.mask} alt={e.figure.alt} ratio={e.figure.ratio ?? 1} loop={false} fine />
              <div className="t-figure-text">
                {e.lines.map((line, i) => (
                  <div key={i} className="t-line">
                    <Segs line={line} onCmd={clickCmd} />
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <DemoPane key={e.id} demo={e.demo} active={e.id === activeId} onKey={paneKey} />
          )
        )}
        <label className="t-line t-input">
          {prompt}{" "}
          <span className="t-field">
            <input
              ref={input}
              value={value}
              onChange={e => {
                touched.current = true;
                setTyping(false);
                setValue(e.target.value);
              }}
              onKeyDown={onKeyDown}
              aria-label="Terminal input. Type help for commands."
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
            />
            <span className="t-ghost" aria-hidden="true">
              <span className="t-ghost-typed">{value}</span>
              {suggestion?.slice(value.length)}
            </span>
          </span>
        </label>
      </div>
      {!bare && <div className="t-dock">
        {(kind === "dock" ? DEMOS.concat(DOCK) : DOCK).map(([label, c]) => (
          <button key={c} onClick={() => clickCmd(c)}>
            {label}
          </button>
        ))}
        <span className="t-dock-sep" />
        <button className="t-dock-plain" onClick={onPlain}>
          plain site ↗
        </button>
      </div>}
    </div>
  );
}

/** keys that can't begin a message, so they may drive a demo straight from the prompt */
const DEMO_KEYS = new Set([" ", "ArrowLeft", "ArrowRight", "[", "]", "Enter"]);

const DEMOS: [string, string][] = [
  ["armor", "armor"],
  ["fleet", "fleet"],
  ["explore", "explore"],
  ["nd knot", "nd knot"],
  ["update", "update"],
];
const DOCK: [string, string][] = [
  ["help", "help"],
  ["whoami", "whoami"],
  ["ls", "ls"],
  ["papers", "papers"],
  ["cv", "cv"],
  ["cd research", "cd research"],
];
