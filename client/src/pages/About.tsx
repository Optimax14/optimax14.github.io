import SocialLinks from "@/components/SocialLinks";
import ThemedLogo from "@/components/ThemedLogo";
import { Link } from "wouter";
import { asset, cv, profile } from "@/data/research";
import { lazy, Suspense, type ReactNode } from "react";
import { useMode } from "@/lib/mode";
import AsciiPhoto from "@/components/AsciiPhoto";
import { ZoomImg } from "@/components/Lightbox";

const MarginFetch = lazy(() => import("@/terminal/MarginFetch"));
const MarginDrones = lazy(() => import("@/terminal/MarginDrones"));

function Org({ logo, badge, mono, children }: { logo?: string; badge?: string; mono?: string; children: ReactNode }) {
  return (
    <section className="ab-item">
      <div className="ab-logo" aria-hidden="true">
        {logo ? <ThemedLogo className="logo" src={logo} alt="" /> : <span className="ab-mono">{mono}</span>}
        {badge && <ThemedLogo className="ab-badge" src={badge} alt="" />}
      </div>
      <div className="ab-text">{children}</div>
    </section>
  );
}

export default function About() {
  const { mode } = useMode();
  return (
    <article className="ab wrap">
      <header className="ab-head">
        <div>
          <p className="rs-kicker mono">~/about</p>
          <h1>About</h1>
          <p className="ab-lede">
            Ph.D. student in Mechanical and Aerospace Engineering at the University of Florida,
            in James Fairbanks's GATAS Lab. Before that, CS and applied math at UT Dallas, where I
            spent two years doing robot perception with Yu Xiang. These days: GPU sparse
            solvers, and the control and robotics problems they make fast.
          </p>
          <p className="ab-logos">
            <ThemedLogo className="logo" src="logos/uf-mark.png" alt="University of Florida" />
            <ThemedLogo className="logo" src="logos/gatas-sq.png" alt="GATAS Lab" />
            <ThemedLogo className="logo" src="logos/utd.png" alt="UT Dallas" />
            <ThemedLogo className="logo" src="logos/irvl-sq.png" alt="Intelligent Robotics and Vision Lab" />
          </p>
          <SocialLinks withCv className="ab-social" />
        </div>
        <figure className="ab-photo">
          <ZoomImg src={asset("media/portrait.webp")} alt="Itay Kadosh" width={700} height={700} />
        </figure>
      </header>
      <div className="ab-timeline">
      {mode === "terminal" && (
        <div className="ab-anchor">
          <Suspense fallback={null}>
            <MarginDrones />
          </Suspense>
        </div>
      )}

      <Org logo="logos/gatas-sq.png">
      <h2>University of Florida, GATAS Lab</h2>
      <p className="when">Graduate Research Assistant · Aug 2026 – present</p>
      <p>
        Advised by Prof. James Fairbanks, in the AFOSR University Center of
        Excellence on Compositional Dynamics, Optimization, and Control. My
        research spans multi-agent control, applied category and sheaf theory,
        optimization, and high-performance scientific computing: sparse direct
        methods, graph ordering and GPU algorithms. The{" "}
        <Link href="/">home page</Link> and the{" "}
        <Link href="/research">research page</Link> say more about what that
        looks like day to day.
      </p>
      <div className="ab-strip">
        <figure>
          <ZoomImg src={asset("media/sparsity.svg")} alt="Sparsity of a grid Laplacian factor under natural and minimum-degree orderings, fill-in highlighted" loading="lazy" />
        </figure>
        <figure>
          <ZoomImg src={asset("research/sheaves/hero.webp")} alt="Overview figure of layered control on cellular sheaves" loading="lazy" />
        </figure>
      </div>
      <p className="ab-cap mono">A fill-reducing ordering at work, and layered control on cellular sheaves.</p>

      </Org>
      {mode === "terminal" && (
        <div className="ab-anchor">
          <Suspense fallback={null}>
            <MarginFetch />
          </Suspense>
        </div>
      )}
      <Org logo="logos/irvl-sq.png">
      <h2>UT Dallas, Intelligent Robotics and Vision Lab</h2>
      <p className="when">Undergraduate Researcher · Jul 2024 – May 2026</p>
      <p>
        Mentored by Dr. Yu Xiang, I worked as part of the Intelligent Robotics
        and Vision Lab (IRVL). I conducted research on autonomous robotics with
        a focus on robotic perception and applications of machine learning for
        mapping, and worked on projects involving SLAM, path planning, and robot
        localization using ROS and machine learning techniques.
      </p>
      <p>
        During my time at IRVL, I collaborated with undergraduate as well as
        graduate students and contributed to research projects that have been or
        are being prepared for submission to top conferences. I have been
        involved in projects that utilize deep learning for extracting semantics
        from sensor data, learn policies for locomotion, as well as make
        efficient decisions for robotic exploration driven by perception.
      </p>
      <div className="ab-strip ab-strip-3">
        <figure>
          <ZoomImg src={asset("media/about/soccer_irvl.webp")} alt="The IRVL lab at a soccer game" loading="lazy" />
        </figure>
        <figure>
          <ZoomImg src={asset("media/about/hotpot.webp")} alt="IRVL lab dinner" loading="lazy" />
        </figure>
        <figure>
          <ZoomImg src={asset("media/about/thanksgiving.webp")} alt="IRVL Thanksgiving dinner" loading="lazy" />
        </figure>
      </div>
      <p className="ab-cap mono">The IRVL crew, outside the lab.</p>

      </Org>
      <Org logo="logos/clemson.png" badge="logos/nsf.png">
      <h2>Clemson University, NSF REU</h2>
      <p className="when">Researcher, HCORE · May – Aug 2025</p>
      <p>
        This work focuses on human performance and mental fatigue in realistic
        work settings, studying how task rotations (with varying cognitive
        workload and complexity) influence worker outcomes over time. I
        contributed to an experimental study examining how task rotation affects
        mental fatigue, worker errors, and task completion times; it was
        presented at IISE 2026 and is now submitted to a journal.
      </p>
      <div className="ab-strip ab-strip-3">
        <figure>
          <ZoomImg src={asset("research/hcore/legos.webp")} alt="The task-rotation experiment: participants at the assembly and sorting workstations" loading="lazy" />
        </figure>
        <figure>
          <ZoomImg src={asset("media/about/hcore_poster.webp")} alt="Presenting the HCORE poster at the REU poster session" loading="lazy" />
        </figure>
        <figure>
          <ZoomImg src={asset("media/about/clemson.webp")} alt="The REU cohort in front of the Greetings from Clemson mural" loading="lazy" />
        </figure>
      </div>
      <p className="ab-cap mono">The experiment, the poster session (<a href={asset("papers/hcore-mental-fatigue-poster.pdf")} target="_blank" rel="noreferrer">poster, PDF</a>), and the REU cohort.</p>
      <p>
        Through this experience, I've strengthened my skills in experimental
        thinking and research communication, connecting study design and
        measurement to clear conclusions about performance under workload and
        fatigue.
      </p>

      </Org>
      <Org logo="logos/handshake.png">
      <h2>Handshake AI</h2>
      <p className="when">Independent AI Researcher / Evaluator · May 2025 – present</p>
      <p>
        I develop and assess advanced mathematics and physics reasoning tasks for
        AI systems, emphasizing objective correctness and technical failure
        analysis.
      </p>

      </Org>
      <Org logo="logos/collin.png">
      <h2>Collin College</h2>
      <p className="when">Undergraduate mathematics research · 2023 – 2024</p>
      <p>
        Researched numerical analysis with iterative solvers (Gauss-Seidel, SOR,
        Jacobi) and eigenvalue approximation via Gerschgorin's Theorems.
        Implemented algorithm in C, Python, and MATLAB. I also finished an
        Associate of Applied Science (AAS) degree there, with a focus on
        foundational computer science and mathematics courses.
      </p>

      </Org>
      </div>
      <section className="ab-section">
      <h2>Education</h2>
      <p>
        <strong>University of Florida.</strong> Ph.D. student in Mechanical and
        Aerospace Engineering (2026 – expected May 2029), GPA 4.00.
      </p>
      <p>
        <strong>The University of Texas at Dallas.</strong> Completed a double
        Bachelor of Science (BS) in Computer Science and Applied Mathematics,
        Magna Cum Laude, with a focus on machine learning and robotics. I was
        also part of the Fast Track program, taking graduate coursework in both
        departments. Undergraduate Research Scholar Award, 2025.
      </p>
      <p>
        For more information, see my <a href={asset(cv.file)}>CV</a> or{" "}
        <a href={"mailto:" + profile.email}>contact me directly</a>, I am happy
        to share my transcript.
      </p>

      </section>
      <section className="ab-section">
      <h2>Teaching</h2>
      <p>
        Taught 20+ students from middle school to college in Linear Algebra,
        Calculus, Python, Data Structures, and OOP.
      </p>
      </section>
      <section className="ab-section">
        <h2>Outside the lab</h2>
        <div className="ab-gallery">
          <figure><AsciiPhoto src="media/hiking.webp" mask="media/masks/hiking.png" alt="Hiking" /><figcaption>Hiking</figcaption></figure>
          <figure><AsciiPhoto src="media/skiing.webp" mask="media/masks/skiing.png" alt="Skiing" /><figcaption>Skiing</figcaption></figure>
          <figure><AsciiPhoto src="media/denki-toby.webp" mask="media/masks/denki-toby.png" alt="Two cats, Denki and Toby" /><figcaption>Denki and Toby</figcaption></figure>
        </div>
      </section>
    </article>
  );
}
