// Lets any part of the page run a command in the terminal. The home page
// terminal registers as the primary target; elsewhere the dock opens one.

type Handler = (cmd: string) => void;
let primary: Handler | null = null;
let dock: Handler | null = null;

export function registerTerminal(h: Handler, kind: "primary" | "dock") {
  if (kind === "primary") primary = h;
  else dock = h;
  return () => {
    if (kind === "primary" && primary === h) primary = null;
    if (kind === "dock" && dock === h) dock = null;
  };
}

export function runInTerminal(cmd: string) {
  (primary ?? dock)?.(cmd);
}
