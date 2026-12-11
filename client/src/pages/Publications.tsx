import { PaperList } from "@/components/ResearchContent";

export default function Publications() {
  return (
    <article className="page">
      <h1>Publications</h1>
      <p>
        Same list as on my CV. Papers under review don't have PDFs here yet;
        code and data are linked where they're public.
      </p>
      <PaperList withIds />
    </article>
  );
}
