// Natural-language questions about Itay. By default this answers from a small
// knowledge base built from the site's own data (no network, nothing invented).
// If VITE_ASK_ENDPOINT is set at build time, the question and the same facts are
// sent to that endpoint (a server-side proxy that holds any LLM key) and its
// answer is shown instead; on any failure it falls back to the local answer.

import { asset, cv, profile, research, PublicationStatus } from "@/data/research";
import { COMMANDS } from "./commands";
import type { Line, Seg } from "./commands";
import { cvFacts } from "./cvFacts";

type Fact = { keys: string; text: string; more?: Seg[] };

const cmd = (t: string): Seg => ({ t, cmd: t });
const link = (t: string, href: string): Seg => ({ t, href });
const d = (t: string): Seg => ({ t, c: "d" });

function facts(): Fact[] {
  const out: Fact[] = [
    {
      keys: "who are you itay kadosh about yourself introduce background phd student",
      text: "Itay Kadosh is a first-year Ph.D. student in Mechanical & Aerospace Engineering at the University of Florida, in James Fairbanks's GATAS Lab. He builds GPU sparse solvers (orderings, factorizations that update in place) and the control and robotics problems they make fast.",
      more: [d("see "), cmd("whoami"), d(" · "), cmd("ls")],
    },
    {
      keys: "internship hire hiring looking available summer 2027 job work position recruit opportunity",
      text: "Yes, he's looking for a Summer 2027 research internship, in robotics, ML, or HPC / GPU computing.",
      more: [link("cv ↗", asset(cv.file)), d(" · "), link(profile.email, "mailto:" + profile.email)],
    },
    {
      keys: "education school university degree undergrad undergraduate ut dallas utd graduated college study studied major",
      text: "B.S. in Computer Science and B.S. in Applied Mathematics from UT Dallas (May 2026, magna cum laude), where he did robot perception research with Yu Xiang. Now a Ph.D. student at UF (since Aug 2026).",
    },
    {
      keys: "advisor adviser lab supervisor professor fairbanks gatas group",
      text: "His advisor is James Fairbanks; he's in the GATAS Lab at UF. At UT Dallas he worked with Yu Xiang in the IRVL lab.",
      more: [link("James Fairbanks ↗", "https://www.jpfairbanks.com/")],
    },
    {
      keys: "contact email reach message linkedin github scholar",
      text: `Email ${profile.email}. He's also on GitHub, Google Scholar, and LinkedIn.`,
      more: [cmd("contact")],
    },
    {
      keys: "cv resume résumé",
      text: "His CV is a PDF on this site.",
      more: [link("cv.pdf ↗", asset(cv.file))],
    },
    {
      keys: "skills languages programming tools stack cuda julia python c++ know use",
      text: "Mostly CUDA C++, Julia (CUDA.jl), and Python; OpenMP; Isaac Lab and PyTorch for robot learning; CAD for hardware. Comfortable on HPC clusters (UF HiPerGator, B200 GPUs).",
    },
    {
      keys: "robot robotics robots hardware arm armor so-101 isaac rl reinforcement learning locomotion",
      text: "Robotics is a big part of his work: ARMoR, a passive omni-wheel base with an SO-101 arm that moves by pushing on the floor (PPO in Isaac Lab); IntelX indoor exploration; RPX, a robot-perception benchmark; and large-fleet formation control.",
      more: [cmd("armor"), d(" · "), cmd("explore"), d(" · "), cmd("fleet")],
    },
    {
      keys: "gpu sparse solver cholesky factorization ordering nested dissection research focus main work current now working",
      text: "Right now: GPU sparse direct methods. Nested-dissection ordering computed on the GPU (in progress), emendo for updating a sparse Cholesky factor in place on GPUs (3.3× faster than cuDSS refactorization on a B200), and an exact minimum-degree ordering in O(nm) time.",
      more: [cmd("nd knot"), d(" · "), cmd("update"), d(" · "), cmd("spy md")],
    },
    {
      keys: "hobby hobbies fun free time outside personal cats pets hiking skiing",
      text: "Outside the lab: hiking, skiing, and two cats, Denki and Toby.",
    },
    {
      keys: "where located location live based gainesville florida",
      text: "Gainesville, Florida.",
    },
    {
      keys: "papers publications published how many count list",
      text: `${research.filter(r => r.status !== PublicationStatus.InPreparation).length} papers and preprints so far, plus manuscripts in preparation, across sparse linear algebra, control, and robotics.`,
      more: [cmd("papers"), d(" · "), cmd("cd publications")],
    },
  ];
  for (const f of cvFacts)
    out.push({
      keys: (f.section + (f.section === "Education" ? " gpa grades degree school" : f.section === "Honors and Awards" ? " award awards honors scholarship" : "")).toLowerCase(),
      text: `From his CV (${f.section}): ${f.text}`,
      more: [{ t: "cv.pdf ↗", href: asset(cv.file) }],
    });
  for (const r of research)
    out.push({
      keys: [r.title, r.shortTitle ?? "", r.slug.replace(/-/g, " "), r.venue ?? ""].join(" ").toLowerCase(),
      text: `${r.shortTitle ?? r.title} ("${r.title}"; authors in order: ${r.authors.map(a => a.name + (a.equal ? " (equal contribution)" : "")).join(", ")}): ${r.summary}${r.detail ? " " + r.detail : ""}${r.contribution ? " " + thirdPerson(r.contribution) : ""} (${r.venue ?? r.year})`,
      more: r.links.slice(0, 2).flatMap((l, i) => [...(i ? [d(" · ")] : []), link(l.label.toLowerCase() + " ↗", l.href)]),
    });
  return out;
}

const thirdPerson = (t: string) => t.replace(/(^|[.;] )I /g, "$1Itay ").replace(/\bI /g, "he ").replace(/\bmy\b/g, "his").replace(/\bMy\b/g, "His");

const STOP = new Set("a an the is are was were do does did of in on at to for and or with what whats s who whom whose which how why when where can could would should you your he his him itay kadosh tell me about please i any have has this that it be favorite".split(" "));
const words = (s: string) =>
  s.toLowerCase().replace(/[^a-z0-9+#\s-]/g, " ").split(/\s+/).filter(w => w && !STOP.has(w));

let kb: Fact[] | null = null;

/** best matching facts, by weighted token overlap (rarer words count more) */
export function localAnswer(q: string): Fact[] {
  kb ??= facts();
  const qs = words(q);
  if (!qs.length) return [];
  const df = new Map<string, number>();
  const docs = kb.map(f => new Set(words(f.keys + " " + f.text)));
  for (const doc of docs) for (const w of doc) df.set(w, (df.get(w) ?? 0) + 1);
  const score = (doc: Set<string>, keys: Set<string>) =>
    qs.reduce((s, w) => {
      const hit = doc.has(w) || (w.length >= 4 && [...doc].some(x => x.length >= 4 && (x.startsWith(w) || w.startsWith(x))));
      return s + (hit ? Math.log(1 + kb!.length / (df.get(w) ?? 1)) * (keys.has(w) ? 2 : 1) : 0);
    }, 0);
  const ranked = kb
    .map((f, i) => [score(docs[i], new Set(words(f.keys))), f] as [number, Fact])
    .filter(([s]) => s > 1.2)
    .sort((a, b) => b[0] - a[0]);
  if (!ranked.length) return [];
  return ranked.filter(([s]) => s >= ranked[0][0] * 0.8).slice(0, 2).map(([, f]) => f);
}

export const looksLikeQuestion = (s: string) =>
  /\?\s*$/.test(s) || /^(who|what|where|when|why|how|does|do|is|are|can|could|tell|has|have|which|did|will)\b/i.test(s.trim());

const wrap = (text: string, width = 92): string[] => {
  const out: string[] = [];
  let line = "";
  for (const w of text.split(/\s+/)) {
    if ((line + " " + w).trim().length > width) (out.push(line), (line = w));
    else line = (line + " " + w).trim();
  }
  if (line) out.push(line);
  return out;
};

function render(fs: Fact[]): Line[] {
  if (!fs.length)
    return [
      [d("I don't have an answer for that one. Try asking about his research, robots, education, or internship plans,")],
      [d("or email him: "), link(profile.email, "mailto:" + profile.email)],
    ];
  const lines: Line[] = [];
  for (const f of fs) {
    lines.push(...wrap(f.text).map(l => [l] as Line));
    if (f.more?.length) lines.push([d("→ "), ...f.more]);
  }
  return lines;
}

const ENDPOINT = import.meta.env.VITE_ASK_ENDPOINT as string | undefined;
export const hasAssistant = !!ENDPOINT;

/** what each terminal command shows, so the model can run the right one for "show me…" requests */
const CATALOG: Record<string, string> = {
  help: "list every command",
  whoami: "a short bio",
  neofetch: "a profile card",
  ls: "list his projects",
  papers: "list his papers with links",
  cv: "his CV",
  contact: "email and profile links",
  "nd knot": "demo: nested-dissection ordering of a 3D knot mesh (GPU sparse ordering work)",
  "nd gear": "demo: nested-dissection ordering of a 3D gear mesh",
  "spy md": "demo: Cholesky fill with a minimum-degree ordering (exact minimum degree paper)",
  "spy natural": "demo: Cholesky fill with the natural ordering",
  update: "demo: updating a sparse Cholesky factor in place (emendo)",
  paths: "demo: algebraic path problems solved by sparse elimination (PATHPACK.jl)",
  cloth: "demo: interactive 3D cloth, an implicit (projective dynamics) step whose sparse Cholesky factor is updated in place when pins change or the cloth tears (emendo-style rank-one updates); grab, cut, wind",
  sheaf: "demo: multi-agent coordination on a cellular sheaf",
  armor: "demo: ARMoR, the omni-wheel base pushed by its SO-101 arm, in 3D",
  fleet: "demo: a fleet of drones flying between 3D formations, decided per team (the idea behind the team-reduction paper)",
  "fleet mpc": "demo: the real formation MPC with exact team reduction and its certificate, 96 vehicles, solved live",
  explore: "demo: IntelX-style indoor exploration with predicted coverage gain",
  rpx: "demo: RPX, robot perception as a scene changes",
  "cd research": "go to the research page",
  "cd publications": "go to the publications page",
  "cd about": "go to the about page",
  plain: "switch to the plain, single-page version of the site",
  clear: "clear the terminal",
};
/** hidden commands (not in help); the assistant is told to point people at them now and then */
const EGGS: Record<string, string> = {
  "sudo hire itay": "hidden easter egg: the recruiter shortcut; accepts the 'request' and links his email, CV and papers",
  "man itay": "hidden easter egg: a man page about Itay",
  "ls ~/cats": "hidden easter egg: lists his cats",
  "cat denki": "hidden easter egg: his cats Denki and Toby in colored ASCII",
  coffee: "hidden easter egg: 418 I'm a teapot",
  "make internship": "hidden easter egg: 'compiles' his skills into an internship build, ending with his CV and email",
  "git log": "hidden easter egg: his path so far as git commits",
  "nvidia-smi": "hidden easter egg: a joke GPU status table running his solvers",
  top: "hidden easter egg: what's running in his head",
  cowsay: "hidden easter egg: cowsay, except it's a cat ('cowsay <text>' or 'catsay <text>')",
};
const OPEN = ["gpu-ordering", "emendo", "min-degree", "pathpack", "sheaves", "armor", "intelx", "rpx"];
const catalog = () => [
  ...Object.entries(CATALOG)
    .filter(([c]) => COMMANDS.includes(c))
    .map(([c, what]) => `${c} — ${what}`),
  ...OPEN.map(p => `open ${p} — details and links for the ${p} project`),
  ...Object.entries(EGGS).map(([c, what]) => `${c} — ${what}`),
];

/** this visitor's conversation, so follow-ups ("and the second one?") work */
const convo: { role: "user" | "assistant"; content: string }[] = [];

const SITE_FACTS = [
  "This website has two modes: 'fun' (this terminal, ASCII demos, a cat) and 'plain' (a simple one-page academic site). Type 'plain' to switch. There is a light and a dark theme.",
  "The terminal runs live demos of his research; type 'help' to list them, or ask to see something.",
  "The terminal has hidden easter eggs that are not listed in help: 'sudo hire itay', 'make internship', 'man itay', 'git log', 'nvidia-smi', 'top', 'cowsay', 'ls ~/cats' then 'cat denki', and 'coffee' (plus the usual Linux commands like pwd, uname -a, df -h, ping itay). Visitors rarely find them, so point to one when it fits, as a TRY (never RUN unless asked): 'sudo hire itay' or 'make internship' when someone mentions hiring, recruiting, internships or contacting him; 'git log' when someone asks about his background or path; 'nvidia-smi' when GPUs or HPC come up; 'cat denki' or 'ls ~/cats' when cats or pets come up; 'man itay' when someone asks who he is or what he is like; any of them when someone says hi, asks what they can do here, or asks for something fun or hidden. Don't push one in every answer.",
];

/** What the ask worker grounds its answers in. The worker keeps its own copy (proxy/ask-context.json,
 *  regenerated with `npm run ask:context`, checked by tests) and ignores anything a browser sends,
 *  so nobody can hand it their own instructions. */
export function askContext() {
  kb ??= facts();
  return { facts: [...SITE_FACTS, ...kb.map(f => f.text)], commands: catalog() };
}

export type AskResult = { lines: Line[]; next?: string };

export async function ask(q: string): Promise<AskResult> {
  const local = localAnswer(q);
  if (!ENDPOINT) return { lines: render(local) };
  try {
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        question: q.slice(0, 600),
        history: convo.slice(-6),
      }),
      signal: AbortSignal.timeout(20000),
    });
    if (!res.ok) throw new Error(String(res.status));
    const { answer, run, suggest } = (await res.json()) as { answer?: string; run?: string; suggest?: string };
    if (!answer && !run) throw new Error("empty");
    convo.push({ role: "user", content: q.slice(0, 600) }, { role: "assistant", content: (answer ?? "") + (run ? `\nRUN: ${run}` : suggest ? `\nTRY: ${suggest}` : "") });
    const lines: Line[] = (answer ?? "").split(/\n+/).filter(Boolean).flatMap(p => wrap(p)).map(l => [l] as Line);
    if (run) lines.push([d("→ running "), cmd(run)]);
    else if (suggest) lines.push([d("→ try "), cmd(suggest)]);
    return { lines, next: run };
  } catch {
    return { lines: render(local) };
  }
}
