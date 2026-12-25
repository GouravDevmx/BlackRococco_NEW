"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi, money, paymentLabels, statusLabels } from "./api";
import { AdminClientCare, AdminVisitPhotos } from "./AdminVisitExtras";
import type {
  AdminAppointment,
  AdminService,
  AdminTechnician,
  AvailabilityPlan,
  Role,
  VisitLayout,
} from "./types";
import { userMessage } from "@/lib/user-message";

type AppointmentsResponse = {
  appointments: AdminAppointment[];
  pagination: { page: number; pageSize: number; total: number; pages: number };
};

type VisitRequest = { serviceId: string; technicianId: string };

function dateTime(value: string, locale: string, timezone: string) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    dateStyle: "medium",
    timeStyle: "short",
  }).format(new Date(value));
}

function timeOnly(value: string, locale: string, timezone: string) {
  return new Intl.DateTimeFormat(locale, {
    timeZone: timezone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

function localDateInput(value: string, timezone: string) {
  const parts = new Intl.DateTimeFormat("en", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(new Date(value));
  const read = (type: "year" | "month" | "day") =>
    parts.find((part) => part.type === type)?.value || "";
  return `${read("year")}-${read("month")}-${read("day")}`;
}

function appointmentLabel(appointment: AdminAppointment) {
  return appointment.items.map((item) => item.service.name).join(" + ");
}

export default function AdminAgenda({
  today,
  timezone,
  locale,
  currency,
  role,
}: {
  today: string;
  timezone: string;
  locale: string;
  currency: string;
  role: Role;
}) {
  const [appointments, setAppointments] = useState<AdminAppointment[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [technicians, setTechnicians] = useState<AdminTechnician[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [status, setStatus] = useState("");
  const [technicianFilter, setTechnicianFilter] = useState("");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [manageLink, setManageLink] = useState("");
  const [newOpen, setNewOpen] = useState(false);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);

  const selected = appointments.find((item) => item.id === selectedId) || null;

  function showNotice(message: string, link = "") {
    setNotice(message);
    setManageLink(link);
  }

  async function copyManageLink() {
    try {
      if (!navigator.clipboard) throw new Error("Clipboard API unavailable");
      await navigator.clipboard.writeText(manageLink);
      setNotice("Enlace privado copiado.");
    } catch {
      setError("No se pudo copiar; abre el enlace y compártelo manualmente.");
    }
  }

  const loadCatalog = useCallback(async () => {
    const [serviceData, technicianData] = await Promise.all([
      adminApi<{ services: AdminService[] }>("/api/admin/services"),
      adminApi<{ technicians: AdminTechnician[] }>("/api/admin/technicians"),
    ]);
    setServices(serviceData.services);
    setTechnicians(technicianData.technicians);
  }, []);

  const loadAppointments = useCallback(
    async (quiet = false) => {
      if (!quiet) setLoading(true);
      setError("");
      try {
        const query = new URLSearchParams({ from, to, page: String(page), pageSize: "50" });
        if (status) query.set("status", status);
        if (technicianFilter) query.set("technicianId", technicianFilter);
        if (search.trim()) query.set("search", search.trim());
        const data = await adminApi<AppointmentsResponse>(
          `/api/admin/appointments?${query.toString()}`,
        );
        setAppointments(data.appointments);
        setPages(data.pagination.pages);
        setTotal(data.pagination.total);
        if (selectedId && !data.appointments.some((item) => item.id === selectedId)) {
          setSelectedId(null);
        }
      } catch (reason) {
        setError(userMessage(reason, "No se pudo cargar la agenda."));
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    [from, page, search, selectedId, status, technicianFilter, to],
  );

  const loadCatalogSafely = useCallback(
    () =>
      loadCatalog().catch((reason: unknown) =>
        setError(userMessage(reason, "No se pudo cargar el catálogo.")),
      ),
    [loadCatalog],
  );
  useLoad(loadCatalogSafely);
  useLoad(loadAppointments);

  // Changes made elsewhere (a client cancels online, a colleague confirms a deposit) show up
  // without pressing Aplicar: quietly reload when the tab comes back and once a minute while open.
  const latestLoad = useRef(loadAppointments);
  useEffect(() => { latestLoad.current = loadAppointments; }, [loadAppointments]);
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 5_000) return;
      last = Date.now();
      void latestLoad.current(true);
    };
    const timer = window.setInterval(refresh, 60_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);
  useEffect(() => {
    const timer = window.setInterval(() => void loadAppointments(true), 60_000);
    return () => window.clearInterval(timer);
  }, [loadAppointments]);

  async function changeStatus(nextStatus: string) {
    if (!selected) return;
    let reason = "";
    if (nextStatus === "CANCELLED" || nextStatus === "NO_SHOW") {
      const response = window.prompt(
        nextStatus === "CANCELLED" ? "Motivo de cancelación:" : "Nota sobre la inasistencia:",
        "",
      );
      if (response === null) return;
      reason = response.trim();
      if (nextStatus === "CANCELLED" && !reason) {
        setError("Indica el motivo de cancelación.");
        return;
      }
    }
    setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>(
        "/api/admin/appointments/status",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: selected.id, status: nextStatus, reason }),
        },
      );
      setAppointments((current) =>
        current.map((item) => (item.id === data.appointment.id ? data.appointment : item)),
      );
      showNotice("Estado actualizado.");
    } catch (reasonValue) {
      setError(
        userMessage(reasonValue, "No se pudo actualizar la cita."),
      );
    }
  }

  async function confirmPayment(method: "CASH" | "CARD" | "TRANSFER") {
    if (!selected) return;
    setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>(
        "/api/admin/appointments/payment",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "CONFIRM", id: selected.id, method }),
        },
      );
      setAppointments((current) =>
        current.map((item) => (item.id === data.appointment.id ? data.appointment : item)),
      );
      showNotice("Depósito confirmado y cita confirmada.");
    } catch (reason) {
      setError(userMessage(reason, "No se pudo confirmar el pago."));
    }
  }

  async function confirmRefund() {
    if (!selected) return;
    const reference = window.prompt("Referencia del reembolso (opcional):", "");
    if (reference === null) return;
    if (!window.confirm("Confirma esta acción solo después de devolver el dinero a la clienta.")) {
      return;
    }
    setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>(
        "/api/admin/appointments/payment",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "REFUND", id: selected.id, reference }),
        },
      );
      setAppointments((current) =>
        current.map((item) => (item.id === data.appointment.id ? data.appointment : item)),
      );
      showNotice("Reembolso marcado como completado.");
    } catch (reason) {
      setError(userMessage(reason, "No se pudo completar el reembolso."));
    }
  }

  const grouped = useMemo(() => {
    const map = new Map<string, AdminAppointment[]>();
    for (const appointment of appointments) {
      const date = localDateInput(appointment.startAt, timezone);
      map.set(date, [...(map.get(date) || []), appointment]);
    }
    return [...map.entries()];
  }, [appointments, timezone]);

  return (
    <div className="admin-section">
      <div className="section-toolbar">
        <div>
          <h2>Agenda</h2>
          <p>{total} visita{total === 1 ? "" : "s"} en el rango seleccionado.</p>
        </div>
        {role !== "TECHNICIAN" ? (
          <button className="button" type="button" onClick={() => setNewOpen((value) => !value)}>
            + Nueva visita
          </button>
        ) : null}
      </div>

      {newOpen ? (
        <ManualBooking
          services={services}
          technicians={technicians}
          today={today}
          timezone={timezone}
          locale={locale}
          currency={currency}
          onCreated={(appointment, managementToken) => {
            const link = `${window.location.origin}/appointment/manage#${encodeURIComponent(`m:${managementToken}`)}`;
            setNewOpen(false);
            showNotice(`Visita ${appointment.reference} creada.`, link);
            void loadAppointments();
          }}
          onError={setError}
        />
      ) : null}

      <div className="filter-bar">
        <label>
          Desde
          <input
            type="date"
            value={from}
            onChange={(event) => {
              setFrom(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <label>
          Hasta
          <input
            type="date"
            min={from}
            value={to}
            onChange={(event) => {
              setTo(event.target.value);
              setPage(1);
            }}
          />
        </label>
        <label>
          Estado
          <select
            value={status}
            onChange={(event) => {
              setStatus(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Todos</option>
            {Object.entries(statusLabels).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </label>
        <label>
          Especialista
          <select
            value={technicianFilter}
            onChange={(event) => {
              setTechnicianFilter(event.target.value);
              setPage(1);
            }}
          >
            <option value="">Todas</option>
            {technicians.map((technician) => (
              <option key={technician.id} value={technician.id}>{technician.name}</option>
            ))}
          </select>
        </label>
        <label className="filter-search">
          Buscar
          <input
            value={search}
            onChange={(event) => {
              setSearch(event.target.value);
              setPage(1);
            }}
            placeholder="Cliente, teléfono o referencia"
          />
        </label>
        <button className="button secondary" type="button" onClick={() => void loadAppointments()}>
          Aplicar
        </button>
      </div>

      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? (
        <div className="alert success" role="status">
          <span>
            {notice}
            {manageLink ? <> <a href={manageLink} target="_blank" rel="noreferrer">Abrir enlace privado</a></> : null}
          </span>
          {manageLink ? (
            <button type="button" className="button ghost compact-button" onClick={copyManageLink}>
              Copiar enlace
            </button>
          ) : null}
          <button
            type="button"
            aria-label="Cerrar"
            onClick={() => {
              setNotice("");
              setManageLink("");
            }}
          >×</button>
        </div>
      ) : null}

      <div className="agenda-layout">
        <div className="agenda-list">
          {loading ? <div className="loading-card">Cargando agenda…</div> : null}
          {!loading && !appointments.length ? (
            <div className="empty-state">
              <h3>No hay visitas</h3>
              <p>Ajusta los filtros o crea una reserva manual.</p>
            </div>
          ) : null}
          {grouped.map(([day, items]) => (
            <section key={day} className="agenda-day">
              <h3>
                {new Intl.DateTimeFormat(locale, {
                  timeZone: timezone,
                  dateStyle: "full",
                }).format(new Date(`${day}T12:00:00Z`))}
              </h3>
              <div className="agenda-items">
                {items.map((appointment) => (
                  <button
                    type="button"
                    className={`agenda-item ${selectedId === appointment.id ? "selected" : ""}`}
                    key={appointment.id}
                    onClick={() => {
                      setSelectedId(appointment.id);
                      setRescheduleOpen(false);
                    }}
                  >
                    <time>{timeOnly(appointment.startAt, locale, timezone)}</time>
                    <span>
                      <strong>{appointment.customer.name}</strong>
                      <small>{appointmentLabel(appointment)} · {appointment.technician.name}</small>
                    </span>
                    <span className={`status status-${appointment.status.toLowerCase()}`}>
                      {statusLabels[appointment.status] || appointment.status}
                    </span>
                  </button>
                ))}
              </div>
            </section>
          ))}
          {pages > 1 ? (
            <div className="pagination">
              <button
                type="button"
                className="button secondary"
                disabled={page <= 1}
                onClick={() => setPage((value) => value - 1)}
              >Anterior</button>
              <span>Página {page} de {pages}</span>
              <button
                type="button"
                className="button secondary"
                disabled={page >= pages}
                onClick={() => setPage((value) => value + 1)}
              >Siguiente</button>
            </div>
          ) : null}
        </div>

        <aside className="detail-panel">
          {selected ? (
            <>
              <div className="detail-panel-head">
                <div>
                  <span className={`status status-${selected.status.toLowerCase()}`}>
                    {statusLabels[selected.status] || selected.status}
                  </span>
                  <h3>{selected.customer.name}</h3>
                  <p>{selected.reference}</p>
                </div>
                <button className="icon-button" type="button" onClick={() => setSelectedId(null)} aria-label="Cerrar detalles">×</button>
              </div>
              <dl className="admin-details">
                <div><dt>Inicio</dt><dd>{dateTime(selected.startAt, locale, timezone)}</dd></div>
                <div><dt>Fin</dt><dd>{dateTime(selected.endAt, locale, timezone)}</dd></div>
                <div><dt>Modalidad</dt><dd>{selected.layout === "PARALLEL" ? "Servicios simultáneos" : "Servicios consecutivos"}</dd></div>
                <div><dt>Total</dt><dd>{money(Math.max(0, selected.totals.priceCents - selected.totals.discountCents), locale, currency)}</dd></div>
                <div><dt>Teléfono</dt><dd><a href={`tel:${selected.customer.phoneE164 || selected.customer.phone}`}>{selected.customer.phone}</a></dd></div>
                <div><dt>Correo</dt><dd>{selected.customer.email || "No registrado"}</dd></div>
                <div><dt>Pago</dt><dd>{paymentLabels[selected.paymentStatus] || selected.paymentStatus}{selected.payment ? ` · ${money(selected.payment.amountCents, locale, currency)}` : ""}</dd></div>
                <div><dt>Puntos</dt><dd>{selected.loyaltyPointsRedeemed ? `${selected.loyaltyPointsRedeemed} usados` : "Sin canje"}</dd></div>
              </dl>

              <AdminClientCare appointment={selected} />

              <section className="visit-segments">
                <h4>Servicios de la visita</h4>
                {selected.items.map((item) => (
                  <article key={item.id} className="visit-segment">
                    <div><strong>{item.service.name}</strong><span>{item.technician.name}</span></div>
                    <div><time>{timeOnly(item.startAt, locale, timezone)}–{timeOnly(item.endAt, locale, timezone)}</time><span>{money(item.service.priceCents, locale, currency)}</span></div>
                  </article>
                ))}
              </section>

              {selected.referenceImageUrl ? (
                <a className="reference-preview" href={selected.referenceImageUrl} target="_blank" rel="noreferrer">
                  <img src={selected.referenceImageUrl} alt="Diseño de referencia de la clienta" />
                  <span>Ver diseño de referencia</span>
                </a>
              ) : null}
              {selected.notes ? <div className="notice"><strong>Notas</strong><p>{selected.notes}</p></div> : null}
              <AdminVisitPhotos appointment={selected} onChanged={() => void loadAppointments(true)} />
              {selected.cancellationReason ? <div className="notice"><strong>Motivo de cancelación</strong><p>{selected.cancellationReason}</p></div> : null}

              <div className="detail-actions">
                {selected.allowedNextStatuses.map((next) => (
                  <button
                    key={next}
                    className={next === "CANCELLED" ? "button danger-ghost" : "button secondary"}
                    type="button"
                    onClick={() => void changeStatus(next)}
                  >
                    {next === "CANCELLED" ? "Cancelar" : statusLabels[next] || next}
                  </button>
                ))}
                {selected.payment?.status === "PENDING" && selected.payment.provider === "manual" && role !== "TECHNICIAN" ? (
                  <details className="inline-details">
                    <summary>Confirmar depósito</summary>
                    <div className="action-row">
                      <button className="button secondary" type="button" onClick={() => void confirmPayment("TRANSFER")}>Transferencia</button>
                      <button className="button secondary" type="button" onClick={() => void confirmPayment("CARD")}>Tarjeta</button>
                      <button className="button secondary" type="button" onClick={() => void confirmPayment("CASH")}>Efectivo</button>
                    </div>
                  </details>
                ) : null}
                {selected.paymentStatus === "REFUND_PENDING" && ["OWNER", "MANAGER"].includes(role) ? (
                  <button className="button secondary" type="button" onClick={() => void confirmRefund()}>Confirmar reembolso</button>
                ) : null}
                {["PENDING", "CONFIRMED"].includes(selected.status) ? (
                  <button className="button ghost" type="button" onClick={() => setRescheduleOpen((value) => !value)}>Reprogramar</button>
                ) : null}
              </div>

              {rescheduleOpen ? (
                <RescheduleForm
                  key={selected.id}
                  appointment={selected}
                  services={services}
                  technicians={technicians}
                  today={today}
                  locale={locale}
                  timezone={timezone}
                  currency={currency}
                  onUpdated={(appointment) => {
                    setAppointments((current) =>
                      current.map((item) => (item.id === appointment.id ? appointment : item)),
                    );
                    setRescheduleOpen(false);
                    showNotice("Visita reprogramada.");
                  }}
                  onError={setError}
                />
              ) : null}

              {selected.history.length ? (
                <div className="history">
                  <h4>Historial</h4>
                  {selected.history.map((entry, index) => (
                    <div className="history-item" key={`${entry.createdAt}-${index}`}>
                      <span>{statusLabels[entry.toStatus] || entry.toStatus}</span>
                      <small>{dateTime(entry.createdAt, locale, timezone)} · {entry.actorLabel || "Sistema"}</small>
                      {entry.reason ? <p>{entry.reason}</p> : null}
                    </div>
                  ))}
                </div>
              ) : null}
            </>
          ) : (
            <div className="empty-state compact">
              <strong>Selecciona una visita</strong>
              <span>Verás servicios, especialistas, pagos, acciones e historial.</span>
            </div>
          )}
        </aside>
      </div>
    </div>
  );
}

function VisitPlanner({
  services,
  technicians,
  today,
  initialDate,
  initialLayout = "SEQUENTIAL",
  initialRequests,
  excludeAppointmentId,
  locale,
  timezone,
  currency,
  onPlan,
  onError,
}: {
  services: AdminService[];
  technicians: AdminTechnician[];
  today: string;
  initialDate?: string;
  initialLayout?: VisitLayout;
  initialRequests?: VisitRequest[];
  excludeAppointmentId?: string;
  locale: string;
  timezone: string;
  currency: string;
  onPlan: (plan: AvailabilityPlan | null, layout: VisitLayout) => void;
  onError: (message: string) => void;
}) {
  const activeServices = useMemo(() => services.filter((item) => item.active), [services]);
  const [layout, setLayout] = useState<VisitLayout>(initialLayout);
  const [date, setDate] = useState(initialDate || today);
  const [requests, setRequests] = useState<VisitRequest[]>(() =>
    initialRequests?.length
      ? initialRequests
      : [{ serviceId: activeServices[0]?.id || "", technicianId: "" }],
  );
  const [plans, setPlans] = useState<AvailabilityPlan[]>([]);
  const [selectedPlanId, setSelectedPlanId] = useState("");
  const [loading, setLoading] = useState(false);

  // Start the planner on the first active service once the catalogue arrives.
  useEffect(() => {
    if (requests[0]?.serviceId || !activeServices[0]) return;
    const firstServiceId = activeServices[0].id;
    queueMicrotask(() =>
      setRequests((current) =>
        current[0]?.serviceId ? current : [{ serviceId: firstServiceId, technicianId: "" }],
      ),
    );
  }, [activeServices, requests]);

  const requestKey = requests.map((item) => `${item.serviceId}:${item.technicianId}`).join("|");
  useEffect(() => {
    const controller = new AbortController();
    // Deferred so the effect itself never sets state synchronously.
    queueMicrotask(() => {
    if (controller.signal.aborted) return;
    if (!date || requests.some((item) => !item.serviceId)) {
      setPlans([]);
      setSelectedPlanId("");
      onPlan(null, layout);
      return;
    }
    setLoading(true);
    setSelectedPlanId("");
    onPlan(null, layout);
    void adminApi<{ plans: AvailabilityPlan[] }>("/api/admin/availability", {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        services: requests.map((item) => ({
          serviceId: item.serviceId,
          technicianId: item.technicianId || null,
        })),
        layout,
        date,
        ...(excludeAppointmentId ? { excludeAppointmentId } : {}),
      }),
    })
      .then((data) => setPlans(data.plans))
      .catch((reason: unknown) => {
        if (!controller.signal.aborted) {
          setPlans([]);
          onError(userMessage(reason, "No se pudo cargar disponibilidad."));
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setLoading(false);
      });
    });
    return () => controller.abort();
    // requestKey deliberately represents the complete request array without an unstable object dependency.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [date, excludeAppointmentId, layout, requestKey]);

  function updateRequest(index: number, patch: Partial<VisitRequest>) {
    setRequests((current) =>
      current.map((item, itemIndex) => (itemIndex === index ? { ...item, ...patch } : item)),
    );
  }

  function addService() {
    const used = new Set(requests.map((item) => item.serviceId));
    const next = activeServices.find((item) => !used.has(item.id));
    if (!next || requests.length >= 6) return;
    setRequests((current) => [...current, { serviceId: next.id, technicianId: "" }]);
  }

  function removeService(index: number) {
    if (requests.length <= 1) return;
    setRequests((current) => current.filter((_, itemIndex) => itemIndex !== index));
  }

  function moveService(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= requests.length) return;
    setRequests((current) => {
      const copy = [...current];
      [copy[index], copy[target]] = [copy[target], copy[index]];
      return copy;
    });
  }

  return (
    <div className="visit-planner form-stack">
      <div className="field-grid three-columns">
        <label>
          Modalidad
          <select value={layout} onChange={(event) => setLayout(event.target.value as VisitLayout)}>
            <option value="SEQUENTIAL">Consecutivos</option>
            <option value="PARALLEL" disabled={requests.length < 2}>Simultáneos</option>
          </select>
        </label>
        <label>
          Fecha
          <input type="date" min={today} value={date} onChange={(event) => setDate(event.target.value)} required />
        </label>
      </div>

      <div className="planner-services">
        {requests.map((request, index) => {
          const service = activeServices.find((item) => item.id === request.serviceId);
          const eligible = technicians.filter(
            (technician) =>
              technician.active &&
              (service?.technicianIds.includes(technician.id) ||
                technician.services.some((item) => item.serviceId === request.serviceId)),
          );
          const usedByOtherRows = new Set(
            requests.filter((_, row) => row !== index).map((item) => item.serviceId),
          );
          return (
            <div className="planner-service-row" key={`${index}-${request.serviceId}`}>
              <span className="planner-position">{index + 1}</span>
              <label>
                Servicio
                <select
                  value={request.serviceId}
                  onChange={(event) => updateRequest(index, { serviceId: event.target.value, technicianId: "" })}
                  required
                >
                  {activeServices.map((item) => (
                    <option key={item.id} value={item.id} disabled={usedByOtherRows.has(item.id)}>
                      {item.name} · {item.durationMinutes} min
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Especialista
                <select value={request.technicianId} onChange={(event) => updateRequest(index, { technicianId: event.target.value })}>
                  <option value="">Asignación automática</option>
                  {eligible.map((technician) => (
                    <option value={technician.id} key={technician.id}>{technician.name}</option>
                  ))}
                </select>
              </label>
              <div className="planner-row-actions" aria-label={`Orden del servicio ${index + 1}`}>
                <button type="button" className="icon-button" disabled={index === 0} onClick={() => moveService(index, -1)} aria-label="Subir servicio">↑</button>
                <button type="button" className="icon-button" disabled={index === requests.length - 1} onClick={() => moveService(index, 1)} aria-label="Bajar servicio">↓</button>
                <button type="button" className="icon-button danger" disabled={requests.length === 1} onClick={() => removeService(index)} aria-label="Quitar servicio">×</button>
              </div>
            </div>
          );
        })}
      </div>
      <button className="button ghost" type="button" disabled={requests.length >= 6 || requests.length >= activeServices.length} onClick={addService}>+ Agregar servicio</button>

      <div className="availability-plans" aria-live="polite">
        <div className="panel-title">
          <div><h4>Opciones disponibles</h4><p>{layout === "PARALLEL" ? "La duración es la del servicio más largo." : "Los servicios se realizan uno después de otro."}</p></div>
        </div>
        {loading ? <div className="loading-card">Buscando combinaciones de agenda…</div> : null}
        {!loading && !plans.length ? <div className="empty-state compact"><strong>No hay combinaciones disponibles</strong><span>Prueba otra fecha, modalidad o especialista.</span></div> : null}
        <div className="plan-option-grid">
          {plans.map((plan) => (
            <label className={`plan-option ${selectedPlanId === plan.id ? "selected" : ""}`} key={plan.id}>
              <input
                type="radio"
                name={`availability-plan-${excludeAppointmentId || "new"}`}
                value={plan.id}
                checked={selectedPlanId === plan.id}
                onChange={() => {
                  setSelectedPlanId(plan.id);
                  onPlan(plan, layout);
                }}
              />
              <span className="plan-option-time">{timeOnly(plan.startAt, locale, timezone)}–{timeOnly(plan.endAt, locale, timezone)}</span>
              <span>{plan.items.map((item) => `${item.serviceName}: ${item.technicianName}`).join(" · ")}</span>
              <small>{plan.visitDurationMinutes} min · {money(plan.totalPriceCents, locale, currency)}</small>
            </label>
          ))}
        </div>
      </div>
    </div>
  );
}

function ManualBooking({
  services,
  technicians,
  today,
  timezone,
  locale,
  currency,
  onCreated,
  onError,
}: {
  services: AdminService[];
  technicians: AdminTechnician[];
  today: string;
  timezone: string;
  locale: string;
  currency: string;
  onCreated: (appointment: AdminAppointment, managementToken: string) => void;
  onError: (message: string) => void;
}) {
  const [plan, setPlan] = useState<AvailabilityPlan | null>(null);
  const [layout, setLayout] = useState<VisitLayout>("SEQUENTIAL");
  const [saving, setSaving] = useState(false);

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!plan) return onError("Selecciona una combinación de horario.");
    setSaving(true);
    const form = new FormData(event.currentTarget);
    try {
      const data = await adminApi<{
        appointment: AdminAppointment;
        customerManageToken: string;
      }>("/api/admin/appointments", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          layout,
          items: plan.items.map((item) => ({
            position: item.position,
            serviceId: item.serviceId,
            technicianId: item.technicianId,
            startAt: item.startAt,
          })),
          name: form.get("name"),
          phone: form.get("phone"),
          email: form.get("email"),
          notes: form.get("notes"),
        }),
      });
      onCreated(data.appointment, data.customerManageToken);
    } catch (reason) {
      onError(userMessage(reason, "No se pudo crear la visita."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="panel admin-create-form form-stack" onSubmit={submit}>
      <div className="panel-title"><div><h3>Nueva visita manual</h3><p>Combina hasta seis servicios con validación completa de agenda.</p></div></div>
      <VisitPlanner
        services={services}
        technicians={technicians}
        today={today}
        locale={locale}
        timezone={timezone}
        currency={currency}
        onPlan={(selected, selectedLayout) => {
          setPlan(selected);
          setLayout(selectedLayout);
        }}
        onError={onError}
      />
      <div className="field-grid three-columns">
        <label>Cliente<input name="name" required minLength={2} autoComplete="name" /></label>
        <label>Teléfono<input name="phone" required inputMode="tel" maxLength={30} autoComplete="tel" /></label>
        <label>Correo<input name="email" type="email" autoComplete="email" /></label>
        <label className="span-two">Notas<textarea name="notes" rows={2} maxLength={500} /></label>
      </div>
      <button className="button" disabled={saving || !plan}>{saving ? "Guardando…" : "Crear visita"}</button>
    </form>
  );
}

function RescheduleForm({
  appointment,
  services,
  technicians,
  today,
  locale,
  timezone,
  currency,
  onUpdated,
  onError,
}: {
  appointment: AdminAppointment;
  services: AdminService[];
  technicians: AdminTechnician[];
  today: string;
  locale: string;
  timezone: string;
  currency: string;
  onUpdated: (appointment: AdminAppointment) => void;
  onError: (message: string) => void;
}) {
  const [plan, setPlan] = useState<AvailabilityPlan | null>(null);
  const [layout, setLayout] = useState<VisitLayout>(appointment.layout);
  const [saving, setSaving] = useState(false);
  const initialRequests = useMemo(
    () => appointment.items.map((item) => ({ serviceId: item.service.id, technicianId: item.technician.id })),
    [appointment.items],
  );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!plan) return onError("Selecciona el nuevo plan de horario.");
    setSaving(true);
    const form = new FormData(event.currentTarget);
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>(
        "/api/admin/appointments/reschedule",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: appointment.id,
            layout,
            items: plan.items.map((item) => ({
              position: item.position,
              serviceId: item.serviceId,
              technicianId: item.technicianId,
              startAt: item.startAt,
            })),
            reason: form.get("reason") || "Reprogramación solicitada por el salón.",
          }),
        },
      );
      onUpdated(data.appointment);
    } catch (reason) {
      onError(userMessage(reason, "No se pudo reprogramar."));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="subpanel form-stack" onSubmit={submit}>
      <h4>Reprogramar visita completa</h4>
      <p>Los segmentos anteriores se reemplazan de forma atómica; no queda ningún servicio sin reservar.</p>
      <VisitPlanner
        services={services}
        technicians={technicians}
        today={today}
        initialDate={localDateInput(appointment.startAt, timezone)}
        initialLayout={appointment.layout}
        initialRequests={initialRequests}
        excludeAppointmentId={appointment.id}
        locale={locale}
        timezone={timezone}
        currency={currency}
        onPlan={(selected, selectedLayout) => {
          setPlan(selected);
          setLayout(selectedLayout);
        }}
        onError={onError}
      />
      <label>Motivo<textarea name="reason" rows={2} maxLength={300} defaultValue="Reprogramación solicitada por el salón." /></label>
      <button className="button" disabled={saving || !plan}>{saving ? "Reprogramando…" : "Guardar nuevo plan"}</button>
    </form>
  );
}
