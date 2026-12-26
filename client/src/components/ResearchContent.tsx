import { Link } from "wouter";
import {
  asset,
  profile,
  PublicationStatus,
  research,
  type ResearchLink,
  type ResearchRecord,
  paperLink,
} from "@/data/research";

// external sites and files (PDFs etc.) are real links: the in-site router would show "Nothing here"
const isExternal = (href: string) => /^(https?:|mailto:)/.test(href) || /\.[a-z0-9]{2,4}$/i.test(href);

/** Links as a plain bracketed list: [arXiv] [code] [dataset]. */
export function ResourceLinks({ links }: { links: ResearchLink[] }) {
  if (!links.length) return null;
  return (
    <span className="resource-links">
      {links.map(link =>
        isExternal(link.href) ? (
          <a key={link.href} href={link.href} {...(/\.pdf$/i.test(link.href) ? { target: "_blank", rel: "noreferrer" } : {})}>
            {link.label.toLowerCase()}
          </a>
        ) : (
          <Link key={link.href} href={link.href}>
            {link.label.toLowerCase()}
          </Link>
        )
      )}
    </span>
  );
}

export function Authors({ record }: { record: ResearchRecord }) {
  return (
    <span className="authors">
      {record.authors.map((a, i) => (
        <span key={a.name}>
          {i > 0 && (i === record.authors.length - 1 ? ", and " : ", ")}
          {a.name === profile.name ? <strong>{a.name}</strong> : a.name}
          {a.equal && "*"}
        </span>
      ))}
    </span>
  );
}

// Same order as the CV.
const CV_ORDER = [
  "rpx",
  "autox-semmap",
  "formation-mpc",
  "cellular-sheaves",
  "pathpack",
  "intelx",
  "mental-fatigue",
  "minimum-degree",
  "cholesky-modification",
];

/** a paper's title, linked to its full text when there is a public one */
export function PaperTitle({ record, className }: { record: ResearchRecord; className: string }) {
  const l = paperLink(record);
  if (!l) return <span className={className}>{record.title}</span>;
  return (
    <a className={className} href={l.href} target="_blank" rel="noreferrer">
      {record.title}
    </a>
  );
}

export function PaperList({ withIds = false }: { withIds?: boolean }) {
  const papers = CV_ORDER.map(slug => research.find(r => r.slug === slug)!);
  return (
    <ol className="papers">
      {papers.map(r => (
        <li key={r.slug} id={withIds ? r.slug : undefined}>
          <PaperTitle record={r} className="paper-title" />
          <br />
          <Authors record={r} />
          <br />
          <span className="paper-venue">
            {r.status === PublicationStatus.InPreparation ? "In preparation" : r.venue}
            {r.authors.some(a => a.equal) && <> (*equal contribution)</>}
          </span>{" "}
          <ResourceLinks links={r.links} />
        </li>
      ))}
    </ol>
  );
}

/** A figure that sits in the text: no frame, a short italic caption. */
export function InlineFigure({
  src,
  alt,
  caption,
  width,
  height,
  className = "",
  href,
}: {
  src: string;
  alt: string;
  caption?: React.ReactNode;
  width: number;
  height: number;
  className?: string;
  href?: string;
}) {
  const img = (
    <img
      src={asset(src)}
      alt={alt}
      width={width}
      height={height}
      loading="lazy"
      decoding="async"
    />
  );
  const fig = (
    <figure className={"inline-figure " + className}>
      {href ? <a href={href}>{img}</a> : img}
      {caption && <figcaption>{caption}</figcaption>}
    </figure>
  );
  // "side" figures live in the page margin on wide screens
  return className.includes("side") ? (
    <aside className="side figure-side">{fig}</aside>
  ) : (
    fig
  );
}

/** One quiet line with the result that matters, e.g. "95× over Fast-APSP on 8 GPUs". */
export function ResultLine({ record, className = "" }: { record: { highlight?: { value: string; label: string } }; className?: string }) {
  if (!record.highlight) return null;
  return (
    <p className={"result-line " + className}>
      <span className="result-value">{record.highlight.value}</span> {record.highlight.label}
    </p>
  );
}
