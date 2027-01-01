"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ServiceArt } from "@/components/NailArt";
import { Icon } from "@/components/Icons";
import { useI18n } from "@/components/LangProvider";
import { RollNumber, shareElement } from "@/components/motion";
import { formatMoney } from "@/lib/format-money";
import type { DetailRules, ServiceDetail } from "@/lib/service-details";

const cardPhoto = (link: Element | null) => link?.closest(".sm-card, .pr-card")?.querySelector<HTMLElement>(".sm-media, .pr-photo");

type Times = { key: string; state: "loading" | "ready" | "error"; date: string; starts: string[] };
const SHOWN_TIMES = 6;

function length(minutes: number) {
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return hours ? (rest ? `${hours} h ${rest} min` : `${hours} h`) : `${rest} min`;
}

/**
 * 1.21 (GS, 29 Dec): a service's details open in a window over the page, so the client keeps her
 * place. 1.22 (GS, 30 Dec): the window holds everything (what it includes, extras, the package that
 * saves, the next free times and the rules), so nobody needs another page to decide. The links that
 * open it stay ordinary links to the service's page: Google still reads and lists those pages, and
 * opening one in a new tab, or without JavaScript, works as before.
 */
export default function ServiceDialog({ services, rules }: { services: ServiceDetail[]; rules: DetailRules }) {
  const { t, lang } = useI18n();
  const dialog = useRef<HTMLDialogElement>(null);
  const title = useRef<HTMLHeadingElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const opener = useRef<HTMLElement | null>(null);
  const [currentId, setCurrentId] = useState<string | null>(null);
  const [picked, setPicked] = useState<string[]>([]);
  const [photo, setPhoto] = useState(0);
  const [times, setTimes] = useState<Times | null>(null);
  const byId = useMemo(() => new Map(services.map((service) => [service.id, service])), [services]);
  const current = currentId ? byId.get(currentId) ?? null : null;

  const show = (id: string) => { setPicked([]); setPhoto(0); setCurrentId(id); };

  useEffect(() => {
    const onClick = (event: MouseEvent) => {
      // A new tab, a new window or a download is the visitor's choice: leave it alone.
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = (event.target as Element | null)?.closest?.<HTMLElement>("[data-service-details]");
      const id = link?.dataset.serviceDetails ?? "";
      if (!link || !byId.has(id) || !dialog.current?.showModal) return;
      // Before the link's own handler, which would go to the page.
      event.preventDefault();
      event.stopPropagation();
      opener.current = link;
      // The card's picture grows into the window's picture.
      shareElement(cardPhoto(link), () => flushSync(() => show(id)), () => dialog.current?.querySelector<HTMLElement>(".sd-media"));
    };
    document.addEventListener("click", onClick, true);
    return () => document.removeEventListener("click", onClick, true);
  }, [byId]);

  const open = Boolean(current);
  useEffect(() => {
    const box = dialog.current;
    if (!open || !box) return;
    if (!box.open) box.showModal();
    document.body.style.overflow = "hidden";
    // The page behind steps back from the middle of what she is looking at.
    const page = box.closest("main");
    page?.style.setProperty("--back-y", `${window.scrollY + window.innerHeight / 2 - page.offsetTop}px`);
    // On a phone the window fills the screen, so Back has to close it, not leave the page.
    window.history.pushState({ ...(window.history.state ?? {}), serviceWindow: true }, "");
    const onBack = () => box.close();
    window.addEventListener("popstate", onBack);
    return () => { window.removeEventListener("popstate", onBack); document.body.style.overflow = ""; };
  }, [open]);
  useEffect(() => {
    if (!currentId) return;
    scroller.current?.scrollTo({ top: 0 });
    title.current?.focus({ preventScroll: true });
  }, [currentId]);

  // Real free times for this service with the extras she ticked.
  const key = current ? `${current.id}|${picked.join("+")}` : "";
  useEffect(() => {
    if (!current) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      const today = new Intl.DateTimeFormat("en-CA", { timeZone: rules.timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date());
      setTimes({ key, state: "loading", date: "", starts: [] });
      fetch("/api/public/availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ services: current.lines.map((line, index) => ({ ...line, extraIds: index === 0 ? picked : [] })), date: today, advance: true }),
        signal: controller.signal,
        cache: "no-store",
      }).then(async (response) => {
        if (!response.ok) throw new Error("times");
        const data = (await response.json()) as { date: string; plans: { startAt: string; leavesGap?: boolean }[] };
        const all = [...new Set(data.plans.map((plan) => plan.startAt))];
        const tidy = [...new Set(data.plans.filter((plan) => !plan.leavesGap).map((plan) => plan.startAt))];
        setTimes({ key, state: "ready", date: data.date, starts: (tidy.length >= 3 ? tidy : all).sort() });
      }).catch(() => { if (!controller.signal.aborted) setTimes({ key, state: "error", date: "", starts: [] }); });
    }, 200);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [key, current, picked, rules.timezone]);

  const money = (cents: number) => formatMoney(cents, rules.locale, rules.currency);
  const dateLocale = lang === "en" ? "en-US" : rules.locale;
  const close = () => {
    const box = dialog.current;
    if (!box?.open) return;
    const card = cardPhoto(opener.current);
    const seen = card?.getBoundingClientRect();
    const back = seen && seen.bottom > 0 && seen.top < window.innerHeight ? card : null;
    shareElement(back ? box.querySelector<HTMLElement>(".sd-media") : null, () => box.close(), back ? () => back : undefined);
  };
  const extras = current?.extras ?? [];
  const chosen = extras.filter((extra) => picked.includes(extra.id));
  const total = (current?.priceCents ?? 0) + chosen.reduce((sum, extra) => sum + extra.priceCents, 0);
  const minutes = (current?.minutes ?? 0) + chosen.reduce((sum, extra) => sum + extra.minutes, 0);
  const link = (more = "") => `${rules.bookingPath}?${current?.booking ?? ""}${picked.length ? `&extras=${picked.map(encodeURIComponent).join(",")}` : ""}&paso=horario${more}`;
  const fresh = times?.key === key ? times : null;
  const dayName = (date: string) => {
    const words = new Intl.DateTimeFormat(dateLocale, { timeZone: "UTC", weekday: "long", day: "numeric", month: "long" }).format(new Date(`${date}T12:00:00Z`));
    return words.charAt(0).toUpperCase() + words.slice(1);
  };
  const hour = (startAt: string) => new Intl.DateTimeFormat(dateLocale, { timeZone: rules.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(startAt));

  return (
    <dialog
      ref={dialog}
      className="sd"
      aria-labelledby="sd-title"
      onClose={() => {
        setCurrentId(null);
        if (window.history.state?.serviceWindow) window.history.back();
        opener.current?.focus({ preventScroll: true });
      }}
      // The dark area around the window closes it.
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}
    >
      {current ? (
        <div className="sd-box">
          <button type="button" className="sd-close" onClick={close} aria-label={t("Cerrar")}>×</button>
          <p className="sd-top" aria-hidden="true">{current.name}</p>
          <div className="sd-scroll" ref={scroller}>
            <div className={`sd-media lit ${current.photos.length ? "" : "drawn"}`}>
              {current.photos.length
                ? <img src={current.photos[Math.min(photo, current.photos.length - 1)].url} alt={current.name} />
                : <ServiceArt name={current.name} index={current.swatch} pack={current.booking.startsWith("paquete=")} eager />}
              {current.photos.length > 1 ? (
                <div className="sd-thumbs">
                  {current.photos.map((item, index) => (
                    <button type="button" key={item.url} aria-pressed={index === photo} onClick={() => setPhoto(index)} aria-label={t("Foto {n}", { n: index + 1 })}><img src={item.url} alt="" /></button>
                  ))}
                </div>
              ) : null}
            </div>
            <div className="sd-main">
              <p className="sd-category">{current.category}</p>
              <h2 id="sd-title" ref={title} tabIndex={-1}>{current.name}</h2>
              <p className="sd-facts">
                <strong>{money(current.priceCents)}</strong>
                {current.regularCents ? <><s>{money(current.regularCents)}</s><em>{t("Ahorras {amount}", { amount: money(current.regularCents - current.priceCents) })}</em></> : null}
                <span><Icon name="clock" />{length(current.minutes)}</span>
              </p>
              {current.summary ? <p className="sd-text">{current.summary}</p> : null}
              {current.includes.length ? (
                <section className="sd-part"><h3>{t("Qué incluye")}</h3><ul className="sd-list">{current.includes.map((line) => <li key={line}><Icon name="check" />{line}</li>)}</ul></section>
              ) : null}
              {current.parts.length ? (
                <section className="sd-part">
                  <h3>{t("Qué incluye")}</h3>
                  {current.parts.map((part) => (
                    <div className="sd-sub" key={part.name}><h4>{part.name}</h4>{part.includes.length ? <ul className="sd-list">{part.includes.map((line) => <li key={line}><Icon name="check" />{line}</li>)}</ul> : null}</div>
                  ))}
                </section>
              ) : null}
              {current.notes.map((note) => <p className="sd-text sd-extra-note" key={note}>{note}</p>)}
              {current.offer ? (
                <button type="button" className="sd-offer" onClick={() => show(current.offer!.id)}>
                  <Icon name="gift" />
                  <span><strong>{t("Agrega {name} por {amount}", { name: current.offer.add, amount: money(current.offer.addCents) })}</strong><small>{t("Ahorras {amount}", { amount: money(current.offer.savingCents) })} · {t("Ver paquete")}</small></span>
                </button>
              ) : null}
              {extras.length ? (
                <fieldset className="sd-part sd-extras">
                  <legend>{t("Extras")}</legend>
                  {extras.map((extra) => (
                    <label key={extra.id}>
                      <input type="checkbox" checked={picked.includes(extra.id)} onChange={() => setPicked((now) => (now.includes(extra.id) ? now.filter((id) => id !== extra.id) : [...now, extra.id]))} />
                      <span>{extra.name}{extra.description ? <small>{extra.description}</small> : null}</span>
                      <b>{extra.priceCents ? `+${money(extra.priceCents)}` : t("Sin costo")}{extra.minutes ? <small>+{length(extra.minutes)}</small> : null}</b>
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </div>
            <div className="sd-side">
              <section className="sd-times" aria-live="polite">
                <h3>{t("Próximos horarios")}</h3>
                {!fresh || fresh.state === "loading" ? <><p className="sr-only">{t("Buscando horarios…")}</p><ul className="skeleton" aria-hidden="true">{Array.from({ length: SHOWN_TIMES }, (_, index) => <li key={index} />)}</ul></> : null}
                {fresh?.state === "ready" && fresh.starts.length ? (
                  <>
                    <p className="sd-day">{dayName(fresh.date)}</p>
                    <ul className="handoff">{fresh.starts.slice(0, SHOWN_TIMES).map((start) => <li key={start}><a href={link(`&date=${fresh.date}&hora=${encodeURIComponent(start)}`)}>{hour(start)}</a></li>)}</ul>
                    <a className="hm-link" href={link(`&date=${fresh.date}`)}>{t("Ver más días y horas")}</a>
                  </>
                ) : null}
                {fresh && (fresh.state === "error" || (fresh.state === "ready" && !fresh.starts.length)) ? <a className="hm-link" href={link()}>{t("Ver horarios libres")}</a> : null}
              </section>
              {rules.rules.length ? <ul className="sd-rules">{rules.rules.map((rule) => <li key={rule}>{rule}</li>)}</ul> : null}
            </div>
          </div>
          <div className="sd-bar">
            <p aria-live="polite"><strong><RollNumber value={money(total)} /></strong><span>{length(minutes)}</span></p>
            <a className="button large" href={link()}>{t("Reservar cita")}</a>
          </div>
        </div>
      ) : null}
    </dialog>
  );
}
