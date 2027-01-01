"use client";

import { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { ServiceArt } from "@/components/NailArt";
import { Icon, type IconName } from "@/components/Icons";
import { useI18n } from "@/components/LangProvider";
import { GlidePill } from "@/components/motion";

export type MenuCard = {
  id: string;
  name: string;
  description: string | null;
  price: string;
  duration: string;
  popular: boolean;
  photo: { url: string; width: number; height: number } | null;
  /** The service's own page (what it includes, photos, FAQ); null for packages. */
  detailsHref: string | null;
  bookHref: string;
  /** Packages: what it costs one by one and the services inside. */
  regularPrice?: string | null;
  saving?: string | null;
  includes?: string | null;
};
export type MenuTab = { id: string; name: string; icon: IconName; note?: string | null; cards: MenuCard[] };

/**
 * 1.20 (GS, 28 Dec 18:21): the home menu as cards with room for the information. Tapping a
 * service opens its details (1.21: in a window over the page, see ServiceDialog); "Reservar" is
 * its own button, so reading never starts a booking by accident. One tab per category, plus packages.
 */
export default function ServiceMenu({ tabs }: { tabs: MenuTab[] }) {
  const { t } = useI18n();
  const [active, setActive] = useState(tabs[0]?.id ?? "");
  const base = useId();
  const tabRefs = useRef<(HTMLButtonElement | null)[]>([]);

  // 1.21: the category shortcuts on the first screen scroll here and open their tab.
  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      const id = (event.target as Element | null)?.closest?.<HTMLElement>("[data-menu-tab]")?.dataset.menuTab;
      if (id && tabs.some((tab) => tab.id === id)) setActive(id);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
  }, [tabs]);
  if (!tabs.length) return null;

  const move = (index: number) => {
    const next = (index + tabs.length) % tabs.length;
    setActive(tabs[next].id);
    tabRefs.current[next]?.focus();
  };

  return (
    <div className="sm">
      {tabs.length > 1 ? (
        <div className="sm-tabs" role="tablist" aria-label={t("Categorías de servicios")}>
          <GlidePill active={active} />
          {tabs.map((tab, index) => (
            <button
              key={tab.id}
              ref={(element) => { tabRefs.current[index] = element; }}
              type="button"
              role="tab"
              id={`${base}-tab-${index}`}
              aria-selected={tab.id === active}
              aria-controls={`${base}-panel-${index}`}
              tabIndex={tab.id === active ? 0 : -1}
              onClick={() => setActive(tab.id)}
              onKeyDown={(event) => {
                if (event.key === "ArrowRight") { event.preventDefault(); move(index + 1); }
                if (event.key === "ArrowLeft") { event.preventDefault(); move(index - 1); }
                if (event.key === "Home") { event.preventDefault(); move(0); }
                if (event.key === "End") { event.preventDefault(); move(tabs.length - 1); }
              }}
            >
              <Icon name={tab.icon} />{tab.name}<span className="sm-count">{tab.cards.length}</span>
            </button>
          ))}
        </div>
      ) : null}
      {tabs.map((tab, index) => (
        <div
          key={tab.id}
          className="sm-panel"
          role={tabs.length > 1 ? "tabpanel" : undefined}
          id={`${base}-panel-${index}`}
          aria-labelledby={tabs.length > 1 ? `${base}-tab-${index}` : undefined}
          hidden={tab.id !== active}
        >
          {tab.note ? <p className="sm-note">{tab.note}</p> : null}
          <ul className="sm-grid">
            {tab.cards.map((card, cardIndex) => (
              // A service card opens its page wherever it is tapped (its name is the link, stretched over
              // the card); "Reservar" sits above it and books.
              <li className={`sm-card ${card.detailsHref ? "has-page" : ""}`} key={card.id}>
                <div className={`sm-media lit ${card.photo ? "" : "drawn"}`}>
                  {card.photo ? <img src={card.photo.url} alt="" loading="lazy" width={card.photo.width} height={card.photo.height} /> : <ServiceArt name={card.name} index={cardIndex} pack={Boolean(card.includes)} />}
                  {card.popular ? <span className="sm-flag">{t("Lo más pedido")}</span> : null}
                  {card.saving ? <span className="sm-flag sm-save">{t("Ahorras {amount}", { amount: card.saving })}</span> : null}
                </div>
                <div className="sm-body">
                  <h3 className="sm-name">{card.detailsHref ? <Link href={card.detailsHref} data-service-details={card.id}>{card.name}</Link> : <button type="button" className="sm-open" data-service-details={card.id}>{card.name}</button>}</h3>
                  <p className="sm-price">
                    <strong>{card.price}</strong>
                    {card.regularPrice ? <s aria-label={t("Precio por separado {amount}", { amount: card.regularPrice })}>{card.regularPrice}</s> : null}
                  </p>
                  {card.description ? <p className="sm-desc">{card.description}</p> : null}
                  {card.includes ? <p className="sm-includes">{t("Incluye {names}", { names: card.includes })}</p> : null}
                  <p className="sm-meta"><Icon name="clock" />{card.duration}</p>
                  <div className="sm-actions">
                    {card.detailsHref ? <Link className="sm-details" href={card.detailsHref} data-service-details={card.id} aria-label={t("Ver detalles de {name}", { name: card.name })}>{t("Ver detalles")}</Link> : <button type="button" className="sm-details sm-open" data-service-details={card.id} aria-label={t("Ver detalles de {name}", { name: card.name })}>{t("Ver detalles")}</button>}
                    <a className="button small sm-book" href={card.bookHref} aria-label={t("Reservar {name}", { name: card.name })}>{t("Reservar")}</a>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </div>
  );
}
