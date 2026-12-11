import { Link } from "wouter";

export default function NotFound() {
  return (
    <article className="page">
      <h1>Nothing here</h1>
      <p>
        That page doesn't exist (anymore). Try the <Link href="/">home page</Link>.
      </p>
    </article>
  );
}
