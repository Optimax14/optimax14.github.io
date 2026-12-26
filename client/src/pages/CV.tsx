import { useEffect, useState, type ReactNode } from "react";
import { Link, useSearch } from "wouter";
import { asset, cv, PublicationStatus, research } from "@/data/research";
import {
  cvAppointments,
  cvEducation,
  cvHeader,
  cvHonors,
  cvPresentations,
  cvProfessional,
  cvProjects,
  cvPublicationGroups,
  cvResearchInterests,
  cvSkills,
  cvSoftware,
  cvTeaching,
  type CvEntry,
} from "@/data/cv";
import { Authors, PaperTitle, ResourceLinks } from "@/components/ResearchContent";
import "@/styles/cv.css";

type View = "web" | "pdf";

function Section({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section className="cv-section" id={id} aria-labelledby={id + "-h"}>
      <h2 id={id + "-h"}>{title}</h2>
      <div className="cv-body">{children}</div>
    </section>
  );
}

function Entry({ e, heading = true }: { e: CvEntry; heading?: boolean }) {
  const Title = heading ? "h3" : "p";
  return (
    <div className="cv-entry">
      <div className="cv-row">
        <Title className="cv-title">
          {e.title}
          {e.org && <span className="cv-org">{e.org}</span>}
        </Title>
        {e.meta && <span className="cv-date">{e.meta}</span>}
      </div>
      {e.subtitle && (
        <div className="cv-row">
          <p className="cv-sub">{e.subtitle}</p>
          {e.subMeta && <span className="cv-date cv-gpa">{e.subMeta}</span>}
        </div>
      )}
      {e.lines?.map(l => (
        <p key={l} className="cv-text">
          {l}
        </p>
      ))}
      {e.links && e.links.length > 0 && (
        <p className="cv-text cv-links">
          <ResourceLinks links={e.links} />
        </p>
      )}
    </div>
  );
}

function Publications() {
  let n = 0;
  return (
    <>
      {cvPublicationGroups.map(group => {
        const papers = group.order
          .map(slug => research.find(r => r.slug === slug)!)
          .filter(r => group.statuses.includes(r.status));
        const start = n + 1;
        n += papers.length;
        return (
          <div className="cv-pubgroup" key={group.title}>
            <h3 className="cv-subhead">{group.title}</h3>
            <ol className="cv-pubs" start={start}>
              {papers.map(r => (
                <li key={r.slug}>
                  <span className="cv-pub-authors">
                    <Authors record={r} />
                  </span>
                  <PaperTitle record={r} className="cv-pub-title" />
                  <span className="cv-pub-venue">
                    <em>
                      {r.venue}
                      {r.status === PublicationStatus.InPreparation && ", " + r.year}.
                    </em>
                    {r.authors.some(a => a.equal) && <> *Equal contribution.</>}{" "}
                    <ResourceLinks links={r.links} />
                  </span>
                </li>
              ))}
            </ol>
          </div>
        );
      })}
    </>
  );
}

function WebCV() {
  return (
    <div className="cv-doc">
      <Section id="education" title="Education">
        {cvEducation.map(e => (
          <Entry key={e.title} e={e} />
        ))}
      </Section>
      <Section id="interests" title="Research interests">
        <p className="cv-lead">{cvResearchInterests}</p>
      </Section>
      <Section id="appointments" title="Research appointments">
        {cvAppointments.map(e => (
          <Entry key={e.title} e={e} />
        ))}
      </Section>
      <Section id="publications" title="Publications">
        <Publications />
      </Section>
      <Section id="software" title="Research software">
        {cvSoftware.map(e => (
          <Entry key={e.title} e={e} />
        ))}
      </Section>
      <Section id="projects" title="Selected research projects">
        {cvProjects.map(e => (
          <Entry key={e.title} e={e} />
        ))}
      </Section>
      <Section id="presentations" title="Presentations & activities">
        {cvPresentations.map(e => (
          <Entry key={e.title} e={e} heading={false} />
        ))}
      </Section>
      <Section id="honors" title="Honors & awards">
        {cvHonors.map(e => (
          <Entry key={e.title} e={e} heading={false} />
        ))}
      </Section>
      <Section id="experience" title="Professional experience">
        {cvProfessional.map(e => (
          <Entry key={e.title} e={e} />
        ))}
      </Section>
      <Section id="teaching" title="Teaching & tutoring">
        {cvTeaching.map(e => (
          <Entry key={e.title} e={e} />
        ))}
      </Section>
      <Section id="skills" title="Technical skills">
        <dl className="cv-skills">
          {cvSkills.map(s => (
            <div key={s.area}>
              <dt>{s.area}</dt>
              <dd>
                <ul>
                  {s.items.map(item => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </dd>
            </div>
          ))}
        </dl>
      </Section>
    </div>
  );
}

function PdfCV() {
  return (
    <div className="cv-pdf">
      <object
        className="cv-pdf-embed"
        data={asset(cv.file) + "#view=FitH"}
        type="application/pdf"
        aria-label="Itay Kadosh curriculum vitae (PDF)"
      >
        <p>
          Your browser can't show PDFs here: <a href={asset(cv.file)}>open it directly</a>.
        </p>
      </object>
    </div>
  );
}

export default function CV() {
  const search = useSearch();
  // The prerendered HTML is always the web CV; ?view=pdf applies after hydration.
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const view: View =
    mounted && new URLSearchParams(search).get("view") === "pdf" ? "pdf" : "web";

  return (
    <article className={"page cv-page cv-" + view}>
      <header className="cv-top">
        <p className="cv-eyebrow mono">
          Curriculum vitae · updated {cv.updated}
        </p>
        <div className="cv-toolbar">
          <nav className="cv-toggle" aria-label="CV format">
            <Link href="/cv" aria-current={view === "web" ? "page" : undefined}>
              Web
            </Link>
            <Link href="/cv?view=pdf" aria-current={view === "pdf" ? "page" : undefined}>
              PDF
            </Link>
          </nav>
          <a className="cv-download" href={asset(cv.file)} download="Itay_Kadosh_CV.pdf">
            <svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">
              <path
                d="M8 2v8m0 0L4.5 6.5M8 10l3.5-3.5M3 13h10"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.6"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            Download PDF
            <span className="cv-download-meta">{cv.pages} pp</span>
          </a>
        </div>
      </header>
      {view === "web" ? (
        <div className="cv-sheet">
          <header className="cv-header">
            <h1>{cvHeader.name}</h1>
            <p className="cv-role">{cvHeader.title}</p>
            <ul className="cv-contact">
              <li>{cvHeader.location}</li>
              <li>
                <a href={"mailto:" + cvHeader.email}>{cvHeader.email}</a>
              </li>
              {cvHeader.links.map(l => (
                <li key={l.href}>
                  <a href={l.href}>{l.label}</a>
                </li>
              ))}
            </ul>
          </header>
          <WebCV />
        </div>
      ) : (
        <PdfCV />
      )}
    </article>
  );
}
