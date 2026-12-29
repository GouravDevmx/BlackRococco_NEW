"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/components/LangProvider";

type Photo = { url: string; width: number; height: number };

/** Full-screen photo viewer: swipe on phones, arrows and keyboard on computers, Escape closes. */
export default function PhotoLightbox({ photos, start, label, onClose }: { photos: Photo[]; start: number; label: string; onClose: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  const [index, setIndex] = useState(start);
  const t = useT();
  useEffect(() => { close.current = onClose; });

  const go = (next: number) => {
    const target = Math.max(0, Math.min(photos.length - 1, next));
    track.current?.scrollTo({ left: target * track.current.clientWidth, behavior: "smooth" });
  };
  const goRef = useRef(go);
  useEffect(() => { goRef.current = go; });

  useEffect(() => {
    track.current?.scrollTo({ left: start * track.current.clientWidth });
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close.current();
      if (event.key === "ArrowRight") goRef.current(Math.round((track.current?.scrollLeft ?? 0) / (track.current?.clientWidth || 1)) + 1);
      if (event.key === "ArrowLeft") goRef.current(Math.round((track.current?.scrollLeft ?? 0) / (track.current?.clientWidth || 1)) - 1);
    };
    window.addEventListener("keydown", onKey);
    document.body.style.overflow = "hidden";
    return () => { window.removeEventListener("keydown", onKey); document.body.style.overflow = ""; };
  }, [start]);

  return (
    <div className="lightbox" role="dialog" aria-modal="true" aria-label={label}>
      <div className="lightbox-top">
        {photos.length > 1 ? <span aria-live="polite">{index + 1} / {photos.length}</span> : <span />}
        <button type="button" className="lightbox-close" onClick={onClose} autoFocus>{t("Cerrar")}</button>
      </div>
      <div className="lightbox-track" ref={track} onScroll={(event) => setIndex(Math.round(event.currentTarget.scrollLeft / event.currentTarget.clientWidth))}>
        {photos.map((photo, position) => <img key={photo.url} src={photo.url} alt={t("{label}, foto {n}", { label, n: position + 1 })} width={photo.width} height={photo.height} />)}
      </div>
      {photos.length > 1 ? (
        <>
          <button type="button" className="lightbox-arrow prev" onClick={() => go(index - 1)} disabled={!index} aria-label={t("Foto anterior")}>‹</button>
          <button type="button" className="lightbox-arrow next" onClick={() => go(index + 1)} disabled={index === photos.length - 1} aria-label={t("Foto siguiente")}>›</button>
        </>
      ) : null}
    </div>
  );
}
