"use client";

import { bundleTotals } from "@/lib/bundle-lines";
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
  const serviceNames = appointment.items.map((item) => [item.service.name, ...(item.service.extras ?? []).map((extra) => extra.name)].join(" + ")).join(" + ");
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: `${serviceNames || appointment.service.name} — ${appointment.salon.name}`,
    dates: `${compact(appointment.startAt)}/${compact(appointment.endAt)}`,
    details: `Reserva ${appointment.reference}. ${appointment.items.map((item) => `${[item.service.name, ...(item.service.extras ?? []).map((extra) => extra.name)].join(" + ")} con ${item.technician.name}`).join("; ")}`,
    ...(appointment.salon.address ? { location: appointment.salon.address } : {}),
  });
  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export default function AppointmentDetails({
  appointment,
  cancelling,
  onCancel,
  onRefresh,
}: {
  appointment: PublicAppointment;
  cancelling?: boolean;
  onCancel?: () => void;
  /** Reload the appointment once the deposit deadline passes. */
  onRefresh?: () => void;
}) {
  // A page left open must not keep asking for the deposit after the deadline.
  // The deadline is compared on the server's clock (serverNow), not the device's.
  const [closedFor, setClosedFor] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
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
    hour: "numeric",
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

  const awaitingDeposit = appointment.status === "PENDING" && appointment.paymentStatus === "PENDING";
  const deadlinePassed = Boolean(
    awaitingDeposit &&
      appointment.paymentDueAt &&
      (closedFor === appointment.serverNow || Date.parse(appointment.serverNow) >= Date.parse(appointment.paymentDueAt)),
  );
  const netPrice = appointment.totalPriceCents;
  const balance = Math.max(0, netPrice - appointment.totalDepositCents);
  const expiredUnpaid = appointment.status === "CANCELLED" && /falta de pago/i.test(appointment.cancellationReason || "");
  // 1.15: "Gelish liso con Retiro de gel y Cristales".
  const extraNames = appointment.items.flatMap((item) => (item.service.extras ?? []).map((extra) => extra.name));
  const baseTitle = appointment.items.map((item) => item.service.name).join(" + ") || appointment.service.name;
  const title = extraNames.length ? `${baseTitle} con ${extraNames.length > 1 ? `${extraNames.slice(0, -1).join(", ")} y ${extraNames[extraNames.length - 1]}` : extraNames[0]}` : baseTitle;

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
        </div>
      </div>

      <dl className="detail-grid">
        <div><dt>Inicio</dt><dd>{formatter.format(new Date(appointment.startAt))}</dd></div>
        <div><dt>Fin</dt><dd>{formatter.format(new Date(appointment.endAt))}</dd></div>
        <div><dt>Pago</dt><dd>{paymentStatusLabels[appointment.paymentStatus] || appointment.paymentStatus}</dd></div>
        <div><dt>Cliente</dt><dd>{appointment.customer.name} · {appointment.customer.maskedPhone}</dd></div>
        {appointment.salon.address && !/pendiente/i.test(appointment.salon.address) ? <div><dt>Dirección</dt><dd>{appointment.salon.address}</dd></div> : null}
      </dl>

      <section className="visit-segments public-segments">
        <h3>Tu visita</h3>
        {appointment.items.map((item) => (
          <article className="visit-segment" key={item.id}>
            <div><strong>{item.service.name}</strong><span>{item.technician.name}</span></div>
            <div><time>{timeFormatter.format(new Date(item.startAt))}–{timeFormatter.format(new Date(item.endAt))}</time><span>{item.service.bundleName ? `En el paquete ${item.service.bundleName}` : money(item.service.priceCents, appointment.salon.currency, appointment.salon.locale)}</span></div>
            {(item.service.extras ?? []).length ? (
              <ul className="segment-extras" aria-label={`Extras de ${item.service.name}`}>
                {(item.service.extras ?? []).map((extra) => (
                  <li key={extra.id}><span>+ {extra.name}{extra.wholeVisit ? " (para tu visita)" : ""}</span><strong>{extra.priceCents ? money(extra.priceCents, appointment.salon.currency, appointment.salon.locale) : "Sin costo"}</strong></li>
                ))}
              </ul>
            ) : null}
          </article>
        ))}
        {bundleTotals(appointment.items).map((bundle) => (
          <p className="visit-bundle" key={bundle.name}><span>Paquete {bundle.name}</span><strong>{money(bundle.priceCents, appointment.salon.currency, appointment.salon.locale)}</strong></p>
        ))}
      </section>

      {appointment.depositDue && !deadlinePassed ? (
        <div className="notice notice-warm payment-due">
          <strong>Siguiente paso: paga el anticipo de {salonMoney(appointment.totalDepositCents)}</strong>
          {appointment.paymentDueAt
            ? <p>Tienes hasta el <b>{formatter.format(new Date(appointment.paymentDueAt))}</b> (hora del estudio). Si no lo recibimos a tiempo, el horario se libera para otra clienta.</p>
            : <p>Comunícate con el estudio para confirmar hasta cuándo puedes pagarlo.</p>}
          <p>{appointment.manualPaymentInstructions || "El estudio te enviará los datos para pagarlo."}</p>
          {paymentContact.kind !== "none"
            ? <p><a className="text-link" href={paymentContact.href} target="_blank" rel="noreferrer">{paymentContact.kind === "whatsapp" ? "Pedir los datos por WhatsApp" : "Llamar al estudio"}</a></p>
            : <p>Comunícate con el estudio para recibir los datos de pago.</p>}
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
        {appointment.status === "CONFIRMED" ? <a className="button secondary" href={calendarUrl(appointment)} target="_blank" rel="noreferrer">Agregar al calendario</a> : null}
        {upcoming && changeContact.kind !== "none" ? <a className="button secondary" href={changeContact.href} target="_blank" rel="noreferrer">Cambiar horario</a> : null}
        {generalContact.kind === "whatsapp" ? <a className="button ghost" href={generalContact.href} target="_blank" rel="noreferrer">Contactar por WhatsApp</a> : null}
        {appointment.canCancel && onCancel && !confirmingCancel ? <button className="button danger-ghost" type="button" onClick={() => setConfirmingCancel(true)}>Cancelar visita</button> : null}
      </div>
      {appointment.canCancel && onCancel && confirmingCancel ? (
        <div className="notice" role="group" aria-label="Confirmar cancelación">
          <strong>¿Cancelar tu visita?</strong>
          <p>Liberamos tu horario para otra clienta.</p>
          <div className="action-row">
            <button className="button danger-ghost" type="button" onClick={onCancel} disabled={cancelling}>{cancelling ? "Cancelando…" : "Sí, cancelar"}</button>
            <button className="button ghost" type="button" onClick={() => setConfirmingCancel(false)} disabled={cancelling}>No, conservarla</button>
          </div>
        </div>
      ) : null}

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
