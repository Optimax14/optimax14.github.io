import { software } from "@/data/research";
import { ResourceLinks } from "@/components/ResearchContent";

export default function Software() {
  return (
    <article className="page">
      <h1>Software</h1>
      <p>Code I've written or contributed to.</p>
      <dl className="software">
        {software.map(s => (
          <div key={s.slug} id={s.slug}>
            <dt>
              {s.name} <span className="muted">({s.language}; {s.role.toLowerCase()})</span>
            </dt>
            <dd>
              {s.summary} {s.method} {s.status && <em>{s.status}.</em>}{" "}
              <ResourceLinks links={s.links} />
            </dd>
          </div>
        ))}
      </dl>
    </article>
  );
}
