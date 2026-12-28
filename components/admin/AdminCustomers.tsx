"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi, statusLabels } from "./api";
import { userMessage } from "@/lib/user-message";

type CustomerListItem = {
  id: string;
  name: string;
  phone: string;
  phoneE164: string | null;
  email: string | null;
  appointmentCount: number;
  lastAppointment: { startAt: string; status: string; bookedServiceName: string } | null;
};
type CustomerDetail = {
  id: string;
  name: string;
  phone: string;
  phoneDisplay: string | null;
  phoneE164: string | null;
  email: string | null;
  allergies: string | null;
  birthMonth: number | null;
  birthDay: number | null;
  registeredAt: string | null;
  appointments: {
    id: string;
    reference: string;
    startAt: string;
    status: string;
    bookedServiceName: string;
    technician: { name: string };
  }[];
};

export default function AdminCustomers({ locale, timezone }: { locale: string; timezone: string }) {
  const [customers, setCustomers] = useState<CustomerListItem[]>([]);
  const [selected, setSelected] = useState<CustomerDetail | null>(null);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError("");
    try {
      const query = new URLSearchParams({ page: String(page), pageSize: "30" });
      if (search.trim()) query.set("search", search.trim());
      const data = await adminApi<{ customers: CustomerListItem[]; pagination: { pages: number } }>(`/api/admin/customers?${query.toString()}`);
      setCustomers(data.customers);
      setPages(data.pagination.pages);
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar los clientes."));
    } finally {
      setLoading(false);
    }
  }, [page, search]);
  useLoad(load);

  async function open(id: string) {
    try {
      const data = await adminApi<{ customer: CustomerDetail }>(`/api/admin/customers?id=${encodeURIComponent(id)}`);
      setSelected(data.customer);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar el historial."));
    }
  }

  return (
    <div className="admin-section">
      <div className="section-toolbar"><div><h2>Clientes</h2><p>Cada clienta con su historial de citas.</p></div></div>
      <form className="filter-bar" onSubmit={(event) => { event.preventDefault(); setPage(1); load(); }}><label className="filter-search">Buscar<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nombre, teléfono o correo" /></label><button className="button secondary">Buscar</button></form>
      {error ? <div className="alert error">{error}</div> : null}
      <div className="customer-layout">
        <div className="panel-list">
          {loading ? <div className="loading-card">Cargando clientes…</div> : null}
          {customers.map((customer) => (
            <button className={`list-row ${selected?.id === customer.id ? "selected" : ""}`} type="button" onClick={() => open(customer.id)} key={customer.id}>
              <span><strong>{customer.name}</strong><small>{customer.phone}{customer.email ? ` · ${customer.email}` : ""}</small></span>
              <span><strong>{customer.appointmentCount}</strong><small>{customer.appointmentCount === 1 ? "cita" : "citas"}</small></span>
            </button>
          ))}
          {!loading && !customers.length ? <div className="empty-state compact"><strong>Sin resultados</strong><span>Prueba otra búsqueda.</span></div> : null}
          {pages > 1 ? <div className="pagination"><button className="button secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Anterior</button><span>{page} / {pages}</span><button className="button secondary" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Siguiente</button></div> : null}
        </div>
        <aside className="detail-panel">
          {selected ? <><div className="detail-panel-head"><div><h3>{selected.name}</h3><p>{selected.phoneDisplay || selected.phone}</p></div><button className="icon-button" type="button" onClick={() => setSelected(null)}>×</button></div><dl className="admin-details"><div><dt>Correo</dt><dd>{selected.email || "No registrado"}</dd></div><div><dt>Cuenta</dt><dd>{selected.registeredAt ? "Registrada" : "Invitada"}</dd></div><div><dt>Cumpleaños</dt><dd>{selected.birthMonth && selected.birthDay ? `${selected.birthDay}/${selected.birthMonth}` : "Sin registrar"}</dd></div></dl>{selected.allergies ? <div className="client-care-alert"><strong>Alergias o cuidados</strong><p>{selected.allergies}</p></div> : null}<h4>Historial de citas</h4><div className="history">{selected.appointments.map((appointment) => <div className="history-item" key={appointment.id}><span>{appointment.bookedServiceName}, con {appointment.technician.name}</span><small>{new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(appointment.startAt))} · {statusLabels[appointment.status] || appointment.status}</small><p>{appointment.reference}</p></div>)}</div></> : <div className="empty-state compact"><strong>Selecciona un cliente</strong><span>Consulta hasta 50 citas recientes.</span></div>}
        </aside>
      </div>
    </div>
  );
}
