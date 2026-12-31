"use client";

import { useEffect, useRef, useState } from "react";
import { useI18n } from "@/components/LangProvider";

const LAYERS = ["nail", "base", "color", "top"] as const;

/**
 * 1.25 (GS, 31 Dec): the hero photo, with one of its own nails opening into the layers of a gelish
 * and closing again, over and over. It begins only once every layer has arrived (1.24 ran on a
 * clock, so on a slow connection it was over before the pictures were there), rests while it is off
 * screen, and has a pause button. Visitors who turn movement off see the layers fade in, in place.
 */
export default function HeroNail({ alt, season }: { alt: string; season: "snow" | "sparks" | null }) {
  const { t } = useI18n();
  const light = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const [seen, setSeen] = useState(true);
  const [paused, setPaused] = useState(false);

  useEffect(() => {
    const element = light.current;
    if (!element) return;
    let gone = false;
    const pictures = [...element.querySelectorAll("img")];
    // decode() also waits for the download; if one fails, the photo simply stays as it is.
    Promise.all(pictures.map((picture) => picture.decode())).then(() => { if (!gone) setReady(true); }, () => undefined);
    const watcher = new IntersectionObserver(([entry]) => setSeen(entry.isIntersecting));
    watcher.observe(element);
    return () => { gone = true; watcher.disconnect(); };
  }, []);

  return (
    <>
      <div className="hm23-light" ref={light} data-ready={ready} data-run={seen && !paused}>
        <div className="hm23-shot">
          <img src="/scene/hero-1290.webp" srcSet="/scene/hero-860.webp 860w, /scene/hero-1290.webp 1290w" sizes="(min-width: 900px) 62vw, 116vw" alt={alt} fetchPriority="high" width={1290} height={1142} />
          {LAYERS.map((layer) => <img key={layer} className={`hl hl-${layer}`} src={`/scene/lift-${layer}.webp`} width={480} height={383} alt="" />)}
        </div>
        {season ? <div className={`hero-dust ${season}`} aria-hidden="true">{Array.from({ length: 16 }, (_, index) => <i key={index} style={{ "--n": index } as React.CSSProperties} />)}</div> : null}
      </div>
      {ready ? (
        <button type="button" className="hero-pause" onClick={() => setPaused(!paused)} aria-label={paused ? t("Reanudar la animación") : t("Pausar la animación")}>
          <svg viewBox="0 0 24 24" aria-hidden="true">{paused ? <path d="M8.5 6v12l9.5-6Z" /> : <path d="M8 6.5h2.6v11H8zM13.4 6.5H16v11h-2.6z" />}</svg>
        </button>
      ) : null}
    </>
  );
}
