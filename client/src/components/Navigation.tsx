import { Link, useLocation } from "wouter";
import { useMode } from "@/lib/mode";

const routes: [string, string][] = [
  ["/research", "Research"],
  ["/publications", "Publications"],
  ["/about", "About"],
  ["/cv", "CV"],
];

// in plain mode the site is one page: the links are anchors into it
const PLAIN: [string, string][] = [
  ["#research", "Research"],
  ["#publications", "Publications"],
  ["#experience", "About"],
  ["/cv", "CV"],
];

export default function Navigation() {
  const [location, navigate] = useLocation();
  const { mode, setMode, ready, theme, setTheme } = useMode();
  const pick = (m: "terminal" | "plain") => {
    setMode(m);
    if (location !== "/") navigate("/");
  };
  const current = (path: string) =>
    location === path ||
    (path === "/research" && location.startsWith("/research/")) ||
    (path === "/about" && location === "/experience");
  return (
    <header className="site-header">
      <a className="skip-link" href="#main">
        Skip to content
      </a>
      <nav aria-label="Primary navigation">
        <Link href="/" className="home-link" aria-current={location === "/" ? "page" : undefined}>
          Itay Kadosh
        </Link>
        <span className="nav-right">
        <span className={"mode-toggle" + (ready ? "" : " pending")} role="group" aria-label="Site mode">
          <span className={"mode-thumb " + mode} aria-hidden="true" />
          <button aria-pressed={mode === "terminal"} onClick={() => pick("terminal")}>
            <span aria-hidden="true">✦</span> fun
          </button>
          <button aria-pressed={mode === "plain"} onClick={() => pick("plain")}>
            <span aria-hidden="true">¶</span> plain
          </button>
        </span>
        <button
          className={"theme-toggle" + (ready ? "" : " pending")}
          onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
          aria-label={theme === "dark" ? "Switch to light theme" : "Switch to dark theme"}
          title={theme === "dark" ? "Light" : "Dark"}
        >
          <span aria-hidden="true">{theme === "dark" ? "☀" : "☾"}</span>
        </button>
        <span className="nav-links">
          {mode === "plain"
            ? PLAIN.map(([href, label]) =>
                href.startsWith("#") ? (
                  <a key={href} href={(location === "/" ? "" : "/") + href}>
                    {label}
                  </a>
                ) : (
                  <Link key={href} href={href} aria-current={current(href) ? "page" : undefined}>
                    {label}
                  </Link>
                )
              )
            : routes.map(([path, label]) => (
                <Link key={path} href={path} aria-current={current(path) ? "page" : undefined}>
                  {label}
                </Link>
              ))}
        </span>
        </span>
      </nav>
    </header>
  );
}
