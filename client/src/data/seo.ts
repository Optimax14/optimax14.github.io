// Search and link-preview extras for the prerendered route documents
// (scripts/prerender.mjs puts headExtras(path) before </head>).
// Every fact is read from research.ts; nothing is restated here by hand.
import { education, profile, research, threads, skills, PublicationStatus } from "./research";
import { canonicalUrl, origin, legacyPaths } from "./pages";

const abs = (href: string) => (/^https?:/i.test(href) ? href : origin + "/" + href.replace(/^\/+/, ""));
const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");
// JSON inside <script>: never let a string close the tag
const ld = (data: unknown) =>
  '<script type="application/ld+json">' +
  JSON.stringify(data).replace(/</g, "\\u003c") +
  "</script>";

const uf = { "@type": "CollegeOrUniversity", name: "University of Florida", url: "https://www.ufl.edu/" };

export function personJsonLd() {
  const scientific = skills.find(s => s.area === "Scientific computing")?.items.split(/,\s*/) ?? [];
  return {
    "@context": "https://schema.org",
    "@type": "Person",
    "@id": origin + "/#person",
    name: profile.name,
    url: origin + "/",
    image: origin + "/media/portrait.webp",
    email: "mailto:" + profile.email,
    jobTitle: "Ph.D. student, Mechanical & Aerospace Engineering",
    affiliation: [uf, { "@type": "ResearchOrganization", name: "GATAS Lab", parentOrganization: uf }],
    alumniOf: education
      .filter(e => e.school !== "University of Florida")
      .map(e => ({ "@type": "CollegeOrUniversity", name: e.school })),
    sameAs: profile.links.map(l => l.href),
    knowsAbout: [...threads.map(t => t.title), ...scientific],
    description: profile.pitch,
  };
}

/** Papers with a public full text: an arXiv page or a PDF hosted on this site. */
export const publicPapers = () =>
  research
    .map(r => ({ r, text: r.links.find(l => l.label === "Paper" || l.label === "PDF") }))
    .filter((p): p is { r: (typeof research)[number]; text: { label: string; href: string } } => !!p.text);

export function articlesJsonLd() {
  return {
    "@context": "https://schema.org",
    "@graph": publicPapers().map(({ r, text }) => ({
      "@type": "ScholarlyArticle",
      "@id": canonicalUrl("/publications") + "#" + r.slug,
      headline: r.title,
      name: r.title,
      author: r.authors.map(a =>
        a.name === profile.name
          ? { "@type": "Person", "@id": origin + "/#person", name: a.name, url: origin + "/" }
          : { "@type": "Person", name: a.name }
      ),
      datePublished: String(r.year),
      abstract: r.summary,
      url: abs(text.href),
      ...(text.href.endsWith(".pdf") ? { encodingFormat: "application/pdf" } : {}),
      creativeWorkStatus: r.venue,
    })),
  };
}

/** Google Scholar tags, only for the full texts hosted here (arXiv already serves its own).
 *  Scholar prefers one paper per page; these sit on /publications as asked. */
export function citationMeta() {
  return publicPapers()
    .filter(({ r, text }) => text.href.startsWith("/papers/") && r.status !== PublicationStatus.InPreparation)
    .map(({ r, text }) =>
      [
        ["citation_title", r.title],
        ...r.authors.map(a => ["citation_author", a.name]),
        ["citation_publication_date", String(r.year)],
        ["citation_pdf_url", abs(text.href)],
      ]
        .map(([n, c]) => `<meta name="${n}" content="${esc(c)}" />`)
        .join("")
    )
    .join("");
}

/** Extra <head> markup for one route. */
export function headExtras(path: string) {
  if (legacyPaths.includes(path)) return '<meta name="robots" content="noindex" />';
  if (path === "/") return ld(personJsonLd());
  if (path === "/publications") return ld(articlesJsonLd()) + citationMeta();
  return "";
}
