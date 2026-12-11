import { useEffect, useMemo, useRef, useState } from "react";
import { eliminate, type Ordering } from "@/lib/plates/elimination";
import { trackEvent } from "@/utils/analytics";

// A paragraph about elimination orderings whose own words are the controls,
// with the grid drawn straight onto the page beside it. No frame, no widget.

const K = 8;
const GAP = 26;
const PAD = 10;

export default function OrderingDemo() {
  const all = useMemo(() => {
    const ids: Ordering[] = ["natural", "random", "minimum-degree", "nested-dissection"];
    return Object.fromEntries(ids.map(o => [o, eliminate(K, o)])) as Record<
      Ordering,
      ReturnType<typeof eliminate>
    >;
  }, []);
  const [ordering, setOrdering] = useState<Ordering>("minimum-degree");
  const e = all[ordering];
  const [step, setStep] = useState(e.n);
  const [playing, setPlaying] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const seen = useRef(false);

  // Play once, the first time the paragraph is read.
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !seen.current) {
          seen.current = true;
          setStep(0);
          setPlaying(true);
        }
      },
      { threshold: 0.6 }
    );
    if (root.current) io.observe(root.current);
    return () => io.disconnect();
  }, []);

  useEffect(() => {
    if (!playing) return;
    if (step >= e.n) return setPlaying(false);
    const t = setTimeout(() => setStep(s => s + 1), 55);
    return () => clearTimeout(t);
  }, [playing, step, e.n]);

  const show = (o: Ordering) => {
    setOrdering(o);
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
      setStep(all[o].n);
    } else {
      setStep(0);
      setPlaying(true);
    }
    trackEvent("plate_interact", { plate: "ordering", action: o });
  };

  const Word = ({ o, children }: { o: Ordering; children: React.ReactNode }) => (
    <span
      role="button"
      tabIndex={0}
      className={"inline-control" + (o === ordering ? " on" : "")}
      aria-pressed={o === ordering}
      onClick={() => show(o)}
      onKeyDown={ev => {
        if (ev.key === "Enter" || ev.key === " ") {
          ev.preventDefault();
          show(o);
        }
      }}
    >
      {children}
    </span>
  );
  const count = (o: Ordering) => all[o].totalFill;
  const xy = (v: number) => [PAD + (v % K) * GAP, PAD + Math.floor(v / K) * GAP];
  const size = PAD * 2 + (K - 1) * GAP;
  const current = step < e.n ? e.order[step] : -1;
  const fillNow = e.fill.filter(f => f.step < step).length;

  return (
    <div className="ordering" ref={root}>
      <aside className="side figure-side">
      <svg
        className="ordering-drawing"
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label={`An ${K} by ${K} grid being eliminated; ${fillNow} new connections so far`}
      >
        {e.edges.map(([a, b]) => {
          const [x1, y1] = xy(a),
            [x2, y2] = xy(b);
          return (
            <line
              key={a + "-" + b}
              x1={x1}
              y1={y1}
              x2={x2}
              y2={y2}
              className={step < e.n && (e.pos[a] < step || e.pos[b] < step) ? "g-edge gone" : "g-edge"}
            />
          );
        })}
        {e.fill
          .filter(f => f.step < step)
          .map(f => {
            const [x1, y1] = xy(f.a),
              [x2, y2] = xy(f.b);
            const mx = (x1 + x2) / 2 + (y2 - y1) * 0.2,
              my = (y1 + y2) / 2 - (x2 - x1) * 0.2;
            return (
              <path
                key={f.a + "~" + f.b}
                d={`M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}`}
                className={step < e.n && (e.pos[f.a] < step || e.pos[f.b] < step) ? "g-fill gone" : "g-fill"}
              />
            );
          })}
        {Array.from({ length: e.n }, (_, v) => {
          const [x, y] = xy(v);
          return (
            <circle
              key={v}
              cx={x}
              cy={y}
              r={v === current ? 4.5 : 3}
              className={v === current ? "g-node next" : step < e.n && e.pos[v] < step ? "g-node done" : "g-node"}
            />
          );
        })}
      </svg>
        <p>
          {step < e.n
            ? `${fillNow} new connections so far…`
            : `Done: ${fillNow} new connections.`}{" "}
          Click the dotted words in the paragraph to try a different order.
        </p>
      </aside>
      <p>
        Most of my day-to-day work is about sparse matrices, where the order you
        do things in matters enormously. Take the little grid in the margin and
        eliminate its points one at a time, the way Gaussian elimination does:
        each time a point goes, its remaining neighbours have to be connected,
        and those new connections (in red) are extra work and memory. Go{" "}
        <Word o="natural">row by row</Word> and you add {count("natural")} of
        them; go <Word o="random">at random</Word> and it's {count("random")}.
        Always take{" "}
        <Word o="minimum-degree">the point with the fewest neighbours</Word> and
        it drops to {count("minimum-degree")}, and{" "}
        <Word o="nested-dissection">cutting the grid in half and recursing</Word>{" "}
        gives {count("nested-dissection")}. On real problems with millions of
        unknowns the gap gets enormous, and finding orders
        like these exactly, quickly and on GPUs is a big part of what I do.
      </p>
    </div>
  );
}
