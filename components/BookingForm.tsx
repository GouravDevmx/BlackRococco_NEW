"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { sameVisit, type VisitRef } from "@/lib/booking/visit-match";
import { formatMoney } from "@/lib/format-money";
import { cancellationPolicyText, CHANGE_POLICY } from "@/lib/policy-copy";
import type { CatalogCategory, CatalogPhoto, CatalogService, CatalogTechnician } from "@/lib/public-catalog";
import { userMessage } from "@/lib/user-message";

type Settings = { timezone: string; locale: string; currency: string; cancellationCutoffHours: number; paymentHoldMinutes: number };
type PlanItem = { position: number; serviceId: string; serviceName: string; technicianId: string; technicianName: string; startAt: string; endAt: string };
type Plan = { id: string; startAt: string; endAt: string; visitDurationMinutes: number; totalPriceCents: number; totalDepositCents: number; items: PlanItem[] };
type Quote = { version: string; totalCents: number; depositCents: number; balanceCents: number; holdExpiresAt: string; items: VisitRef["items"] };
type ApiError = { error?: string; code?: string };
type Step = "service" | "time" | "details";

/** An error whose text came from our server and is safe to show as written. */
class ServerMessage extends Error {}
// Answers that mean the held time is gone: send the client back to choose another.
const SLOT_GONE_CODES = new Set(["HOLD_EXPIRED", "HOLD_MISMATCH", "SLOT_TAKEN", "SLOT_HELD", "PAST_SLOT"]);
const MAX_SERVICES = 6;

function visitOf(plan: Plan): VisitRef {
  return { items: plan.items.map(({ position, serviceId, technicianId, startAt }) => ({ position, serviceId, technicianId, startAt })) };
}
function randomToken(bytes = 32) {
  const buffer = new Uint8Array(bytes);
  crypto.getRandomValues(buffer);
  return Array.from(buffer, (value) => value.toString(16).padStart(2, "0")).join("");
}
async function responseJson<T>(response: Response): Promise<T> {
  return (await response.json().catch(() => ({}))) as T;
}
function addDays(date: string, days: number) {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}
const nowMs = () => Date.now();

function Gallery({ photos, name, onOpen }: { photos: CatalogPhoto[]; name: string; onOpen: (index: number) => void }) {
  const [index, setIndex] = useState(0);
  if (!photos.length) return null;
  return (
    <div className="bk-gallery">
      <div className="bk-gallery-track" onScroll={(event) => { const track = event.currentTarget; setIndex(Math.round(track.scrollLeft / track.clientWidth)); }}>
        {photos.map((photo, position) => (
          <button type="button" key={photo.url} className="bk-gallery-photo" onClick={() => onOpen(position)} aria-label={`Ver foto ${position + 1} de ${photos.length} de ${name}`}>
            <img src={photo.url} alt="" width={photo.width} height={photo.height} loading={position ? "lazy" : "eager"} />
          </button>
        ))}
      </div>
      {photos.length > 1 ? <div className="bk-gallery-progress" aria-hidden="true"><span style={{ width: `${100 / photos.length}%`, transform: `translateX(${index * 100}%)` }} /></div> : null}
    </div>
  );
}

function Lightbox({ photos, start, name, onClose }: { photos: CatalogPhoto[]; start: number; name: string; onClose: () => void }) {
  const track = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  useEffect(() => { close.current = onClose; });
  useEffect(() => {
    track.current?.scrollTo({ left: start * track.current.clientWidth });
    const onKey = (event: KeyboardEvent) => { if (event.key === "Escape") close.current(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [start]);
  return (
    <div className="bk-lightbox" role="dialog" aria-modal="true" aria-label={`Fotos de ${name}`}>
      <button type="button" className="bk-lightbox-close" onClick={onClose} autoFocus>Cerrar</button>
      <div className="bk-lightbox-track" ref={track}>
        {photos.map((photo) => <img key={photo.url} src={photo.url} alt={name} width={photo.width} height={photo.height} />)}
      </div>
    </div>
  );
}

export default function BookingForm({
  categories,
  technicians,
  settings,
  today,
  maxDate,
  initialServiceIds = [],
  initialDate,
}: {
  categories: CatalogCategory[];
  technicians: CatalogTechnician[];
  settings: Settings;
  today: string;
  maxDate: string;
  initialServiceIds?: string[];
  initialDate?: string;
}) {
  const services = useMemo(() => {
    const all = new Map<string, CatalogService & { categoryId: string; subcategoryName: string }>();
    for (const category of categories) for (const sub of category.subcategories) for (const service of sub.services) all.set(service.id, { ...service, categoryId: category.id, subcategoryName: sub.name });
    return all;
  }, [categories]);
  const preselected = initialServiceIds.filter((id) => services.has(id)).slice(0, MAX_SERVICES);
  const [step, setStep] = useState<Step>("service");
  const [openCategoryId, setOpenCategoryId] = useState(preselected[0] ? services.get(preselected[0])!.categoryId : categories.length === 1 ? categories[0].id : "");
  const [subFilter, setSubFilter] = useState("all");
  const [serviceIds, setServiceIds] = useState<string[]>(preselected);
  const [technicianId, setTechnicianId] = useState("");
  const [date, setDate] = useState(initialDate || today);
  const [plans, setPlans] = useState<Plan[]>([]);
  const [nextDates, setNextDates] = useState<string[]>([]);
  const [availability, setAvailability] = useState<"idle" | "loading" | "ready" | "error">("idle");
  const [availabilityRetry, setAvailabilityRetry] = useState(0);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [holdingPlanId, setHoldingPlanId] = useState("");
  const [quote, setQuote] = useState<Quote | null>(null);
  // The token of the hold behind the selected time. Each selection gets its own token,
  // so a late reply for an earlier choice can never change what is held for this one.
  const [heldToken, setHeldToken] = useState("");
  const [clock, setClock] = useState(nowMs);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [notes, setNotes] = useState("");
  const [policyAccepted, setPolicyAccepted] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [lightbox, setLightbox] = useState<{ service: CatalogService; index: number } | null>(null);
  const managementToken = useRef("");
  const idempotencyKey = useRef("");
  const requestVersion = useRef(0);
  // Bumped by every time click and every change of services, date or specialist.
  // A hold reply that is not for the latest action is discarded (and its hold released).
  const selectionSeq = useRef(0);
  // Every hold token this page used that may still hold a time on the server. A new
  // choice names them ("replaces") so the server removes them in the same step: the
  // client's own earlier click can never block her new time.
  const ownTokens = useRef(new Set<string>());
  const inFlight = useRef(new Set<string>());
  const activeToken = useRef("");

  const money = useCallback((cents: number) => formatMoney(cents, settings.locale, settings.currency), [settings.locale, settings.currency]);
  const timeOf = (value: string) => new Intl.DateTimeFormat(settings.locale, { timeZone: settings.timezone, hour: "2-digit", minute: "2-digit" }).format(new Date(value));
  const longDay = (value: string) => new Intl.DateTimeFormat(settings.locale, { timeZone: settings.timezone, weekday: "long", day: "numeric", month: "long" }).format(new Date(value));
  const dayLabel = (local: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(settings.locale, { timeZone: "UTC", ...options }).format(new Date(`${local}T12:00:00Z`));

  const selected = serviceIds.map((id) => services.get(id)!).filter(Boolean);
  const selectedPlan = plans.find((plan) => plan.id === selectedPlanId) || null;
  const heldQuote = quote && selectedPlan && sameVisit(quote, visitOf(selectedPlan)) ? quote : null;
  const holdSeconds = heldQuote ? Math.max(0, Math.ceil((new Date(heldQuote.holdExpiresAt).getTime() - clock) / 1000)) : 0;
  // Booking needs the full number (10 digits in Mexico): say so instead of a silent disabled button.
  const phoneDigits = phone.replace(/\D/g, "");
  const phoneIncomplete = phoneDigits.length > 0 && phoneDigits.length < 10;
  const listedTotal = selected.reduce((total, service) => total + service.priceCents, 0);
  const listedMinutes = selected.reduce((total, service) => total + service.durationMinutes, 0);
  // Specialists who can do the whole visit; with nobody in particular the studio may combine.
  const specialists = technicians.filter((technician) => serviceIds.length && serviceIds.every((id) => technician.serviceIds.includes(id)));
  const chosenTechnician = specialists.some((technician) => technician.id === technicianId) ? technicianId : "";
  // With no preference she sees each time once: the visit with the fewest specialists (no hand-offs).
  const shownPlans = useMemo(() => {
    if (chosenTechnician) return plans;
    const people = (plan: Plan) => new Set(plan.items.map((item) => item.technicianId)).size;
    const best = new Map<string, Plan>();
    for (const plan of plans) if (!best.has(plan.startAt) || people(plan) < people(best.get(plan.startAt)!)) best.set(plan.startAt, plan);
    return [...best.values()];
  }, [plans, chosenTechnician]);

  useEffect(() => {
    managementToken.current = randomToken();
    idempotencyKey.current = crypto.randomUUID();
  }, []);

  const releaseToken = useCallback((token: string, keepalive = false) => {
    if (!token) return;
    void fetch("/api/public/holds", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token }), keepalive })
      .then((response) => { if (response.ok) ownTokens.current.delete(token); })
      .catch(() => undefined); // still listed, so the next choice replaces it
  }, []);
  const releaseHold = useCallback(() => {
    if (!activeToken.current) return;
    releaseToken(activeToken.current);
    activeToken.current = "";
  }, [releaseToken]);
  const clearSelection = useCallback(() => {
    setSelectedPlanId(""); setQuote(null); setHeldToken(""); setHoldingPlanId("");
  }, []);

  const requestKey = step === "service" ? "" : `${serviceIds.join(",")}|${chosenTechnician}|${date}`;
  useEffect(() => {
    const controller = new AbortController();
    queueMicrotask(() => {
      if (controller.signal.aborted) return;
      const version = ++requestVersion.current;
      selectionSeq.current += 1; // a hold reply still on its way is for the previous choices
      releaseHold(); clearSelection(); setPlans([]); setNextDates([]); setError("");
      if (!requestKey) { setAvailability("idle"); return; }
      const [ids, technician, day] = requestKey.split("|");
      setAvailability("loading");
      fetch("/api/public/availability", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ services: ids.split(",").map((serviceId) => ({ serviceId, technicianId: technician || null })), date: day }),
        signal: controller.signal,
        cache: "no-store",
      }).then(async (response) => {
        const data = await responseJson<{ plans?: Plan[]; nextDates?: string[] } & ApiError>(response);
        if (!response.ok) throw new ServerMessage(data.error || "No pudimos consultar los horarios en este momento.");
        if (version !== requestVersion.current) return;
        setPlans(data.plans || []); setNextDates(data.nextDates || []); setAvailability("ready");
      }).catch((reason: unknown) => {
        if (controller.signal.aborted || version !== requestVersion.current) return;
        setAvailability("error");
        setError(reason instanceof ServerMessage ? reason.message : "No pudimos consultar los horarios. Revisa tu conexión e intenta de nuevo.");
      });
    });
    return () => controller.abort();
  }, [requestKey, releaseHold, clearSelection, availabilityRetry]);

  useEffect(() => {
    const tokens = ownTokens.current;
    return () => { for (const token of tokens) releaseToken(token, true); };
  }, [releaseToken]);

  useEffect(() => {
    if (!heldQuote) return;
    const expiresAt = new Date(heldQuote.holdExpiresAt).getTime();
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClock(now);
      if (now >= expiresAt) {
        activeToken.current = ""; clearSelection(); setStep("time");
        setError("El tiempo para completar la reserva terminó. Elige de nuevo tu horario.");
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [heldQuote, clearSelection]);

  function toggleService(id: string) {
    setError("");
    setServiceIds((current) => {
      if (current.includes(id)) return current.filter((value) => value !== id);
      if (current.length >= MAX_SERVICES) { setError(`Puedes reservar hasta ${MAX_SERVICES} servicios en una visita.`); return current; }
      return [...current, id];
    });
  }

  async function selectPlan(plan: Plan) {
    const seq = ++selectionSeq.current;
    // Let go of what was held and show nothing as selected until the server confirms this exact visit.
    releaseHold();
    const replaces = [...ownTokens.current].slice(-10);
    const token = randomToken();
    activeToken.current = token;
    ownTokens.current.add(token);
    inFlight.current.add(token);
    clearSelection(); setHoldingPlanId(plan.id); setError("");
    try {
      const response = await fetch("/api/public/holds", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token, replaces, items: visitOf(plan).items }),
      });
      inFlight.current.delete(token);
      const data = await responseJson<{ quote?: Quote } & ApiError>(response);
      if (response.ok) {
        // The server removed the replaced holds; one whose own request is still travelling stays listed.
        for (const old of replaces) if (!inFlight.current.has(old)) ownTokens.current.delete(old);
      } else {
        ownTokens.current.delete(token); // refused: it never held anything
      }
      if (seq !== selectionSeq.current) {
        if (response.ok) releaseToken(token); // superseded by a newer choice: never shown, slot freed
        return;
      }
      if (!response.ok || !data.quote) {
        // Only a time the server rejected is removed from the list; a dropped connection or a busy server is not.
        if (response.status >= 400 && response.status < 500 && response.status !== 429) setPlans((current) => current.filter((item) => item.id !== plan.id));
        throw new ServerMessage(data.error || "Ese horario ya no está disponible.");
      }
      if (!sameVisit(data.quote, visitOf(plan))) {
        releaseToken(token);
        throw new ServerMessage("No pudimos apartar ese horario. Elígelo de nuevo.");
      }
      setClock(nowMs()); setSelectedPlanId(plan.id); setQuote(data.quote); setHeldToken(token);
      idempotencyKey.current = crypto.randomUUID();
    } catch (reason) {
      // A dropped connection may or may not have reached the server: the token stays listed.
      inFlight.current.delete(token);
      if (seq !== selectionSeq.current) return;
      if (activeToken.current === token) activeToken.current = "";
      setError(reason instanceof ServerMessage ? reason.message : "No pudimos apartar ese horario. Revisa tu conexión e intenta de nuevo.");
    } finally {
      if (seq === selectionSeq.current) setHoldingPlanId("");
    }
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (!selectedPlan || !heldQuote || !heldToken) { setStep("time"); setError("Elige un horario antes de continuar."); return; }
    if (!policyAccepted) { setError("Acepta la política de cambios para reservar."); return; }
    setSubmitting(true); setError(""); setNotice("");
    try {
      const response = await fetch("/api/public/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name, phone, email, notes,
          idempotencyKey: idempotencyKey.current,
          managementToken: managementToken.current,
          holdToken: heldToken,
          expectedVisit: visitOf(selectedPlan),
          policyAccepted: true,
          acceptedQuoteVersion: heldQuote.version,
        }),
      });
      const data = await responseJson<{ managePath?: string } & ApiError>(response);
      if (data.code === "QUOTE_CHANGED") {
        // Nothing was booked: hold the same time again to show the new total.
        setNotice("El precio de tu visita cambió. Revisa el nuevo total y confirma de nuevo.");
        setSubmitting(false);
        await selectPlan(selectedPlan);
        return;
      }
      if (data.code && SLOT_GONE_CODES.has(data.code)) {
        releaseHold(); clearSelection(); setStep("time"); setSubmitting(false);
        setError(data.code === "HOLD_EXPIRED" ? "Tu horario apartado venció. Elige de nuevo; tus datos se conservan." : "Ese horario acaba de ocuparse. Elige otro; tus datos se conservan.");
        return;
      }
      if (!response.ok || !data.managePath) throw new Error(data.error || "No fue posible crear la cita.");
      activeToken.current = "";
      window.location.assign(data.managePath);
    } catch (reason) {
      setError(userMessage(reason, "No fue posible crear la cita.")); setSubmitting(false);
    }
  }

  if (!categories.length) {
    return <div className="bk-empty"><h2>Las reservas abren muy pronto</h2><p>Estamos preparando nuestro menú de servicios.</p></div>;
  }

  const openCategory = categories.find((category) => category.id === openCategoryId) || null;
  const days = Array.from({ length: 21 }, (_, index) => addDays(today, index)).filter((day) => day <= maxDate);
  const periods = [["Mañana", 0, 12], ["Tarde", 12, 17], ["Noche", 17, 24]] as const;
  const hourOf = (plan: Plan) => Number(new Intl.DateTimeFormat("en-GB", { timeZone: settings.timezone, hour: "2-digit", hourCycle: "h23" }).format(new Date(plan.startAt)));
  const stepIndex = { service: 0, time: 1, details: 2 }[step];
  const goTo = (next: Step) => { setError(""); setStep(next); window.scrollTo({ top: 0, behavior: "smooth" }); };

  return (
    <form className="bk" onSubmit={submit}>
      <ol className="bk-steps" aria-label="Pasos de tu reserva">
        {["Servicio", "Horario", "Tus datos"].map((label, index) => (
          <li key={label} aria-current={index === stepIndex ? "step" : undefined} className={index < stepIndex ? "done" : ""}>
            {index < stepIndex ? <button type="button" onClick={() => goTo((["service", "time", "details"] as const)[index])}>{label}</button> : <span>{label}</span>}
          </li>
        ))}
      </ol>

      {error ? <p className="alert error" role="alert">{error}{availability === "error" ? <> <button type="button" className="text-button" onClick={() => setAvailabilityRetry((value) => value + 1)}>Reintentar</button></> : null}</p> : null}
      {notice ? <p className="notice notice-warm" role="status">{notice}</p> : null}

      {step === "service" ? (
        <section className="bk-panel">
          {!openCategory ? (
            <>
              <h2 className="bk-title">¿Qué te consentimos hoy?</h2>
              <ul className="bk-menu">
                {categories.map((category) => {
                  const all = category.subcategories.flatMap((sub) => sub.services);
                  const cover = all.find((service) => service.photos.length)?.photos[0];
                  const count = all.filter((service) => serviceIds.includes(service.id)).length;
                  return (
                    <li key={category.id}>
                      <button type="button" className="bk-menu-item" onClick={() => { setOpenCategoryId(category.id); setSubFilter("all"); }}>
                        <span className="bk-menu-text">
                          <strong>{category.name}</strong>
                          <small>{all.length} {all.length === 1 ? "servicio" : "servicios"}, desde {money(Math.min(...all.map((service) => service.priceCents)))}</small>
                          {count ? <em>{count} {count === 1 ? "elegido" : "elegidos"}</em> : null}
                        </span>
                        {cover ? <img src={cover.url} alt="" className="bk-menu-cover" /> : <span className="bk-menu-cover placeholder" aria-hidden="true" />}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : (
            <>
              {categories.length > 1 ? <button type="button" className="bk-back" onClick={() => setOpenCategoryId("")}>Todas las categorías</button> : null}
              <h2 className="bk-title">{openCategory.name}</h2>
              {openCategory.subcategories.length > 1 ? (
                <div className="bk-tabs" role="tablist" aria-label={`Tipos de ${openCategory.name}`}>
                  {[{ id: "all", name: "Todo" }, ...openCategory.subcategories].map((sub) => (
                    <button type="button" role="tab" key={sub.id} aria-selected={subFilter === sub.id} onClick={() => setSubFilter(sub.id)}>{sub.name}</button>
                  ))}
                </div>
              ) : null}
              {openCategory.subcategories.filter((sub) => subFilter === "all" || sub.id === subFilter).map((sub) => (
                <div className="bk-sub" key={sub.id}>
                  {openCategory.subcategories.length > 1 ? <h3>{sub.name}</h3> : null}
                  {sub.services.map((service) => {
                    const chosen = serviceIds.includes(service.id);
                    return (
                      <article className={`bk-service ${chosen ? "chosen" : ""}`} key={service.id}>
                        <Gallery photos={service.photos} name={service.name} onOpen={(index) => setLightbox({ service, index })} />
                        <div className="bk-service-body">
                          <h4>{service.name}</h4>
                          {service.description ? <p>{service.description}</p> : null}
                          <div className="bk-service-facts">
                            <span>{service.durationMinutes} min</span>
                            <strong>{money(service.priceCents)}</strong>
                          </div>
                          {service.depositCents > 0 ? <small className="bk-deposit-note">Anticipo de {money(service.depositCents)} para apartar</small> : null}
                          <button type="button" className={`button ${chosen ? "" : "secondary"} bk-choose`} aria-pressed={chosen} onClick={() => toggleService(service.id)} data-service={service.id}>
                            {chosen ? "Elegido" : "Elegir"}
                          </button>
                        </div>
                      </article>
                    );
                  })}
                </div>
              ))}
            </>
          )}
        </section>
      ) : null}

      {step === "time" ? (
        <section className="bk-panel">
          <h2 className="bk-title">¿Cuándo te esperamos?</h2>
          {specialists.length ? (
            <fieldset className="bk-field">
              <legend>Con quién</legend>
              <div className="bk-chips">
                {[{ id: "", name: "Sin preferencia" }, ...specialists].map((technician) => (
                  <button type="button" key={technician.id || "any"} aria-pressed={chosenTechnician === technician.id} onClick={() => setTechnicianId(technician.id)}>{technician.name}</button>
                ))}
              </div>
            </fieldset>
          ) : null}
          <fieldset className="bk-field">
            <legend>Qué día</legend>
            <div className="bk-days">
              {days.map((day) => (
                <button type="button" key={day} aria-pressed={date === day} onClick={() => setDate(day)} aria-label={dayLabel(day, { weekday: "long", day: "numeric", month: "long" })}>
                  <small>{dayLabel(day, { weekday: "short" }).replace(".", "")}</small>
                  <strong>{dayLabel(day, { day: "numeric" })}</strong>
                </button>
              ))}
            </div>
            <label className="bk-other-date">Otra fecha<input type="date" min={today} max={maxDate} value={date} onChange={(event) => event.target.value && setDate(event.target.value)} /></label>
          </fieldset>
          <div className="bk-field" aria-live="polite">
            <p className="bk-legend">{dayLabel(date, { weekday: "long", day: "numeric", month: "long" })}</p>
            {availability === "loading" ? <p className="bk-quiet"><span className="spinner" /> Buscando horarios…</p> : null}
            {availability === "ready" && !plans.length ? (
              <div className="bk-none">
                <p>No quedan horarios este día{chosenTechnician ? ` con ${specialists.find((item) => item.id === chosenTechnician)?.name}` : ""}.</p>
                {nextDates.length ? (
                  <>
                    <p className="bk-quiet">Próximos días con horario:</p>
                    <div className="bk-chips">{nextDates.map((day) => <button type="button" key={day} onClick={() => setDate(day)}>{dayLabel(day, { weekday: "long", day: "numeric", month: "short" })}</button>)}</div>
                  </>
                ) : <p className="bk-quiet">Prueba otra fecha o escríbenos y te buscamos un espacio.</p>}
              </div>
            ) : null}
            {periods.map(([label, from, to]) => {
              const group = shownPlans.filter((plan) => hourOf(plan) >= from && hourOf(plan) < to);
              if (!group.length) return null;
              return (
                <div className="bk-period" key={label}>
                  <h3>{label}</h3>
                  <div className="time-grid" role="group" aria-label={`Horarios de la ${label.toLowerCase()}`}>
                    {group.map((plan) => (
                      <button type="button" key={plan.id} className={`visit-plan-option ${selectedPlanId === plan.id ? "selected" : ""}`} aria-pressed={selectedPlanId === plan.id} aria-busy={holdingPlanId === plan.id}
                        data-start={plan.startAt} data-technicians={plan.items.map((item) => item.technicianId).join(",")} onClick={() => selectPlan(plan)} disabled={holdingPlanId === plan.id}>
                        <strong>{timeOf(plan.startAt)}</strong>
                        {!chosenTechnician ? <small>{holdingPlanId === plan.id ? "Apartando…" : [...new Set(plan.items.map((item) => item.technicianName.split(" ")[0]))].join(" y ")}</small> : null}
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
          {heldQuote ? <p className="hold-banner" role="status">Apartamos este horario para ti por {Math.floor(holdSeconds / 60)}:{String(holdSeconds % 60).padStart(2, "0")} min.</p> : null}
        </section>
      ) : null}

      {step === "details" && selectedPlan && heldQuote ? (
        <section className="bk-panel">
          <h2 className="bk-title">Tus datos</h2>
          <div className="field-grid">
            <label>Nombre completo<input name="name" value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={100} autoComplete="name" /></label>
            <label>Teléfono<input name="phone" aria-label="Teléfono" value={phone} onChange={(event) => setPhone(event.target.value)} required minLength={10} maxLength={30} inputMode="tel" autoComplete="tel" placeholder="33 1234 5678" aria-invalid={phoneIncomplete || undefined} aria-describedby="phone-hint" />
              {phoneIncomplete
                ? <small className="field-error" id="phone-hint" data-testid="phone-hint">Escribe tu teléfono completo, a 10 dígitos (ej. 33 1234 5678).</small>
                : <small className="field-hint" id="phone-hint">Te escribiremos por WhatsApp a este número.</small>}</label>
            <label>Correo (opcional)<input name="email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} autoComplete="email" /></label>
            <label>Notas para el salón (opcional)<textarea name="notes" value={notes} onChange={(event) => setNotes(event.target.value)} maxLength={500} placeholder="Diseño, color, retiro previo o lo que debamos saber" /></label>
          </div>
          <section className="bk-review price-summary" aria-label="Resumen de tu visita">
            <p className="summary-when" data-testid="summary-when" data-start={heldQuote.items[0]?.startAt}>{longDay(selectedPlan.startAt)}, {timeOf(selectedPlan.startAt)}</p>
            <dl>
              {selectedPlan.items.map((item) => (
                <div key={item.position}><dt>{item.serviceName}<small>con {item.technicianName}, {timeOf(item.startAt)}</small></dt><dd>{money(services.get(item.serviceId)?.priceCents ?? 0)}</dd></div>
              ))}
              <div className="total"><dt>Total</dt><dd data-testid="final-total">{money(heldQuote.totalCents)}</dd></div>
              {heldQuote.depositCents > 0 ? (
                <>
                  <div className="due-now"><dt>Anticipo para apartar</dt><dd data-testid="deposit-due">{money(heldQuote.depositCents)}</dd></div>
                  <div><dt>Pagas en el salón</dt><dd data-testid="balance-due">{money(heldQuote.balanceCents)}</dd></div>
                </>
              ) : null}
            </dl>
            <p className="bk-quiet">{heldQuote.depositCents > 0
              ? `Tu cita queda confirmada cuando recibimos el anticipo. Tendrás ${settings.paymentHoldMinutes} minutos para transferirlo.`
              : "Sin anticipo: tu cita queda confirmada al reservar y pagas en el salón."}</p>
          </section>
          <label className="policy-check checkbox-line"><input type="checkbox" checked={policyAccepted} onChange={(event) => setPolicyAccepted(event.target.checked)} /><span>{cancellationPolicyText(settings.cancellationCutoffHours)} {CHANGE_POLICY}</span></label>
          <p className="hold-banner" role="status">Tu horario sigue apartado por {Math.floor(holdSeconds / 60)}:{String(holdSeconds % 60).padStart(2, "0")} min.</p>
          <button className="button large full" disabled={submitting || !policyAccepted || phoneDigits.length < 10}>{submitting ? "Reservando…" : heldQuote.depositCents > 0 ? "Reservar y pagar anticipo" : "Confirmar reserva"}</button>
        </section>
      ) : null}

      {step !== "details" && serviceIds.length ? (
        <aside className="bk-bar" aria-label="Tu visita">
          <div className="bk-bar-text">
            <strong>{selected.map((service) => service.name).join(" + ")}</strong>
            <span>{listedMinutes} min</span>
            <span>{money(listedTotal)}</span>
          </div>
          {step === "service" ? (
            <div className="bk-bar-actions">
              {openCategory && categories.length > 1 ? <button type="button" className="text-button" onClick={() => { setOpenCategoryId(""); window.scrollTo({ top: 0, behavior: "smooth" }); }}>+ Agregar otro servicio</button> : null}
              <button type="button" className="button" onClick={() => goTo("time")}>Elegir horario</button>
            </div>
          ) : (
            <div className="bk-bar-actions">
              <button type="button" className="text-button" onClick={() => goTo("service")}>Cambiar servicios</button>
              <button type="button" className="button" disabled={!heldQuote} onClick={() => goTo("details")}>Continuar</button>
            </div>
          )}
        </aside>
      ) : null}

      {lightbox ? <Lightbox photos={lightbox.service.photos} start={lightbox.index} name={lightbox.service.name} onClose={() => setLightbox(null)} /> : null}
    </form>
  );
}
