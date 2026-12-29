"use client";

import { useState } from "react";
import AppointmentDetails from "./AppointmentDetails";
import type { PublicAppointment } from "./appointment-types";
import { userMessage } from "@/lib/user-message";
import { useT } from "@/components/LangProvider";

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
  const t = useT();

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
        throw new Error(data.error || t("No encontramos una cita con esos datos."));
      }
      setAppointment(data.appointment);
      setAccessToken(data.accessToken);
    } catch (reason) {
      setAppointment(null);
      setAccessToken("");
      setError(userMessage(reason, t("No se pudo consultar la cita.")));
    } finally {
      setLoading(false);
    }
  }

  // The visit card already asks "¿Cancelar tu visita?" in the page: no browser pop-ups on top.
  async function cancel() {
    const reason = "Cancelada por la clienta en línea";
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
      if (!response.ok || !data.appointment) throw new Error(data.error || t("No se pudo cancelar la cita."));
      setAppointment(data.appointment);
      if (data.refundPending) {
        setError(t("La cita fue cancelada y el reembolso quedó en proceso. El salón dará seguimiento."));
      }
    } catch (reason) {
      setError(userMessage(reason, t("No se pudo cancelar la cita.")));
    } finally {
      setCancelling(false);
    }
  }

  return (
    <div className="lookup-layout">
      <form className="panel form-stack" onSubmit={lookup}>
        <div>
          <h2>{t("Busca tu reserva")}</h2>
          <p className="muted">{t("El código está en tu confirmación (empieza con BR-). Usa el mismo teléfono con el que reservaste.")}</p>
        </div>
        <label>{t("Referencia de cita")}
          <input name="reference" required autoCapitalize="characters" placeholder="BR-…" maxLength={40} defaultValue={initialReference} />
        </label>
        <label>{t("WhatsApp o teléfono")}
          <input name="phone" required inputMode="tel" autoComplete="tel" placeholder="33 1234 5678" maxLength={30} />
        </label>
        {error ? <div className="alert error" role="alert">{error}</div> : null}
        <button className="button full" disabled={loading}>{loading ? t("Buscando…") : t("Consultar cita")}</button>
      </form>
      <div>
        {appointment ? (
          <AppointmentDetails
            appointment={appointment}
            cancelling={cancelling}
            onCancel={cancel}
            reviewAccess={accessToken ? { accessToken } : null}
          />
        ) : (
          <div className="empty-state tall lookup-placeholder">
            <span className="empty-icon">✓</span>
            <h2>{t("Aquí verás todos los detalles")}</h2>
            <p>{t("Consulta el estado, depósito, dirección, calendario y opciones de cancelación.")}</p>
          </div>
        )}
      </div>
    </div>
  );
}
