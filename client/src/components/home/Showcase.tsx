import { isValidElement, useState, type ReactNode } from "react";
import { ZoomImg } from "@/components/Lightbox";
import { asset } from "@/data/research";
import { CholeskyUpdateArt, FillCompareArt, FormationArt, NdArt, PathTreeArt, SheafArt } from "./Illustrations";

export function Video({ src, poster, label }: { src: string; poster: string; label: string }) {
  const [on, setOn] = useState(false);
  return on ? (
    <video src={asset(src)} poster={asset(poster)} autoPlay muted controls playsInline aria-label={label} />
  ) : (
    <button className="poster-button" onClick={() => setOn(true)} data-track="video_play" aria-label={"Play video: " + label}>
      <img src={asset(poster)} srcSet={srcSet(poster)} sizes={srcSet(poster) && SIZES} alt={label} loading="lazy" decoding="async" />
      <span className="play mono">▶ play</span>
    </button>
  );
}

type TileSpec = {
  tone: "dark" | "light" | "photo";
  visual: ReactNode;
  sticker?: string;
};

// figures that also ship an 800 px copy (natural width of the original alongside), for the tiles
const SMALLER: Record<string, number> = {
  "research/rpx/teaser.webp": 1600,
  "research/intelx/in-action-poster.webp": 1280,
  "media/armor-poster.webp": 1000,
};
const srcSet = (src: string) =>
  SMALLER[src] ? `${asset(src.replace(/\.webp$/, "-800.webp"))} 800w, ${asset(src)} ${SMALLER[src]}w` : undefined;
const SIZES = "(min-width: 1100px) 460px, (min-width: 700px) 50vw, 100vw";

const img = (src: string, alt: string) => (
  <img src={asset(src)} srcSet={srcSet(src)} sizes={srcSet(src) && SIZES} alt={alt} loading="lazy" decoding="async" />
);

/** One visual per project, shared by the home page and the research page. */
export const tiles: Record<string, TileSpec> = {
  rpx: {
    tone: "light",
    visual: img("research/rpx/teaser.webp", "RPX: one benchmark per task today versus a unified benchmark across scene changes"),
  },
  "gpu-ordering": { tone: "dark", visual: <NdArt /> },
  pathpack: { tone: "dark", visual: <PathTreeArt />, sticker: "95×" },
  "cholesky-modification": { tone: "dark", visual: <CholeskyUpdateArt />, sticker: "3.3× vs cuDSS" },
  "minimum-degree": { tone: "dark", visual: <FillCompareArt />, sticker: "O(nm)" },
  "cellular-sheaves": { tone: "dark", visual: <SheafArt />, sticker: "distributed" },
  "formation-mpc": { tone: "dark", visual: <FormationArt />, sticker: "677×" },
  intelx: {
    tone: "photo",
    visual: <Video src="research/intelx/in-action.mp4" poster="research/intelx/in-action-poster.webp" label="IntelX exploring the KTH Small Office map in simulation" />,
  },
  "autox-semmap": {
    tone: "light",
    visual: img("media/autox.webp", "System overview of persistent semantic mapping on a Fetch robot"),
  },
  armor: {
    tone: "photo",
    visual: <Video src="media/armor.mp4" poster="media/armor-poster.webp" label="ARMoR: CAD, Isaac Lab training, and the real robot" />,
  },
};

/** zoom: a plain image visual opens in the lightbox (not used where the tile sits inside a link) */
export function Tile({ id, className = "", zoom = false }: { id: string; className?: string; zoom?: boolean }) {
  const t = tiles[id];
  if (!t) return null;
  const v = t.visual;
  const zoomable = zoom && isValidElement<{ src: string; alt: string }>(v) && v.type === "img";
  return (
    <div className={`tile tile-${t.tone} ${className}`}>
      {zoomable ? <ZoomImg src={v.props.src} alt={v.props.alt} loading="lazy" /> : v}
      {t.sticker && <span className="sticker">{t.sticker}</span>}
    </div>
  );
}
