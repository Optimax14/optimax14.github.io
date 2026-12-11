import { useEffect, useMemo, useRef, useState } from "react";
import { eliminate, type Ordering } from "@/lib/plates/elimination";
import { trackEvent } from "@/utils/analytics";

// Hero figure: Gaussian elimination on a 10×10 grid graph, computed live.
// Each eliminated vertex connects its remaining neighbours; those new edges
// ("fill") are the extra work. The ordering decides how much fill you get.

const K = 10;
const GAP = 30;
const PAD = 14;
const STEP_MS = 45;

const ORDERINGS: { id: Ordering; label: string }[] = [
  { id: "natural", label: "Row by row" },
  { id: "random", label: "Random" },
  { id: "nested-dissection", label: "Nested dissection" },
  { id: "minimum-degree", label: "Minimum degree" },
];

export default function EliminationFigure() {
  const all = useMemo(
    () =>
      Object.fromEntries(ORDERINGS.map(o => [o.id, eliminate(K, o.id)])) as Record<
        Ordering,
        ReturnType<typeof eliminate>
      >,
    []
  );
  const [ordering, setOrdering] = useState<Ordering>("natural");
  const e = all[ordering];
  const [step, setStep] = useState(0);
  const [playing, setPlaying] = useState(false);
  const root = useRef<HTMLElement>(null);
  const started = useRef(false);
  const chain = useRef(true);
  const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;

  useEffect(() => {
    if (reduced()) {
      setStep(e.n);
      return;
    }
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && !started.current) {
          started.current = true;
          setPlaying(true);
        }
      },
      { threshold: 0.4 }
    );
    if (root.current) io.observe(root.current);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!playing) return;
    if (step >= e.n) {
      setPlaying(false);
      return;
    }
    const t = setTimeout(() => setStep(s => s + 1), STEP_MS);
    return () => clearTimeout(t);
  }, [playing, step, e.n, ordering]);

  // The first autoplay shows row-by-row, then the same grid in minimum-degree order.
  useEffect(() => {
    if (!chain.current || playing || ordering !== "natural" || step < e.n || !started.current) return;
    chain.current = false;
    const t = setTimeout(() => {
      setOrdering("minimum-degree");
      setStep(0);
      setPlaying(true);
    }, 1400);
    return () => clearTimeout(t);
  }, [playing, ordering, step, e.n]);

  const run = (o: Ordering) => {
    chain.current = false;
    setOrdering(o);
    if (reduced()) setStep(all[o].n);
    else {
      setStep(0);
      setPlaying(true);
    }
    trackEvent("plate_interact", { plate: "elimination", action: o });
  };

  const xy = (v: number) => [PAD + (v % K) * GAP, PAD + Math.floor(v / K) * GAP];
  const size = PAD * 2 + (K - 1) * GAP;
  const done = step >= e.n;
  const current = done ? -1 : e.order[step];
  const fillNow = e.fill.reduce((c, f) => c + (f.step < step ? 1 : 0), 0);
  const gone = (v: number) => !done && e.pos[v] < step;
  const worst = Math.max(...ORDERINGS.map(o => all[o.id].totalFill));

  return (
    <figure className="hero-figure" ref={root}>
      <div className="hf-bar">
        <span className="mono">
          <span className="dot" aria-hidden="true" /> Fig. 1 · sparse elimination, live
        </span>
        <button className="mono hf-replay" onClick={() => run(ordering)}>
          {done ? "Replay" : "Restart"}
        </button>
      </div>
      <div className="hf-canvas">
        <svg
          viewBox={`0 0 ${size} ${size}`}
          role="img"
          aria-label={`A ${K} by ${K} grid graph eliminated in ${
            ORDERINGS.find(o => o.id === ordering)!.label
          } order: ${fillNow} fill edges so far`}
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
                className={gone(a) || gone(b) ? "g-edge gone" : "g-edge"}
              />
            );
          })}
          {e.fill.map(f => {
            if (f.step >= step) return null;
            const [x1, y1] = xy(f.a),
              [x2, y2] = xy(f.b);
            const mx = (x1 + x2) / 2 + (y2 - y1) * 0.18,
              my = (y1 + y2) / 2 - (x2 - x1) * 0.18;
            return (
              <path
                key={f.a + "~" + f.b}
                d={`M${x1} ${y1}Q${mx} ${my} ${x2} ${y2}`}
                className={gone(f.a) || gone(f.b) ? "g-fill gone" : "g-fill"}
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
                r={v === current ? 5.5 : 3.4}
                className={v === current ? "g-node next" : gone(v) ? "g-node done" : "g-node"}
              />
            );
          })}
        </svg>
      </div>
      <div className="hf-readout mono" aria-live="polite">
        <span>
          <em>step</em> {Math.min(step, e.n)}/{e.n}
        </span>
        <span>
          <em>fill</em> <b>{fillNow}</b>
        </span>
        <span className="hf-compare">
          {ORDERINGS.map(o => (
            <span key={o.id} className={o.id === ordering ? "cur" : ""} title={o.label}>
              <i style={{ width: (all[o.id].totalFill / worst) * 28 + "px" }} />
              {all[o.id].totalFill}
            </span>
          ))}
        </span>
      </div>
      <div className="hf-controls" role="group" aria-label="Elimination ordering">
        {ORDERINGS.map(o => (
          <button
            key={o.id}
            className={o.id === ordering ? "on" : ""}
            aria-pressed={o.id === ordering}
            onClick={() => run(o.id)}
          >
            {o.label}
          </button>
        ))}
      </div>
      <figcaption>
        Eliminating a {K}×{K} grid, one point at a time. Each time a point goes, its
        remaining neighbours must be joined; those <span className="fill-word">new edges</span>{" "}
        are extra memory and work. Same matrix, same answer, very different cost. Pick an order.
      </figcaption>
    </figure>
  );
}
