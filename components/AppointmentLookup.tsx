"use client";

import { useState } from "react";
import AppointmentDetails from "./AppointmentDetails";
import type { PublicAppointment } from "./appointment-types";
import { userMessage } from "@/lib/user-message";

type LookupResponse = {
  appointment?: PublicAppointment;
  accessToken?: string;
  error?: string;
};

export default function AppointmentLookup({ initialReference = "" }: { initialReference?: string }) {
  const [appointment, setAppointment] = useState<PublicAppointment | null>(null);
  const [accessToken, setAccessToken] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [retryingPayment, setRetryingPayment] = useState(false);

  async function lookup(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);
    const form = new FormData(event.currentTarget);
    try {
      const response = await fetch("/api/public/appointments/lookup", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reference: form.get("reference"), phone: form.get("phone") }),
      });
      const data = (await response.json().catch(() => ({}))) as LookupResponse;
      if (!response.ok || !data.appointment || !data.accessToken) {
        throw new Error(data.error || "No encontramos una cita con esos datos.");
      }
      setAppointment(data.appointment);
      setAccessToken(data.accessToken);
    } catch (reason) {
      setAppointment(null);
      setAccessToken("");
      setError(userMessage(reason, "No se pudo consultar la cita."));
    } finally {
      setLoading(false);
    }
  }

  async function cancel() {
    const reason = window.prompt("Motivo de cancelación (opcional):", "Cambio de planes");
    if (reason === null) return;
    if (!window.confirm("¿Confirmas que deseas cancelar esta cita?")) return;
    setCancelling(true);
    setError("");
    try {
      const response = await fetch("/api/public/appointments/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken, reason }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        appointment?: PublicAppointment;
        error?: string;
        refundPending?: boolean;
      };
      if (!response.ok || !data.appointment) throw new Error(data.error || "No se pudo cancelar la cita.");
      setAppointment(data.appointment);
      if (data.refundPending) {
        setError("La cita fue cancelada y el reembolso quedó en proceso. El salón dará seguimiento.");
      }
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cancelar la cita."));
    } finally {
      setCancelling(false);
    }
  }

  async function retryPayment() {
    if (!accessToken) {
      setError("Vuelve a buscar la cita para renovar el acceso.");
      return;
    }
    setRetryingPayment(true);
    setError("");
    try {
      const response = await fetch("/api/public/appointments/payment/retry", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accessToken }),
      });
      const data = (await response.json().catch(() => ({}))) as LookupResponse;
      if (!response.ok || !data.appointment) {
        throw new Error(data.error || "No se pudo preparar el pago.");
      }
      setAppointment(data.appointment);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo preparar el pago."));
    } finally {
      setRetryingPayment(false);
    }
  }

  return (
    <div className="lookup-layout">
      <form className="panel form-stack" onSubmit={lookup}>
        <div>
          <span className="eyebrow">Acceso seguro</span>
          <h2>Busca tu reserva</h2>
          <p className="muted">La referencia aparece en tu confirmación. El teléfono debe coincidir con el usado al reservar.</p>
        </div>
        <label>Referencia de cita
          <input name="reference" required autoCapitalize="characters" placeholder="BR-…" maxLength={40} defaultValue={initialReference} />
        </label>
        <label>WhatsApp o teléfono
          <input name="phone" required inputMode="tel" autoComplete="tel" placeholder="33 1234 5678" maxLength={30} />
        </label>
        {error ? <div className="alert error" role="alert">{error}</div> : null}
        <button className="button full" disabled={loading}>{loading ? "Buscando…" : "Consultar cita"}</button>
      </form>
      <div>
        {appointment ? (
          <AppointmentDetails
            appointment={appointment}
            cancelling={cancelling}
            retryingPayment={retryingPayment}
            onCancel={cancel}
            onRetryPayment={retryPayment}
          />
        ) : (
          <div className="empty-state tall">
            <span className="empty-icon">✓</span>
            <h2>Aquí verás todos los detalles</h2>
            <p>Consulta el estado, depósito, dirección, calendario y opciones de cancelación.</p>
          </div>
        )}
      </div>
    </div>
  );
}
