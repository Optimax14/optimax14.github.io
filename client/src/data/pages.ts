export const origin = "https://optimax14.github.io";
export const pages: Record<string, { title: string; description: string }> = {
  "/": {
    title: "Itay Kadosh · GPU sparse solvers, multi-agent control & robot perception",
    description:
      "Itay Kadosh is a Ph.D. student at the University of Florida building fast, provably sound algorithms: GPU sparse solvers, certified planning for large robot fleets, and robot perception. Open to Summer 2027 research internships.",
  },
  "/research": {
    title: "Research & software · Itay Kadosh",
    description:
      "Sparse and GPU scientific computing, large-scale multi-agent control, and robot perception: PATHPACK.jl, emendo, formation MPC, RPX, persistent semantic mapping, IntelX and ARMoR.",
  },
  "/research/rpx": {
    title: "RPX · Same Scene, Different Story · Itay Kadosh",
    description:
      "A real-world robot-perception benchmark: scene phases, official showcase, accuracy and robustness findings, and task-specific evaluation tools.",
  },
  "/publications": {
    title: "Publications · Itay Kadosh",
    description:
      "Papers, preprints and manuscripts in robotics, control and scientific computing, with code and data links.",
  },
  "/software": {
    title: "Research software · Itay Kadosh",
    description:
      "emendo, PATHPACK.jl, CellularSheaves.jl, CliqueTrees.jl and the RPX toolkit: GPU and Julia research software.",
  },
  "/about": {
    title: "About & experience · Itay Kadosh",
    description:
      "Background, experience, education and skills: UF GATAS Lab, UT Dallas IRVL, Clemson REU and Handshake AI.",
  },
  "/experience": {
    title: "Experience · Itay Kadosh",
    description:
      "Research experience in scientific computing, robotics, and scientific AI evaluation.",
  },
  "/cv": {
    title: "Curriculum vitae · Itay Kadosh",
    description:
      "Itay Kadosh's CV (December 2026): view online or download the PDF.",
  },
};
export const legacyPaths = [
  "/updates/aurora",
  "/updates/zephyr",
  "/updates/solstice",
  "/updates/nova",
  "/updates/autox-semmap",
];
/** GitHub Pages answers /foo with a 301 to /foo/, so canonical URLs end in a slash. */
export const canonicalUrl = (path: string) =>
  origin + (path === "/" ? "/" : path.replace(/\/?$/, "/"));
export function pageMetadata(path: string) {
  return (
    pages[path] ?? {
      title: "Research updates · Itay Kadosh",
      description: pages["/research"].description,
    }
  );
}
