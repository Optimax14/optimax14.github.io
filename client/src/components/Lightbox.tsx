import { useCallback, useEffect, useRef, useState, type CSSProperties, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { createPortal } from "react-dom";
import { trackEvent } from "@/utils/analytics";

/* A small photo lightbox. <ZoomImg> renders an image inside a button; <LightboxHost>
 * (mounted once in App) shows the enlarged view as a modal dialog. The arrow keys step
 * through every zoomable image on the page, in document order. */

type Item = { src: string; alt: string };
type OpenFn = (from: HTMLElement) => void;
let openHandler: OpenFn | null = null;

type ZoomImgProps = {
  src: string;
  alt: string;
  width?: number;
  height?: number;
  loading?: "lazy" | "eager";
  imgClassName?: string;
  /** extra class on the button, for layout */
  className?: string;
  style?: CSSProperties;
  /** smaller copies for the inline image; the lightbox always opens `src` */
  srcSet?: string;
  sizes?: string;
};

/** An image that opens in the lightbox. The wrapping button takes no space of its own. */
export function ZoomImg({ src, alt, width, height, loading, imgClassName, className = "", style, srcSet, sizes }: ZoomImgProps) {
  return (
    <button
      type="button"
      className={"zoom " + className}
      aria-label={"Enlarge image: " + alt}
      aria-haspopup="dialog"
      data-zoom-src={src}
      data-zoom-alt={alt}
      onClick={e => openHandler?.(e.currentTarget)}
    >
      <img src={src} srcSet={srcSet} sizes={sizes} alt={alt} width={width} height={height} loading={loading} decoding="async" className={imgClassName} style={style} />
      <span className="zoom-hint" aria-hidden="true">
        <svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
          <path d="M9.5 2.5h4v4M6.5 13.5h-4v-4M13.5 2.5 9 7M2.5 13.5 7 9" />
        </svg>
      </span>
    </button>
  );
}

const FOCUSABLE = "button:not([disabled]), [href], [tabindex]:not([tabindex='-1'])";

export function LightboxHost() {
  const [items, setItems] = useState<Item[]>([]);
  const [index, setIndex] = useState(-1);
  const trigger = useRef<HTMLElement | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const swipe = useRef<{ x: number; y: number; id: number } | null>(null);
  const open = index >= 0 && index < items.length;

  useEffect(() => {
    openHandler = from => {
      const all = [...document.querySelectorAll<HTMLElement>("button.zoom[data-zoom-src]")].filter(b => b.getClientRects().length);
      const list = all.map(b => ({ src: b.dataset.zoomSrc!, alt: b.dataset.zoomAlt ?? "" }));
      const i = Math.max(0, all.indexOf(from));
      trigger.current = from;
      setItems(list.length ? list : [{ src: from.dataset.zoomSrc!, alt: from.dataset.zoomAlt ?? "" }]);
      setIndex(i);
      trackEvent("photo_enlarge", { src: from.dataset.zoomSrc });
    };
    return () => {
      openHandler = null;
    };
  }, []);

  const close = useCallback(() => {
    setIndex(-1);
    // give focus back to the image that opened the viewer
    const t = trigger.current;
    trigger.current = null;
    requestAnimationFrame(() => t?.focus({ preventScroll: true }));
  }, []);
  const step = useCallback((d: number) => setIndex(i => (i + d + items.length) % items.length), [items.length]);

  // while open: the page behind is inert and does not scroll (scrollbar width kept, so nothing shifts)
  useEffect(() => {
    if (!open) return;
    const root = document.getElementById("root");
    const html = document.documentElement;
    const gap = innerWidth - html.clientWidth;
    const prev = { overflow: html.style.overflow, pad: html.style.paddingRight };
    html.style.overflow = "hidden";
    if (gap > 0) html.style.paddingRight = gap + "px";
    root?.setAttribute("inert", "");
    closeBtn.current?.focus({ preventScroll: true });
    return () => {
      root?.removeAttribute("inert");
      html.style.overflow = prev.overflow;
      html.style.paddingRight = prev.pad;
    };
  }, [open]);

  // the page may navigate away underneath (browser back): close with it
  useEffect(() => {
    if (!open) return;
    const onPop = () => setIndex(-1);
    addEventListener("popstate", onPop);
    return () => removeEventListener("popstate", onPop);
  }, [open]);

  if (!open) return null;
  const item = items[index];
  const many = items.length > 1;

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault();
      e.stopPropagation();
      close();
    } else if (many && e.key === "ArrowRight") {
      e.preventDefault();
      step(1);
    } else if (many && e.key === "ArrowLeft") {
      e.preventDefault();
      step(-1);
    } else if (e.key === "Tab") {
      // keep focus inside the dialog
      const f = [...(dialog.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])];
      if (!f.length) return;
      const first = f[0], last = f[f.length - 1];
      if (e.shiftKey && document.activeElement === first) (e.preventDefault(), last.focus());
      else if (!e.shiftKey && document.activeElement === last) (e.preventDefault(), first.focus());
      else if (!dialog.current?.contains(document.activeElement)) (e.preventDefault(), first.focus());
    }
  };

  return createPortal(
    <div
      ref={dialog}
      className="lb"
      role="dialog"
      aria-modal="true"
      aria-label={many ? `Image ${index + 1} of ${items.length}` : "Enlarged image"}
      onKeyDown={onKeyDown}
      onClick={e => {
        // a click on the backdrop (anything but the image and the controls) closes
        if (!(e.target as HTMLElement).closest(".lb-img, .lb-btn, figcaption")) close();
      }}
    >
      <figure
        className="lb-figure"
        onPointerDown={e => {
          if (e.pointerType !== "mouse" && e.isPrimary) swipe.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        }}
        onPointerUp={e => {
          const s = swipe.current;
          swipe.current = null;
          // a horizontal swipe steps; a pinch (two pointers) or zoomed-in pan does not
          if (!s || s.id !== e.pointerId || !many || (visualViewport && visualViewport.scale > 1.05)) return;
          const dx = e.clientX - s.x, dy = e.clientY - s.y;
          if (Math.abs(dx) > 50 && Math.abs(dx) > 2 * Math.abs(dy)) step(dx < 0 ? 1 : -1);
        }}
        onPointerCancel={() => (swipe.current = null)}
      >
        <img key={item.src} className="lb-img" src={item.src} alt={item.alt} />
        {(item.alt || many) && (
          <figcaption>
            {item.alt}
            {many && <span className="lb-count mono">{index + 1} / {items.length}</span>}
          </figcaption>
        )}
      </figure>
      {many && (
        <>
          <button type="button" className="lb-btn lb-prev" onClick={() => step(-1)} aria-label="Previous image">
            <span aria-hidden="true">‹</span>
          </button>
          <button type="button" className="lb-btn lb-next" onClick={() => step(1)} aria-label="Next image">
            <span aria-hidden="true">›</span>
          </button>
        </>
      )}
      <button type="button" ref={closeBtn} className="lb-btn lb-close" onClick={close} aria-label="Close image viewer">
        <span aria-hidden="true">×</span>
      </button>
    </div>,
    document.body
  );
}
