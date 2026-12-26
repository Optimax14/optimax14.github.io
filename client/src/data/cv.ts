// Web version of client/public/cv.pdf (December 2026), transcribed section by
// section. Publications are NOT listed here: the CV page renders them from
// `research` in ./research.ts, which has the reviewed author orders, statuses
// and links. Update this file together with the PDF.
import { PublicationStatus, type ResearchLink } from "./research";

export type CvEntry = {
  /** Role, school, award or project name. */
  title: string;
  /** Organization or tagline shown after the title. */
  org?: string;
  /** Right-aligned beside the title (usually dates). */
  meta?: string;
  /** Second line, e.g. a degree. */
  subtitle?: string;
  /** Right-aligned beside the subtitle (e.g. GPA). */
  subMeta?: string;
  lines?: string[];
  links?: ResearchLink[];
};

export const cvHeader = {
  name: "Itay Kadosh",
  title: "Ph.D. student, Mechanical and Aerospace Engineering · University of Florida",
  location: "Gainesville, FL",
  email: "itaykadosh@ufl.edu",
  links: [
    { label: "Website", href: "https://optimax14.github.io" },
    { label: "GitHub", href: "https://github.com/Optimax14" },
    { label: "LinkedIn", href: "https://www.linkedin.com/in/itay-kadosh/" },
    {
      label: "Google Scholar",
      href: "https://scholar.google.com/citations?user=1ZLE5jsAAAAJ&hl=en",
    },
  ] satisfies ResearchLink[],
};

export const cvEducation: CvEntry[] = [
  {
    title: "University of Florida",
    org: "Gainesville, FL",
    meta: "Aug 2026 – Present",
    subtitle: "Ph.D. student, Mechanical and Aerospace Engineering",
    subMeta: "GPA 4.00/4.00",
    lines: [
      "Expected graduation: May 2029.",
      "Advisor: Prof. James P. Fairbanks; GATAS Lab; AFOSR CODAC University Center of Excellence.",
    ],
  },
  {
    title: "University of Texas at Dallas",
    org: "Richardson, TX",
    meta: "Jan 2024 – May 2026",
    subtitle: "B.S. Computer Science; B.S. Applied Mathematics",
    subMeta: "GPA 3.92/4.00",
    lines: ["Magna cum laude."],
  },
];

export const cvResearchInterests =
  "Sparse numerical linear algebra, parallel scientific computing, graph algorithms, numerical stability, structured optimization, and robotics.";

export const cvAppointments: CvEntry[] = [
  {
    title: "Graduate Researcher",
    org: "University of Florida",
    meta: "Aug 2026 – Present",
    lines: [
      "GATAS Lab, Prof. James P. Fairbanks. Sparse direct methods, graph ordering, GPU algorithms and multi-agent control.",
    ],
  },
  {
    title: "Undergraduate Researcher",
    org: "University of Texas at Dallas",
    meta: "Jul 2024 – May 2026",
    lines: [
      "Intelligent Robotics and Vision Lab, Prof. Yu Xiang. Autonomous exploration, persistent semantic mapping and robot perception.",
    ],
  },
  {
    title: "NSF REU Researcher",
    org: "Clemson University",
    meta: "May – Aug 2025",
    lines: [
      "Department of Industrial Engineering, HCORE. Fatigue-aware task allocation and quantitative analysis of human performance.",
    ],
  },
  {
    title: "Undergraduate Mathematics Research",
    org: "Collin College",
    meta: "2023 – 2024",
    lines: [
      "Prof. Mike Panahi. Iterative numerical methods, convergence analysis and eigenvalue bounds.",
    ],
  },
];

/** Same grouping and order as the PDF; the records come from research.ts. */
export const cvPublicationGroups: {
  title: string;
  statuses: PublicationStatus[];
  order: string[];
}[] = [
  {
    title: "Publications and preprints",
    statuses: [PublicationStatus.Accepted, PublicationStatus.Preprint],
    order: ["pathpack", "rpx", "intelx", "autox-semmap"],
  },
  {
    title: "Manuscripts under review",
    statuses: [PublicationStatus.UnderReview],
    order: ["formation-mpc", "cellular-sheaves", "mental-fatigue"],
  },
  {
    title: "Manuscripts in preparation",
    statuses: [PublicationStatus.InPreparation],
    order: ["minimum-degree", "cholesky-modification"],
  },
];

export const cvSoftware: CvEntry[] = [
  {
    title: "emendo",
    org: "Dynamic Sparse Cholesky Factorization",
    meta: "2026 – present",
    lines: [
      "Co-developed in-place sparse rank-one and rank-k factor modifications on GPUs, with numerical stability analysis and certification. CUDA C++ and C/OpenMP backends; manuscript reports 3.3× acceleration over cuDSS refactorization on a sliding-window regression workload on B200. Release pending.",
    ],
  },
  {
    title: "PATHPACK.jl",
    org: "Algebraic Path Solvers",
    meta: "2026 – present",
    lines: [
      "Co-developed sparse LU-based shortest-path and maximum-capacity path solvers over semirings. Julia/CUDA.jl CPU–GPU implementation (IPDPS 2027); the paper reports 3.1× geometric-mean speedup over ROME on its graph suite on B200 and 95× over Fast-APSP on its test graphs using eight GPUs.",
    ],
    links: [
      { label: "Code", href: "https://github.com/AlgebraicJulia/PATHPACK.jl" },
      { label: "Docs", href: "https://algebraicjulia.github.io/PATHPACK.jl/dev/" },
    ],
  },
  {
    title: "CliqueTrees.jl",
    org: "Sparse Matrix Ordering",
    meta: "Contributor",
    lines: [
      "Contributed performance optimizations to an open-source Julia library for sparse matrix ordering, chordal graph algorithms, and tree decompositions.",
    ],
    links: [{ label: "Code", href: "https://github.com/AlgebraicJulia/CliqueTrees.jl" }],
  },
  {
    title: "CellularSheaves.jl",
    org: "Sheaf Computation",
    meta: "2026 – present",
    lines: [
      "Contributed numerical and control components for cellular sheaf coordination, harmonic extension, sparse Laplacians and GPU continuous integration.",
    ],
    links: [
      { label: "Code", href: "https://github.com/AlgebraicJulia/CellularSheaves.jl" },
      { label: "Docs", href: "https://algebraicjulia.github.io/CellularSheaves.jl/" },
    ],
  },
  {
    title: "RPX",
    org: "Robot Perception Benchmark",
    meta: "2025 – 2026",
    lines: [
      "Co-first-authored a benchmark with 133,121 frames across 100 scenes and 70 objects; 49 pretrained models and 65 model–task evaluations characterize perception across scene phases. Dataset: 20,000+ cumulative downloads on Hugging Face.",
    ],
    links: [
      { label: "Dataset", href: "https://huggingface.co/datasets/IRVLUTD/RPX" },
      { label: "Code", href: "https://github.com/IRVLUTD/RPX" },
    ],
  },
  {
    title: "AutoX-SemMap",
    org: "Persistent Semantic Mapping",
    meta: "2024 – 2026",
    lines: [
      "Built RGB-D perception and semantic updating components using GroundingDINO, SAM and ROS for persistent monitoring on a Fetch robot.",
    ],
    links: [{ label: "Code", href: "https://github.com/IRVLUTD/AutoX-SemMap" }],
  },
  {
    title: "IntelX",
    org: "Learning-Based Autonomous Exploration",
    meta: "2025 – 2026",
    lines: [
      "Contributed to a simulated exploration dataset of approximately one million labeled samples and lightweight U-Net coverage-gain prediction integrated with indoor planning.",
    ],
    links: [{ label: "Code", href: "https://github.com/IRVLUTD/IntelX" }],
  },
];

export const cvProjects: CvEntry[] = [
  {
    title: "Exact Minimum-Degree Ordering",
    meta: "2026 – present",
    lines: [
      "Co-developed an exact ordering algorithm with O(nm) time and O(n + m) space, matching AMD’s asymptotic complexity. Experiments compare minimum external degree with AMD in fill and runtime.",
    ],
  },
  {
    title: "Large-Fleet Formation MPC",
    meta: "2026 – present",
    lines: [
      "Co-developed exact team reduction and a posteriori optimality-gap certification. On designed 1,024-vehicle formations, the same solver achieved 17–677× acceleration. On irregular fleets with median 4,069 vehicles, the certificate was a median 1.86× the true gap of the applied plan.",
    ],
  },
  {
    title: "GPU Sparse Matrix Ordering",
    meta: "ongoing",
    lines: [
      "Investigating parallel nested dissection, minimum-fill heuristics and graph separators for sparse direct methods.",
    ],
  },
  {
    title: "GPU Tensor Network Contraction",
    meta: "ongoing",
    lines: [
      "Investigating sparse-elimination-inspired contraction strategies, treewidth reduction and GPU computation.",
    ],
  },
  {
    title: "GPU Homomorphism Search for C-Sets",
    meta: "ongoing",
    lines: [
      "Developing GPU-oriented combinatorial search for structure-preserving maps between typed graph-like structures.",
    ],
  },
  {
    title: "ARMoR",
    org: "Contact-Driven Robot Mobility",
    meta: "2025 – 2026",
    lines: [
      "Co-developed a passive omni-wheel platform with an SO-101 arm and an Isaac Sim reinforcement-learning environment for arm-driven locomotion.",
    ],
  },
];

export const cvPresentations: CvEntry[] = [
  {
    title: "IROS 2026 WORLDS Workshop",
    lines: ["Accepted paper, persistent semantic mapping."],
  },
  {
    title: "IISE conference",
    lines: ["Clemson research on task rotation and fatigue."],
  },
  {
    title: "Mathematics conference presentations, Collin College",
    meta: "2023 – 2024",
    lines: ["Iterative numerical methods and eigenvalue bounds."],
  },
];

export const cvHonors: CvEntry[] = [
  { title: "Undergraduate Research Scholar Award", org: "UT Dallas", meta: "2025" },
  { title: "Comet Transfer Scholarship", org: "UT Dallas" },
  { title: "Phi Theta Kappa Scholarship", org: "UT Dallas" },
];

export const cvProfessional: CvEntry[] = [
  {
    title: "Independent AI Researcher / Evaluator",
    org: "Handshake AI",
    meta: "May 2025 – Present",
    lines: [
      "Develop and assess advanced mathematics and physics reasoning tasks for AI systems, emphasizing objective correctness and technical failure analysis.",
    ],
  },
];

export const cvTeaching: CvEntry[] = [
  {
    title: "Independent Mathematics Tutor",
    lines: [
      "Tutored more than 20 students in calculus, linear algebra, analysis, discrete mathematics and algorithms over approximately four years.",
    ],
  },
];

export const cvSkills: { area: string; items: string[] }[] = [
  {
    area: "Programming and systems",
    items: ["Julia", "Python", "C/C++", "CUDA.jl", "MATLAB", "Linux", "Git", "HPC/Slurm", "LaTeX"],
  },
  {
    area: "Scientific computing",
    items: [
      "Sparse Cholesky/LU",
      "graph ordering",
      "elimination trees",
      "numerical stability",
      "GPU algorithms",
      "optimization",
      "semirings",
      "tensor networks",
    ],
  },
  {
    area: "Robotics and AI",
    items: [
      "ROS/ROS 2",
      "PyTorch",
      "TensorFlow",
      "Isaac Sim/Lab",
      "OpenCV",
      "SLAM",
      "RGB-D perception",
      "vision-language models",
      "reinforcement learning",
    ],
  },
];
