import { GitHubIcon, LinkedInIcon, ScholarIcon } from "@/components/SocialLinks";
import { Route, Switch, useLocation, Link } from "wouter";
import { useEffect, useRef, useState } from "react";
import ErrorBoundary from "./components/ErrorBoundary";
import Navigation from "./components/Navigation";
import Home from "./pages/Home";
import Research from "./pages/Research";
import RPX from "./pages/RPX";
import Software from "./pages/Software";
import Publications from "./pages/Publications";
import About from "./pages/About";
import CV from "./pages/CV";
import { ResourceLinks } from "./components/ResearchContent";
import { profile, research } from "./data/research";
import { origin, pageMetadata } from "./data/pages";
import { installAnalytics, trackPageView } from "./utils/analytics";
import NotFound from "./pages/NotFound";
import { ModeProvider, useMode } from "./lib/mode";
import PlainSite from "./pages/PlainSite";
import YarnCat from "./components/YarnCat";
import TerminalDock from "./terminal/TerminalDock";
import { asset, cv } from "./data/research";
function LegacyUpdate() {
  const [path] = useLocation();
  const r = research.find(record => record.slug === "autox-semmap")!;
  const isAutoX = path === "/updates/autox-semmap";
  return (
    <article className="page">
      <h1>{isAutoX ? r.shortTitle : "This update has moved"}</h1>
      <p>
        {isAutoX ? (
          <>
            {r.venue}. <ResourceLinks links={r.links} />
          </>
        ) : (
          "Old update pages were retired."
        )}{" "}
        See the <Link href="/research">research page</Link> or the{" "}
        <Link href="/">home page</Link>.
      </p>
    </article>
  );
}
/** routes that stay their own page in plain mode; everything else is the one long page */
const OWN_PAGE = ["/cv", "/research/rpx", "/updates/"];
const PLAIN_ANCHOR: Record<string, string> = {
  "/research": "research",
  "/publications": "publications",
  "/about": "experience",
  "/experience": "experience",
  "/software": "software",
};

function Body({ path }: { path: string }) {
  const { mode, ready } = useMode();
  const [catConcept] = useState(catDev);
  const plainPage = mode === "plain" && !OWN_PAGE.some(p => path.startsWith(p));
  useEffect(() => {
    // wait until the saved mode is known, or the plain page scrolls before fun mode replaces it
    if (!plainPage || !ready) return;
    const id = PLAIN_ANCHOR[path];
    if (id) requestAnimationFrame(() => document.getElementById(id)?.scrollIntoView());
  }, [plainPage, path, ready]);
  if (plainPage) return <PlainSite />;
  return (
    <>
      {mode === "terminal" && catConcept && <YarnCat path={path} />}
      <main id="main" tabIndex={-1}>
        <Switch>
          <Route path="/" component={Home} />
          <Route path="/research/rpx" component={RPX} />
          <Route path="/research" component={Research} />
          <Route path="/publications" component={Publications} />
          <Route path="/about" component={About} />
          <Route path="/experience" component={About} />
          <Route path="/software" component={Software} />
          <Route path="/cv" component={CV} />
          <Route path="/updates/:slug" component={LegacyUpdate} />
          <Route component={NotFound} />
        </Switch>
      </main>
      <SiteFooter />
      <TerminalDock />
    </>
  );
}

/** the cat is still in the workshop: two prototypes, only with ?cat=desk or ?cat=diorama
 *  (remembered in localStorage "cat-dev"); any other ?cat= value turns it off again */
type CatConcept = "desk" | "diorama";
function catDev(): CatConcept | null {
  try {
    const q = new URLSearchParams(location.search).get("cat");
    if (q !== null) {
      if (q === "desk" || q === "diorama") localStorage.setItem("cat-dev", q);
      else localStorage.removeItem("cat-dev");
    }
    // a desktop toy: nothing of it is mounted (or loaded) on narrow or touch-first screens
    if (window.innerWidth < 768 || window.matchMedia("(pointer: coarse)").matches) return null;
    const v = localStorage.getItem("cat-dev");
    return v === "desk" || v === "diorama" ? v : null;
  } catch {
    return null;
  }
}

function SiteFooter() {
  return (
      <footer className="site-footer">
        <div className="footer-inner">
          <div>
            <h2>Get in touch</h2>
            <a className="footer-mail" href={"mailto:" + profile.email}>
              {profile.email} <span aria-hidden="true">→</span>
            </a>
            <p className="muted" style={{ marginTop: 10, fontSize: "0.9rem" }}>
              Happy to talk about internships, sparse solvers, robots, or anything
              on this page.
            </p>
          </div>
          <div>
            <h2>Site</h2>
            <ul>
              <li><Link href="/">Home</Link></li>
              <li><Link href="/research">Research</Link></li>
              <li><Link href="/publications">Publications</Link></li>
              <li><Link href="/about">About</Link></li>
              <li><a href={asset(cv.file)}>CV (PDF)</a></li>
            </ul>
          </div>
          <div>
            <h2>Elsewhere</h2>
            <ul>
              {profile.links.map(l => (
                <li key={l.href}>
                  <a href={l.href} className="footer-icon-link">
                    {l.label === "GitHub" ? <GitHubIcon size={15} /> : l.label === "LinkedIn" ? <LinkedInIcon size={15} /> : <ScholarIcon size={15} />}
                    {l.label}
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
        <div className="footer-base mono">
          <span>© 2026 Itay Kadosh · Gainesville, FL</span>
          <span>Updated December 2026</span>
          <span>
            Cat adapted from{" "}
            <a href="https://poly.pizza/m/DJ9rpAhrh3">“Cat” by J-Toastie</a>,{" "}
            <a href="https://creativecommons.org/licenses/by/3.0/">CC BY 3.0</a>
          </span>
        </div>
      </footer>
  );
}

export default function App() {
  const [location] = useLocation();
  const previousPath = useRef<string | null>(null);
  const path = location.split("#")[0].replace(/\/$/, "") || "/";
  useEffect(() => {
    if (previousPath.current !== null && previousPath.current !== path)
      document.getElementById("main")?.focus({ preventScroll: true });
    previousPath.current = path;
    const meta = pageMetadata(path);
    document.title = meta.title;
    const tags = [
      ['meta[name="description"]', "content", meta.description],
      ['meta[property="og:title"]', "content", meta.title],
      ['meta[property="og:description"]', "content", meta.description],
      ['meta[name="twitter:title"]', "content", meta.title],
      ['meta[name="twitter:description"]', "content", meta.description],
      ['meta[property="og:url"]', "content", origin + path],
      ['link[rel="canonical"]', "href", origin + path],
    ];
    tags.forEach(([selector, attr, value]) =>
      document.querySelector(selector)?.setAttribute(attr, value)
    );
    const hash = decodeURIComponent(window.location.hash.slice(1));
    if (hash) document.getElementById(hash)?.scrollIntoView();
    else window.scrollTo({ top: 0, behavior: "instant" });
    installAnalytics();
    trackPageView(path, meta.title);
  }, [path]);
  return (
    <ErrorBoundary>
      <ModeProvider>
      <Navigation />
      <Body path={path} />
      </ModeProvider>
    </ErrorBoundary>
  );
}
