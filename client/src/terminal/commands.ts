import { asset, cv, profile, research, PublicationStatus } from "@/data/research";
import type { Demo } from "./demos/types";
import { knotDemo } from "./demos/knot";
import { gearDemo, spyDemo, updateDemo } from "./demos/flat";
import { armorDemo } from "./demos/armor";
import { ask, hasAssistant, looksLikeQuestion } from "./ask";
import { fleetDemo } from "./demos/fleet";
import { exploreDemo } from "./demos/explore";
import { rpxDemo } from "./demos/rpx";
import { pathsDemo } from "./demos/paths";
import { sheafDemo } from "./demos/sheaf";

export type Seg = string | { t: string; c?: string; cmd?: string; href?: string };
export type Line = Seg[];
export type Result = {
  lines?: Line[];
  demo?: () => Demo;
  action?: "clear" | "plain" | "history" | "nav";
  href?: string;
  /** an image shown beside the lines, as high-fidelity colored ASCII */
  figure?: { src: string; mask?: string; alt: string };
  /** async answer; `next` is a command to run afterwards (the assistant asked for it) */
  async?: () => Promise<{ lines: Line[]; next?: string }>;
};

const k = (t: string, c = "w"): Seg => ({ t, c });
const d = (t: string): Seg => ({ t, c: "d" });
const cmd = (t: string, run = t): Seg => ({ t, cmd: run });
const link = (t: string, href: string): Seg => ({ t, href });
const pad = (s: string, n: number) => s + " ".repeat(Math.max(1, n - s.length));

const gh = profile.links.find(l => l.label === "GitHub")!.href;
const scholar = profile.links.find(l => l.label === "Google Scholar")!.href;
const linkedin = profile.links.find(l => l.label === "LinkedIn")!.href;
const pdf = (slug: string) => research.find(r => r.slug === slug)?.links.find(l => l.label === "PDF" || l.label === "Paper");

type Project = { name: string; one: string; body: string[]; demo?: string; links?: [string, string][] };
export const projects: Project[] = [
  {
    name: "gpu-ordering",
    one: "nested-dissection orderings computed on the GPU (in progress)",
    body: [
      "A sparse factorization on the GPU still starts with an ordering, and the good ones run on the CPU.",
      "I'm building nested dissection that runs entirely on the device, aiming at METIS-quality fill.",
    ],
    demo: "nd knot",
  },
  {
    name: "emendo",
    one: "sparse Cholesky, updated in place on GPUs",
    body: [
      "When a matrix changes a little, update its Cholesky factor instead of refactoring.",
      "Rank-one and rank-k updates with stability analysis, in CUDA C++ and OpenMP.",
      "3.3× faster than cuDSS refactorization on a sliding-window workload on a B200. Release pending.",
    ],
    demo: "update",
  },
  {
    name: "min-degree",
    one: "exact minimum degree in O(nm) time and linear space",
    body: ["An exact minimum-degree ordering, compared against AMD in fill and runtime. Manuscript in preparation."],
    demo: "spy md",
    links: [["CliqueTrees.jl", "https://github.com/AlgebraicJulia/CliqueTrees.jl"]],
  },
  {
    name: "pathpack",
    one: "path problems as sparse LU over semirings",
    body: [
      "Shortest-path and maximum-capacity path solvers over semirings, in Julia/CUDA.jl.",
      "3.1× geometric mean over ROME on a B200; 95× over Fast-APSP on eight GPUs. Submitted to IPDPS 2027.",
    ],
    demo: "paths",
    links: [
      ["code", "https://github.com/AlgebraicJulia/PATHPACK.jl"],
      ["docs", "https://algebraicjulia.github.io/PATHPACK.jl/dev/"],
    ],
  },
  {
    name: "sheaves",
    one: "multi-agent coordination on cellular sheaves",
    body: [
      "Coordination as a constrained harmonic extension on a cellular sheaf, solved by a distributed",
      "interior-point method: no central computer. First author, submitted to ACC 2027.",
      "A sister paper makes formation MPC exact and certified at 1,024 vehicles (see team-mpc).",
    ],
    demo: "sheaf",
    links: [["CellularSheaves.jl", "https://github.com/AlgebraicJulia/CellularSheaves.jl"]],
  },
  {
    name: "team-mpc",
    one: "formation MPC for large fleets, planned as exact teams",
    body: [
      "Color refinement finds teams whose members can share one input without losing optimality;",
      "other teams certify their own gap. 1,024 vehicles, 17–677× faster. Submitted to ECC 2027.",
    ],
    demo: "fleet",
  },
  {
    name: "armor",
    one: "a robot that moves by pushing the floor with its arm",
    body: ["A passive omni-wheel base with an SO-101 arm, trained with PPO in Isaac Lab on HiPerGator."],
    demo: "armor",
  },
  {
    name: "intelx",
    one: "indoor exploration by predicting coverage gain (ICRA 2027 submission)",
    body: [
      "A small U-Net predicts how much each direction will reveal from a partial map;",
      "a structure-aware planner acts on it. I worked on the million-sample dataset and the model.",
    ],
    demo: "explore",
    links: [["project", "https://irvlutd.github.io/IntelX/"]],
  },
  {
    name: "rpx",
    one: "robot perception across scene changes (co-first author)",
    body: ["100 scenes, 70 objects, 133,121 frames, 49 models. The dataset has passed 20,000 downloads."],
    demo: "rpx",
    links: [
      ["paper", "https://arxiv.org/abs/2611.38184"],
      ["dataset", "https://huggingface.co/datasets/IRVLUTD/RPX"],
    ],
  },
];

const statusTag = (s: PublicationStatus) =>
  s === PublicationStatus.Accepted ? "accepted " : s === PublicationStatus.Preprint ? "preprint " : s === PublicationStatus.InPreparation ? "in prep  " : "submitted";

export const COMMANDS = [
  "help", "whoami", "neofetch", "ls", "open", "papers", "cv", "contact",
  "nd knot", "nd gear", "spy natural", "spy md", "update", "paths", "sheaf", "fleet", "armor", "explore", "rpx",
  "cd research", "cd publications", "cd about",
  "clear", "history", "plain",
];

export function run(input: string): Result {
  if (looksLikeQuestion(input) && !/^(help|ls|cd)\b/.test(input)) return { async: () => ask(input) };
  const [c, ...rest] = input.trim().split(/\s+/);
  const arg = rest.join(" ").toLowerCase();
  switch (c) {
    case "help":
      return {
        lines: [
          [k("solvers    "), cmd("nd knot"), d(" · "), cmd("nd gear"), d(" · "), cmd("spy md"), d(" · "), cmd("update"), d(" · "), cmd("paths")],
          [k("control    "), cmd("sheaf"), d(" · "), cmd("fleet")],
          [k("robots     "), cmd("armor"), d(" · "), cmd("explore"), d(" · "), cmd("rpx")],
          [k("ask        "), d("type a question in plain English, e.g. "), cmd("what is emendo?"), d(" · "), cmd("where did he study?")],
          [k("site       "), cmd("cd research"), d(" · "), cmd("cd publications"), d(" · "), cmd("cd about")],
          [k("about me   "), cmd("whoami"), d(" · "), cmd("neofetch"), d(" · "), cmd("ls"), d(" · "), cmd("open emendo"), d(" · "), cmd("papers"), d(" · "), cmd("cv"), d(" · "), cmd("contact")],
          [k("terminal   "), cmd("clear"), d(" · "), cmd("history"), d(" · "), cmd("plain"), d("  (switch to the plain site)")],
          [d("tab completes · ↑↓ history · ctrl-c stops a demo · click anything underlined")],
        ],
      };
    case "whoami":
      return {
        figure: { src: "media/portrait.webp", alt: "Itay Kadosh, rendered in ASCII" },
        lines: [
          [k("Itay Kadosh", "hl")],
          [d("Ph.D. student · Mechanical & Aerospace Engineering · University of Florida")],
          [""],
          ["I build GPU sparse solvers: orderings, factorizations that update in place,"],
          ["and the control and simulation problems they make fast."],
          [""],
          [d("advisor   "), link("James Fairbanks", "https://www.jpfairbanks.com/"), d(" · GATAS Lab")],
          [d("before    "), "CS + Applied Math at UT Dallas; robot perception with Yu Xiang"],
          [d("status    "), k("looking for a Summer 2027 research internship", "c"), d(" · robotics · ML · HPC")],
          [d("contact   "), link(profile.email, "mailto:" + profile.email), d(" · "), link("cv", asset(cv.file)), d(" · "), link("github", gh), d(" · "), link("scholar", scholar), d(" · "), link("linkedin", linkedin)],
        ],
      };
    case "neofetch": {
      const logo = [
        "  ⣿⣷⣄⠀⠀⠀⠀⠀⠀⠀⠀⠀ ",
        "  ⣿⣿⣿⣷⣄⠀⠀⠀⠀⠀⠀⠀ ",
        "  ⣿⠀⠻⣿⣿⣷⣄⠀⠀⠀⠀⠀ ",
        "  ⣿⠀⠀⠈⢻⣿⣿⣷⣄⠀⠀⠀ ",
        "  ⣿⣤⣀⠀⠀⠙⣿⣿⣿⣷⣄⠀ ",
        "  ⣿⣿⣿⣿⣶⣤⣽⣿⣿⣿⣿⣷ ",
        "  ⠛⠛⠛⠛⠛⠛⠛⠛⠛⠛⠛⠛ ",
        "              ",
      ];
      const info: Line[] = [
        [k("itay", "c"), d("@"), k("gatas", "c")],
        [d("───────────")],
        [k("OS       "), "Ph.D., year 1 · UF MAE"],
        [k("Host     "), "GATAS Lab, AFOSR CODAC Center"],
        [k("Kernel   "), "CUDA 12.8 · Julia 1.11"],
        [k("GPU      "), "NVIDIA B200 (HiPerGator) · RTX 5060 Laptop"],
        [k("Packages "), "PATHPACK.jl · CliqueTrees.jl · CellularSheaves.jl"],
        [k("Uptime   "), "outside, when not at a desk (hiking, skiing)"],
        [k("Pets     "), "Denki, Toby (cats)"],
      ];
      return { lines: logo.map((l, i) => [{ t: l, c: "c" } as Seg, ...(info[i] ?? [])]).concat(info.slice(logo.length)) };
    }
    case "ls":
      return {
        lines: [
          ...projects.map(p => [k(pad(p.name, 15), "b"), d(pad(p.one, 62)), cmd("open", "open " + p.name)] as Line),
          [d("try "), cmd("open emendo"), d(" or a demo: "), cmd("nd knot")],
        ],
      };
    case "open":
    case "cat": {
      const p = projects.find(p => p.name === arg || p.name.startsWith(arg));
      if (!arg) return { lines: [[d("usage: open <project> · see "), cmd("ls")]] };
      if (arg === "cv" || arg === "cv.pdf") return run("cv");
      if (!p) return hasAssistant ? { async: () => ask(input) } : { lines: [[`open: ${arg}: no such project · see `, cmd("ls")]] };
      return {
        lines: [
          [k(p.name, "hl"), d("  " + p.one)],
          ...p.body.map(b => [b] as Line),
          ...(p.links?.length || p.demo
            ? [[...(p.demo ? [d("run: "), cmd(p.demo), d("   ")] : []), ...(p.links ?? []).flatMap(([t, h]) => [link(t + " ↗", h), d("  ")])] as Line]
            : []),
        ],
      };
    }
    case "papers": {
      const order = ["rpx", "autox-semmap", "cellular-sheaves", "formation-mpc", "pathpack", "intelx", "mental-fatigue", "minimum-degree", "cholesky-modification"];
      return {
        lines: [
          ...order.map((slug, i) => {
            const r = research.find(r => r.slug === slug)!;
            const p = pdf(slug);
            return [d(`[${i + 1}] `), k(statusTag(r.status) + " ", r.status === PublicationStatus.Accepted || r.status === PublicationStatus.Preprint ? "g" : "d"), r.title.length > 74 ? r.title.slice(0, 72) + "…" : r.title, ...(p ? [d("  "), link(p.label.toLowerCase() + " ↗", p.href)] : [])] as Line;
          }),
          [d("full list with authors: "), link("/publications", "/publications")],
        ],
      };
    }
    case "cv":
      return { lines: [[link("cv.pdf ↗", asset(cv.file)), d(` · ${cv.pages} pages · updated ${cv.updated}`)]] };
    case "contact":
    case "email":
      return { lines: [[link(profile.email, "mailto:" + profile.email), d(" · "), link("github", gh), d(" · "), link("scholar", scholar), d(" · "), link("linkedin", linkedin)]] };
    case "nd":
      return arg.startsWith("g") || arg.startsWith("2") ? { demo: gearDemo } : { demo: knotDemo };
    case "paths":
    case "pathpack":
      return { demo: pathsDemo };
    case "sheaf":
    case "sheaves":
      return { demo: sheafDemo };
    case "armor":
    case "robot":
      return { demo: armorDemo };
    case "fleet":
    case "formation":
      return { demo: fleetDemo };
    case "explore":
    case "intelx":
      return { demo: exploreDemo };
    case "rpx":
    case "scene":
      return { demo: rpxDemo };
    case "spy":
      return { demo: () => spyDemo(!arg.startsWith("n")) };
    case "update":
      return { demo: updateDemo };
    case "cd":
    case "research":
    case "publications":
    case "about":
    case "home":
    case "~": {
      const target = (c === "cd" ? arg.replace(/^\/+|\/+$/g, "") : c === "~" ? "" : c).replace(/^~$/, "").replace(/^home$/, "");
      const pages: Record<string, string> = { "": "/", "..": "/", research: "/research", publications: "/publications", papers: "/publications", about: "/about", software: "/software", cv: "/cv" };
      const href = pages[target];
      if (href === undefined) return { lines: [[`cd: no such page: ${arg} · try `, cmd("cd research"), d(" · "), cmd("cd publications"), d(" · "), cmd("cd about")]] };
      return { action: "nav", href, lines: [[d("→ " + href)]] };
    }
    case "ask":
      return arg ? { async: () => ask(rest.join(" ")) } : { lines: [[d("usage: ask <question> · e.g. "), cmd("ask is he looking for an internship?")]] };
    case "clear":
      return { action: "clear" };
    case "history":
      return { action: "history" };
    case "plain":
    case "exit":
      return { action: "plain" };
    case "sudo":
      return { lines: [["itay is not in the sudoers file. This incident will be reported."]] };
    case "vim":
    case "emacs":
      return { lines: [[d("this terminal only speaks sparse. try "), cmd("help")]] };
    default:
      // anything that isn't a command goes to the assistant ("hi", "show me the robot", …)
      if (hasAssistant || rest.length >= 2) return { async: () => ask(input) };
      return { lines: [[`${c}: command not found · try `, cmd("help"), d(" or just ask a question")]] };
  }
}
