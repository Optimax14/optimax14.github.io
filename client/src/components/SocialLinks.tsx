import { useId } from "react";
import { FileText, Mail } from "lucide-react";
import { Link } from "wouter";
import { profile } from "@/data/research";

const href = (label: string) => profile.links.find(l => l.label === label)?.href;

export function GitHubIcon({ size = 18 }: { size?: number }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden="true" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8Z" />
    </svg>
  );
}

export function ScholarIcon({ size = 18 }: { size?: number }) {
  // mortarboard over a head, as in the Google Scholar mark
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true" fill="currentColor">
      <path d="M12 2 1 9.6l4.9 3.6A7.3 7.3 0 0 1 12 9.9a7.3 7.3 0 0 1 6.1 3.3L23 9.6 12 2Z" />
      <circle cx="12" cy="16.6" r="5.4" />
    </svg>
  );
}

export function LinkedInIcon({ size = 18 }: { size?: number }) {
  const id = "li" + useId().replace(/:/g, "");
  return (
    <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden="true">
      <mask id={id}>
        <rect width="24" height="24" fill="#fff" />
        <circle cx="7" cy="7.2" r="1.75" fill="#000" />
        <rect x="5.4" y="9.6" width="3.2" height="9" fill="#000" />
        <path d="M10.5 9.6h3v1.3c.5-.9 1.6-1.6 3-1.6 2.5 0 3.3 1.6 3.3 4v5.3h-3.1v-4.7c0-1.1-.3-2-1.4-2-1.1 0-1.7.8-1.7 2v4.7h-3.1V9.6Z" fill="#000" />
      </mask>
      <rect width="24" height="24" rx="4" fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}

/** GitHub, Google Scholar, LinkedIn (and optionally email + CV) as logo buttons. */
export default function SocialLinks({ withMail = true, withCv = false, className = "" }: { withMail?: boolean; withCv?: boolean; className?: string }) {
  const items = [
    { label: "GitHub", short: "GitHub", href: href("GitHub"), icon: <GitHubIcon size={16} /> },
    { label: "Google Scholar", short: "Scholar", href: href("Google Scholar"), icon: <ScholarIcon size={16} /> },
    { label: "LinkedIn", short: "LinkedIn", href: href("LinkedIn"), icon: <LinkedInIcon size={16} /> },
  ].filter(i => i.href);
  return (
    <span className={`social ${className}`}>
      {withCv && (
        <Link href="/cv" className="social-btn social-cv" title="CV" aria-label="CV">
          <FileText size={17} aria-hidden="true" />
          <span>CV</span>
        </Link>
      )}
      {withMail && (
        <a className="social-btn" href={"mailto:" + profile.email} title={profile.email} aria-label={"Email " + profile.email}>
          <Mail size={17} aria-hidden="true" />
          <span>Email</span>
        </a>
      )}
      {items.map(i => (
        <a key={i.label} className="social-btn" href={i.href} target="_blank" rel="noreferrer" title={i.label} aria-label={i.label + " (opens in a new tab)"}>
          {i.icon}
          <span>{i.short}</span>
        </a>
      ))}
    </span>
  );
}
