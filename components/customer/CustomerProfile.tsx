"use client";

import { useState } from "react";
import { formatMoney } from "@/lib/format-money";
import { cancellationPolicyText } from "@/lib/policy-copy";
import { userMessage } from "@/lib/user-message";
import { appointmentStatusLabels, type PublicAppointment } from "../appointment-types";

export type PortalData = {
  customer: { name: string; phone: string; birthMonth: number | null; birthDay: number | null; allergies: string | null };
  /** 1.26: hers to use; from/until: the visit days each one is good for. */
  discounts?: { id: string; label: string; value: string; from: string | null; until: string | null }[];
  appointments: (PublicAppointment & { id: string })[];
};

const MONTHS = ["Enero", "Febrero", "Marzo", "Abril", "Mayo", "Junio", "Julio", "Agosto", "Septiembre", "Octubre", "Noviembre", "Diciembre"];
const DAYS_IN_MONTH = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

const giftDay = (value: string) => new Intl.DateTimeFormat("es-MX", { timeZone: "UTC", day: "numeric", month: "long" }).format(new Date(`${value}T12:00:00Z`));

export default function CustomerProfile({
  data,
  welcome,
  onReload,
  onLogout,
}: {
  data: PortalData;
  welcome: { newAccount: boolean } | null;
  onReload: () => Promise<void>;
  onLogout: () => void;
}) {
  const [confirmingId, setConfirmingId] = useState("");
  const [busyId, setBusyId] = useState("");
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [name, setName] = useState(data.customer.name);
  const [allergies, setAllergies] = useState(data.customer.allergies || "");
  const [birthMonth, setBirthMonth] = useState(data.customer.birthMonth ? String(data.customer.birthMonth) : "");
  const [birthDay, setBirthDay] = useState(data.customer.birthDay ? String(data.customer.birthDay) : "");
  const upcoming = data.appointments.filter((item) => ["PENDING", "CONFIRMED", "CHECKED_IN", "IN_SERVICE"].includes(item.status)).reverse();
  const past = data.appointments.filter((item) => !upcoming.includes(item));
  const when = (item: PublicAppointment) =>
    new Intl.DateTimeFormat(item.salon.locale, { timeZone: item.salon.timezone, weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit" }).format(new Date(item.startAt));
  const title = (item: PublicAppointment) => item.items.map((entry) => entry.service.name).join(" + ");

  async function cancel(id: string) {
    setBusyId(id); setError("");
    try {
      const response = await fetch("/api/customer/appointments/cancel", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appointmentId: id }) });
      const payload = (await response.json().catch(() => ({}))) as { error?: string };
      if (!response.ok) throw new Error(payload.error || "No pudimos cancelar la cita.");
      setConfirmingId("");
      await onReload();
    } catch (reason) {
      setError(userMessage(reason, "No pudimos cancelar la cita."));
    } finally {
      setBusyId("");
    }
  }

  async function save(event: React.FormEvent) {
    event.preventDefault();
    setError(""); setSaved(false);
    if (Boolean(birthMonth) !== Boolean(birthDay)) { setError("Elige el día y el mes de tu cumpleaños, o deja ambos vacíos."); return; }
    const response = await fetch("/api/customer/profile", {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name, allergies: allergies || null, birthMonth: birthMonth ? Number(birthMonth) : null, birthDay: birthDay ? Number(birthDay) : null }),
    });
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    if (!response.ok) { setError(payload.error || "No pudimos guardar tus datos."); return; }
    setSaved(true);
  }

  return (
    <div className="account">
      <header className="account-head">
        <h1>Hola, {data.customer.name.split(" ")[0]}</h1>
        <p>{welcome?.newAccount ? "Tu cuenta está lista. Aquí verás todas tus citas." : "Tus citas en un solo lugar."}</p>
        <a className="button" href="/booking">Reservar una cita</a>
      </header>
      {error ? <p className="alert error" role="alert">{error}</p> : null}

      {data.discounts?.length ? (
        <section className="account-section" aria-label="Tus descuentos">
          <h2>Tus descuentos</h2>
          <ul className="account-gifts">
            {data.discounts.map((item) => (
              <li key={item.id}><strong>{item.value}</strong><div><b>{item.label}</b><span>{item.from && item.from === item.until ? `Para una cita el ${giftDay(item.from)}` : item.from && item.until ? `Para citas del ${giftDay(item.from)} al ${giftDay(item.until)}` : item.until ? `Para citas hasta el ${giftDay(item.until)}` : "En tu próxima cita"}. Se aplica solo al reservar.</span></div></li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="account-section">
        <h2>Próximas citas</h2>
        {!upcoming.length ? <p className="muted">No tienes citas próximas.</p> : null}
        {upcoming.map((item) => (
          <article className="account-visit" key={item.id}>
            <div>
              <span className={`status status-${item.status.toLowerCase()}`}>{appointmentStatusLabels[item.status] || item.status}</span>
              <h3>{title(item)}</h3>
              <p>{when(item)}</p>
              {item.depositDue ? <p className="notice notice-warm">Falta tu anticipo de {formatMoney(item.totalDepositCents, item.salon.locale, item.salon.currency)}. {item.manualPaymentInstructions || "El estudio te enviará los datos para pagarlo."}</p> : null}
            </div>
            {item.canCancel ? (
              confirmingId === item.id ? (
                <div className="action-row">
                  <button type="button" className="button danger-ghost" disabled={busyId === item.id} onClick={() => void cancel(item.id)}>{busyId === item.id ? "Cancelando…" : "Sí, cancelar"}</button>
                  <button type="button" className="button ghost" onClick={() => setConfirmingId("")}>No</button>
                </div>
              ) : (
                <button type="button" className="button ghost" onClick={() => setConfirmingId(item.id)}>Cancelar cita</button>
              )
            ) : <p className="fine-print">{cancellationPolicyText(item.cancellationCutoffHours)}</p>}
          </article>
        ))}
      </section>

      {past.length ? (
        <section className="account-section">
          <h2>Historial</h2>
          <ul className="account-history">
            {past.map((item) => (
              <li key={item.id}>
                <div><strong>{title(item)}</strong><span>{when(item)}</span></div>
                <span className="muted">{appointmentStatusLabels[item.status] || item.status}</span>
                {item.items[0] ? <a className="text-link" href={`/booking?service=${encodeURIComponent(item.items[0].service.id)}`}>Reservar de nuevo</a> : null}
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <section className="account-section">
        <h2>Tus datos</h2>
        <form className="form-stack" onSubmit={save}>
          <label>Nombre<input value={name} onChange={(event) => setName(event.target.value)} required minLength={2} maxLength={100} autoComplete="name" /></label>
          <p className="muted">WhatsApp: {data.customer.phone}</p>
          <fieldset className="birthday-field">
            <legend>Cumpleaños <span className="field-hint">Opcional</span></legend>
            <div className="field-grid two-columns">
              <select value={birthDay} onChange={(event) => setBirthDay(event.target.value)} aria-label="Día">
                <option value="">Día</option>
                {Array.from({ length: birthMonth ? DAYS_IN_MONTH[Number(birthMonth) - 1] : 31 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}
              </select>
              <select value={birthMonth} onChange={(event) => setBirthMonth(event.target.value)} aria-label="Mes">
                <option value="">Mes</option>
                {MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}
              </select>
            </div>
          </fieldset>
          <label>Alergias o cuidados<textarea value={allergies} onChange={(event) => setAllergies(event.target.value)} maxLength={500} placeholder="Por ejemplo, sensibilidad a algún producto" /></label>
          {saved ? <p className="notice notice-ok" role="status">Guardamos tus datos.</p> : null}
          <div className="action-row">
            <button className="button">Guardar</button>
            <button type="button" className="button ghost" onClick={onLogout}>Cerrar sesión</button>
          </div>
        </form>
      </section>
    </div>
  );
}
