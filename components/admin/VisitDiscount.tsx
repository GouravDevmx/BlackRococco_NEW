"use client";

import { useState } from "react";
import { userMessage } from "@/lib/user-message";
import { adminApi, money } from "./api";
import type { AdminAppointment } from "./types";

/** 1.26: the discount of a booked visit, and the front desk's way to change it. */
export default function VisitDiscount({ appointment, locale, currency, canEdit, onChanged }: {
  appointment: AdminAppointment; locale: string; currency: string; canEdit: boolean; onChanged: (appointment: AdminAppointment, notice: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<"PERCENT" | "FIXED">("PERCENT");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const { discount } = appointment;
  const editable = canEdit && !["CANCELLED", "NO_SHOW"].includes(appointment.status);
  if (!discount && !editable) return null;

  async function change(body: Record<string, unknown>, notice: string) {
    setBusy(true); setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>("/api/admin/appointments/discount", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ appointmentId: appointment.id, ...body }) });
      setOpen(false); setAmount("");
      onChanged(data.appointment, notice);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cambiar el descuento."));
    } finally {
      setBusy(false);
    }
  }
  const value = Number(amount);
  const ready = value >= 1 && (mode === "FIXED" ? value <= 10_000 : value <= 100 && Number.isInteger(value));

  return (
    <section className={`visit-discount ${discount ? "on" : ""}`} aria-label="Descuento de la cita">
      {discount ? (
        <>
          <p><span>{discount.label}</span><strong>−{money(discount.cents, locale, currency)}</strong></p>
          <small>Sin descuento: {money(appointment.service.priceCents + discount.cents, locale, currency)}</small>
          {discount.outOfDates ? <p className="notice notice-warm">La cita ya no cae en las fechas de este descuento. Se respetó al moverla; puedes quitarlo.</p> : null}
        </>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {editable && !open ? (
        <span className="cd-actions">
          {discount ? <button type="button" className="text-button" disabled={busy} onClick={() => void change({ action: "remove" }, "Descuento quitado.")}>Quitar descuento</button> : null}
          <button type="button" className="text-button" onClick={() => { setError(""); setOpen(true); }}>{discount ? "Cambiarlo" : "Aplicar un descuento"}</button>
        </span>
      ) : null}
      {editable && open ? (
        <div className="ask-box" role="group" aria-label="Aplicar un descuento">
          <button type="button" className="button secondary small" disabled={busy} onClick={() => void change({ action: "auto" }, "Descuento aplicado.")}>Buscar el mejor que tenga</button>
          <div className="cd-row">
            <label>O escribe uno<input type="number" inputMode="decimal" min={1} max={mode === "PERCENT" ? 100 : 10000} value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
            <div className="segmented small" role="group" aria-label="Tipo de descuento">
              <button type="button" aria-pressed={mode === "PERCENT"} onClick={() => setMode("PERCENT")}>%</button>
              <button type="button" aria-pressed={mode === "FIXED"} onClick={() => setMode("FIXED")}>Pesos</button>
            </div>
          </div>
          <div className="action-row">
            <button type="button" className="button small" disabled={busy || !ready} onClick={() => void change({ action: "manual", mode, percent: mode === "PERCENT" ? value : 0, amountCents: mode === "FIXED" ? Math.round(value * 100) : 0 }, "Descuento aplicado.")}>Aplicar</button>
            <button type="button" className="text-button" onClick={() => setOpen(false)}>Volver</button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
