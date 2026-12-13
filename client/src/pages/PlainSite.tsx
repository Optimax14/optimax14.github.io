// Plain mode: one continuous, classic academic homepage.
// Every fact here is read from client/src/data; nothing is restated by hand
// except image choices and section labels.
import SocialLinks from "@/components/SocialLinks";
import ThemedLogo from "@/components/ThemedLogo";
import type { ReactNode } from "react";
import { ResultLine } from "@/components/ResearchContent";
import {
  asset,
  cv,
  education,
  experience,
  honors,
  ongoing,
  profile,
  projects,
  research,
  software,
  threads,
  updates,
  type ResearchLink,
  type ResearchRecord,
} from "@/data/research";
import { cvHeader, cvPublicationGroups } from "@/data/cv";
import "@/styles/plain.css";
import { ZoomImg } from "@/components/Lightbox";

const ME = "Itay Kadosh";
const byId = (slug: string) => research.find(r => r.slug === slug);

/** Site-relative paths go through asset(); external URLs are left alone. */
const href = (h: string) => (/^[a-z]+:/i.test(h) ? h : asset(h));
const external = (h: string) => /^https?:/i.test(h);

function A({ to, children }: { to: string; children: ReactNode }) {
  const ext = external(to);
  return (
    <a href={href(to)} {...(ext ? { target: "_blank", rel: "noreferrer" } : {})}>
      {children}
    </a>
  );
}

function LinkRow({ links }: { links: ResearchLink[] }) {
  if (!links.length) return null;
  return (
    <p className="ps-links">
      {links.map((l, i) => (
        <span key={l.label}>
          {i > 0 && <span className="ps-sep" aria-hidden="true"> / </span>}
          <A to={l.href}>{l.label.toLowerCase()}</A>
        </span>
      ))}
    </p>
  );
}

function Authors({ record }: { record: ResearchRecord }) {
  return (
    <p className="ps-authors">
      {record.authors.map((a, i) => (
        <span key={a.name}>
          {i > 0 && ", "}
          {a.name === ME ? <strong>{a.name}</strong> : a.name}
          {a.equal && <sup>*</sup>}
        </span>
      ))}
    </p>
  );
}

/* ---------- image choices (newest assets first) ---------- */

// Figures that also ship smaller copies ("-360.webp", "-800.webp"), with the original's width.
// Thumbnails show at 168 px (full width on phones), so the full figure was 5–10× the bytes.
const SMALL: Record<string, [number, number]> = {
  "research/rpx/clutter.webp": [360, 768],
  "research/pathpack/fig1.webp": [360, 1092],
  "media/autox.webp": [360, 1000],
  "research/sheaves/hero.webp": [360, 1600],
  "research/intelx/fig1.webp": [360, 1043],
  "research/team-mpc/thumb.webp": [360, 1165],
  "research/hcore/legos.webp": [360, 1400],
  "research/rpx/teaser.webp": [800, 1600],
};
function srcSet(src: string) {
  const s = SMALL[src];
  return s ? `${asset(src.replace(/\.webp$/, `-${s[0]}.webp`))} ${s[0]}w, ${asset(src)} ${s[1]}w` : undefined;
}

type Thumb = { src: string; fit?: "cover" | "contain"; pos?: string; alt: string };
const thumbs: Record<string, Thumb> = {
  rpx: {
    src: "research/rpx/clutter.webp",
    alt: "RPX scene in its clutter phase with segmented objects",
  },
  pathpack: {
    src: "research/pathpack/fig1.webp",
    fit: "contain",
    alt: "Paper Fig. 1: graph paths and the matching triangular matrix factors",
  },
  "autox-semmap": {
    src: "media/autox.webp",
    alt: "Persistent semantic mapping system overview",
  },
  "cellular-sheaves": {
    src: "research/sheaves/hero.webp",
    pos: "50% 0%",
    alt: "Layered control architecture on a cellular sheaf (paper Fig. 1)",
  },
  intelx: {
    src: "research/intelx/fig1.webp",
    fit: "contain",
    alt: "IntelX paper Fig. 1: coverage-gain prediction, its angular components and the junction planner",
  },
  "formation-mpc": {
    src: "research/team-mpc/thumb.webp",
    fit: "contain",
    alt: "Paper Fig. 1: fleet graph, teams, team program, members copying the input",
  },
  "minimum-degree": {
    src: "media/sparsity.svg",
    fit: "contain",
    alt: "Cholesky fill of a grid Laplacian: natural vs. minimum-degree ordering",
  },
  "mental-fatigue": {
    src: "research/hcore/legos.webp",
    alt: "Research poster on mental fatigue and task rotation",
  },
};

function Thumbnail({ record }: { record: ResearchRecord }) {
  const t = thumbs[record.slug];
  if (t) {
    return (
      <div className={"ps-thumb" + (t.fit === "contain" ? " is-contain" : "")}>
        <ZoomImg
          src={asset(t.src)}
          srcSet={srcSet(t.src)}
          sizes="(max-width: 640px) 100vw, 168px"
          alt={t.alt}
          loading="lazy"
          style={t.pos ? { objectPosition: t.pos } : undefined}
        />
      </div>
    );
  }
  // No public figure (e.g. unreleased work): a quiet typographic tile.
  return (
    <div className="ps-thumb ps-thumb-text" aria-hidden="true">
      {record.highlight ? (
        <>
          <span className="ps-thumb-value">{record.highlight.value}</span>
          <span className="ps-thumb-label">{record.highlight.label}</span>
        </>
      ) : (
        <span className="ps-thumb-label">{record.shortTitle}</span>
      )}
    </div>
  );
}

function Paper({ record }: { record: ResearchRecord }) {
  const titleLink = record.links[0]?.href;
  return (
    <article className="ps-entry" id={record.slug}>
      <Thumbnail record={record} />
      <div className="ps-entry-body">
        <h3 className="ps-title">
          {titleLink ? <A to={titleLink}>{record.title}</A> : record.title}
        </h3>
        <Authors record={record} />
        <p className="ps-venue">
          <em>{record.venue}</em>
        </p>
        <ResultLine record={record} />
        <LinkRow links={record.links} />
        <p className="ps-summary">{record.summary}</p>
        {record.contribution && <p className="ps-note">{record.contribution}</p>}
      </div>
    </article>
  );
}

/* ---------- robots ---------- */

const intelx = byId("intelx");
const rpx = byId("rpx");
const armor = projects.find(p => p.slug === "armor");

type Robot = {
  key: string;
  name: string;
  meta: string;
  img: string;
  alt: string;
  text: string[];
  links: ResearchLink[];
};
const robots: Robot[] = [
  ...(armor
    ? [
        {
          key: "armor",
          name: armor.title,
          meta: `${armor.years} · ${armor.tools.join(", ")}`,
          img: armor.media.poster,
          alt: armor.media.alt,
          text: [armor.text],
          links: [],
        },
      ]
    : []),
  ...(intelx
    ? [
        {
          key: "intelx",
          name: intelx.shortTitle,
          meta: intelx.venue,
          img: "research/intelx/in-action-poster.webp",
          alt: "IntelX exploring KTH Small Office 1 in simulation: coverage-gain field, junctions and path",
          text: [intelx.summary, intelx.contribution ?? ""].filter(Boolean),
          links: intelx.links,
        },
      ]
    : []),
  ...(rpx
    ? [
        {
          key: "rpx",
          name: rpx.shortTitle,
          meta: rpx.venue,
          img: "research/rpx/teaser.webp",
          alt: "RPX unified benchmark: scene phases, tasks, single- and multi-object scenes, and data modalities",
          text: [rpx.detail ?? "", rpx.contribution ?? ""].filter(Boolean),
          links: rpx.links,
        },
      ]
    : []),
];

/* ---------- experience logos ---------- */

const expLogos: Record<string, { src: string; alt: string }> = {
  "University of Florida": { src: "logos/gatas-sq.png", alt: "GATAS Lab" },
  "Handshake AI": { src: "logos/handshake.png", alt: "Handshake" },
  "UT Dallas": { src: "logos/irvl-sq.png", alt: "IRVL, UT Dallas" },
  "Clemson University": { src: "logos/clemson.png", alt: "Clemson University" },
  "Collin College": { src: "logos/collin.png", alt: "Collin College" },
};
const eduLogos: Record<string, { src: string; alt: string; crop?: boolean }> = {
  // The UF file is a wide wordmark; the square box shows its "UF" monogram.
  "University of Florida": { src: "logos/uf-mark.png", alt: "University of Florida" },
  "University of Texas at Dallas": { src: "logos/utd.png", alt: "UT Dallas" },
};

function Logo({ logo }: { logo?: { src: string; alt: string; crop?: boolean } }) {
  return (
    <div className={"ps-logo" + (logo?.crop ? " is-crop" : "")}>
      {logo && <ThemedLogo src={logo.src} alt={logo.alt} />}
    </div>
  );
}

const nav = [
  ["research", "Research"],
  ["publications", "Publications"],
  ["robots", "Robots"],
  ["experience", "Experience"],
  ["software", "Software"],
  ["contact", "Contact"],
] as const;

const scholar = profile.links.find(l => l.label === "Google Scholar");
const github = profile.links.find(l => l.label === "GitHub");
const linkedin = profile.links.find(l => l.label === "LinkedIn");
const contactLinks: ResearchLink[] = [
  { label: "Email", href: `mailto:${profile.email}` },
  { label: "CV", href: cv.file },
  ...(github ? [github] : []),
  ...(scholar ? [{ label: "Scholar", href: scholar.href }] : []),
  ...(linkedin ? [linkedin] : []),
];

export default function PlainSite() {
  return (
    <div className="plain-site">
      <main id="main" className="ps-page" tabIndex={-1}>
        {/* ---------------- about ---------------- */}
        <header className="ps-about" id="about">
          <div className="ps-about-text">
            <h1 className="ps-name">{profile.name}</h1>
            <p className="ps-role">{profile.role}</p>
            <p>{profile.intro}</p>
            <p className="ps-avail">{profile.availability}.</p>
            <SocialLinks withCv className="ps-social" />
          </div>
          <ZoomImg
            className="ps-portrait-zoom"
            imgClassName="ps-portrait"
            src={asset("media/portrait.webp")}
            alt={profile.name}
            width={700}
            height={700}
          />
        </header>

        <nav className="ps-nav" aria-label="Sections">
          {nav.map(([id, label]) => (
            <a key={id} href={`#${id}`}>
              {label}
            </a>
          ))}
        </nav>

        <section className="ps-news" aria-label="News">
          <h2 className="ps-h2 ps-h2-small">News</h2>
          <ul>
            {updates.map(u => (
              <li key={u.text}>
                <span className="ps-date">{u.date}</span>
                <span>{u.text}</span>
              </li>
            ))}
          </ul>
        </section>

        {/* ---------------- research ---------------- */}
        <section id="research">
          <h2 className="ps-h2">Research</h2>
          <p>{profile.pitch}</p>
          <dl className="ps-threads">
            {threads.map(t => (
              <div key={t.id}>
                <dt>{t.title}</dt>
                <dd>{t.text}</dd>
              </div>
            ))}
          </dl>
          <h3 className="ps-h3">Ongoing</h3>
          <ul className="ps-ongoing">
            {ongoing.map(o => (
              <li key={o.title}>
                <strong>{o.title}</strong> (in progress). {o.text}
              </li>
            ))}
          </ul>
        </section>

        {/* ---------------- publications ---------------- */}
        <section id="publications">
          <h2 className="ps-h2">Publications</h2>
          <p className="ps-legend">
            <sup>*</sup> equal contribution. Unreleased work is described in words only.
          </p>
          {cvPublicationGroups.map(g => {
            const records = g.order
              .map(byId)
              .filter((r): r is ResearchRecord => !!r && g.statuses.includes(r.status));
            if (!records.length) return null;
            return (
              <div key={g.title} className="ps-group">
                <h3 className="ps-h3">{g.title}</h3>
                {records.map(r => (
                  <Paper key={r.slug} record={r} />
                ))}
              </div>
            );
          })}
        </section>

        {/* ---------------- robots ---------------- */}
        <section id="robots">
          <h2 className="ps-h2">Robots</h2>
          {robots.map(r => (
            <article key={r.key} className="ps-robot">
              <img src={asset(r.img)} srcSet={srcSet(r.img)} sizes="(max-width: 640px) 100vw, 300px" alt={r.alt} loading="lazy" decoding="async" />
              <div>
                <h3 className="ps-title">{r.name}</h3>
                <p className="ps-venue">
                  <em>{r.meta}</em>
                </p>
                {r.text.map(t => (
                  <p key={t} className="ps-summary">
                    {t}
                  </p>
                ))}
                <LinkRow links={r.links} />
              </div>
            </article>
          ))}
        </section>

        {/* ---------------- experience & education ---------------- */}
        <section id="experience">
          <h2 className="ps-h2">Experience</h2>
          {experience.map(e => (
            <div key={e.org + e.role} className="ps-row">
              <Logo logo={expLogos[e.org]} />
              <div className="ps-row-body">
                <p className="ps-row-head">
                  <strong>{e.org}</strong>
                  <span className="ps-date">{e.dates}</span>
                </p>
                <p className="ps-row-sub">{e.role}</p>
                <p className="ps-row-text">{e.text}</p>
              </div>
            </div>
          ))}

          <h2 className="ps-h2" id="education">
            Education
          </h2>
          {education.map(e => (
            <div key={e.school} className="ps-row">
              <Logo logo={eduLogos[e.school]} />
              <div className="ps-row-body">
                <p className="ps-row-head">
                  <strong>{e.school}</strong>
                  <span className="ps-date">{e.dates}</span>
                </p>
                <p className="ps-row-sub">{e.degree}</p>
                <p className="ps-row-text">{e.note}</p>
              </div>
            </div>
          ))}

          <h3 className="ps-h3">Honors</h3>
          <ul className="ps-plain-list">
            {honors.map(h => (
              <li key={h}>{h}</li>
            ))}
          </ul>
        </section>

        {/* ---------------- software ---------------- */}
        <section id="software">
          <h2 className="ps-h2">Software</h2>
          {software.map(s => (
            <div key={s.slug} className="ps-software">
              <p className="ps-row-head">
                <strong>{s.name}</strong>
                <span className="ps-date">{s.language}</span>
              </p>
              <p className="ps-row-sub">
                {s.role}
                {s.status && ` · ${s.status}`}
              </p>
              <p className="ps-row-text">
                {s.summary} {s.method}
              </p>
              <LinkRow links={s.links} />
            </div>
          ))}
        </section>

        {/* ---------------- contact ---------------- */}
        <section id="contact">
          <h2 className="ps-h2">Contact</h2>
          <p>
            Email: <A to={`mailto:${profile.email}`}>{profile.email}</A>
            <br />
            {cvHeader.location}
          </p>
          <p>
            {profile.availability}. My <A to={cv.file}>CV</A> was last updated {cv.updated}.
          </p>
          <p className="ps-contact-links">
            {contactLinks.slice(2).map((l, i) => (
              <span key={l.label}>
                {i > 0 && <span className="ps-sep" aria-hidden="true"> / </span>}
                <A to={l.href}>{l.label}</A>
              </span>
            ))}
          </p>
        </section>

        <footer className="ps-footer">
          <p>
            © {new Date().getFullYear()} {profile.name}. <a href="#about">Back to top</a>
          </p>
        </footer>
      </main>
    </div>
  );
}
