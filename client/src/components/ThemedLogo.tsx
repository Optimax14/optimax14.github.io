import { asset } from "@/data/research";

// logos whose ink is too dark for a dark page ship a lightened "-dark" twin
const HAS_DARK = new Set(["logos/uf-mark.png", "logos/gatas-sq.png", "logos/collin.png"]);

/** A logo that follows the theme: transparent on the page, with a lightened variant in dark mode. */
export default function ThemedLogo({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  if (!HAS_DARK.has(src)) return <img className={`tlogo ${className}`} src={asset(src)} alt={alt} loading="lazy" />;
  const dark = src.replace(/\.png$/, "-dark.png");
  return (
    <>
      <img className={`tlogo tlogo-l ${className}`} src={asset(src)} alt={alt} loading="lazy" />
      <img className={`tlogo tlogo-d ${className}`} src={asset(dark)} alt="" aria-hidden="true" loading="lazy" />
    </>
  );
}
