import { useState, type ReactNode } from "react";
import { asset } from "@/data/research";
import { CholeskyUpdateArt, FillCompareArt, FormationArt, NdArt, PathTreeArt, SheafArt } from "./Illustrations";

export function Video({ src, poster, label }: { src: string; poster: string; label: string }) {
  const [on, setOn] = useState(false);
  return on ? (
    <video src={asset(src)} poster={asset(poster)} autoPlay muted controls playsInline aria-label={label} />
  ) : (
    <button className="poster-button" onClick={() => setOn(true)} data-track="video_play" aria-label={"Play video: " + label}>
      <img src={asset(poster)} alt={label} loading="lazy" />
      <span className="play mono">▶ play</span>
    </button>
  );
}

type TileSpec = {
  tone: "dark" | "light" | "photo";
  visual: ReactNode;
  sticker?: string;
};

const img = (src: string, alt: string) => <img src={asset(src)} alt={alt} loading="lazy" />;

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

export function Tile({ id, className = "" }: { id: string; className?: string }) {
  const t = tiles[id];
  if (!t) return null;
  return (
    <div className={`tile tile-${t.tone} ${className}`}>
      {t.visual}
      {t.sticker && <span className="sticker">{t.sticker}</span>}
    </div>
  );
}
