import { Link } from "wouter";
import { useEffect, useState, type ReactNode } from "react";
import { research } from "@/data/research";
import { Authors, ResourceLinks } from "@/components/ResearchContent";
import { Tile } from "@/components/home/Showcase";
import RunChip from "@/terminal/RunChip";

type Entry = {
  id: string;
  /** research record slug for authors/venue/links, if there is a paper */
  record?: string;
  tile: string;
  title: string;
  stats: string[];
  demo?: string;
  /** a second demo of the same work, applied */
  demo2?: string;
  body: ReactNode;
};

const GROUPS: { id: string; dir: string; title: string; blurb: string; entries: Entry[] }[] = [
  {
    id: "solvers",
    dir: "solvers",
    title: "Sparse solvers on GPUs",
    blurb:
      "Most of my time. Orderings, factorizations that change in place, and semiring linear algebra: the machinery that decides how fast everything above it runs.",
    entries: [
      {
        id: "gpu-ordering",
        tile: "gpu-ordering",
        title: "GPU sparse matrix ordering",
        stats: ["in progress", "CUDA", "C API"],
        demo: "nd knot",
        body: (
          <p>
            Nested-dissection orderings computed entirely on the GPU, so a device-resident
            factorization never has to round-trip to the CPU: parallel separators,
            minimum-fill heuristics, and the graph machinery underneath them.
          </p>
        ),
      },
      {
        id: "emendo",
        record: "cholesky-modification",
        tile: "cholesky-modification",
        title: "Dynamic sparse Cholesky (emendo)",
        stats: ["3.3× vs cuDSS refactorization", "B200", "CUDA C++ · OpenMP"],
        demo: "update",
        demo2: "cloth",
        body: (
          <p>
            Co-developed in-place sparse rank-one and rank-k factor modifications on GPUs,
            with numerical stability analysis and certification. On a sliding-window
            regression workload the manuscript reports 3.3× over refactorizing with cuDSS.
            The library isn't released yet.
          </p>
        ),
      },
      {
        id: "minimum-degree",
        record: "minimum-degree",
        tile: "minimum-degree",
        title: "Exact minimum-degree ordering",
        stats: ["O(nm) time", "O(n + m) space", "Julia"],
        demo: "spy md",
        body: (
          <p>
            Co-developed an exact minimum-degree ordering algorithm with O(nm) time and
            O(n + m) space, matching AMD's asymptotic complexity, and compared minimum
            external degree with AMD in fill and runtime.
          </p>
        ),
      },
      {
        id: "pathpack",
        record: "pathpack",
        tile: "pathpack",
        title: "Algebraic path problems (PATHPACK.jl)",
        stats: ["95× vs Fast-APSP", "3.1× vs ROME", "8 GPUs"],
        demo: "paths",
        body: (
          <p>
            Co-developed sparse LU-based shortest-path and maximum-capacity path solvers
            over semirings, in Julia/CUDA.jl for CPUs and GPUs. The submitted study reports a
            3.1× geometric-mean speedup over ROME on a B200 and 95× over Fast-APSP using
            eight GPUs.
          </p>
        ),
      },
    ],
  },
  {
    id: "control",
    dir: "control",
    title: "Multi-agent control",
    blurb: "Where the solvers get used: fleets that coordinate without a central computer.",
    entries: [
      {
        id: "cellular-sheaves",
        record: "cellular-sheaves",
        tile: "cellular-sheaves",
        title: "Coordination on cellular sheaves",
        stats: ["distributed IPM", "CellularSheaves.jl"],
        demo: "sheaf",
        body: (
          <p>
            Multi-agent coordination as a constrained harmonic extension on a cellular
            sheaf, solved by a distributed interior-point method, so all inter-agent
            communication stays in one layer. In{" "}
            <a href="https://github.com/AlgebraicJulia/CellularSheaves.jl">CellularSheaves.jl</a>{" "}
            I wrote the distributed harmonic-extension solver, closed-loop MPC for
            multi-agent tracking, and a Tikhonov filter with analytic feedforward.
          </p>
        ),
      },
      {
        id: "formation-mpc",
        record: "formation-mpc",
        tile: "formation-mpc",
        title: "Large-fleet formation MPC",
        stats: ["17–677× faster", "1,024 vehicles", "certified gap"],
        demo: "fleet",
        demo2: "fleet mpc",
        body: (
          <p>
            Exact team reduction with an a posteriori optimality-gap certificate. On designed
            1,024-vehicle formations the same solver ran 17–677× faster; on irregular fleets
            with a median of 4,069 vehicles, the certificate was a median 1.86× the true gap.
          </p>
        ),
      },
    ],
  },
  {
    id: "robots",
    dir: "robots",
    title: "Robots",
    blurb: "Perception, exploration, and a robot that walks on its arm.",
    entries: [
      {
        id: "armor",
        tile: "armor",
        title: "ARMoR: a robot that moves with its arm",
        stats: ["2025 – present", "Isaac Lab · PPO", "SO-101"],
        demo: "armor",
        body: (
          <p>
            A passive omni-wheel base carrying an SO-101 arm. It has no wheel motors: it
            moves by planting the gripper and pulling. I co-developed the hardware and the
            Isaac Lab reinforcement-learning environment; training runs on UF's HiPerGator.
          </p>
        ),
      },
      {
        id: "intelx",
        record: "intelx",
        tile: "intelx",
        title: "IntelX: exploring indoors, efficiently",
        stats: ["~1M training samples", "U-Net", "ICRA 2027 (submitted)"],
        demo: "explore",
        body: (
          <p>
            A lightweight U-Net predicts how much each direction will reveal from a partial
            map, and a structure-aware planner acts on it. I helped build the simulated
            exploration dataset of about a million labeled samples and the coverage-gain model.
          </p>
        ),
      },
      {
        id: "rpx",
        record: "rpx",
        tile: "rpx",
        title: "RPX: robot perception across scene changes",
        stats: ["133,121 frames", "49 models", "20k+ downloads"],
        demo: "rpx",
        body: (
          <p>
            Co-first-authored a benchmark of 100 real scenes and 70 objects, captured as
            people change them; 49 pretrained models and 65 model–task evaluations show
            where perception holds up and where it breaks. More on the{" "}
            <Link href="/research/rpx">RPX page</Link>.
          </p>
        ),
      },
      {
        id: "autox-semmap",
        record: "autox-semmap",
        tile: "autox-semmap",
        title: "Persistent semantic mapping",
        stats: ["IROS 2026 WORLDS", "GroundingDINO · SAM 2"],
        body: (
          <p>
            Autonomous exploration with open-vocabulary object updates. I built the RGB-D
            perception pipeline (fine-tuned GroundingDINO and SAM 2) and the dynamic
            object-updating module for persistent monitoring on a Fetch robot.
          </p>
        ),
      },
    ],
  },
];

function Byline({ slug }: { slug?: string }) {
  const r = slug ? research.find(x => x.slug === slug) : undefined;
  if (!r) return null;
  return (
    <p className="rs-byline">
      <Authors record={r} /> · <span className="rs-venue">{r.venue}</span>
      {r.links.length > 0 && (
        <span className="rs-links">
          {" "}
          · <ResourceLinks links={r.links} />
        </span>
      )}
    </p>
  );
}

export default function Research() {
  const [active, setActive] = useState("");
  useEffect(() => {
    const els = [...document.querySelectorAll<HTMLElement>(".rs-entry")];
    const io = new IntersectionObserver(
      es => es.forEach(e => e.isIntersecting && setActive(e.target.id)),
      { rootMargin: "-30% 0px -60% 0px" }
    );
    els.forEach(e => io.observe(e));
    return () => io.disconnect();
  }, []);

  return (
    <article className="rs wrap">
      <header className="rs-head">
        <p className="rs-kicker mono">~/research</p>
        <h1>Research</h1>
        <p className="rs-lede">
          I make sparse linear algebra fast on GPUs, and work on the control and robotics
          problems it speeds up. Roughly in order of how much of my time each takes;
          everything with a paper is also on the <Link href="/publications">publications</Link>{" "}
          page.
        </p>
      </header>

      <div className="rs-body">
        <nav className="rs-tree mono" aria-label="Research index">
          <div className="rs-tree-root">research/</div>
          {GROUPS.map((g, gi) => {
            const lastG = gi === GROUPS.length - 1;
            return (
              <div key={g.id}>
                <a className="rs-tree-dir" href={"#" + g.id}>
                  <span className="rs-branch" aria-hidden="true">{lastG ? "└─" : "├─"}</span> {g.dir}/
                </a>
                {g.entries.map((e, ei) => (
                  <a key={e.id} href={"#" + e.id} className={"rs-tree-leaf" + (active === e.id ? " on" : "")}>
                    <span className="rs-branch" aria-hidden="true">
                      {lastG ? "  " : "│ "}
                      {ei === g.entries.length - 1 ? "└─" : "├─"}
                    </span>{" "}
                    {e.id}
                  </a>
                ))}
              </div>
            );
          })}
        </nav>

        <div className="rs-main">
          {GROUPS.map(g => (
            <section key={g.id} id={g.id} className="rs-group">
              <h2>{g.title}</h2>
              <p className="rs-group-blurb">{g.blurb}</p>
              {g.entries.map(e => (
                <article key={e.id} id={e.id} className="rs-entry">
                  <Tile id={e.tile} className="rs-visual" zoom />
                  <div className="rs-text">
                    <h3>{e.title}</h3>
                    <Byline slug={e.record} />
                    {e.body}
                    <ul className="rs-stats mono">
                      {e.stats.map(s => (
                        <li key={s}>{s}</li>
                      ))}
                    </ul>
                    {e.demo && (
                      <p className="rs-demo">
                        <RunChip cmd={e.demo} />
                        {e.demo2 && <> <RunChip cmd={e.demo2} /></>}
                      </p>
                    )}
                  </div>
                </article>
              ))}
            </section>
          ))}

          <section id="ongoing" className="rs-group">
            <h2>Still figuring out</h2>
            <p className="rs-group-blurb">
              GPU tensor network contraction (sparse-elimination-inspired contraction
              strategies and treewidth reduction), and GPU homomorphism search for C-sets:
              structure-preserving maps between typed, graph-like data.
            </p>
          </section>
        </div>
      </div>
    </article>
  );
}
