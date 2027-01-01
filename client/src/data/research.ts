// Content synced with Itay's CV of 2026-12-09 (Itay_Kadosh_CV.pdf).
// Unreleased work (emendo, manuscripts in review) is described in words only:
// no private figures, PDFs or code links are published for it.
export enum PublicationStatus {
  Accepted = "Accepted",
  Preprint = "Preprint",
  UnderReview = "Under review",
  InPreparation = "In preparation",
}
export type ThreadId = "sparse" | "control" | "robotics";
export type ResearchLink = { label: string; href: string };
export type ResearchRecord = {
  slug: string;
  thread: ThreadId;
  shortTitle: string;
  title: string;
  authors: { name: string; equal?: boolean }[];
  status: PublicationStatus;
  venue: string;
  year: number;
  summary: string;
  detail?: string;
  contribution?: string;
  highlight?: { value: string; label: string };
  links: ResearchLink[];
  media?: {
    src: string;
    alt: string;
    caption: string;
    source?: ResearchLink;
    video?: string;
    width?: number;
    height?: number;
  };
  featured?: boolean;
  detailPath?: string;
};
const authors = (...names: string[]) => names.map(name => ({ name }));
export const asset = (path: string) =>
  import.meta.env.BASE_URL + path.replace(/^\/+/, "");

export const profile = {
  name: "Itay Kadosh",
  role: "Ph.D. student · Mechanical & Aerospace Engineering · University of Florida",
  availability: "Open to Summer 2027 research internships",
  focus: ["Robotics & autonomy", "ML research", "GPU / HPC"],
  pitch:
    "I build fast, provably sound algorithms: GPU sparse solvers, certified planners for large robot fleets, and perception that holds up in the real world.",
  heroIntro:
    "Ph.D. student at the University of Florida, advised by Prof. James P. Fairbanks in the GATAS Lab (AFOSR CODAC Center of Excellence). Before that, robot perception and exploration with Prof. Yu Xiang at UT Dallas.",
  intro:
    "I am a Ph.D. student in Mechanical and Aerospace Engineering at the University of Florida, advised by Prof. James P. Fairbanks in the GATAS Lab, part of the AFOSR CODAC University Center of Excellence. My work sits where numerical linear algebra meets autonomy: sparse direct methods and graph orderings that run on modern GPUs, multi-agent control that scales to thousands of vehicles with certificates on solution quality, and robot perception evaluated honestly in the real world.",
  email: "itaykadosh@ufl.edu",
  links: [
    { label: "GitHub", href: "https://github.com/Optimax14" },
    {
      label: "Google Scholar",
      href: "https://scholar.google.com/citations?user=1ZLE5jsAAAAJ&hl=en",
    },
    { label: "LinkedIn", href: "https://www.linkedin.com/in/itay-kadosh/" },
  ] satisfies ResearchLink[],
};

export const cv = {
  file: "cv.pdf",
  updated: "December 2026",
  version: "2026-12",
  pages: 3,
};

export const highlights = [
  {
    value: "3.3×",
    label: "faster than cuDSS refactorization",
    context: "emendo · dynamic sparse Cholesky · NVIDIA B200",
    href: "/software#emendo",
  },
  {
    value: "677×",
    label: "peak speedup for formation MPC",
    context: "1,024-vehicle formations · same solver",
    href: "/research#formation-mpc",
  },
  {
    value: "20k+",
    label: "downloads of the RPX dataset",
    context: "133,121 frames · 49 models evaluated",
    href: "/research/rpx",
  },
  {
    value: "9",
    label: "papers and manuscripts",
    context: "robotics · control · scientific computing",
    href: "/publications",
  },
];

export const threads: {
  id: ThreadId;
  index: string;
  title: string;
  text: string;
  tools: string[];
}[] = [
  {
    id: "sparse",
    index: "01",
    title: "Sparse & GPU scientific computing",
    text: "Sparse Cholesky and LU, graph orderings and algebraic path problems, written for CPUs and modern NVIDIA GPUs and analyzed for numerical stability.",
    tools: ["Julia", "CUDA", "C/OpenMP", "B200", "Slurm"],
  },
  {
    id: "control",
    index: "02",
    title: "Large-scale multi-agent control",
    text: "Model-predictive control and coordination for fleets of thousands of vehicles, with exact problem reductions and a-posteriori certificates on solution quality.",
    tools: ["MPC", "Cellular sheaves", "Convex optimization"],
  },
  {
    id: "robotics",
    index: "03",
    title: "Robot perception & learning",
    text: "Benchmarks for perception under scene change, persistent semantic mapping, learned exploration, and reinforcement learning for contact-rich mobility.",
    tools: ["ROS 2", "PyTorch", "Isaac Lab", "VLMs", "RGB-D"],
  },
];

export const research: ResearchRecord[] = [
  {
    slug: "rpx",
    thread: "robotics",
    detailPath: "/research/rpx",
    shortTitle: "RPX benchmark",
    title:
      "Same Scene, Different Story: Evaluating Robot Perception Across Scene Phases in the Wild",
    authors: [
      { name: "Jishnu Jaykumar P", equal: true },
      { name: "Itay Kadosh", equal: true },
      { name: "Narendhiran Vijayakumar", equal: true },
      ...authors(
        "Srinanditha Kamath",
        "Sai Haneesh Allu",
        "Govind Tyagi Rangappa",
        "Animesh Maheshwari",
        "Jikai Wang",
        "Yu Xiang"
      ),
    ],
    status: PublicationStatus.Preprint,
    venue: "arXiv preprint, 2026. Under review at ICRA 2027",
    year: 2026,
    summary:
      "A real-world benchmark for how robot perception holds up as a scene changes: 100 scenes, 70 objects and 133,121 frames, with 49 pretrained models across 65 model–task evaluations.",
    detail:
      "Six tasks cover image depth, video depth, object tracking, relative camera pose, general VQA and in-context VQA, with over 5.2 million VQA records.",
    contribution:
      "Co-first author. The dataset has passed 20,000 cumulative downloads on Hugging Face.",
    highlight: { value: "20k+", label: "dataset downloads" },
    links: [
      { label: "Paper", href: "https://arxiv.org/abs/2611.38184" },
      { label: "Dataset", href: "https://huggingface.co/datasets/IRVLUTD/RPX" },
      { label: "Code", href: "https://github.com/IRVLUTD/RPX" },
      { label: "Project", href: "https://irvlutd.github.io/RPX/" },
    ],
    media: {
      src: "research/rpx/teaser.webp",
      width: 1600,
      height: 928,
      alt: "RPX overview: one benchmark per task today, versus one unified benchmark across scene changes",
      caption: "Official RPX dataset showcase",
      source: {
        label: "RPX authors · CC BY 4.0",
        href: "https://huggingface.co/datasets/IRVLUTD/RPX",
      },
    },
    featured: true,
  },
  {
    slug: "formation-mpc",
    thread: "control",
    shortTitle: "Large-fleet formation MPC",
    title: "Exact and Certified Team Reduction for Large-Fleet Formation MPC",
    authors: authors("Itay Kadosh", "Richard Samuelson", "James P. Fairbanks"),
    status: PublicationStatus.UnderReview,
    venue: "Submitted to ECC 2027",
    year: 2026,
    summary:
      "Exact team reduction makes formation MPC tractable for very large fleets, and an a-posteriori certificate bounds how far the applied plan is from optimal.",
    detail:
      "On designed 1,024-vehicle formations, the same solver ran 17–677× faster. On irregular fleets with a median of 4,069 vehicles, the certificate was a median 1.86× the true optimality gap of the applied plan.",
    highlight: { value: "17–677×", label: "speedup at 1,024 vehicles" },
    links: [{ label: "PDF", href: "/papers/kadosh-team-reduction-formation-mpc.pdf" }],
    media: {
      src: "research/team-mpc/fig1.webp",
      width: 2137,
      height: 578,
      alt: "Paper Fig. 1: a fleet's formation graph, color refinement into teams, the one-vehicle-per-team program, and members copying their team's input",
      caption: "Fig. 1 of the paper: team MPC on a mixed fleet of drones and cars",
    },
    featured: true,
  },
  {
    slug: "pathpack",
    thread: "sparse",
    shortTitle: "PATHPACK.jl",
    title: "Direct Solution of Algebraic Path Problems",
    authors: authors("Richard Samuelson", "Itay Kadosh", "James P. Fairbanks"),
    status: PublicationStatus.Accepted,
    venue: "IEEE IPDPS 2027",
    year: 2026,
    summary:
      "Sparse LU-style direct methods over semirings solve shortest-path, widest-path and reachability problems, with a Julia/CUDA.jl implementation for CPUs and NVIDIA GPUs.",
    detail:
      "The paper reports a 3.1× geometric-mean speedup over ROME on its graph suite on a B200, and 95× over Fast-APSP on its test graphs using eight GPUs.",
    highlight: { value: "95×", label: "over Fast-APSP on 8 GPUs" },
    links: [
      { label: "Paper", href: "https://arxiv.org/abs/2612.32549" },
      { label: "Code", href: "https://github.com/AlgebraicJulia/PATHPACK.jl" },
      {
        label: "Docs",
        href: "https://algebraicjulia.github.io/PATHPACK.jl/dev/",
      },
    ],
    media: {
      src: "research/pathpack/fig1.webp",
      width: 1092,
      height: 735,
      alt: "Paper Fig. 1: paths in a 5-cycle graph, and the star of its matrix factored into upper and lower triangular stars",
      caption: "Fig. 1 of the paper: from a graph to two triangular matrices",
      source: {
        label: "PATHPACK.jl documentation",
        href: "https://algebraicjulia.github.io/PATHPACK.jl/dev/",
      },
    },
    featured: true,
  },
  {
    slug: "autox-semmap",
    thread: "robotics",
    shortTitle: "Persistent semantic mapping",
    title:
      "Build Once, Monitor Continuously: Persistent Semantic Mapping via Autonomous Exploration and Open-Vocabulary Object Updates",
    authors: authors(
      "Sai Haneesh Allu",
      "Itay Kadosh",
      "Tyler Summers",
      "Yu Xiang"
    ),
    status: PublicationStatus.Accepted,
    venue: "IROS 2026 WORLDS Workshop",
    year: 2026,
    summary:
      "A Fetch robot explores and maps a building once, then keeps an open-vocabulary semantic object map current across revisits as objects move, appear or disappear.",
    contribution:
      "I built the RGB-D perception and semantic-update components (GroundingDINO, SAM, ROS) used for persistent monitoring.",
    links: [
      { label: "Paper", href: "https://arxiv.org/abs/2409.15493" },
      { label: "Code", href: "https://github.com/IRVLUTD/AutoX-SemMap" },
      {
        label: "Project & demos",
        href: "https://irvlutd.github.io/SemanticMapping/",
      },
    ],
    media: {
      src: "media/autox.webp",
      width: 1000,
      height: 668,
      alt: "AutoX-SemMap overview showing Fetch robot mapping and semantic object updates",
      caption: "Persistent semantic mapping system",
      source: {
        label: "AutoX-SemMap team",
        href: "https://irvlutd.github.io/SemanticMapping/",
      },
    },
    featured: true,
  },
  {
    slug: "cellular-sheaves",
    thread: "control",
    shortTitle: "Coordination on cellular sheaves",
    title:
      "A Layered Control Architecture for Multi-Agent Coordination on Cellular Sheaves with a Conic Constrained Harmonic Extension",
    authors: authors("Itay Kadosh", "Richard Samuelson", "James P. Fairbanks"),
    status: PublicationStatus.UnderReview,
    venue: "Submitted to ACC 2027",
    year: 2026,
    summary:
      "A layered architecture for multi-agent coordination: cellular sheaves encode what agents must agree on, and a conic-constrained harmonic extension turns that into feasible references for each agent.",
    contribution:
      "CellularSheaves.jl provides the companion software; I contributed its numerical and control components.",
    highlight: { value: "727×", label: "faster warm re-solve than sheaf diffusion, 571 agents" },
    links: [
      { label: "PDF", href: "/papers/kadosh-layered-control-cellular-sheaves.pdf" },
      {
        label: "Software",
        href: "https://github.com/AlgebraicJulia/CellularSheaves.jl",
      },
    ],
    media: {
      src: "research/sheaves/hero.webp",
      width: 1600,
      height: 1674,
      alt: "Layered control on a cellular sheaf: coordination layer, reference filter, and constrained agent trajectories",
      caption: "Fig. 1 of the paper: coordination, reference filtering, constrained execution",
    },
  },
  {
    slug: "intelx",
    thread: "robotics",
    shortTitle: "IntelX exploration",
    title:
      "IntelX: Autonomous Indoor Exploration via Local Coverage Gain Prediction and Structure-Aware Planning",
    authors: authors("Saurav Dosi", "Itay Kadosh", "Yu Xiang"),
    status: PublicationStatus.Preprint,
    venue: "arXiv preprint, 2026. Under review at ICRA 2027",
    year: 2026,
    summary:
      "A lightweight U-Net predicts local coverage gain from partial maps and steers memory- and structure-aware planning for indoor exploration.",
    contribution:
      "I contributed to the simulated exploration dataset of roughly one million labeled samples and to the coverage-gain model.",
    highlight: { value: "25%", label: "shorter paths to 99% coverage than every baseline" },
    links: [
      { label: "Paper", href: "https://arxiv.org/abs/2612.40651" },
      { label: "Code", href: "https://github.com/IRVLUTD/IntelX" },
      { label: "Project & demo", href: "https://irvlutd.github.io/IntelX/" },
    ],
    media: {
      src: "research/intelx/fig1.webp",
      width: 1043,
      height: 457,
      alt: "IntelX overview: local coverage-gain prediction from a partial map, junction handling, and the global planner",
      caption: "IntelX overview: local coverage-gain prediction and structure-aware planning",
      source: {
        label: "IntelX team",
        href: "https://irvlutd.github.io/IntelX/",
      },
    },
  },
  {
    slug: "minimum-degree",
    thread: "sparse",
    shortTitle: "Exact minimum-degree ordering",
    title:
      "Minimum Degree Orderings in Linear Space and Conditionally Optimal Time",
    authors: authors("Richard Samuelson", "Itay Kadosh", "James P. Fairbanks"),
    status: PublicationStatus.Preprint,
    venue: "arXiv preprint, 2026",
    year: 2026,
    summary:
      "An exact minimum-degree ordering algorithm in O(nm) time and O(n + m) space, matching the asymptotic complexity of approximate minimum degree (AMD). Experiments compare fill and runtime against AMD.",
    links: [{ label: "Paper", href: "https://arxiv.org/abs/2612.45897" }],
    media: {
      src: "media/sparsity.svg",
      width: 760,
      height: 400,
      alt: "Cholesky factor patterns of an 11 by 11 grid Laplacian: the natural ordering creates 1000 fill entries, a minimum-degree ordering 478",
      caption:
        "Why ordering matters: fill in a small grid Laplacian (computed, illustrative)",
    },
  },
  {
    slug: "cholesky-modification",
    thread: "sparse",
    shortTitle: "Parallel Cholesky modification",
    title: "Modifying a Sparse Cholesky Factorization in Parallel",
    authors: authors("Itay Kadosh", "Richard Samuelson", "James P. Fairbanks"),
    status: PublicationStatus.InPreparation,
    venue: "Manuscript in preparation",
    year: 2026,
    summary:
      "In-place sparse rank-one and rank-k updates and downdates of a Cholesky factor on GPUs, with numerical stability analysis and certification. Implemented in emendo.",
    highlight: { value: "3.3×", label: "over cuDSS refactorization" },
    links: [],
  },
  {
    slug: "mental-fatigue",
    thread: "robotics",
    shortTitle: "Mental fatigue and task rotation",
    title:
      "Measuring the Effects of Mental Fatigue on Worker Performance Through Task Rotations",
    authors: authors(
      "Shirin Ghasemi",
      "Tuğçe Işık",
      "David Neyens",
      "Toni Dismuke",
      "Itay Kadosh",
      "Emily Yuan"
    ),
    status: PublicationStatus.UnderReview,
    venue: "Submitted to a journal; presented at IISE 2026",
    year: 2026,
    summary:
      "An experimental study of how task rotation and cognitive workload affect mental fatigue, errors and completion times. NSF REU work at Clemson.",
    links: [{ label: "Poster", href: "/papers/hcore-mental-fatigue-poster.pdf" }],
    media: {
      src: "research/hcore/legos.webp",
      width: 1400,
      height: 822,
      alt: "A participant at the study workstation assembling a Lego task from parts bins",
      caption: "One of the six study tasks: a manual Lego assembly",
    },
  },
];

export const ongoing = [
  {
    title: "GPU sparse matrix ordering",
    text: "Parallel nested dissection, minimum-fill heuristics and graph separators for sparse direct methods.",
  },
  {
    title: "GPU tensor-network contraction",
    text: "Contraction strategies borrowed from sparse elimination, treewidth reduction and GPU execution.",
  },
  {
    title: "GPU homomorphism search for C-sets",
    text: "Combinatorial search for structure-preserving maps between typed, graph-like data structures.",
  },
];

export const projects = [
  {
    slug: "armor",
    title: "ARMoR: contact-driven robot mobility",
    years: "2025–present",
    text: "A passive omni-wheel base carrying an SO-101 arm that moves by pushing against the ground. I co-developed the hardware and an Isaac Lab reinforcement-learning environment for arm-driven locomotion; training now scales on UF's HiPerGator cluster.",
    tools: ["Isaac Lab", "PPO", "SO-101", "CAD"],
    media: {
      poster: "media/armor-poster.webp",
      video: "media/armor.mp4",
      alt: "ARMoR: CAD of the omni-wheel base, Isaac Lab training and the real robot on the floor",
    },
  },
];

/** the public full text a paper's title links to: arXiv page, hosted PDF or poster */
export const paperLink = (r: ResearchRecord) => r.links.find(l => /^(Paper|PDF|Poster)$/.test(l.label));

export const updates = [
  {
    date: "Dec 2026",
    text: "Minimum degree orderings in linear space and conditionally optimal time: preprint on arXiv.",
    href: "https://arxiv.org/abs/2612.45897",
  },
  {
    date: "Dec 2026",
    text: "Direct Solution of Algebraic Path Problems (PATHPACK.jl) accepted at IEEE IPDPS 2027; preprint on arXiv.",
    href: "https://arxiv.org/abs/2612.32549",
  },
  {
    date: "Dec 2026",
    text: "Large-fleet formation MPC with certified team reduction submitted to ECC 2027.",
    href: "/research#formation-mpc",
  },
  {
    date: "Nov 2026",
    text: "RPX preprint is on arXiv; the dataset has passed 20,000 downloads.",
    href: "/research/rpx",
  },
  {
    date: "Fall 2026",
    text: "IntelX and RPX submitted to ICRA 2027; sheaf-based coordination to ACC 2027.",
    href: "/publications",
  },
  {
    date: "2026",
    text: "Persistent semantic mapping accepted at the IROS 2026 WORLDS Workshop.",
    href: "/research#autox-semmap",
  },
  {
    date: "Aug 2026",
    text: "Started my Ph.D. at the University of Florida in the GATAS Lab.",
    href: "/about",
  },
  {
    date: "May 2026",
    text: "Graduated magna cum laude from UT Dallas with B.S. degrees in Computer Science and Applied Mathematics.",
    href: "/about",
  },
];

export type SoftwareItem = {
  slug: string;
  name: string;
  role: string;
  language: string;
  summary: string;
  method: string;
  manuscriptSlug?: string;
  status?: string;
  links: ResearchLink[];
};
export const software: SoftwareItem[] = [
  {
    slug: "emendo",
    name: "emendo",
    role: "Co-developer",
    language: "CUDA C++ · C/OpenMP",
    summary:
      "Dynamic sparse Cholesky factorization: in-place rank-one and rank-k factor modifications on GPUs.",
    method:
      "Numerical stability analysis and certification built in. On a sliding-window regression workload on a B200, it runs 3.3× faster than refactorizing with NVIDIA cuDSS.",
    manuscriptSlug: "cholesky-modification",
    status: "Public release pending",
    links: [],
  },
  {
    slug: "pathpack",
    name: "PATHPACK.jl",
    role: "Co-developer",
    language: "Julia · CUDA.jl",
    summary:
      "Sparse direct solvers for shortest-path and maximum-capacity path problems over semirings.",
    method:
      "LU-based elimination over semirings with CPU and multi-GPU implementations and interactive documentation.",
    manuscriptSlug: "pathpack",
    links: [
      {
        label: "Repository",
        href: "https://github.com/AlgebraicJulia/PATHPACK.jl",
      },
      {
        label: "Documentation",
        href: "https://algebraicjulia.github.io/PATHPACK.jl/dev/",
      },
    ],
  },
  {
    slug: "cellular-sheaves",
    name: "CellularSheaves.jl",
    role: "Contributor",
    language: "Julia",
    summary:
      "Computation with cellular sheaves: sheaf Laplacians, harmonic extension and sheaf-based coordination.",
    method:
      "I contributed numerical and control components, sparse Laplacians and GPU continuous integration.",
    manuscriptSlug: "cellular-sheaves",
    links: [
      {
        label: "Repository",
        href: "https://github.com/AlgebraicJulia/CellularSheaves.jl",
      },
      {
        label: "Documentation",
        href: "https://algebraicjulia.github.io/CellularSheaves.jl/",
      },
    ],
  },
  {
    slug: "cliquetrees",
    name: "CliqueTrees.jl",
    role: "Contributor",
    language: "Julia",
    summary:
      "Sparse matrix ordering, chordal graph algorithms and tree decompositions.",
    method: "I contributed performance optimizations to the library.",
    links: [
      {
        label: "Repository",
        href: "https://github.com/AlgebraicJulia/CliqueTrees.jl",
      },
    ],
  },
  {
    slug: "rpx-toolkit",
    name: "RPX toolkit",
    role: "Co-author",
    language: "Python",
    summary:
      "Data loaders and task-specific evaluation for the RPX robot-perception benchmark.",
    method:
      "Covers depth, tracking, camera pose and VQA evaluation across 49 pretrained models.",
    manuscriptSlug: "rpx",
    links: [
      { label: "Repository", href: "https://github.com/IRVLUTD/RPX" },
      {
        label: "Toolkit docs",
        href: "https://irvlutd.github.io/RPX/toolkit-docs/",
      },
    ],
  },
];

export const experience = [
  {
    org: "University of Florida",
    role: "Graduate Researcher · GATAS Lab",
    dates: "Aug 2026 – present",
    text: "With Prof. James P. Fairbanks: sparse direct methods, graph ordering, GPU algorithms and multi-agent control.",
  },
  {
    org: "Handshake AI",
    role: "Independent AI Researcher / Evaluator",
    dates: "May 2025 – present",
    text: "Design and assess advanced mathematics and physics reasoning tasks for frontier AI systems, with a focus on objective correctness and failure analysis.",
  },
  {
    org: "UT Dallas",
    role: "Undergraduate Researcher · Intelligent Robotics and Vision Lab",
    dates: "Jul 2024 – May 2026",
    text: "With Prof. Yu Xiang: autonomous exploration, persistent semantic mapping and robot perception (RPX, AutoX-SemMap, IntelX).",
  },
  {
    org: "Clemson University",
    role: "NSF REU Researcher · HCORE",
    dates: "May – Aug 2025",
    text: "Fatigue-aware task allocation and quantitative analysis of human performance.",
  },
  {
    org: "Collin College",
    role: "Undergraduate Mathematics Research",
    dates: "2023 – 2024",
    text: "With Prof. Mike Panahi: iterative numerical methods, convergence analysis and eigenvalue bounds.",
  },
];

export const education = [
  {
    school: "University of Florida",
    degree: "Ph.D., Mechanical and Aerospace Engineering",
    dates: "2026 – expected May 2029",
    note: "GPA 4.00",
  },
  {
    school: "University of Texas at Dallas",
    degree: "B.S. Computer Science · B.S. Applied Mathematics",
    dates: "2024 – 2026",
    note: "GPA 3.92 · magna cum laude",
  },
];

export const honors = [
  "Undergraduate Research Scholar Award, UT Dallas, 2025",
  "Comet Transfer Scholarship, UT Dallas",
  "Phi Theta Kappa Scholarship, UT Dallas",
];

export const skills = [
  {
    area: "Languages & systems",
    items: "Julia, Python, C/C++, CUDA, MATLAB, Linux, Git, HPC/Slurm, LaTeX",
  },
  {
    area: "Scientific computing",
    items:
      "Sparse Cholesky/LU, graph ordering, elimination trees, numerical stability, GPU algorithms, optimization, tensor networks",
  },
  {
    area: "Robotics & AI",
    items:
      "ROS/ROS 2, PyTorch, Isaac Sim/Lab, OpenCV, SLAM, RGB-D perception, vision-language models, reinforcement learning",
  },
];

export const rpxFacts = {
  scenes: 100,
  objects: 70,
  frames: 133121,
  models: 49,
  evaluations: 65,
  phases: 3,
};
