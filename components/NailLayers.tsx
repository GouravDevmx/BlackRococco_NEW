"use client";

import { useEffect, useRef } from "react";
import { useI18n } from "@/components/LangProvider";

const LAYERS = ["nail", "base", "color", "top"] as const;
const clamp = (value: number) => Math.min(1, Math.max(0, value));
const ease = (value: number) => value * value * (3 - 2 * value);

/**
 * 1.23 (GS, 30 Dec): a gelish nail that opens into its layers as she scrolls, and closes again.
 * The page scrolls normally: the scene only stays in view a little longer. Without JavaScript, or
 * for visitors who turn animations off, it is a still picture with the layers already open.
 */
export default function NailLayers({ title, note, bookHref }: { title: string; note: string; bookHref: string }) {
  const { t } = useI18n();
  const section = useRef<HTMLElement>(null);
  const texts: { name: string; text: string }[] = [
    { name: t("Tu uña natural"), text: t("Limpia y preparada en seco, con fresas de precisión.") },
    { name: t("Base"), text: t("Empareja la superficie y ayuda a que el color se fije.") },
    { name: t("Color"), text: t("Capas finas, pegadas a la cutícula.") },
    { name: t("Acabado"), text: t("Sella el color y le da su brillo.") },
  ];

  useEffect(() => {
    const element = section.current;
    if (!element || !window.matchMedia("(prefers-reduced-motion: no-preference)").matches) return;
    let frame = 0;
    const paint = () => {
      frame = 0;
      const box = element.getBoundingClientRect();
      const travel = box.height - window.innerHeight;
      if (travel <= 0) return;
      const p = clamp(-box.top / travel);
      const open = ease(clamp((p - 0.04) / 0.5)) * (1 - ease(clamp((p - 0.84) / 0.14)));
      element.style.setProperty("--open", open.toFixed(4));
      // The camera starts close, steps back while the nail opens, and comes near again at the end.
      element.style.setProperty("--camera", (1.16 - 0.16 * open).toFixed(4));
      element.dataset.step = String(p < 0.08 ? 0 : Math.min(4, 1 + Math.floor((p - 0.08) / 0.15)));
      element.dataset.end = String(p > 0.9);
    };
    const ask = () => { if (!frame) frame = requestAnimationFrame(paint); };
    paint();
    window.addEventListener("scroll", ask, { passive: true });
    window.addEventListener("resize", ask);
    return () => { window.removeEventListener("scroll", ask); window.removeEventListener("resize", ask); cancelAnimationFrame(frame); };
  }, []);

  return (
    <section className="nl" id="capas" aria-labelledby="layers-title" ref={section}>
      <div className="nl-stage">
        <div className="container nl-grid">
          <div className="nl-copy">
            <h2 id="layers-title">{title}</h2>
            <p>{note}</p>
          </div>
          <div className="nl-scene" aria-hidden="true">
            <div className="nl-camera">
              {LAYERS.map((layer, index) => (
                <img key={layer} className={`nl-layer nl-${layer}`} style={{ "--n": index } as React.CSSProperties} src={`/scene/${layer}-640.webp`} srcSet={`/scene/${layer}-640.webp 640w, /scene/${layer}-1100.webp 1100w`} sizes="(min-width: 900px) 560px, 78vw" width={1100} height={737} alt="" loading="lazy" decoding="async" />
              ))}
            </div>
          </div>
          <ol className="nl-list" reversed>
            {texts.map((item, index) => ({ ...item, step: index + 1 })).reverse().map((item) => (
              <li key={item.name} data-n={item.step}><strong>{item.name}</strong><span>{item.text}</span></li>
            ))}
          </ol>
          <a className="button nl-book" href={bookHref}>{t("Reservar cita")}</a>
        </div>
      </div>
    </section>
  );
}
