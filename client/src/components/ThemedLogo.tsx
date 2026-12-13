import { asset } from "@/data/research";

// logos whose ink is too dark for a dark page ship a lightened "-dark" twin
const HAS_DARK = new Set(["logos/uf-mark.png", "logos/gatas-sq.png", "logos/collin.png"]);
// every logo under logos/ also ships as WebP (a third of the bytes); pages keep naming the .png
const webp = (src: string) => (src.startsWith("logos/") ? src.replace(/\.png$/, ".webp") : src);

/** A logo that follows the theme: transparent on the page, with a lightened variant in dark mode.
 *  The sources are 256 px squares, so the 1:1 width/height only reserve the box. */
export default function ThemedLogo({ src, alt, className = "" }: { src: string; alt: string; className?: string }) {
  const img = (s: string, cls: string, a: string, hidden = false) => (
    <img className={cls} src={asset(webp(s))} alt={a} aria-hidden={hidden || undefined} width={256} height={256} loading="lazy" decoding="async" />
  );
  if (!HAS_DARK.has(src)) return img(src, `tlogo ${className}`, alt);
  const dark = src.replace(/\.png$/, "-dark.png");
  return (
    <>
      {img(src, `tlogo tlogo-l ${className}`, alt)}
      {img(dark, `tlogo tlogo-d ${className}`, "", true)}
    </>
  );
}
