"use client";

import { useEffect, useState } from "react";
import { contactChannel } from "@/lib/contact";
import { formatMoney } from "@/lib/format-money";
import { cancellationPolicyText, cancellationWindow, CHANGE_POLICY } from "@/lib/policy-copy";
import type { PublicAppointment } from "./appointment-types";
import { appointmentStatusLabels, paymentStatusLabels } from "./appointment-types";

function money(cents: number, currency: string, locale: string) {
  return formatMoney(cents, locale, currency);
}

function calendarUrl(appointment: PublicAppointment) {
  const compact = (value: string) =>
    new Date(value).toISOString().replace(/[-:]/g, "").replace(/\.\d{3}/, "");
  const serviceNames = appointment.items.map((item) => item.service.name).join(" + ");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${serviceNames || appointment.service.name} — ${appointment.salon.name}`,
    dates: `${compact(appointment.startAt)}/${compact(appointment.endAt)}`,
    details: `Reserva ${appointment.reference}. ${appointment.items.map((item) => `${item.service.name} con ${item.technician.name}`).join("; ")}`,
    ...(appointment.salon.address ? { location: appointment.salon.address } : {}),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export default function AppointmentDetails({
  appointment,
  cancelling,
  retryingPayment,
  onCancel,
  onRetryPayment,
  onRefresh,
}: {
  appointment: PublicAppointment;
  cancelling?: boolean;
  retryingPayment?: boolean;
  onCancel?: () => void;
  onRetryPayment?: () => void;
  /** Reload the appointment (after a deadline passes or the client returns from checkout). */
  onRefresh?: () => void;
}) {
  // A page left open must not keep offering payment after the deadline.
  // The deadline is compared on the server's clock (serverNow), not the device's.
  const [closedFor, setClosedFor] = useState<string | null>(null);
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
  const formatter = new Intl.DateTimeFormat(appointment.salon.locale, {
    timeZone: appointment.salon.timezone,
    dateStyle: "full",
    timeStyle: "short",
  });
  const timeFormatter = new Intl.DateTimeFormat(appointment.salon.locale, {
    timeZone: appointment.salon.timezone,
    hour: "2-digit",
    minute: "2-digit",
  });
  const salonMoney = (cents: number) => money(cents, appointment.salon.currency, appointment.salon.locale);
  const contact = (message: string) => contactChannel({ whatsapp: appointment.salon.whatsapp, phone: appointment.salon.phone, message });
  const generalContact = contact(`Hola, tengo una consulta sobre mi cita ${appointment.reference}.`);
  const changeContact = contact(`Hola, quiero cambiar el horario de mi cita ${appointment.reference}.`);
  const paymentContact = contact(`Hola, quiero pagar el anticipo de mi cita ${appointment.reference}.`);
  const upcoming = ["PENDING", "CONFIRMED"].includes(appointment.status);
  // Confirmed, or already in the salon: the payment line still applies.
  const atOrBeforeVisit = ["CONFIRMED", "CHECKED_IN", "IN_SERVICE"].includes(appointment.status);

  const awaitingDeposit =
    appointment.status === "PENDING" &&
    appointment.totalDepositCents > 0 &&
    (appointment.paymentStatus === "PENDING" || appointment.paymentStatus === "FAILED");
  const deadlinePassed = Boolean(
    awaitingDeposit &&
      appointment.paymentDueAt &&
      (closedFor === appointment.serverNow || Date.parse(appointment.serverNow) >= Date.parse(appointment.paymentDueAt)),
  );
  const noActions = { canPay: false, canRetry: false, preparing: false, manual: false };
  const actions = deadlinePassed ? noActions : appointment.paymentActions ?? noActions;
  const netPrice = Math.max(0, appointment.totalPriceCents - appointment.discountCents);
  const balance = Math.max(0, netPrice - appointment.totalDepositCents);
  const expiredUnpaid = appointment.status === "CANCELLED" && /falta de pago/i.test(appointment.cancellationReason || "");
  const title = appointment.items.map((item) => item.service.name).join(" + ") || appointment.service.name;

  return (
    <article className="appointment-card" aria-live="polite">
      <div className="appointment-heading">
        <div>
          <span className={`status status-${appointment.status.toLowerCase()}`}>
            {appointmentStatusLabels[appointment.status] || appointment.status}
          </span>
          <h2>{title}</h2>
          <p className="reference">Referencia: <strong>{appointment.reference}</strong></p>
        </div>
        <div className="appointment-price">
          {money(netPrice, appointment.salon.currency, appointment.salon.locale)}
          {appointment.discountCents > 0 ? <small>Ahorraste {money(appointment.discountCents, appointment.salon.currency, appointment.salon.locale)}</small> : null}
        </div>
      </div>

      <dl className="detail-grid">
        <div><dt>Inicio</dt><dd>{formatter.format(new Date(appointment.startAt))}</dd></div>
        <div><dt>Fin</dt><dd>{formatter.format(new Date(appointment.endAt))}</dd></div>
        <div><dt>Modalidad</dt><dd>{appointment.layout === "PARALLEL" ? "Servicios simultáneos" : "Servicios consecutivos"}</dd></div>
        <div><dt>Pago</dt><dd>{paymentStatusLabels[appointment.paymentStatus] || appointment.paymentStatus}</dd></div>
        <div><dt>Cliente</dt><dd>{appointment.customer.name} · {appointment.customer.maskedPhone}</dd></div>
        {appointment.salon.address && !/pendiente/i.test(appointment.salon.address) ? <div><dt>Dirección</dt><dd>{appointment.salon.address}</dd></div> : null}
      </dl>

      <section className="visit-segments public-segments">
        <h3>Tu visita</h3>
        {appointment.items.map((item) => (
          <article className="visit-segment" key={item.id}>
            <div><strong>{item.service.name}</strong><span>{item.technician.name}</span></div>
            <div><time>{timeFormatter.format(new Date(item.startAt))}–{timeFormatter.format(new Date(item.endAt))}</time><span>{money(item.service.priceCents, appointment.salon.currency, appointment.salon.locale)}</span></div>
          </article>
        ))}
      </section>

      {appointment.referenceImageUrl ? (
        <a className="reference-preview" href={appointment.referenceImageUrl} target="_blank" rel="noreferrer">
          <img src={appointment.referenceImageUrl} alt="Diseño de referencia para la visita" />
          <span>Ver diseño de referencia</span>
        </a>
      ) : null}

      {awaitingDeposit && !deadlinePassed ? (
        <div className="notice notice-warm payment-due">
          <strong>Siguiente paso: paga el anticipo de {salonMoney(appointment.totalDepositCents)}</strong>
          {appointment.paymentDueAt
            ? <p>Tienes hasta el <b>{formatter.format(new Date(appointment.paymentDueAt))}</b> (hora del estudio). Si no lo recibimos a tiempo, el horario se libera para otra clienta.</p>
            : <p>Comunícate con el estudio para confirmar hasta cuándo puedes pagarlo.</p>}
          {actions.canPay ? <p>Paga en línea con el botón “Pagar anticipo”. Tu cita se confirma cuando el pago se valida; volver a esta página no la confirma por sí solo.</p> : null}
          {actions.preparing ? <p>Estamos preparando tu pago en línea. Actualiza en unos segundos.</p> : null}
          {appointment.paymentStatus === "FAILED" ? <p>No se pudo iniciar el pago en línea.{actions.canRetry ? " Puedes intentarlo de nuevo aquí." : " Comunícate con el estudio para completarlo."}</p> : null}
          {actions.manual ? <p>{appointment.manualPaymentInstructions || "El estudio te enviará los datos para pagarlo."}</p> : null}
          {actions.manual || (appointment.paymentStatus === "FAILED" && !actions.canRetry)
            ? paymentContact.kind !== "none"
              ? <p><a className="text-link" href={paymentContact.href} target="_blank" rel="noreferrer">{paymentContact.kind === "whatsapp" ? "Pedir los datos por WhatsApp" : "Llamar al estudio"}</a></p>
              : <p>Comunícate con el estudio para recibir los datos de pago.</p>
            : null}
          {balance > 0 ? <p>Saldo en el salón: {salonMoney(balance)}.</p> : null}
        </div>
      ) : null}
      {deadlinePassed ? (
        <div className="notice payment-expired">
          <strong>El plazo para pagar el anticipo terminó.</strong>
          <p>Si ya pagaste, comunícate con el estudio con tu referencia. Si no, el horario se libera y puedes reservar otro.</p>
          <p><a className="text-link" href="/booking">Reservar otro horario</a></p>
        </div>
      ) : null}
      {atOrBeforeVisit && appointment.paymentStatus === "PAID" ? (
        <div className="notice notice-ok"><strong>Recibimos tu anticipo de {salonMoney(appointment.totalDepositCents)}.</strong>{balance > 0 ? <p>Saldo en el salón: {salonMoney(balance)}.</p> : null}</div>
      ) : null}
      {atOrBeforeVisit && appointment.paymentStatus === "NOT_REQUIRED" && netPrice > 0 ? (
        <div className="notice"><strong>Sin anticipo.</strong><p>Pagas {salonMoney(netPrice)} en el salón.</p></div>
      ) : null}
      {expiredUnpaid ? (
        <div className="notice"><strong>El plazo para pagar el anticipo venció y liberamos el horario.</strong><p><a className="text-link" href="/booking">Reservar de nuevo</a></p></div>
      ) : null}
      {appointment.status === "CANCELLED" && appointment.paymentStatus === "REFUND_PENDING" ? (
        <div className="notice"><strong>Tu reembolso está en proceso.</strong><p>El estudio te avisará cuando se complete.</p></div>
      ) : null}
      {appointment.status === "CANCELLED" && appointment.paymentStatus === "REFUNDED" ? (
        <div className="notice"><strong>Reembolsamos tu anticipo de {salonMoney(appointment.totalDepositCents)}.</strong></div>
      ) : null}
      {appointment.status === "CANCELLED" && appointment.paymentStatus === "PAID" ? (
        <div className="notice"><strong>Tu anticipo quedó registrado.</strong><p>Si tienes dudas sobre él, comunícate con el estudio.</p></div>
      ) : null}
      {appointment.cancellationReason ? <div className="notice"><strong>Motivo:</strong> {appointment.cancellationReason}</div> : null}
      {appointment.notes ? <p className="muted"><strong>Notas:</strong> {appointment.notes}</p> : null}

      <div className="action-row">
        {actions.canRetry && onRetryPayment ? <button className="button" type="button" onClick={onRetryPayment} disabled={retryingPayment}>{retryingPayment ? "Preparando pago…" : "Reintentar pago"}</button> : null}
        {actions.canPay && appointment.checkoutUrl ? <a className="button" href={appointment.checkoutUrl} target="_blank" rel="noreferrer">Pagar anticipo</a> : null}
        {actions.preparing && onRefresh ? <button className="button secondary" type="button" onClick={onRefresh}>Actualizar</button> : null}
        {appointment.status === "CONFIRMED" ? <a className="button secondary" href={calendarUrl(appointment)} target="_blank" rel="noreferrer">Agregar al calendario</a> : null}
        {upcoming && changeContact.kind !== "none" ? <a className="button secondary" href={changeContact.href} target="_blank" rel="noreferrer">Cambiar horario</a> : null}
        {generalContact.kind === "whatsapp" ? <a className="button ghost" href={generalContact.href} target="_blank" rel="noreferrer">Contactar por WhatsApp</a> : null}
        {appointment.canCancel && onCancel ? <button className="button danger-ghost" type="button" onClick={onCancel} disabled={cancelling}>{cancelling ? "Cancelando…" : "Cancelar visita"}</button> : null}
      </div>

      {upcoming ? (
        <p className="fine-print change-policy">
          {CHANGE_POLICY}{" "}
          {appointment.canCancel ? cancellationPolicyText(appointment.cancellationCutoffHours) : `La cancelación en línea ya cerró (era ${cancellationWindow(appointment.cancellationCutoffHours)}).`}
          {changeContact.kind === "none" ? " Responde al mensaje de confirmación o visita el estudio para pedir el cambio." : null}
        </p>
      ) : null}
    </article>
  );
}
