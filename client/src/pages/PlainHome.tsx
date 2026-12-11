import AsciiPhoto from "@/components/AsciiPhoto";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link } from "wouter";
import {
  asset,
  cv,
  profile,
  research,
  updates,
  PublicationStatus,
  type ResearchRecord,
} from "@/data/research";
import { Authors } from "@/components/ResearchContent";
import { CholeskyUpdateArt, FormationArt } from "@/components/home/Illustrations";
import { Tile } from "@/components/home/Showcase";
import RunChip from "@/terminal/RunChip";

const byId = (slug: string) => research.find(r => r.slug === slug)!;

function Out({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} target="_blank" rel="noreferrer">
      {children}
    </a>
  );
}


type Card = {
  id: string;
  title: string;
  text: string;
  meta: string[];
  links?: { label: string; href: string }[];
  run?: string;
};

const cards: Card[] = [
  {
    id: "gpu-ordering",
    run: "nd knot",
    title: "GPU sparse matrix ordering",
    text: "Nested-dissection orderings computed entirely on the GPU, so a device-resident factorization never has to round-trip to the CPU. In progress.",
    meta: ["2026", "CUDA", "C API"],
  },
  {
    id: "cholesky-modification",
    run: "update",
    title: "emendo",
    text: "Updating a sparse Cholesky factorization in place when its matrix changes, on GPUs, with stability analysis. 3.3× faster than cuDSS refactorization on a B200.",
    meta: ["2026", "CUDA C++", "OpenMP", "release pending"],
  },
  {
    id: "minimum-degree",
    run: "spy md",
    title: "Exact minimum degree",
    text: "An exact minimum-degree ordering in O(nm) time and linear space. Less fill means less memory and work in every factorization downstream.",
    meta: ["2026", "Julia"],
    links: [{ label: "CliqueTrees.jl", href: "https://github.com/AlgebraicJulia/CliqueTrees.jl" }],
  },
  {
    id: "pathpack",
    run: "paths",
    title: "PATHPACK.jl",
    text: "Shortest paths and maximum-capacity paths as sparse LU over semirings, on CPUs and GPUs. 95× over Fast-APSP on eight GPUs.",
    meta: ["2025–2026", "Julia", "CUDA.jl"],
    links: byId("pathpack").links,
  },
  {
    id: "cellular-sheaves",
    run: "sheaf",
    title: "Coordination on cellular sheaves",
    text: "Multi-agent coordination as a constrained harmonic extension on a cellular sheaf, solved by a distributed interior-point method.",
    meta: ["2026", "Julia", "control"],
    links: byId("cellular-sheaves").links,
  },
  {
    id: "formation-mpc",
    run: "fleet",
    title: "Large-fleet formation MPC",
    text: "Exact team reduction with a certificate on the optimality gap. On 1,024-vehicle formations the same solver ran 17–677× faster.",
    meta: ["2026", "MPC", "optimization"],
    links: byId("formation-mpc").links,
  },
];

function Count({ to, suffix = "" }: { to: number; suffix?: string }) {
  const [v, setV] = useState(to);
  const el = useRef<HTMLElement>(null);
  useEffect(() => {
    if (matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let raf = 0;
    const io = new IntersectionObserver(([e]) => {
      if (!e.isIntersecting) return;
      io.disconnect();
      const t0 = performance.now();
      const tick = (t: number) => {
        const k = Math.min(1, (t - t0) / 1100);
        setV(to * (1 - Math.pow(1 - k, 3)));
        if (k < 1) raf = requestAnimationFrame(tick);
      };
      setV(0);
      raf = requestAnimationFrame(tick);
    });
    if (el.current) io.observe(el.current);
    return () => (io.disconnect(), cancelAnimationFrame(raf));
  }, [to]);
  const shown = to % 1 ? v.toFixed(1) : Math.round(v).toString();
  return (
    <b ref={el}>
      {shown}
      {suffix}
    </b>
  );
}

const chip = (r: ResearchRecord) => {
  switch (r.status) {
    case PublicationStatus.Accepted:
      return "Workshop";
    case PublicationStatus.Preprint:
      return "Preprint";
    case PublicationStatus.InPreparation:
      return "In prep";
    default:
      return "Submitted";
  }
};
const shortVenue = (r: ResearchRecord) =>
  r.status === PublicationStatus.Preprint
    ? "arXiv 2026 · under review, ICRA 2027"
    : r.status === PublicationStatus.InPreparation
      ? "manuscript"
      : r.venue.replace(/^Submitted to (IEEE )?/, "").replace(/^a journal; presented at/, "Journal · presented at");

const thumbs: Record<string, string> = {
  rpx: "research/rpx/teaser.webp",
  "autox-semmap": "media/autox.webp",
  "cellular-sheaves": "research/sheaves/hero.webp",
  pathpack: "research/pathpack/fig1.webp",
  intelx: "research/intelx/fig1.webp",
  "formation-mpc": "research/team-mpc/thumb.webp",
  "minimum-degree": "media/sparsity.svg",
};
const paperOrder = [
  "rpx",
  "autox-semmap",
  "cellular-sheaves",
  "formation-mpc",
  "pathpack",
  "intelx",
  "mental-fatigue",
  "minimum-degree",
  "cholesky-modification",
];

export default function PlainHome({ hero }: { hero?: ReactNode }) {
  const rpx = byId("rpx");
  return (
    <div className="home">
      {hero ?? (
      <section className="p-hero wrap">
        <div className="p-hero-text">
          <p className="kicker mono">Ph.D. student · University of Florida</p>
          <h1>
            I use mathematical structure to make engineering systems elegant and{" "}
            <em>small</em>.
          </h1>
          <p className="lede">
            I build GPU sparse solvers: orderings, factorizations that update in
            place, and the control and simulation problems they make fast. I'm
            advised by <Out href="https://www.jpfairbanks.com/">James Fairbanks</Out>{" "}
            in the GATAS Lab; before UF I studied CS and applied math at UT Dallas.
          </p>
          <p className="looking">
            <span className="dot" aria-hidden="true" /> Looking for a Summer 2027
            research internship in robotics, ML, or HPC.
          </p>
          <div className="hero-actions">
            <a href={asset(cv.file)} className="btn primary" download="Itay_Kadosh_CV.pdf">
              <span aria-hidden="true">↓</span> CV
            </a>
            <a href={"mailto:" + profile.email} className="btn">
              {profile.email}
            </a>
            <span className="profile-links">
              {profile.links.map(l => (
                <Out key={l.href} href={l.href}>
                  {l.label}
                </Out>
              ))}
            </span>
          </div>
        </div>
        <figure className="p-portrait">
          <img src={asset("media/portrait.webp")} alt="Itay Kadosh" width={700} height={700} />
          <figcaption className="mono">Gainesville, FL</figcaption>
        </figure>
      </section>
      )}

      <section className="work wrap" id="work">
        <header className="section-head">
          <div>
            <p className="kicker mono">Now</p>
            <h2>
              What I'm <em>working on</em>
            </h2>
          </div>
          <Link href="/research" className="more mono">
            All research →
          </Link>
        </header>


        <div className="cards">
          {cards.map(c => (
            <article className="card" key={c.title}>
              <Tile id={c.id} className="card-media" />
              <h3>
                {c.title}
                {c.run && <RunChip cmd={c.run} />}
              </h3>
              <p>{c.text}</p>
              <p className="meta mono">
                <span>{c.meta.join(" · ")}</span>
                {c.links?.map(l => (
                  <Out key={l.href} href={l.href}>
                    {l.label} ↗
                  </Out>
                ))}
              </p>
            </article>
          ))}
        </div>
      </section>

      <section className="robots wrap">
        <header className="section-head">
          <div>
            <p className="kicker mono">Also</p>
            <h2>
              Robots, <em>then and now</em>
            </h2>
          </div>
        </header>
        <div className="robot-grid">
          <article className="robot">
            <Tile id="armor" className="robot-media" />
            <h3>
              ARMoR: a robot that moves with its arm <RunChip cmd="armor" />
            </h3>
            <p>
              A passive omni-wheel base carrying an SO-101 arm that gets around by
              pushing against the floor. I co-built the hardware and the Isaac Lab
              reinforcement-learning environment; training runs on UF's HiPerGator.
            </p>
            <p className="meta mono">
              <span>2025–present · Isaac Lab · PPO · CAD</span>
            </p>
          </article>
          <article className="robot">
            <Tile id="intelx" className="robot-media" />
            <h3>
              IntelX: exploring indoors, efficiently <RunChip cmd="explore" />
            </h3>
            <p>
              A small U-Net predicts how much each direction will reveal from a
              partial map, and a structure-aware planner acts on it. I built much
              of the million-sample training set and worked on the model.
            </p>
            <p className="meta mono">
              <span>Submitted to ICRA 2027</span>
              {byId("intelx").links.map(l => (
                <Out key={l.href} href={l.href}>
                  {l.label} ↗
                </Out>
              ))}
            </p>
          </article>
          <article className="robot">
            <Tile id="rpx" className="robot-media" />
            <h3>RPX: robot perception across scene changes</h3>
            <p>
              At UT Dallas I co-led a real-world benchmark of how perception holds up
              as a scene changes: 100 scenes, 133,121 frames, 49 models. The dataset
              has passed 20,000 downloads.
            </p>
            <p className="meta mono">
              <span>Co-first author · 2025–2026</span>
              {byId("rpx").links.map(l => (
                <Out key={l.href} href={l.href}>
                  {l.label} ↗
                </Out>
              ))}
            </p>
          </article>
        </div>
      </section>

      <section className="papers-sec wrap" id="papers">
        <div className="papers-intro">
          <p className="kicker mono">Papers</p>
          <h2>
            Sparse, fast, and <em>certified</em>
          </h2>
          <p>
            Most of my work comes back to one idea: find the right structure in a
            problem (a good ordering, a sheaf, a symmetry) and the computation
            gets smaller, and you can prove things about the answer.
          </p>
          <p className="mono small">
            graph orderings · sparse direct methods · distributed MPC · cellular
            sheaves · robot perception
          </p>
          <p className="links mono">
            <Link href="/publications">All publications →</Link>
            <a href={asset(cv.file)}>CV (PDF) →</a>
          </p>
        </div>
        <ol className="paper-list">
          {paperOrder.map(byId).map(r => {
            const paper = r.links.find(l => l.label === "Paper" || l.label === "PDF");
            return (
              <li key={r.slug}>
                <div className="thumb">
                  {thumbs[r.slug] ? (
                    <img src={asset(thumbs[r.slug])} alt="" loading="lazy" />
                  ) : r.slug === "formation-mpc" ? (
                    <FormationArt />
                  ) : r.slug === "cholesky-modification" ? (
                    <CholeskyUpdateArt />
                  ) : (
                    <span className="mono">{r.year}</span>
                  )}
                </div>
                <div>
                  <p className="mono pmeta">
                    <span className={"pchip " + chip(r).toLowerCase().replace(" ", "-")}>{chip(r)}</span>{" "}
                    {shortVenue(r)}
                  </p>
                  <h3>{paper ? <Out href={paper.href}>{r.title}</Out> : r.title}</h3>
                  <p className="authors">
                    <Authors record={r} />
                  </p>
                </div>
              </li>
            );
          })}
        </ol>
      </section>

      <section className="recent wrap">
        <div>
          <p className="kicker mono">Log</p>
          <h2>Recently</h2>
        </div>
        <ol className="timeline">
          {updates.map(u => (
            <li key={u.text}>
              <span className="mono when">{u.date}</span>
              <Link href={u.href}>{u.text}</Link>
            </li>
          ))}
        </ol>
      </section>

      <section className="outside wrap">
        <header className="section-head">
          <div>
            <p className="kicker mono">Outside the lab</p>
            <h2>
              Hiking, skiing, and <em>two cats</em>
            </h2>
          </div>
          <Link href="/about" className="more mono">
            More about me →
          </Link>
        </header>
        <div className="photos">
          <figure>
            <AsciiPhoto src="media/hiking.webp" mask="media/masks/hiking.png" alt="Itay sitting on a fallen tree on a hike" />
            <figcaption className="mono">On a hike</figcaption>
          </figure>
          <figure>
            <AsciiPhoto src="media/skiing.webp" mask="media/masks/skiing.png" alt="Itay at a ski area, mountains behind" />
            <figcaption className="mono">Skiing</figcaption>
          </figure>
          <figure className="wide">
            <AsciiPhoto src="media/denki-toby.webp" mask="media/masks/denki-toby.png" alt="Two cats, Denki and Toby, curled up together" ratio={4 / 3} />
            <figcaption className="mono">Denki and Toby</figcaption>
          </figure>
        </div>
      </section>
    </div>
  );
}
