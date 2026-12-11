import { asset, cv, profile, research, PublicationStatus } from "@/data/research";
import type { Demo } from "./demos/types";
import { knotDemo } from "./demos/knot";
import { gearDemo, spyDemo, updateDemo } from "./demos/flat";
import { armorDemo } from "./demos/armor";
import { ask, hasAssistant, looksLikeQuestion } from "./ask";
import { fleetDemo } from "./demos/fleet";
import { fleetMpcDemo } from "./demos/fleetMpc";
import { exploreDemo } from "./demos/explore";
import { rpxDemo } from "./demos/rpx";
import { pathsDemo } from "./demos/paths";
import { sheafDemo } from "./demos/sheaf";
import { clothDemo } from "./demos/cloth";

export type Seg = string | { t: string; c?: string; cmd?: string; href?: string };
export type Line = Seg[];
export type Result = {
  lines?: Line[];
  demo?: () => Demo;
  action?: "clear" | "plain" | "history" | "nav";
  href?: string;
  /** an image shown beside the lines, as high-fidelity colored ASCII */
  figure?: { src: string; mask?: string; alt: string; ratio?: number };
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
  "nd knot", "nd gear", "spy natural", "spy md", "update", "paths", "cloth", "sheaf", "fleet", "fleet mpc", "armor", "explore", "rpx",
  "cd research", "cd publications", "cd about",
  "clear", "history", "plain",
];

export function run(input: string): Result {
  if (looksLikeQuestion(input) && !/^(help|ls|cd)\b|^which \S+$/.test(input.trim())) return { async: () => ask(input) };
  const [c, ...rest] = input.trim().split(/\s+/);
  const arg = rest.join(" ").toLowerCase();
  switch (c) {
    case "help":
      return {
        lines: [
          [k("solvers    "), cmd("nd knot"), d(" · "), cmd("nd gear"), d(" · "), cmd("spy md"), d(" · "), cmd("update"), d(" · "), cmd("paths"), d(" · "), cmd("cloth")],
          [k("control    "), cmd("sheaf"), d(" · "), cmd("fleet"), d(" · "), cmd("fleet mpc")],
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
          [d("Ph.D. student · UF Mechanical & Aerospace Engineering")],
          [""],
          ["I build GPU sparse solvers (orderings, factorizations that update in place) and the control and simulation problems they make fast."],
          [""],
          [d("advisor   "), link("James Fairbanks", "https://www.jpfairbanks.com/"), d(" · GATAS Lab")],
          [d("before    "), "CS + Applied Math, UT Dallas · perception with Yu Xiang"],
          [d("status    "), k("open to Summer 2027 internships", "c"), d(" · robotics · ML · HPC")],
          [d("contact   "), link(profile.email, "mailto:" + profile.email), d(" · "), link("cv", asset(cv.file)), d(" · "), link("github", gh), d(" · "), link("scholar", scholar), d(" · "), link("linkedin", linkedin)],
        ],
      };
    case "neofetch": {
      // the logo is the sparsity pattern of a Cholesky factor L: supernodes in colour, fill in orange
      const pat = [
        "a",
        "aa",
        "aaa",
        ".b.b",
        "..bbb",
        "a..fbb",
        ".a.cffc",
        "..ff.ccc",
        "f.fd.fcdd",
        ".a.d.f.ddd",
        "fff.ffffddy",
        ".fff.fcfdyyy",
      ];
      const col: Record<string, string> = { a: "b", b: "g", c: "m", d: "cy", y: "y", f: "c" };
      const W = 13;
      const logo: Line[] = pat.map(r => [
        d(" "),
        ...[...r.padEnd(W, " ")].map(ch =>
          ch === "." ? d("· ") : ch === " " ? d("  ") : ({ t: "■ ", c: col[ch] } as Seg)
        ),
        d("  "),
      ]);
      const up = Math.round(performance.now() / 1000);
      const uptime = up < 60 ? `${up} s on this page` : `${Math.floor(up / 60)} min ${up % 60} s on this page`;
      const theme = document.documentElement.dataset.theme === "light" ? "light" : "dark";
      const info: Line[] = [
        [k("itay", "c"), d("@"), k("gatas", "c")],
        [d("──────────────────────")],
        [k("OS         "), "Ph.D., year 1 · UF Mechanical & Aerospace"],
        [k("Host       "), "GATAS Lab · AFOSR CODAC Center"],
        [k("Kernel     "), "CUDA 12.8 · Julia 1.11 · C++20"],
        [k("Shell      "), "zsh, julia --project"],
        [k("GPU        "), "NVIDIA B200 (HiPerGator) · RTX 5060"],
        [k("Packages   "), "PATHPACK.jl · CliqueTrees.jl · CellularSheaves.jl"],
        [k("Resolution "), `${innerWidth}×${innerHeight} · ${theme} theme`],
        [k("Uptime     "), uptime],
        [k("Location   "), "Gainesville, FL"],
        [k("Status     "), { t: "open to Summer 2027 internships", c: "c" }],
        [],
        [k("Pets       "), "Denki, Toby  ", cmd("ls ~/cats")],
      ];
      const palette: Line = ["w", "d", "b", "g", "m", "cy", "y", "c"].map(c => ({ t: "███", c }) as Seg);
      const rows = Math.max(logo.length, info.length);
      const out: Line[] = [];
      for (let r = 0; r < rows; r++) out.push([...(logo[r] ?? [d(" ".repeat(2 * W + 3))]), ...(info[r] ?? [])]);
      out.push([d(" ".repeat(2 * W + 3)), ...palette]);
      out.push([d(" ".repeat(2 * W + 3)), d("logo: a Cholesky factor. colours = supernodes, orange = fill")]);
      return { lines: out };
    }
    case "ls":
      if (/cats/.test(arg)) return { lines: [[k("denki.jpg", "b"), d("   "), k("toby.jpg", "b"), d("   try "), cmd("cat denki")]] };
      return {
        lines: [
          ...projects.map(p => [k(pad(p.name, 15), "b"), d(pad(p.one, 62)), cmd("open", "open " + p.name)] as Line),
          [d("try "), cmd("open emendo"), d(" or a demo: "), cmd("nd knot")],
        ],
      };
    case "open":
    case "cat": {
      if (/^(~\/cats\/?)?(denki|toby|cats)(\.jpg)?$/.test(arg)) return {
        figure: { src: "media/denki-toby.webp", mask: "media/masks/denki-toby.png", alt: "Denki and Toby, rendered in ASCII", ratio: 4 / 3 },
        lines: [
          [k("Denki", "hl"), d(" and "), k("Toby", "hl")],
          [d("chief morale officers. unpaid. frequently asleep on the keyboard.")],
          [],
          [d("there may also be a third cat on this site. it's shy.")],
        ],
      };
      if (!arg) return summonCat("summon");
      const p = projects.find(p => p.name === arg || p.name.startsWith(arg));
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
    case "cloth":
    case "fabric":
      return { demo: clothDemo };
    case "sheaf":
    case "sheaves":
      return { demo: sheafDemo };
    case "armor":
    case "robot":
      return { demo: armorDemo };
    case "fleet":
    case "formation":
      return { demo: rest[0] === "mpc" ? fleetMpcDemo : fleetDemo };
    case "teams":
      return { demo: fleetMpcDemo };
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
      if (/^hire( itay)?$/.test(arg))
        return {
          lines: [
            [d("[sudo] password for recruiter: ********")],
            [k("✓ ", "hl"), "request accepted. Itay is open to Summer 2027 research internships."],
            [d("  next: "), link("email him ↗", "mailto:itaykadosh@ufl.edu"), d("  ·  "), cmd("cv"), d("  ·  "), cmd("papers")],
          ],
        };
      if (arg.startsWith("rm")) return { lines: [[d("nice try.")]] };
      return { lines: [["itay is not in the sudoers file. This incident will be reported."], [d("(recruiters: try "), cmd("sudo hire itay"), d(")")]] };
    case "rm":
      return { lines: [[d("rm: permission denied. the solvers are load-bearing.")]] };
    case "man":
      if (/^itay$/.test(arg))
        return {
          lines: [
            [k("ITAY(1)", "b"), d("                    User Commands                    "), k("ITAY(1)", "b")],
            [],
            [k("NAME", "b")],
            ["     itay — Ph.D. student, GPU sparse solvers, robots that use them"],
            [k("SYNOPSIS", "b")],
            ["     itay [--solve] [--factor] [--update-in-place] ", d("problem")],
            [k("DESCRIPTION", "b")],
            ["     Finds the structure in a problem, then exploits it. Reads graphs,"],
            ["     writes CUDA, occasionally deploys to a robot."],
            [k("OPTIONS", "b")],
            ["     --coffee    required for operation"],
            ["     --cats      see ", cmd("ls ~/cats")],
            [k("SEE ALSO", "b")],
            ["     ", cmd("whoami"), d(", "), cmd("papers"), d(", "), cmd("cv"), d(", "), cmd("neofetch")],
            [k("BUGS", "b")],
            ["     Will explain fill-reducing orderings at parties."],
          ],
        };
      return { lines: [[d(arg ? `No manual entry for ${arg}. try ` : "What manual page do you want? try "), cmd("man itay")]] };
    case "pwd":
      return { lines: [["/home/itay/gatas"]] };
    case "date":
      return { lines: [[new Date().toString().replace(/ \(.*\)$/, "")]] };
    case "uname":
      return { lines: [[arg.includes("a") ? "Itay 6.0-phd #1 SMP PREEMPT_DYNAMIC UF-MAE x86_64 CUDA/12.8 GNU/Linux" : "Itay"]] };
    case "echo":
      return { lines: [[rest.join(" ")]] };
    case "which":
      return { lines: [[arg ? `/usr/local/bin/${rest[0]}` : d("usage: which <command>")]] };
    case "uptime": {
      const up = Math.round(performance.now() / 1000);
      return { lines: [[` ${new Date().toTimeString().slice(0, 8)} up ${Math.floor(up / 60)} min, 1 user, load average: 0.92, 0.88 (solver), 0.07 (coffee)`]] };
    }
    case "df":
      return {
        lines: [
          [k("Filesystem      Size  Used Avail Use% Mounted on", "d")],
          ["/dev/brain      100G   97G    3G  97% /"],
          ["/dev/papers      12G   11G    1G  92% /home/itay/submitted"],
          ["tmpfs           2.0G  2.0G     0 100% /tmp/ideas"],
        ],
      };
    case "free":
      return { lines: [[k("               total     used     free", "d")], ["Mem:           16Gi     15Gi    1.0Gi  (julia precompiling)"], ["Swap:           0B       0B       0B"]] };
    case "ps":
    case "top":
    case "htop":
      return {
        lines: [
          [k("  PID USER   %CPU %MEM COMMAND", "d")],
          ["    1 itay   92.0 61.3 ", k("solver.jl", "c"), d("  --ordering=nested-dissection")],
          ["   42 itay    5.1  2.2 ", k("cat", "y"), d("  (asleep on the keyboard)")],
          ["  137 itay    2.4  0.9 coffee"],
          ["  404 itay    0.4  0.1 sleep"],
          ["  777 itay    0.1  0.0 ", k("apply --internship=summer-2027", "g")],
        ],
      };
    case "kill":
      return { lines: [[d("kill: (1) - Operation not permitted. the solver must run.")]] };
    case "nvidia-smi":
      return {
        lines: [
          [d("+-----------------------------------------------------------------------------+")],
          [d("| "), "NVIDIA-SMI 570.86       Driver Version: 570.86       CUDA Version: 12.8 ", d("|")],
          [d("|-------------------------------+----------------------+----------------------|")],
          [d("| "), "GPU  Name                     ", d("| "), "Memory-Usage        ", d("| "), "GPU-Util  Compute ", d("|")],
          [d("| "), k("  0  NVIDIA B200               ", "g"), d("| "), "176GiB / 180GiB     ", d("| "), k("   100%   ", "c"), "Default ", d("|")],
          [d("+-----------------------------------------------------------------------------+")],
          [d("| "), "Processes:                                                                  ", d("|")],
          [d("| "), "  PID   Type   Process name                                  GPU Memory   ", d("|")],
          [d("| "), "  4821     C   ./nested_dissection --graph road_usa          ", k("  98GiB", "y"), "     ", d("|")],
          [d("| "), "  4822     C   ./cholesky_update --in-place                  ", k("  76GiB", "y"), "     ", d("|")],
          [d("| "), "  4823     G   ./this-website                                ", k("   2GiB", "y"), "     ", d("|")],
          [d("+-----------------------------------------------------------------------------+")],
          [d("(illustrative. see "), cmd("nd knot"), d(" for a real ordering)")],
        ],
      };
    case "git":
      if (arg.startsWith("log"))
        return {
          lines: (
            [
              ["a1f3c9e", "Aug 2026", "feat: start Ph.D. at UF, GATAS Lab (advisor: James Fairbanks)"],
              ["7d02b41", "May 2026", "release: B.S. Computer Science + B.S. Applied Mathematics, UT Dallas"],
              ["e55a0c2", "May 2025", "feat: NSF REU at Clemson, mental fatigue and task rotation"],
              ["3b9e7f0", "2025", "award: Undergraduate Research Scholar Award, UT Dallas"],
              ["c41d8a6", "Jul 2024", "feat: join IRVL, robot perception with Yu Xiang"],
              ["0f6b2d9", "Jan 2024", "init: transfer to UT Dallas"],
              ["9a7e113", "2023", "chore: undergraduate math research at Collin College"],
            ] as const
          ).flatMap(([h, when, msg], i) => [
            [k("commit " + h, "y"), ...(i === 0 ? [d(" (HEAD -> main, origin/phd)")] : [])],
            [d("Date:   " + when)],
            ["    " + msg],
            [],
          ] as Line[]),
        };
      if (arg.startsWith("status")) return { lines: [["On branch phd"], ["Your branch is ahead of 'origin/undergrad' by 1 degree."], [d("nothing to commit, working tree clean (for once)")]] };
      if (arg.startsWith("push")) return { lines: [[d("remote: permission denied. "), cmd("sudo hire itay"), d(" instead?")]] };
      return { lines: [[d("usage: git log · git status")]] };
    case "make": {
      if (!/internship|offer|hire/.test(arg)) return { lines: [[d(arg ? `make: *** No rule to make target '${arg}'. try ` : "make: *** No targets. try "), cmd("make internship")]] };
      return {
        lines: [
          [d("cc -O3 -march=phd -o internship itay.c")],
          [d("  [ 14%] linking "), "C++ · CUDA · Julia · Python"],
          [d("  [ 33%] linking "), "sparse direct methods · graph orderings"],
          [d("  [ 51%] linking "), "multi-agent MPC · cellular sheaves"],
          [d("  [ 70%] linking "), "robot perception (RPX, IRVL)"],
          [d("  [ 88%] linking "), "Fetch · SO-101 · Isaac Lab · ROS"],
          [k("  [100%] built target internship", "g"), d("  (0 errors, 0 warnings, 1 eager intern)")],
          [d("  available: "), k("Summer 2027", "c"), d(" · next: "), cmd("cv"), d(" · "), link("email ↗", "mailto:itaykadosh@ufl.edu")],
        ],
      };
    }
    case "ping":
      return {
        lines: [
          [`PING ${arg || "itay"} (itaykadosh@ufl.edu): 56 data bytes`],
          ...[0.8, 1.1, 0.9].map((t, i) => [d(`64 bytes from gainesville.fl: icmp_seq=${i} ttl=64 time=${t} ms`)] as Line),
          ["usually replies within a day. ", link("email him ↗", "mailto:itaykadosh@ufl.edu")],
        ],
      };
    case "ssh":
      if (/^(\S+@)?(hpg|hipergator)(\.rc\.ufl\.edu)?$/.test(arg))
        return {
          lines: [
            [d(`visitor@${arg.replace(/^\S+@/, "")}'s password: ********`)],
            [d("Permission denied, please try again.")],
            [d("Duo push sent to Itay's phone... "), k("denied", "c"), d(" (he's in a meeting with his matrices)")],
            [d("the B200s are busy factoring. peek with "), cmd("nvidia-smi"), d(" instead.")],
          ],
        };
      return { lines: [[d(`ssh: connect to host ${arg || "localhost"} port 22: Connection refused. nice try.`)]] };
    case ":q":
    case ":wq":
    case ":q!":
      return { lines: [[d("you're not in vim. but respect.")]] };
    case "shutdown":
    case "reboot":
      return { lines: [[d("shutdown: the cats would not allow it.")]] };
    case "mkdir":
    case "touch":
    case "mv":
    case "cp":
    case "chmod":
      return { lines: [[d(`${c}: read-only file system. it's a website.`)]] };
    case "cowsay":
    case "catsay": {
      const quips = [
        "have you tried a better ordering?",
        "fill-in is just a matrix's way of saying hello.",
        "mrrp. he's open to Summer 2027 internships.",
        "nested dissection: divide, conquer, nap.",
        "I knocked your sparse matrix off the desk.",
      ];
      const msg = (rest.join(" ") || quips[Math.floor(Math.random() * quips.length)]).slice(0, 120);
      const words = msg.split(/\s+/), rows: string[] = [];
      for (const w of words) {
        if (rows.length && (rows[rows.length - 1] + " " + w).length <= 39) rows[rows.length - 1] += " " + w;
        else rows.push(w);
      }
      const W = Math.max(...rows.map(r => r.length));
      const bubble = rows.length === 1
        ? [`< ${rows[0]} >`]
        : rows.map((r, i) => `${i === 0 ? "/" : i === rows.length - 1 ? "\\" : "|"} ${r.padEnd(W)} ${i === 0 ? "\\" : i === rows.length - 1 ? "/" : "|"}`);
      const art = c === "catsay"
        ? ["   \\", "    \\    /\\_/\\", "     \\  ( o.o )", "         > ^ <", "        (  |  )_/", "         ^^ ^^"]
        : ["        \\   ^__^", "         \\  (oo)\\_______", "            (__)\\       )\\/\\", "                ||----w |", "                ||     ||"];
      return {
        lines: [
          [" " + "_".repeat(W + 2)],
          ...bubble.map(b => [b] as Line),
          [" " + "-".repeat(W + 2)],
          ...art.map(a => [c === "catsay" ? k(a, "y") : a] as Line),
        ],
      };
    }
    case "yarn":
      return summonCat("yarn");
    case "treat":
    case "treats":
      return summonCat("treats");
    case "coffee":
    case "brew":
      return { lines: [[k("418", "hl"), d(" I'm a teapot.")]] };
    case "vim":
    case "emacs":
      return { lines: [[d("this terminal only speaks sparse. try "), cmd("help")]] };
    default:
      // anything that isn't a command goes to the assistant ("hi", "show me the robot", …)
      if (hasAssistant || rest.length >= 2) return { async: () => ask(input) };
      return { lines: [[`${c}: command not found · try `, cmd("help"), d(" or just ask a question")]] };
  }
}

/** the shy third cat: only around on desktop, and only when it has been let out (?cat=desk) */
function summonCat(what: "summon" | "yarn" | "treats"): Result {
  let here = false;
  try {
    here = !!localStorage.getItem("cat-dev") && window.innerWidth >= 768 && !window.matchMedia("(pointer: coarse)").matches;
  } catch {
    here = false;
  }
  if (!here) return { lines: [[d(what === "summon" ? "no cat here right now. it's shy (and still in the workshop)." : "you hold it out. nobody comes. the cat is still in the workshop.")]] };
  window.dispatchEvent(new CustomEvent("yarncat:" + what, { detail: { x: window.innerWidth / 2, y: window.innerHeight * 0.6 } }));
  const say = { summon: "psst psst psst… something stirs in the margins.", yarn: "a ball of red yarn rolls onto the desk.", treats: "you shake the treat jar. ears perk up somewhere." }[what];
  return { lines: [[d(say)]] };
}
