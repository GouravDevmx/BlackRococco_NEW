"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ServiceSwatch } from "@/components/NailArt";
import { Icon } from "@/components/Icons";
import { useI18n } from "@/components/LangProvider";

export type ServiceDetail = {
  name: string;
  category: string;
  description: string | null;
  price: string;
  duration: string;
  photo: { url: string; width: number; height: number } | null;
  /** The service's own page: the same address as the link that opens this window. */
  href: string;
  bookHref: string;
  /** Which drawn nail stands in while there is no photo (the same one as on its card). */
  swatch: number;
};

/**
 * 1.21 (GS, 29 Dec): a service's details open in a window over the page, so the client keeps her
 * place. The links stay ordinary links to the service's page: Google still reads and lists those
 * pages, and opening one in a new tab, or without JavaScript, works as before.
 */
export default function ServiceDialog({ services, note }: { services: ServiceDetail[]; note?: string | null }) {
  const { t } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [current, setCurrent] = useState<ServiceDetail | null>(null);

  useEffect(() => {
    const byHref = new Map(services.map((service) => [service.href, service]));
    const onClick = (event: MouseEvent) => {
      // A new tab, a new window or a download is the visitor's choice: leave it alone.
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.<HTMLAnchorElement>("a[data-service-details]");
      const service = link ? byHref.get(link.getAttribute("href") ?? "") : undefined;
      if (!link || !service || !dialog.current?.showModal) return;
      // Before the link's own handler, which would go to the page.
      event.preventDefault();
      event.stopPropagation();
      opener.current = link;
      setCurrent(service);
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [services]);

  useEffect(() => {
    if (!current || !dialog.current) return;
    if (!dialog.current.open) dialog.current.showModal();
    dialog.current.scrollTop = 0;
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, [current]);

  const close = () => dialog.current?.close();

  return (
    <dialog
      ref={dialog}
      className="sd"
      aria-labelledby="sd-title"
      onClose={() => { setCurrent(null); opener.current?.focus({ preventScroll: true }); }}
      // The dark area around the window closes it.
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      {current ? (
        <div className="sd-box">
          <button type="button" className="sd-close" onClick={close} aria-label={t("Cerrar")}>×</button>
          <div className="sd-media">
            {current.photo
              ? <img src={current.photo.url} alt="" width={current.photo.width} height={current.photo.height} />
              : <ServiceSwatch index={current.swatch} label="" uid="dialog" />}
          </div>
          <div className="sd-body">
            <p className="sd-category">{current.category}</p>
            <h2 id="sd-title">{current.name}</h2>
            <p className="sd-facts"><strong>{current.price}</strong><span><Icon name="clock" />{current.duration}</span></p>
            {current.description ? <p className="sd-text">{current.description}</p> : null}
            {note ? <p className="sd-note">{note}</p> : null}
            <div className="sd-actions">
              <a className="button large" href={current.bookHref}>{t("Reservar cita")}</a>
              <Link className="hm-link" href={current.href}>{t("Más información")}</Link>
            </div>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
