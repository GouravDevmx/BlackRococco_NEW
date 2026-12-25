"use client";

import { formatMoney } from "@/lib/format-money";
import { useMemo, useState } from "react";
import { couponLabel, type CouponTerms } from "@/lib/coupons/math";
import { contactChannel } from "@/lib/contact";
import { cancellationPolicyText, CHANGE_POLICY } from "@/lib/policy-copy";
import { userMessage } from "@/lib/user-message";

export type PortalAppointment = {
  id: string;
  reference: string;
  status: string;
  paymentStatus: string;
  startAt: string;
  endAt: string;
  totalPriceCents: number;
  discountCents: number;
  service: { name: string };
  items: { service: { id: string; name: string; durationMinutes: number }; technician: { id: string; name: string }; startAt: string; endAt: string }[];
  canCancel: boolean;
  referenceImageUrl: string | null;
  salon: { name?: string; address?: string; timezone: string; locale: string; currency: string };
  totalDepositCents?: number;
  paymentDueAt?: string | null;
  paymentActions?: { canPay: boolean; canRetry: boolean; preparing: boolean; manual: boolean };
  checkoutUrl?: string | null;
  cancellationCutoffHours?: number;
};

export type PortalCoupon = {
  id: string;
  name: string;
  description: string | null;
  source: "WELCOME" | "BIRTHDAY" | "STAFF" | "PROMO";
  terms: CouponTerms;
  expiresAt: string | null;
  usedAt: string | null;
  discountCents: number;
  usedOn: { reference: string; startAt: string } | null;
  status: "AVAILABLE" | "USED" | "EXPIRED";
};

export type PortalData = {
  customer: {
    id: string;
    name: string;
    phone: string;
    email: string | null;
    birthMonth: number | null;
    birthDay: number | null;
    allergies: string | null;
    drinkOptionId: string | null;
    memberSince: string;
  };
  loyalty: { points: number; lifetimeEarned: number; lifetimeRedeemed: number };
  plans: {
    id: string;
    status: string;
    expiresAt: string | null;
    offer: { type: string; name: string; description: string | null; discountPercent: number };
    credits: { serviceId: string; serviceName: string; totalUses: number; remainingUses: number }[];
  }[];
  appointments: PortalAppointment[];
  coupons: PortalCoupon[];
  photos: { id: string; imageUrl: string; caption: string | null; reference: string; visitDate: string; serviceName: string }[];
  drinks: { id: string; name: string; description: string | null }[];
  waitlist: { id: string; status: string; dateFrom: string; dateTo: string; services: { serviceName: string }[] }[];
};

type Tab = "summary" | "visits" | "photos" | "benefits" | "profile";

const STATUS: Record<string, string> = {
  PENDING: "Pendiente de depósito",
  CONFIRMED: "Confirmada",
  CHECKED_IN: "En el estudio",
  IN_SERVICE: "En servicio",
  COMPLETED: "Completada",
  CANCELLED: "Cancelada",
  NO_SHOW: "No asististe",
};
const SOURCE: Record<PortalCoupon["source"], string> = {
  WELCOME: "Regalo de bienvenida",
  BIRTHDAY: "Regalo de cumpleaños",
  STAFF: "Regalo del estudio",
  PROMO: "Código promocional",
};
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const CLOSED = ["COMPLETED", "CANCELLED", "NO_SHOW"];

function icsFor(appointment: PortalAppointment, salonName: string) {
  const stamp = (value: string) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const services = appointment.items.map((item) => item.service.name).join(" + ") || appointment.service.name;
  const body = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Black Rococo//Citas//ES", "BEGIN:VEVENT",
    `UID:${appointment.reference}@blackrococo`, `DTSTAMP:${stamp(new Date().toISOString())}`,
    `DTSTART:${stamp(appointment.startAt)}`, `DTEND:${stamp(appointment.endAt)}`,
    `SUMMARY:${salonName}: ${services}`, `DESCRIPTION:Referencia ${appointment.reference}`,
    appointment.salon.address ? `LOCATION:${appointment.salon.address.replace(/,/g, "\\,")}` : "",
    "END:VEVENT", "END:VCALENDAR",
  ].filter(Boolean).join("\r\n");
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(body)}`;
}

export default function CustomerProfile({
  data,
  salonName,
  salonWhatsapp = null,
  salonPhone = null,
  welcome,
  onReload,
  onLogout,
}: {
  data: PortalData;
  salonName: string;
  salonWhatsapp?: string | null;
  salonPhone?: string | null;
  welcome: { newAccount: boolean; welcomeCoupon: boolean } | null;
  onReload: () => Promise<void>;
  onLogout: () => void;
}) {
  const [tab, setTab] = useState<Tab>("summary");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState(
    welcome?.newAccount
      ? welcome.welcomeCoupon
        ? "Tu cuenta está lista. Te dejamos un regalo de bienvenida en Beneficios."
        : "Tu cuenta está lista. Bienvenida a Black Rococó."
      : "",
  );
  const [visitFilter, setVisitFilter] = useState<"upcoming" | "past">("upcoming");
  const [name, setName] = useState(data.customer.name);
  const [allergies, setAllergies] = useState(data.customer.allergies || "");
  const [drink, setDrink] = useState(data.customer.drinkOptionId || "");
  const [birthMonth, setBirthMonth] = useState(data.customer.birthMonth ? String(data.customer.birthMonth) : "");
  const [birthDay, setBirthDay] = useState(data.customer.birthDay ? String(data.customer.birthDay) : "");

  const sample = data.appointments[0];
  const locale = sample?.salon.locale || "es-MX";
  const currency = sample?.salon.currency || "MXN";
  const timezone = sample?.salon.timezone || "America/Mexico_City";
  const money = (cents: number) => formatMoney(cents, locale, currency);
  const fmt = (value: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone: timezone, ...options }).format(new Date(value));

  // Captured once per page load so lists stay stable while the client browses.
  const [now] = useState(() => Date.now());
  const upcoming = useMemo(
    () => data.appointments
      .filter((item) => new Date(item.endAt).getTime() >= now && !CLOSED.includes(item.status))
      .sort((a, b) => new Date(a.startAt).getTime() - new Date(b.startAt).getTime()),
    [data.appointments, now],
  );
  const past = useMemo(
    () => data.appointments.filter((item) => new Date(item.endAt).getTime() < now || CLOSED.includes(item.status)),
    [data.appointments, now],
  );
  const next = upcoming[0] ?? null;
  const nextChange = next
    ? contactChannel({ whatsapp: salonWhatsapp, phone: salonPhone, message: `Hola, quiero cambiar el horario de mi cita ${next.reference}.` })
    : ({ kind: "none" } as const);
  const availableCoupons = data.coupons.filter((coupon) => coupon.status === "AVAILABLE");
  const activePlans = data.plans.filter((plan) => plan.status === "ACTIVE");
  const completedVisits = data.appointments.filter((item) => item.status === "COMPLETED").length;
  const firstName = data.customer.name.split(" ")[0];
  // Calendar days in the salon's timezone, so "mañana" means tomorrow, not "within 24 hours".
  const dayNumber = (value: string | number) => {
    const [y, m, d] = new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)).split("-").map(Number);
    return Date.UTC(y, m - 1, d) / 86_400_000;
  };
  const daysUntil = next ? Math.max(0, dayNumber(next.startAt) - dayNumber(now)) : 0;
  const drinkName = data.drinks.find((item) => item.id === data.customer.drinkOptionId)?.name;

  async function cancel(appointment: PortalAppointment) {
    if (!window.confirm(`¿Cancelar tu visita del ${fmt(appointment.startAt, { dateStyle: "long", timeStyle: "short" })}?`)) return;
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/customer/appointments/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appointmentId: appointment.id, reason: "Cancelada por la clienta desde su cuenta" }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "No se pudo cancelar la visita.");
      setNotice("Tu visita fue cancelada. Si usaste un cupón o puntos, ya están de vuelta en tu cuenta.");
      await onReload();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cancelar la visita."));
    } finally {
      setBusy(false);
    }
  }

  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (Boolean(birthMonth) !== Boolean(birthDay)) { setError("Elige el día y el mes de tu cumpleaños."); return; }
    setBusy(true); setError("");
    try {
      const response = await fetch("/api/customer/profile", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          allergies: allergies.trim() || null,
          drinkOptionId: drink || null,
          ...(data.customer.birthMonth === null && birthMonth ? { birthMonth: Number(birthMonth), birthDay: Number(birthDay) } : {}),
        }),
      });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "No se pudieron guardar tus datos.");
      setNotice("Guardamos tus preferencias. Las verás aplicadas en tu próxima visita.");
      await onReload();
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron guardar tus datos."));
    } finally {
      setBusy(false);
    }
  }

  const tabs: { id: Tab; label: string; count?: number }[] = [
    { id: "summary", label: "Resumen" },
    { id: "visits", label: "Citas", count: upcoming.length || undefined },
    { id: "photos", label: "Fotos", count: data.photos.length || undefined },
    { id: "benefits", label: "Beneficios", count: availableCoupons.length || undefined },
    { id: "profile", label: "Mi perfil" },
  ];

  const visitCard = (appointment: PortalAppointment, compact = false) => {
    const services = appointment.items.map((item) => item.service.name).join(" + ") || appointment.service.name;
    const team = [...new Set(appointment.items.map((item) => item.technician.name))].join(" y ");
    const serviceIds = [...new Set(appointment.items.map((item) => item.service.id))].join(",");
    const isUpcoming = !CLOSED.includes(appointment.status) && new Date(appointment.endAt).getTime() >= now;
    return (
      <article className="pf-visit" key={appointment.id}>
        <time className="pf-visit-date" dateTime={appointment.startAt}>
          <b>{fmt(appointment.startAt, { day: "numeric" })}</b>
          <span>{fmt(appointment.startAt, { month: "short" })}</span>
        </time>
        <div className="pf-visit-body">
          <span className={`status status-${appointment.status.toLowerCase()}`}>{STATUS[appointment.status] || appointment.status}</span>
          <h4>{services}</h4>
          <p>{fmt(appointment.startAt, { weekday: "long", hour: "2-digit", minute: "2-digit" })}{team ? ` · con ${team}` : ""}</p>
          {!compact ? <small>{money(Math.max(0, appointment.totalPriceCents - appointment.discountCents))} · Ref. {appointment.reference}</small> : null}
        </div>
        <div className="pf-visit-actions">
          {isUpcoming ? <a className="button ghost small" href={icsFor(appointment, salonName)} download={`cita-${appointment.reference}.ics`}>Calendario</a> : null}
          {isUpcoming && appointment.canCancel ? <button className="button danger-ghost small" type="button" disabled={busy} onClick={() => void cancel(appointment)}>Cancelar</button> : null}
          {!isUpcoming && appointment.status === "COMPLETED" && serviceIds ? <a className="button secondary small" href={`/booking?services=${encodeURIComponent(serviceIds)}`}>Repetir</a> : null}
        </div>
      </article>
    );
  };

  return (
    <div className="pf">
      <header className="pf-header">
        <div className="pf-avatar" aria-hidden="true">{firstName.slice(0, 1).toUpperCase()}</div>
        <div className="pf-identity">
          <span className="eyebrow">Clienta desde {fmt(data.customer.memberSince, { month: "long", year: "numeric" })}</span>
          <h2>Hola, {firstName}</h2>
          <p>{data.customer.phone}{drinkName ? ` · Tu bebida: ${drinkName}` : ""}</p>
        </div>
        <button className="button ghost small" type="button" onClick={onLogout}>Cerrar sesión</button>
      </header>

      <div className="pf-stats">
        <div><strong>{data.loyalty.points}</strong><span>Puntos</span></div>
        <div><strong>{availableCoupons.length}</strong><span>Cupones</span></div>
        <div><strong>{completedVisits}</strong><span>Visitas</span></div>
      </div>

      {notice ? <div className="alert success" role="status">{notice}<button type="button" aria-label="Cerrar" onClick={() => setNotice("")}>×</button></div> : null}
      {error ? <div className="alert error" role="alert">{error}<button type="button" aria-label="Cerrar" onClick={() => setError("")}>×</button></div> : null}

      <nav className="pf-tabs" aria-label="Secciones de tu cuenta">
        {tabs.map((item) => (
          <button key={item.id} type="button" className={tab === item.id ? "active" : ""} aria-current={tab === item.id ? "page" : undefined} onClick={() => setTab(item.id)}>
            {item.label}{item.count ? <i>{item.count}</i> : null}
          </button>
        ))}
      </nav>

      {tab === "summary" ? (
        <div className="pf-section">
          {next ? (
            <section className="pf-next">
              <span className="eyebrow">Tu próxima cita · {daysUntil === 0 ? "hoy" : daysUntil === 1 ? "mañana" : `en ${daysUntil} días`}</span>
              <h3>{fmt(next.startAt, { weekday: "long", day: "numeric", month: "long" })}</h3>
              <p className="pf-next-time">{fmt(next.startAt, { hour: "2-digit", minute: "2-digit" })} – {fmt(next.endAt, { hour: "2-digit", minute: "2-digit" })}</p>
              <ul className="pf-next-items">
                {next.items.map((item) => <li key={`${item.service.id}-${item.startAt}`}><strong>{item.service.name}</strong><span>con {item.technician.name}</span></li>)}
              </ul>
              {next.status === "PENDING" ? (
                <p className="notice notice-warm pf-deposit">
                  Reserva recibida, aún no confirmada.{" "}
                  {next.totalDepositCents ? <>Se confirma cuando validamos el anticipo de <b>{money(next.totalDepositCents)}</b>{next.paymentDueAt ? <> antes del <b>{new Intl.DateTimeFormat(locale, { timeZone: next.salon.timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(next.paymentDueAt))}</b></> : null}. </> : null}
                  {next.paymentActions?.canPay && next.checkoutUrl
                    ? <a className="text-link" href={next.checkoutUrl} target="_blank" rel="noreferrer">Pagar anticipo</a>
                    : <a className="text-link" href={`/appointment?reference=${encodeURIComponent(next.reference)}`}>Ver cómo pagarlo</a>}
                </p>
              ) : null}
              <div className="action-row">
                <a className="button" href={icsFor(next, salonName)} download={`cita-${next.reference}.ics`}>Agregar al calendario</a>
                {nextChange.kind !== "none" ? <a className="button ghost" href={nextChange.href} target="_blank" rel="noreferrer">Cambiar horario</a> : null}
                {next.canCancel ? <button className="button ghost" type="button" disabled={busy} onClick={() => void cancel(next)}>Cancelar cita</button> : null}
              </div>
              <p className="pf-next-help">
                {CHANGE_POLICY}{" "}
                {next.canCancel
                  ? cancellationPolicyText(next.cancellationCutoffHours ?? 0)
                  : `La cancelación en línea ya cerró para esta cita.`}
                {nextChange.kind === "none" ? " Responde al mensaje de confirmación o visita el estudio para pedir el cambio." : null}
              </p>
            </section>
          ) : (
            <section className="pf-next pf-next-empty">
              <span className="eyebrow">Tu próxima cita</span>
              <h3>Aún no tienes una cita agendada</h3>
              <p>Reserva tu próximo momento en el estudio.</p>
              <a className="button" href="/booking">Reservar</a>
            </section>
          )}

          {availableCoupons.length ? (
            <section className="pf-block">
              <div className="pf-block-head"><h3>Tus regalos</h3><button className="link-button" type="button" onClick={() => setTab("benefits")}>Ver todos</button></div>
              <div className="pf-coupons">{availableCoupons.slice(0, 2).map((coupon) => <CouponCard key={coupon.id} coupon={coupon} locale={locale} currency={currency} fmt={fmt} />)}</div>
            </section>
          ) : null}

          {data.photos.length ? (
            <section className="pf-block">
              <div className="pf-block-head"><h3>Tus últimos diseños</h3><button className="link-button" type="button" onClick={() => setTab("photos")}>Ver álbum</button></div>
              <div className="pf-photos small">{data.photos.slice(0, 3).map((photo) => <a key={photo.id} href={photo.imageUrl} target="_blank" rel="noreferrer"><img src={photo.imageUrl} alt={photo.caption || photo.serviceName} loading="lazy" /></a>)}</div>
            </section>
          ) : null}

          {!data.customer.birthMonth || !data.customer.drinkOptionId ? (
            <section className="pf-block pf-nudge">
              <div>
                <h3>Completa tu perfil</h3>
                <p>{!data.customer.birthMonth ? "Agrega tu cumpleaños para recibir un regalo ese mes." : "Elige tu bebida favorita y la tendremos lista cuando llegues."}</p>
              </div>
              <button className="button secondary small" type="button" onClick={() => setTab("profile")}>Completar</button>
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === "visits" ? (
        <div className="pf-section">
          <div className="segmented">
            <button type="button" className={visitFilter === "upcoming" ? "active" : ""} onClick={() => setVisitFilter("upcoming")}>Próximas ({upcoming.length})</button>
            <button type="button" className={visitFilter === "past" ? "active" : ""} onClick={() => setVisitFilter("past")}>Historial ({past.length})</button>
          </div>
          <div className="pf-visits">
            {(visitFilter === "upcoming" ? upcoming : past).map((appointment) => visitCard(appointment))}
            {!(visitFilter === "upcoming" ? upcoming : past).length ? (
              <div className="empty-state compact">
                <strong>{visitFilter === "upcoming" ? "No tienes citas próximas" : "Aún no hay visitas en tu historial"}</strong>
                <a className="button small" href="/booking">Reservar</a>
              </div>
            ) : null}
          </div>
          {data.waitlist.filter((entry) => ["ACTIVE", "CONTACTED"].includes(entry.status)).length ? (
            <section className="pf-block">
              <h3>Lista de espera</h3>
              {data.waitlist.filter((entry) => ["ACTIVE", "CONTACTED"].includes(entry.status)).map((entry) => (
                <p key={entry.id} className="muted">{entry.services.map((item) => item.serviceName).join(" + ")} · {entry.dateFrom === entry.dateTo ? entry.dateFrom : `${entry.dateFrom} a ${entry.dateTo}`}</p>
              ))}
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === "photos" ? (
        <div className="pf-section">
          {data.photos.length ? (
            <div className="pf-photos">
              {data.photos.map((photo) => (
                <a key={photo.id} href={photo.imageUrl} target="_blank" rel="noreferrer">
                  <figure>
                    <img src={photo.imageUrl} alt={photo.caption || photo.serviceName} loading="lazy" />
                    <figcaption><strong>{photo.caption || photo.serviceName}</strong><small>{fmt(photo.visitDate, { dateStyle: "medium" })}</small></figcaption>
                  </figure>
                </a>
              ))}
            </div>
          ) : (
            <div className="empty-state compact">
              <strong>Tu álbum está esperando</strong>
              <span>Después de cada visita, el equipo sube aquí las fotos de tu diseño terminado.</span>
            </div>
          )}
        </div>
      ) : null}

      {tab === "benefits" ? (
        <div className="pf-section">
          <section className="pf-block">
            <div className="pf-block-head"><h3>Cupones</h3></div>
            {data.coupons.length ? (
              <div className="pf-coupons">{data.coupons.map((coupon) => <CouponCard key={coupon.id} coupon={coupon} locale={locale} currency={currency} fmt={fmt} />)}</div>
            ) : (
              <p className="muted">Aún no tienes cupones. Te avisaremos por WhatsApp cuando tengas uno.</p>
            )}
          </section>
          <section className="pf-block">
            <div className="pf-block-head"><h3>Puntos</h3></div>
            <p className="pf-points"><strong>{data.loyalty.points}</strong> puntos disponibles</p>
            <p className="muted">Ganas puntos con cada visita completada y puedes canjearlos al reservar.</p>
          </section>
          {activePlans.length ? (
            <section className="pf-block">
              <div className="pf-block-head"><h3>Paquetes y membresías</h3></div>
              {activePlans.map((plan) => (
                <article className="pf-plan" key={plan.id}>
                  <div>
                    <strong>{plan.offer.name}</strong>
                    <span>{plan.offer.discountPercent ? `${plan.offer.discountPercent}% en tus servicios` : plan.credits.map((credit) => `${credit.serviceName}: ${credit.remainingUses} de ${credit.totalUses}`).join(" · ")}</span>
                    {plan.expiresAt ? <small>Vigente hasta {fmt(plan.expiresAt, { dateStyle: "long" })}</small> : null}
                  </div>
                  <a className="button secondary small" href={`/booking?plan=${encodeURIComponent(plan.id)}`}>Usar</a>
                </article>
              ))}
            </section>
          ) : null}
        </div>
      ) : null}

      {tab === "profile" ? (
        <form className="pf-section pf-form" onSubmit={saveProfile}>
          <label>Nombre y apellido<input value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={100} /></label>
          <label>WhatsApp<input value={data.customer.phone} readOnly disabled /><span className="field-hint">Es tu acceso a la cuenta. Para cambiarlo, escríbenos.</span></label>
          <fieldset className="birthday-field">
            <legend>Cumpleaños</legend>
            {data.customer.birthMonth && data.customer.birthDay ? (
              <p className="muted">{data.customer.birthDay} de {MONTHS[data.customer.birthMonth - 1]} · Para cambiarlo, escríbenos.</p>
            ) : (
              <div className="field-grid two-columns">
                <select value={birthDay} onChange={(event) => setBirthDay(event.target.value)} aria-label="Día"><option value="">Día</option>{Array.from({ length: 31 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select>
                <select value={birthMonth} onChange={(event) => setBirthMonth(event.target.value)} aria-label="Mes"><option value="">Mes</option>{MONTHS.map((month, index) => <option key={month} value={index + 1}>{month[0].toUpperCase() + month.slice(1)}</option>)}</select>
              </div>
            )}
          </fieldset>
          <label>
            Alergias o sensibilidades
            <textarea rows={3} maxLength={500} value={allergies} onChange={(event) => setAllergies(event.target.value)} placeholder="Por ejemplo: acrilatos, látex, algún aroma…" />
            <span className="field-hint">Solo lo ve el equipo que te atiende.</span>
          </label>
          {data.drinks.length ? (
            <label>
              Tu bebida durante la cita
              <select value={drink} onChange={(event) => setDrink(event.target.value)}>
                <option value="">Sin preferencia</option>
                {data.drinks.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </select>
            </label>
          ) : null}
          <button className="button large" disabled={busy}>{busy ? "Guardando…" : "Guardar cambios"}</button>
        </form>
      ) : null}
    </div>
  );
}

function CouponCard({
  coupon,
  locale,
  currency,
  fmt,
}: {
  coupon: PortalCoupon;
  locale: string;
  currency: string;
  fmt: (value: string, options: Intl.DateTimeFormatOptions) => string;
}) {
  const available = coupon.status === "AVAILABLE";
  return (
    <article className={`pf-coupon ${available ? "" : "is-spent"}`}>
      <div className="pf-coupon-value">{couponLabel(coupon.terms, locale, currency).replace(" de descuento", "")}</div>
      <div className="pf-coupon-body">
        <span className="eyebrow">{SOURCE[coupon.source]}</span>
        <strong>{coupon.name}</strong>
        {coupon.description ? <p>{coupon.description}</p> : null}
        <small>
          {coupon.status === "USED" && coupon.usedOn
            ? `Usado el ${fmt(coupon.usedOn.startAt, { dateStyle: "medium" })}`
            : coupon.status === "EXPIRED"
              ? "Vencido"
              : coupon.expiresAt
                ? `Válido hasta ${fmt(coupon.expiresAt, { dateStyle: "long" })}`
                : "Sin fecha límite"}
          {coupon.terms.minSubtotalCents ? ` · En visitas desde ${formatMoney(coupon.terms.minSubtotalCents, locale, currency)}` : ""}
        </small>
      </div>
      {available ? <a className="button small" href={`/booking?coupon=${encodeURIComponent(coupon.id)}`}>Usar</a> : null}
    </article>
  );
}
