"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi } from "./api";
import { userMessage } from "@/lib/user-message";

type WaitlistEntry = {
  id: string;
  status: "ACTIVE" | "CONTACTED" | "BOOKED" | "EXPIRED" | "CANCELLED";
  layout: "SEQUENTIAL" | "PARALLEL";
  dateFrom: string;
  dateTo: string;
  preferredStartMinutes: number | null;
  preferredEndMinutes: number | null;
  notes: string | null;
  lastContactedAt: string | null;
  expiresAt: string | null;
  createdAt: string;
  customer: { id: string; name: string; phone: string; email: string | null };
  services: {
    serviceId: string;
    serviceName: string;
    technicianId: string | null;
    technicianName: string | null;
  }[];
};

const labels: Record<string, string> = {
  ACTIVE: "Activa",
  CONTACTED: "Contactada",
  BOOKED: "Reservó",
  EXPIRED: "Vencida",
  CANCELLED: "Cancelada",
};

function minuteLabel(value: number | null) {
  if (value == null) return "";
  const hour = Math.floor(value / 60);
  const minute = value % 60;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

export default function AdminWaitlist() {
  const [entries, setEntries] = useState<WaitlistEntry[]>([]);
  const [status, setStatus] = useState("ACTIVE");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({ status, page: String(page), pageSize: "30" });
      const data = await adminApi<{
        entries: WaitlistEntry[];
        pagination: { total: number; pages: number };
      }>(`/api/admin/waitlist?${query.toString()}`);
      setEntries(data.entries);
      setTotal(data.pagination.total);
      setPages(data.pagination.pages);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar la lista de espera."));
    } finally {
      setLoading(false);
    }
  }, [page, status]);

  useLoad(load);

  async function changeStatus(id: string, nextStatus: WaitlistEntry["status"]) {
    setError("");
    try {
      await adminApi("/api/admin/waitlist", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id, status: nextStatus }),
      });
      setNotice("Estado de la solicitud actualizado.");
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo actualizar la solicitud."));
    }
  }

  return (
    <div className="admin-section">
      <div className="section-toolbar">
        <div>
          <h2>Lista de espera</h2>
          <p>{total} solicitud{total === 1 ? "" : "es"}. Las cancelaciones compatibles generan avisos automáticos.</p>
        </div>
        <button className="button ghost" type="button" onClick={() => void load()}>Actualizar</button>
      </div>
      <div className="filter-bar">
        <label>
          Estado
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="ACTIVE">Activas</option>
            <option value="CONTACTED">Contactadas</option>
            <option value="BOOKED">Reservaron</option>
            <option value="EXPIRED">Vencidas</option>
            <option value="CANCELLED">Canceladas</option>
            <option value="ALL">Todas</option>
          </select>
        </label>
      </div>
      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert success">{notice}<button type="button" onClick={() => setNotice("")}>×</button></div> : null}
      {loading ? <div className="loading-card">Cargando lista de espera…</div> : null}
      {!loading && !entries.length ? (
        <div className="empty-state"><h3>No hay solicitudes</h3><p>No existen registros con este estado.</p></div>
      ) : null}
      <div className="waitlist-grid">
        {entries.map((entry) => {
          const preference = entry.preferredStartMinutes == null
            ? "Cualquier horario"
            : `${minuteLabel(entry.preferredStartMinutes)}–${minuteLabel(entry.preferredEndMinutes)}`;
          const whatsapp = entry.customer.phone.replace(/\D/g, "");
          return (
            <article className="panel waitlist-card" key={entry.id}>
              <div className="panel-title">
                <div><span className="eyebrow">{entry.dateFrom === entry.dateTo ? entry.dateFrom : `${entry.dateFrom} a ${entry.dateTo}`}</span><h3>{entry.customer.name}</h3></div>
                <span className={`status status-${entry.status.toLowerCase()}`}>{labels[entry.status]}</span>
              </div>
              <p><strong>{entry.services.map((item) => item.serviceName).join(" + ")}</strong></p>
              <dl className="compact-details">
                <div><dt>Modalidad</dt><dd>{entry.layout === "PARALLEL" ? "Simultánea" : "Consecutiva"}</dd></div>
                <div><dt>Horario</dt><dd>{preference}</dd></div>
                <div><dt>Especialistas</dt><dd>{entry.services.map((item) => item.technicianName || "Cualquiera").join(" · ")}</dd></div>
                <div><dt>Contacto</dt><dd>{entry.customer.phone}{entry.customer.email ? ` · ${entry.customer.email}` : ""}</dd></div>
              </dl>
              {entry.notes ? <div className="notice"><strong>Notas</strong><p>{entry.notes}</p></div> : null}
              <div className="action-row">
                <a className="button secondary" href={`https://wa.me/${whatsapp}`} target="_blank" rel="noreferrer">WhatsApp</a>
                <a className="button ghost" href={`tel:${entry.customer.phone}`}>Llamar</a>
                {entry.customer.email ? <a className="button ghost" href={`mailto:${entry.customer.email}`}>Correo</a> : null}
              </div>
              <div className="action-row">
                {entry.status !== "CONTACTED" && entry.status !== "BOOKED" ? <button type="button" className="button ghost" onClick={() => void changeStatus(entry.id, "CONTACTED")}>Marcar contactada</button> : null}
                {entry.status !== "BOOKED" ? <button type="button" className="button secondary" onClick={() => void changeStatus(entry.id, "BOOKED")}>Marcar reservada</button> : null}
                {!["CANCELLED", "EXPIRED", "BOOKED"].includes(entry.status) ? <button type="button" className="button danger-ghost" onClick={() => void changeStatus(entry.id, "CANCELLED")}>Cancelar</button> : null}
                {entry.status !== "ACTIVE" ? <button type="button" className="button ghost" onClick={() => void changeStatus(entry.id, "ACTIVE")}>Reactivar</button> : null}
              </div>
            </article>
          );
        })}
      </div>
      {pages > 1 ? (
        <div className="pagination">
          <button type="button" className="button secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Anterior</button>
          <span>Página {page} de {pages}</span>
          <button type="button" className="button secondary" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Siguiente</button>
        </div>
      ) : null}
    </div>
  );
}
