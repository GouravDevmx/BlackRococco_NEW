"use client";

import { bundleTotals } from "@/lib/bundle-lines";
import { useEffect, useState } from "react";
import { Icon } from "@/components/Icons";
import { contactChannel } from "@/lib/contact";
import { formatMoney } from "@/lib/format-money";
import { cancellationPolicyText, cancellationWindow, changePolicy } from "@/lib/policy-copy";
import { useI18n } from "@/components/LangProvider";
import ReviewForm from "./ReviewForm";
import type { PublicAppointment } from "./appointment-types";
import { appointmentStatusLabels } from "./appointment-types";
import { tr, type Lang } from "@/lib/i18n";

function money(cents: number, currency: string, locale: string) {
  return formatMoney(cents, locale, currency);
}

function calendarUrl(appointment: PublicAppointment, lang: Lang) {
  const compact = (value: string) =>
    new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const serviceNames = appointment.items.map((item) => [item.service.name, ...(item.service.extras ?? []).map((extra) => extra.name)].join(" + ")).join(" + ");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${serviceNames || appointment.service.name} — ${appointment.salon.name}`,
    dates: `${compact(appointment.startAt)}/${compact(appointment.endAt)}`,
    details: `${tr(lang, "Reserva")} ${appointment.reference}. ${serviceNames}`,
    ...(appointment.salon.address ? { location: appointment.salon.address } : {}),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** 1.18: straight to Google's review form when the salon's link names its place. */
function googleWriteFor(url: string) {
  const match = /place_?id[:=]([A-Za-z0-9_-]{10,})/i.exec(decodeURIComponent(url));
  return match ? `https://search.google.com/local/writereview?placeid=${encodeURIComponent(match[1])}` : url;
}

/** 1.18: the same visit as an .ics file, for Apple Calendar and Outlook (Google has its own link). */
function icsHref(appointment: PublicAppointment, lang: Lang) {
  const compact = (value: string) => new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const escape = (value: string) => value.replace(/[\\;,]/g, (match) => `\\${match}`).replace(/\n/g, "\\n");
  const names = appointment.items.map((item) => item.service.name).join(" + ") || appointment.service.name;
  const lines = [
    "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Black Rococo//Reservas//ES", "CALSCALE:GREGORIAN", "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:${appointment.reference}@reservas`,
    `DTSTAMP:${compact(new Date().toISOString())}`,
    `DTSTART:${compact(appointment.startAt)}`,
    `DTEND:${compact(appointment.endAt)}`,
    `SUMMARY:${escape(`${names} — ${appointment.salon.name}`)}`,
    `DESCRIPTION:${escape(`${tr(lang, "Reserva")} ${appointment.reference}`)}`,
    ...(appointment.salon.address ? [`LOCATION:${escape(appointment.salon.address)}`] : []),
    "BEGIN:VALARM", "TRIGGER:-PT2H", "ACTION:DISPLAY", `DESCRIPTION:${escape(names)}`, "END:VALARM",
    "END:VEVENT", "END:VCALENDAR",
  ];
  return `data:text/calendar;charset=utf-8,${encodeURIComponent(lines.join("\r\n"))}`;
}

/** 1.28 (GS, 31 Dec): her code comes first, short and easy to copy, not in the last line. */
function VisitCode({ reference, upcoming }: { reference: string; upcoming: boolean }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(reference);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      // Without clipboard access the code can still be read and selected.
    }
  }
  return (
    <div className="vs-code" data-testid="visit-code">
      <p><span>{t("Tu código de cita")}</span><strong>{reference}</strong></p>
      <button className="button secondary small" type="button" onClick={copy} aria-live="polite">{copied ? t("Copiado") : t("Copiar")}</button>
      {upcoming ? <small>{t("Guárdalo: con él y tu teléfono puedes ver o cancelar tu cita.")}</small> : null}
    </div>
  );
}

export default function AppointmentDetails({
  appointment,
  cancelling,
  onCancel,
  onRefresh,
  reviewAccess,
}: {
  appointment: PublicAppointment;
  cancelling?: boolean;
  onCancel?: () => void;
  /** Reload the appointment once the deposit deadline passes. */
  onRefresh?: () => void;
  /** 1.18: the link that opened this page, so a review left here is tied to the visit. */
  reviewAccess?: { managementToken?: string; accessToken?: string } | null;
}) {
  // A page left open must not keep asking for the deposit after the deadline.
  // The deadline is compared on the server's clock (serverNow), not the device's.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const { t, lang, lp } = useI18n();
  const dateLocale = lang === "en" ? "en-US" : appointment.salon.locale;
  useEffect(() => {
    if (!appointment.paymentDueAt) return;
    const offset = Date.parse(appointment.serverNow) - Date.now();
    const remaining = Date.parse(appointment.paymentDueAt) - (Date.now() + offset);
    const stamp = appointment.serverNow;
    const timer = window.setTimeout(() => {
      setClosedFor(stamp);
      onRefresh?.();
    }, Math.max(0, remaining) + 250);
    return () => window.clearTimeout(timer);
  }, [appointment.paymentDueAt, appointment.serverNow, onRefresh]);
  const timeFormatter = new Intl.DateTimeFormat(dateLocale, {
    timeZone: appointment.salon.timezone,
    hour: "numeric",
    minute: "2-digit",
  });
  const dayFormatter = new Intl.DateTimeFormat(dateLocale, { timeZone: appointment.salon.timezone, weekday: "long", day: "numeric", month: "long" });
  const shortFormatter = new Intl.DateTimeFormat(dateLocale, { timeZone: appointment.salon.timezone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" });
  const salonMoney = (cents: number) => money(cents, appointment.salon.currency, appointment.salon.locale);
  const contact = (message: string) => contactChannel({ whatsapp: appointment.salon.whatsapp, phone: appointment.salon.phone, message });
  const generalContact = contact(lang === "en" ? `Hi, I have a question about my appointment ${appointment.reference}.` : `Hola, tengo una consulta sobre mi cita ${appointment.reference}.`);
  const changeContact = contact(lang === "en" ? `Hi, I'd like to change the time of my appointment ${appointment.reference}.` : `Hola, quiero cambiar el horario de mi cita ${appointment.reference}.`);
  const paymentContact = contact(lang === "en" ? `Hi, I'd like to pay the deposit for my appointment ${appointment.reference}.` : `Hola, quiero pagar el anticipo de mi cita ${appointment.reference}.`);
  const upcoming = ["PENDING", "CONFIRMED"].includes(appointment.status);
  // Confirmed, or already in the salon: the payment line still applies.
  const atOrBeforeVisit = ["CONFIRMED", "CHECKED_IN", "IN_SERVICE"].includes(appointment.status);

  const awaitingDeposit = appointment.status === "PENDING" && appointment.paymentStatus === "PENDING";
  const deadlinePassed = Boolean(
    awaitingDeposit &&
      appointment.paymentDueAt &&
      (closedFor === appointment.serverNow || Date.parse(appointment.serverNow) >= Date.parse(appointment.paymentDueAt)),
  );
  // 1.17: the anticipo is never taken off the bill; the service is paid in full at the salon.
  const netPrice = appointment.totalPriceCents;
  const expiredUnpaid = appointment.status === "CANCELLED" && /falta de pago/i.test(appointment.cancellationReason || "");
  // 1.16 (GS, 27 Dec 22:38): a short summary — when, what, total, the next step. Who does each
  // service is decided at the salon, so it isn't shown here.
  const rows: { key: string; name: string; cents: number; extra?: boolean }[] = [];
  const bundlesShown = new Set<string>();
  const bundles = new Map(bundleTotals(appointment.items).map((bundle) => [bundle.name, bundle.priceCents]));
  for (const item of appointment.items) {
    const bundle = item.service.bundleName;
    if (bundle) {
      if (!bundlesShown.has(bundle)) rows.push({ key: `bundle-${bundle}`, name: t("Paquete {name}", { name: bundle }), cents: bundles.get(bundle) ?? 0 });
      bundlesShown.add(bundle);
    } else {
      rows.push({ key: item.id, name: item.service.name, cents: item.service.priceCents });
    }
    for (const extra of item.service.extras ?? []) rows.push({ key: `${item.id}-${extra.id}`, name: extra.name, cents: extra.priceCents, extra: true });
  }
  const address = appointment.salon.address && !/pendiente/i.test(appointment.salon.address) ? appointment.salon.address : "";
  const start = new Date(appointment.startAt);
  const end = new Date(appointment.endAt);

  return (
    <article className="appointment-card visit-summary" aria-live="polite">
      <VisitCode reference={appointment.reference} upcoming={upcoming} />
      {appointment.depositDue && !deadlinePassed ? (
        <div className="notice notice-warm payment-due">
          <strong>{t("Paga el anticipo de {amount} para confirmar tu cita", { amount: salonMoney(appointment.totalDepositCents) })}</strong>
          <p>{appointment.paymentDueAt ? <>{t("Antes del")} <b>{shortFormatter.format(new Date(appointment.paymentDueAt))}</b>{t("; si no llega, el horario se libera.")}</> : t("Pregúntanos hasta cuándo puedes pagarlo.")}</p>
          <p className="vs-how">{appointment.manualPaymentInstructions || t("El estudio te enviará los datos para pagarlo.")}</p>
          {paymentContact.kind !== "none"
            ? <a className="button full" href={paymentContact.href} target="_blank" rel="noreferrer">{paymentContact.kind === "whatsapp" ? t("Pedir los datos por WhatsApp") : t("Llamar al estudio")}</a>
            : null}
        </div>
      ) : null}
      {deadlinePassed ? (
        <div className="notice payment-expired">
          <strong>{t("El plazo para pagar el anticipo terminó.")}</strong>
          <p>{t("Si ya pagaste, comunícate con el estudio con tu código. Si no, el horario se libera y puedes reservar otro.")}</p>
          <p><a className="text-link" href={lp("/booking")}>{t("Reservar otro horario")}</a></p>
        </div>
      ) : null}
      <header className="vs-when">
        <span className={`status status-${appointment.status.toLowerCase()}`}>
          {appointmentStatusLabels[appointment.status] ? t(appointmentStatusLabels[appointment.status]) : appointment.status}
        </span>
        <h2 className="vs-day" data-testid="visit-when" data-start={appointment.startAt}>{dayFormatter.format(start)}</h2>
        <p className="vs-time">{timeFormatter.format(start)} – {timeFormatter.format(end)}</p>
      </header>

      <ul className="vs-lines" aria-label={t("Tu visita")} data-testid="visit-lines">
        {rows.map((row) => (
          <li key={row.key} className={row.extra ? "is-extra" : ""}>
            <span>{row.extra ? `+ ${row.name}` : row.name}</span>
            <span>{row.cents ? salonMoney(row.cents) : t("Sin costo")}</span>
          </li>
        ))}
      </ul>
      {appointment.discount ? <p className="vs-discount" data-testid="visit-discount"><span>{lang === "en" ? appointment.discount.labelEn : appointment.discount.label}</span><span>−{salonMoney(appointment.discount.cents)}</span></p> : null}
      <p className="vs-total"><span>{t("Total")}{upcoming ? <small>{t("lo pagas en el salón")}</small> : null}</span><strong className="appointment-price">{salonMoney(netPrice)}</strong></p>

      {atOrBeforeVisit && appointment.paymentStatus === "PAID" ? (
        <p className="vs-paid">{t("Anticipo recibido: {amount}", { amount: salonMoney(appointment.totalDepositCents) })}{netPrice > 0 ? ` · ${t("en el salón pagas {amount}", { amount: salonMoney(netPrice) })}` : ""}</p>
      ) : null}
      {atOrBeforeVisit && appointment.paymentStatus === "NOT_REQUIRED" && netPrice > 0 ? (
        <p className="vs-paid">{t("En el salón pagas {amount}.", { amount: salonMoney(netPrice) })}</p>
      ) : null}
      {expiredUnpaid ? (
        <div className="notice"><strong>{t("El plazo para pagar el anticipo venció y liberamos el horario.")}</strong><p><a className="text-link" href={lp("/booking")}>{t("Reservar de nuevo")}</a></p></div>
      ) : null}
      {appointment.status === "CANCELLED" && appointment.paymentStatus === "REFUND_PENDING" ? (
        <div className="notice"><strong>{t("Tu reembolso está en proceso.")}</strong><p>{t("El estudio te avisará cuando se complete.")}</p></div>
      ) : null}
      {appointment.status === "CANCELLED" && appointment.paymentStatus === "REFUNDED" ? (
        <div className="notice"><strong>{t("Reembolsamos tu anticipo de {amount}.", { amount: salonMoney(appointment.totalDepositCents) })}</strong></div>
      ) : null}
      {appointment.status === "CANCELLED" && appointment.paymentStatus === "PAID" ? (
        <div className="notice"><strong>{t("Tu anticipo quedó registrado.")}</strong><p>{t("Si tienes dudas sobre él, comunícate con el estudio.")}</p></div>
      ) : null}
      {appointment.cancellationReason ? <div className="notice"><strong>{t("Motivo:")}</strong> {t(appointment.cancellationReason)}</div> : null}
      {appointment.notes ? <p className="muted"><strong>{t("Notas:")}</strong> {appointment.notes}</p> : null}
      {address && upcoming ? (
        <p className="vs-where"><Icon name="pin" /><span>{address} · <a className="text-link" href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`} target="_blank" rel="noreferrer">{t("Cómo llegar")}</a></span></p>
      ) : null}

      <div className="action-row vs-actions">
        {appointment.status === "CONFIRMED" ? <a className="button secondary" href={calendarUrl(appointment, lang)} target="_blank" rel="noreferrer">{t("Agregar a Google Calendar")}</a> : null}
        {appointment.status === "CONFIRMED" ? <a className="text-button" href={icsHref(appointment, lang)} download={`cita-${appointment.reference}.ics`}>{t("iPhone u Outlook")}</a> : null}
        {upcoming && changeContact.kind !== "none" ? <a className="button secondary" href={changeContact.href} target="_blank" rel="noreferrer">{t("Cambiar horario")}</a> : null}
        {!upcoming && generalContact.kind === "whatsapp" ? <a className="button ghost" href={generalContact.href} target="_blank" rel="noreferrer">{t("Escribir al estudio")}</a> : null}
        {appointment.canCancel && onCancel && !confirmingCancel ? <button className="text-button vs-cancel" type="button" onClick={() => setConfirmingCancel(true)}>{t("Cancelar visita")}</button> : null}
      </div>
      {appointment.canCancel && onCancel && confirmingCancel ? (
        <div className="notice" role="group" aria-label={t("Confirmar cancelación")}>
          <strong>{t("¿Cancelar tu visita?")}</strong>
          <p>{t("Liberamos tu horario para otra clienta.")}</p>
          <div className="action-row">
            <button className="button danger-ghost" type="button" onClick={onCancel} disabled={cancelling}>{cancelling ? t("Cancelando…") : t("Sí, cancelar")}</button>
            <button className="button ghost" type="button" onClick={() => setConfirmingCancel(false)} disabled={cancelling}>{t("No, conservarla")}</button>
          </div>
        </div>
      ) : null}

      {upcoming ? (
        <p className="fine-print change-policy">
          {changePolicy(lang)}{" "}
          {appointment.canCancel ? cancellationPolicyText(appointment.cancellationCutoffHours, lang) : t("La cancelación en línea ya cerró (era {window}).", { window: cancellationWindow(appointment.cancellationCutoffHours, lang) })}
          {changeContact.kind === "none" ? ` ${t("Responde al mensaje de confirmación o visita el estudio para pedir el cambio.")}` : null}
        </p>
      ) : null}
      {appointment.canReview && reviewAccess ? (
        <section className="vs-review" aria-label={t("Deja tu reseña")}>
          <h3>{t("¿Cómo te fue en tu visita?")}</h3>
          <p className="muted">{t("Tu reseña nos ayuda mucho. La publicamos con tu nombre y la inicial de tu apellido.")}</p>
          <ReviewForm googleWriteUrl={appointment.googleReviewsUrl ? googleWriteFor(appointment.googleReviewsUrl) : null} access={reviewAccess} defaultName={appointment.customer.name.split(/\s+/)[0] ?? ""} startOpen />
        </section>
      ) : null}
    </article>
  );
}
