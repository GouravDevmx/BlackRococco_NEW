"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi } from "./api";
import { userMessage } from "@/lib/user-message";

type Status = "queued" | "sending" | "sent" | "failed" | "exhausted";
type Item = {
  id: string;
  type: string;
  channel: string;
  destination: string;
  appointmentReference: string | null;
  status: Status;
  attempts: number;
  failureKind: string | null;
  reason: string | null;
  lastAttemptAt: string | null;
  nextAttemptAt: string | null;
  sentAt: string | null;
  createdAt: string;
  canRetry: boolean;
  needsConfirmation: boolean;
  guidance: string | null;
};
type Response = {
  channel: { provider: string; sendsToClients: boolean; configured: boolean; note: string };
  maxAttempts: number;
  counts: Record<Status, number>;
  items: Item[];
};

const statusLabels: Record<Status, string> = {
  queued: "En cola",
  sending: "Enviando",
  sent: "Enviados",
  failed: "Reintento programado",
  exhausted: "Requieren atención",
};
const typeLabels: Record<string, string> = {
  BOOKING_RECEIVED: "Reserva recibida",
  BOOKING_CONFIRMED: "Cita confirmada",
  BOOKING_CANCELLED: "Cita cancelada",
  BOOKING_RESCHEDULED: "Cita reprogramada",
  REMINDER: "Recordatorio",
  PAYMENT_RECEIVED: "Anticipo recibido",
  CUSTOMER_LOGIN_CODE: "Código de acceso",
  WAITLIST_OFFER: "Lista de espera",
  COUPON_AVAILABLE: "Cupón",
};

/** Front-desk view of client messages: what was sent, what failed and what needs a decision. */
export default function AdminNotifications({ locale, timezone }: { locale: string; timezone: string }) {
  const [filter, setFilter] = useState<Status | "all">("exhausted");
  const [data, setData] = useState<Response | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const when = (value: string | null) =>
    value ? new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "short", timeStyle: "short" }).format(new Date(value)) : "—";

  const load = useCallback(async () => {
    try {
      setData(await adminApi<Response>(`/api/admin/notifications?limit=100${filter === "all" ? "" : `&status=${filter}`}`));
      setError("");
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar los mensajes."));
    }
  }, [filter]);
  useLoad(load);

  async function retry(item: Item) {
    if (item.needsConfirmation && confirming !== item.id) {
      setConfirming(item.id);
      return;
    }
    setBusy(item.id);
    setNotice("");
    try {
      await adminApi("/api/admin/notifications/retry", {
        method: "POST",
        body: JSON.stringify({ id: item.id, confirmUncertain: item.needsConfirmation }),
      });
      setNotice("El mensaje volvió a la cola y se enviará en el próximo ciclo.");
      setConfirming(null);
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo reintentar."));
    } finally {
      setBusy(null);
    }
  }

  return (
    <div className="admin-section notifications-panel">
      <div className="section-toolbar">
        <div>
          <h2>Mensajes a clientas</h2>
          <p>Confirmaciones, recordatorios y códigos. Aquí ves cuáles fallaron y cuáles necesitan una decisión.</p>
        </div>
        <button className="button secondary small" type="button" onClick={() => void load()}>Actualizar</button>
      </div>
      {data && !data.channel.sendsToClients ? <div className="notice notice-warm" role="status"><strong>{data.channel.note}</strong></div> : null}
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      <div className="segmented notification-filters" role="group" aria-label="Filtrar mensajes">
        {(["exhausted", "failed", "queued", "sending", "sent"] as Status[]).map((key) => (
          <button key={key} type="button" className={filter === key ? "active" : ""} onClick={() => setFilter(key)}>
            {statusLabels[key]} <b>{data?.counts[key] ?? "·"}</b>
          </button>
        ))}
        <button type="button" className={filter === "all" ? "active" : ""} onClick={() => setFilter("all")}>Todos</button>
      </div>
      {data && !data.items.length ? <p className="muted">No hay mensajes en esta lista.</p> : null}
      {data?.items.length ? (
        <div className="table-wrap">
          <table>
            <thead><tr><th>Mensaje</th><th>Destino</th><th>Estado</th><th>Último intento</th><th>Siguiente</th><th>Motivo</th><th></th></tr></thead>
            <tbody>
              {data.items.map((item) => (
                <tr key={item.id}>
                  <td>{typeLabels[item.type] || item.type}<small className="table-note">{item.channel}{item.appointmentReference ? ` · ${item.appointmentReference}` : ""}</small></td>
                  <td>{item.destination}</td>
                  <td><span className={`status notif-${item.status}`}>{statusLabels[item.status]}</span><small className="table-note">{item.attempts}/{data.maxAttempts} intentos</small></td>
                  <td>{when(item.lastAttemptAt)}</td>
                  <td>{item.status === "sent" ? when(item.sentAt) : when(item.nextAttemptAt)}</td>
                  <td className="notif-reason">{item.guidance || item.reason || "—"}</td>
                  <td>
                    {item.canRetry ? (
                      <button className="button secondary small" type="button" disabled={busy === item.id} onClick={() => void retry(item)}>
                        {busy === item.id ? "Enviando…" : confirming === item.id ? "Sí, no lo recibió: reenviar" : "Reintentar"}
                      </button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </div>
  );
}
