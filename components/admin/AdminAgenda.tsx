"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi, money, paymentLabels, statusLabels } from "./api";
import ClientDiscounts from "./ClientDiscounts";
import VisitDiscount from "./VisitDiscount";
import AdminClientCare from "./AdminClientCare";
import VisitPhotos from "./VisitPhotos";
import { AppointmentMessages } from "./AdminMessages";
import { AgendaDay, AgendaLegend, AgendaWeek, addDays, localDay, technicianColors, weekStart, type ColorBy, type DragMove, type MoveCheck } from "./AgendaCalendar";
import NewVisit from "./NewVisit";
import type {
  AdminAppointment,
  AdminService,
  AdminSettings,
  AdminTechnician,
  AvailabilityPlan,
  Role,
} from "./types";
import { userMessage } from "@/lib/user-message";
import { bundleTotals } from "@/lib/bundle-lines";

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
    hour: "numeric",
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

type View = "day" | "week" | "list";

/** 1.17: a cancellation inside the salon's cancellation window counts as late. */
function insideCutoff(startAt: string, hours: number) {
  return new Date(startAt).getTime() - Date.now() < hours * 3_600_000;
}

export default function AdminAgenda({
  today,
  timezone,
  locale,
  currency,
  role,
  focus = null,
  onFocused,
  onMessagesChanged,
}: {
  today: string;
  timezone: string;
  locale: string;
  currency: string;
  role: Role;
  /** A visit to open (from Mensajes): the agenda moves to its day and opens it. */
  focus?: { id: string; startAt: string } | null;
  onFocused?: () => void;
  onMessagesChanged?: () => void;
}) {
  const [view, setView] = useState<View>("day");
  const [day, setDay] = useState(today);
  const [calendarItems, setCalendarItems] = useState<AdminAppointment[]>([]);
  const [calendarLoading, setCalendarLoading] = useState(true);
  const [showCancelled, setShowCancelled] = useState(false);
  // 1.13: color by specialist (each her own) or by service (manos / pies); cleanup tails on or off.
  // Remembered on this device only.
  const [colorBy, setColorBy] = useState<ColorBy>("tech");
  const [showCleanup, setShowCleanup] = useState(true);
  useEffect(() => {
    try {
      const saved = window.localStorage.getItem("agenda-view");
      if (!saved) return;
      const value = JSON.parse(saved) as { colorBy?: ColorBy; showCleanup?: boolean };
      queueMicrotask(() => {
        if (value.colorBy === "service" || value.colorBy === "tech") setColorBy(value.colorBy);
        if (typeof value.showCleanup === "boolean") setShowCleanup(value.showCleanup);
      });
    } catch { /* private mode or blocked storage: keep the defaults */ }
  }, []);
  const rememberView = (next: { colorBy: ColorBy; showCleanup: boolean }) => {
    setColorBy(next.colorBy);
    setShowCleanup(next.showCleanup);
    try { window.localStorage.setItem("agenda-view", JSON.stringify(next)); } catch { /* keep it for this visit */ }
  };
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
  const [newVisit, setNewVisit] = useState<{ date: string; minutes: number | null; technicianId: string | null } | null>(null);
  const [rescheduleOpen, setRescheduleOpen] = useState(false);
  const pendingFocus = useRef<string | null>(null);

  const selected = calendarItems.find((item) => item.id === selectedId) || appointments.find((item) => item.id === selectedId) || null;
  const canCreate = role !== "TECHNICIAN";
  const rangeStart = view === "week" ? weekStart(day) : day;
  const rangeEnd = view === "week" ? addDays(weekStart(day), 6) : day;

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

  /** Every visit of the day or week on screen (all pages). */
  const loadCalendar = useCallback(
    async (quiet = false) => {
      if (view === "list") return;
      if (!quiet) setCalendarLoading(true);
      try {
        const all: AdminAppointment[] = [];
        for (let current = 1, last = 1; current <= last && current <= 10; current += 1) {
          const query = new URLSearchParams({ from: rangeStart, to: rangeEnd, page: String(current), pageSize: "100" });
          const data = await adminApi<AppointmentsResponse>(`/api/admin/appointments?${query.toString()}`);
          all.push(...data.appointments);
          last = data.pagination.pages;
        }
        setCalendarItems(all);
        if (pendingFocus.current && all.some((item) => item.id === pendingFocus.current)) {
          setSelectedId(pendingFocus.current);
          pendingFocus.current = null;
        }
        setError("");
      } catch (reason) {
        setError(userMessage(reason, "No se pudo cargar la agenda."));
      } finally {
        if (!quiet) setCalendarLoading(false);
      }
    },
    [view, rangeStart, rangeEnd],
  );

  const loadAppointments = useCallback(
    async (quiet = false) => {
      if (view !== "list") return;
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
      } catch (reason) {
        setError(userMessage(reason, "No se pudo cargar la agenda."));
      } finally {
        if (!quiet) setLoading(false);
      }
    },
    // Filters are applied with "Aplicar" or by changing the page, not on every keystroke.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [view, from, to, page],
  );

  const loadCatalogSafely = useCallback(
    () =>
      loadCatalog().catch((reason: unknown) =>
        setError(userMessage(reason, "No se pudo cargar el catálogo.")),
      ),
    [loadCatalog],
  );
  useLoad(loadCatalogSafely);
  useLoad(loadCalendar);
  useLoad(loadAppointments);

  // Opened from Mensajes: go to the visit's day and open it once loaded.
  useEffect(() => {
    if (!focus) return;
    const timer = window.setTimeout(() => {
      pendingFocus.current = focus.id;
      setView((current) => (current === "list" ? "day" : current));
      setDay(localDay(focus.startAt, timezone));
      setSelectedId(focus.id);
      onFocused?.();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [focus, timezone, onFocused]);

  // Changes made elsewhere (a client books or cancels online, a colleague confirms a deposit)
  // show up on their own: quietly reload when the tab comes back and once a minute while open.
  const latestLoad = useRef(() => Promise.all([loadCalendar(true), loadAppointments(true)]));
  useEffect(() => { latestLoad.current = () => Promise.all([loadCalendar(true), loadAppointments(true)]); }, [loadCalendar, loadAppointments]);
  useEffect(() => {
    let last = Date.now();
    const refresh = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < 5_000) return;
      last = Date.now();
      void latestLoad.current();
    };
    const timer = window.setInterval(() => { last = 0; refresh(); }, 60_000);
    window.addEventListener("focus", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, []);

  useEffect(() => {
    if (!selectedId && !newVisit) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      if (newVisit) setNewVisit(null); else setSelectedId(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [selectedId, newVisit]);

  const [removing, setRemoving] = useState<string | null>(null);
  const [filtersOpen, setFiltersOpen] = useState(true);
  // NAIL-301: chairs and tables as columns, once the studio has set them in Configuración.
  const [studio, setStudio] = useState<{ chairs: number | null; tables: number | null } | null>(null);
  const [byStation, setByStation] = useState(false);
  useEffect(() => {
    adminApi<{ settings: AdminSettings }>("/api/admin/settings")
      .then(({ settings }) => {
        if (settings.pedicureChairs != null || settings.manicureTables != null) setStudio({ chairs: settings.pedicureChairs ?? null, tables: settings.manicureTables ?? null });
      })
      .catch(() => undefined); // without it the agenda simply has no station view
  }, []);
  useEffect(() => {
    const phone = window.matchMedia("(max-width: 699px)");
    const follow = () => setFiltersOpen(!phone.matches);
    follow();
    phone.addEventListener("change", follow);
    return () => phone.removeEventListener("change", follow);
  }, []);
  const [dropped, setDropped] = useState<DragMove | null>(null);
  async function checkMove(move: DragMove): Promise<MoveCheck> {
    const data = await adminApi<{ preview: MovePreview }>("/api/admin/appointments/reschedule", json("PATCH", { id: move.appointment.id, items: movedItems(move, true), dryRun: true }));
    return previewCheck(data.preview, locale, timezone);
  }
  // 1.15: "Quitar extra" in the visit panel: the service gets shorter and the price follows.
  const [removingExtra, setRemovingExtra] = useState<string | null>(null);
  async function removeExtra(itemId: string, extraId: string) {
    if (!selected) return;
    setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>("/api/admin/appointments/reschedule", json("PATCH", { id: selected.id, items: withoutExtras(selected, itemId, [extraId]) }));
      setRemovingExtra(null);
      replace(data.appointment);
      showNotice("Extra quitado. El precio y el tiempo de la visita ya cambiaron.");
      onMessagesChanged?.();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo quitar el extra."));
    }
  }

  async function removeItem(itemId: string) {
    if (!selected) return;
    setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>("/api/admin/appointments/items", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ appointmentId: selected.id, itemId }),
      });
      setRemoving(null);
      replace(data.appointment);
      showNotice("Servicio quitado. La especialista quedó libre.");
      onMessagesChanged?.();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo quitar el servicio."));
    }
  }

  function replace(appointment: AdminAppointment) {
    setCalendarItems((current) => current.map((item) => (item.id === appointment.id ? appointment : item)));
    setAppointments((current) => current.map((item) => (item.id === appointment.id ? appointment : item)));
  }

  // Cancel, no-show and refund ask inside the panel (no browser pop-ups), for this visit only.
  // 1.17: with a no-show (or a late cancellation) the box to take away her anticipo comes ticked,
  // with the note written; staff only confirm, or untick it.
  type Asking = { id: string; kind: "CANCELLED" | "NO_SHOW" | "REFUND"; reason: string; removeAnticipo?: boolean; anticipoNote?: string };
  const [asking, setAsking] = useState<Asking | null>(null);
  const [cutoffHours, setCutoffHours] = useState(48);
  const loadCutoff = useCallback(async () => {
    const data = await adminApi<{ settings: { cancellationCutoffHours: number } }>("/api/admin/settings").catch(() => null);
    if (data) setCutoffHours(data.settings.cancellationCutoffHours);
  }, []);
  useLoad(loadCutoff);
  const canTouchAnticipo = role !== "TECHNICIAN";
  function askFor(kind: "CANCELLED" | "NO_SHOW") {
    if (!selected) return;
    const late = insideCutoff(selected.startAt, cutoffHours);
    const day = new Intl.DateTimeFormat(locale, { timeZone: timezone, day: "numeric", month: "short" }).format(new Date(selected.startAt)).replace(".", "");
    const offer = canTouchAnticipo && Boolean(selected.customer.anticipoPaid);
    setAsking({
      id: selected.id,
      kind,
      reason: "",
      removeAnticipo: offer && (kind === "NO_SHOW" || late),
      anticipoNote: offer ? (kind === "NO_SHOW" ? `No asistió a su cita del ${day}.` : late ? `Canceló tarde su cita del ${day}.` : `Canceló su cita del ${day}.`) : "",
    });
  }
  async function changeStatus(nextStatus: string, given?: string) {
    if (!selected) return;
    let reason = "";
    if ((nextStatus === "CANCELLED" || nextStatus === "NO_SHOW") && given === undefined) {
      askFor(nextStatus);
      return;
    }
    const removing = asking && asking.id === selected.id && asking.removeAnticipo ? { removeAnticipo: true, anticipoNote: asking.anticipoNote?.trim() ?? "" } : {};
    if ("removeAnticipo" in removing && !removing.anticipoNote) {
      setError("Escribe por qué se quita el anticipo.");
      return;
    }
    if (given !== undefined) {
      reason = given.trim();
      if (nextStatus === "CANCELLED" && !reason) {
        setError("Indica el motivo de cancelación.");
        return;
      }
    }
    setAsking(null);
    setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>(
        "/api/admin/appointments/status",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: selected.id, status: nextStatus, reason, ...removing }),
        },
      );
      replace(data.appointment);
      showNotice("removeAnticipo" in removing ? "Estado actualizado. Se quitó su anticipo." : "Estado actualizado.");
      onMessagesChanged?.();
    } catch (reasonValue) {
      setError(userMessage(reasonValue, "No se pudo actualizar la cita."));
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
      replace(data.appointment);
      showNotice("Depósito confirmado y cita confirmada.");
      onMessagesChanged?.();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo confirmar el pago."));
    }
  }

  async function confirmRefund(sure = false) {
    if (!selected) return;
    if (!sure) {
      setAsking({ id: selected.id, kind: "REFUND", reason: "" });
      return;
    }
    setAsking(null);
    setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>(
        "/api/admin/appointments/payment",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "REFUND", id: selected.id }),
        },
      );
      replace(data.appointment);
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

  const dayTitle = (value: string, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", ...options }).format(new Date(`${value}T12:00:00Z`));
  const title = view === "week"
    ? `${dayTitle(rangeStart, { day: "numeric", month: "short" })} – ${dayTitle(rangeEnd, { day: "numeric", month: "short", year: "numeric" })}`
    : dayTitle(day, { weekday: "long", day: "numeric", month: "long" });
  const visible = calendarItems.filter((item) => item.status !== "CANCELLED" && (!technicianFilter || item.items.some((part) => part.technician.id === technicianFilter)));
  const awaiting = visible.filter((item) => item.status === "PENDING" && item.paymentStatus === "PENDING").length;
  const step = view === "week" ? 7 : 1;

  return (
    <div className="admin-section agenda-section">
      <div className="section-toolbar">
        <div>
          <h2>Agenda</h2>
          <p>{view === "list" ? `${total} visita${total === 1 ? "" : "s"} en el rango seleccionado.` : `${visible.length} cita${visible.length === 1 ? "" : "s"}${awaiting ? ` · ${awaiting} con anticipo pendiente` : ""}`}</p>
        </div>
        {canCreate ? (
          <button className="button" type="button" onClick={() => setNewVisit({ date: view === "list" ? today : day, minutes: null, technicianId: technicianFilter || null })}>
            + Nueva cita
          </button>
        ) : null}
      </div>

      <div className="agenda-bar">
        {view !== "list" ? (
          <div className="agenda-nav">
            <button type="button" className="icon-button" onClick={() => setDay((value) => addDays(value, -step))} aria-label={view === "week" ? "Semana anterior" : "Día anterior"}>‹</button>
            <button type="button" className="button secondary small" onClick={() => setDay(today)} disabled={view === "day" ? day === today : weekStart(day) === weekStart(today)}>Hoy</button>
            <button type="button" className="icon-button" onClick={() => setDay((value) => addDays(value, step))} aria-label={view === "week" ? "Semana siguiente" : "Día siguiente"}>›</button>
            <label className="agenda-date">
              <span className="sr-only">Ir a una fecha</span>
              <input type="date" value={day} onChange={(event) => event.target.value && setDay(event.target.value)} />
            </label>
            <strong className="agenda-title">{title}</strong>
          </div>
        ) : <span />}
        <div className="segmented" role="tablist" aria-label="Vista de la agenda">
          {([["day", "Día"], ["week", "Semana"], ["list", "Lista"]] as const).map(([value, label]) => (
            <button type="button" role="tab" key={value} aria-selected={view === value} onClick={() => { setView(value); if (value === "list") { setFrom(day); setTo(day); setPage(1); } }}>{label}</button>
          ))}
        </div>
      </div>

      {view !== "list" ? (
        <details className="agenda-view" open={filtersOpen} onToggle={(event) => setFiltersOpen(event.currentTarget.open)}>
        {/* On a phone the options fold away so the appointments come first; on a computer they stay open. */}
        <summary className="agenda-view-toggle">
          Vista y colores
          {technicianFilter ? <span> · {technicians.find((item) => item.id === technicianFilter)?.name}</span> : null}
          {showCancelled ? <span> · con canceladas</span> : null}
        </summary>
        <div className="agenda-filters">
          {role !== "TECHNICIAN" && technicians.length > 1 ? (
            <label>
              Especialista
              <select value={technicianFilter} onChange={(event) => setTechnicianFilter(event.target.value)}>
                <option value="">Todas</option>
                {technicians.filter((item) => item.active).map((technician) => (
                  <option key={technician.id} value={technician.id}>{technician.name}</option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="checkbox-line"><input type="checkbox" checked={showCancelled} onChange={(event) => setShowCancelled(event.target.checked)} /><span>Ver canceladas</span></label>
          <label className="checkbox-line"><input type="checkbox" checked={showCleanup} onChange={(event) => rememberView({ colorBy, showCleanup: event.target.checked })} /><span>Ver limpieza</span></label>
          {studio && view === "day" ? (
            <div className="segmented color-by" role="group" aria-label="Columnas de la agenda">
              <button type="button" aria-pressed={!byStation} onClick={() => setByStation(false)}>Especialistas</button>
              <button type="button" aria-pressed={byStation} onClick={() => setByStation(true)}>Sillones y mesas</button>
            </div>
          ) : null}
          <div className="segmented color-by" role="group" aria-label="Colorear citas por">
            <button type="button" aria-pressed={colorBy === "tech"} onClick={() => rememberView({ colorBy: "tech", showCleanup })}>Por especialista</button>
            <button type="button" aria-pressed={colorBy === "service"} onClick={() => rememberView({ colorBy: "service", showCleanup })}>Por servicio</button>
          </div>
          <AgendaLegend technicians={technicians} colorBy={colorBy} showCleanup={showCleanup} />
        </div>
        </details>
      ) : (
        <div className="filter-bar">
          <label>
            Desde
            <input type="date" value={from} onChange={(event) => { setFrom(event.target.value); setPage(1); }} />
          </label>
          <label>
            Hasta
            <input type="date" min={from} value={to} onChange={(event) => { setTo(event.target.value); setPage(1); }} />
          </label>
          <label>
            Estado
            <select value={status} onChange={(event) => { setStatus(event.target.value); setPage(1); }}>
              <option value="">Todos</option>
              {Object.entries(statusLabels).map(([value, label]) => (
                <option key={value} value={value}>{label}</option>
              ))}
            </select>
          </label>
          <label>
            Especialista
            <select value={technicianFilter} onChange={(event) => { setTechnicianFilter(event.target.value); setPage(1); }}>
              <option value="">Todas</option>
              {technicians.map((technician) => (
                <option key={technician.id} value={technician.id}>{technician.name}</option>
              ))}
            </select>
          </label>
          <label className="filter-search">
            Buscar
            <input value={search} onChange={(event) => { setSearch(event.target.value); setPage(1); }} placeholder="Cliente, teléfono o referencia" />
          </label>
          <button className="button secondary" type="button" onClick={() => void loadAppointments()}>
            Aplicar
          </button>
        </div>
      )}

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
          <button type="button" aria-label="Cerrar" onClick={() => { setNotice(""); setManageLink(""); }}>×</button>
        </div>
      ) : null}

      {view === "day" ? (
        <div className="cal-scroll">
          {calendarLoading && !calendarItems.length ? <div className="loading-card">Cargando agenda…</div> : null}
          <AgendaDay date={day} timezone={timezone} technicians={technicians} appointments={calendarItems} technicianFilter={technicianFilter}
            showCancelled={showCancelled} selectedId={selectedId} canCreate={canCreate} colorBy={colorBy} showCleanup={showCleanup}
            onCheckMove={canCreate ? checkMove : undefined} onDropMove={canCreate ? (move) => setDropped(move) : undefined}
            stations={byStation && studio ? studio : null}
            onSelect={(appointment) => { setSelectedId(appointment.id); setRescheduleOpen(false); }}
            onEmpty={(slot) => setNewVisit(slot)} />
        </div>
      ) : null}
      {view === "week" ? (
        <div className="cal-scroll">
          <AgendaWeek start={rangeStart} timezone={timezone} locale={locale} technicians={technicians} appointments={calendarItems} technicianFilter={technicianFilter}
            showCancelled={showCancelled} selectedId={selectedId} canCreate={canCreate} colorBy={colorBy}
            onSelect={(appointment) => { setSelectedId(appointment.id); setRescheduleOpen(false); }}
            onEmpty={(slot) => setNewVisit(slot)}
            onOpenDay={(value) => { setDay(value); setView("day"); }} />
        </div>
      ) : null}

      {view === "list" ? (
        <div className="agenda-list">
          {loading ? <div className="loading-card">Cargando agenda…</div> : null}
          {!loading && !appointments.length ? (
            <div className="empty-state">
              <h3>No hay visitas</h3>
              <p>Ajusta los filtros o agenda una cita nueva.</p>
            </div>
          ) : null}
          {grouped.map(([date, items]) => (
            <section key={date} className="agenda-day">
              <h3>{new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "full" }).format(new Date(`${date}T12:00:00Z`))}</h3>
              <div className="agenda-items">
                {items.map((appointment) => (
                  <button
                    type="button"
                    className={`agenda-item ${selectedId === appointment.id ? "selected" : ""}`}
                    key={appointment.id}
                    onClick={() => { setSelectedId(appointment.id); setRescheduleOpen(false); }}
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
              <button type="button" className="button secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Anterior</button>
              <span>Página {page} de {pages}</span>
              <button type="button" className="button secondary" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Siguiente</button>
            </div>
          ) : null}
        </div>
      ) : null}

      {selected ? (
        <div className="drawer" role="dialog" aria-modal="true" aria-label={`Cita de ${selected.customer.name}`} onClick={(event) => { if (event.target === event.currentTarget) setSelectedId(null); }}>
          <aside className="detail-panel drawer-panel">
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
            {!["CANCELLED", "NO_SHOW"].includes(selected.status) ? (
              <ol className="status-steps" aria-label="Avance de la cita">
                {([["Reservada", ["PENDING", "CONFIRMED"]], ["Llegó", ["CHECKED_IN"]], ["En servicio", ["IN_SERVICE"]], ["Terminada", ["COMPLETED"]]] as [string, string[]][]).map(([label], index, steps) => {
                  const at = steps.findIndex(([, list]) => list.includes(selected.status));
                  return <li key={label} className={index < at ? "done" : index === at ? "now" : ""} aria-current={index === at ? "step" : undefined}>{label}</li>;
                })}
              </ol>
            ) : null}
            <dl className="admin-details">
              <div><dt>Inicio</dt><dd>{dateTime(selected.startAt, locale, timezone)}</dd></div>
              <div><dt>Fin</dt><dd>{dateTime(selected.endAt, locale, timezone)}</dd></div>
              <div><dt>Total</dt><dd>{money(selected.service.priceCents, locale, currency)}</dd></div>
              <div><dt>Teléfono</dt><dd><a href={`tel:${selected.customer.phoneE164 || selected.customer.phone}`}>{selected.customer.phone}</a></dd></div>
              <div><dt>Correo</dt><dd>{selected.customer.email || "No registrado"}</dd></div>
              <div><dt>Pago</dt><dd>{selected.coveredByAnticipo ? "Con su anticipo" : `${paymentLabels[selected.paymentStatus] || selected.paymentStatus}${selected.payment ? ` · ${money(selected.payment.amountCents, locale, currency)}` : ""}`}</dd></div>
            </dl>

            <AdminClientCare appointment={selected} locale={locale} currency={currency} />

            <section className="visit-segments">
              <h4>Servicios de la visita</h4>
              {[...selected.items].sort((left, right) => left.startAt.localeCompare(right.startAt)).map((item) => (
                <article key={item.id} className="visit-segment" style={{ ["--tech-line" as string]: technicianColors(technicians).get(item.technician.id)?.line }}>
                  <div><strong>{item.service.name}</strong><span><i className="tech-dot" aria-hidden="true" />{item.technician.name}</span></div>
                  <div><time>{timeOnly(item.startAt, locale, timezone)}–{timeOnly(item.endAt, locale, timezone)}</time><span>{item.service.bundleName ? `Paquete ${item.service.bundleName}` : money(item.service.priceCents, locale, currency)}</span></div>
                  {(item.service.extras ?? []).length ? (
                    <ul className="segment-extras" aria-label={`Extras de ${item.service.name}`}>
                      {(item.service.extras ?? []).map((extra) => (
                        <li key={extra.id}>
                          <span>+ {extra.name}{extra.minutes ? ` · ${extra.minutes} min` : ""}{extra.wholeVisit ? " · toda la visita" : ""}</span>
                          <strong>{extra.priceCents ? money(extra.priceCents, locale, currency) : "Sin costo"}</strong>
                          {["PENDING", "CONFIRMED", "CHECKED_IN"].includes(selected.status) ? (
                            removingExtra === `${item.id}:${extra.id}` ? (
                              <span className="segment-remove" role="group" aria-label={`Quitar ${extra.name}`}>
                                <button type="button" className="button small danger-ghost" onClick={() => void removeExtra(item.id, extra.id)}>Sí, quitar</button>
                                <button type="button" className="text-button" onClick={() => setRemovingExtra(null)}>No</button>
                              </span>
                            ) : <button type="button" className="text-button" onClick={() => setRemovingExtra(`${item.id}:${extra.id}`)}>Quitar extra</button>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {selected.items.length > 1 && ["PENDING", "CONFIRMED", "CHECKED_IN", "IN_SERVICE"].includes(selected.status) ? (
                    removing === item.id ? (
                      <div className="segment-remove" role="group" aria-label={`Quitar ${item.service.name}`}>
                        <span>¿Quitar {item.service.name}? {item.technician.name} queda libre.</span>
                        <button type="button" className="button small danger-ghost" onClick={() => void removeItem(item.id)}>Sí, quitar</button>
                        <button type="button" className="text-button" onClick={() => setRemoving(null)}>No</button>
                      </div>
                    ) : (
                      <button type="button" className="text-button segment-remove-open" onClick={() => setRemoving(item.id)}>Quitar este servicio</button>
                    )
                  ) : null}
                </article>
              ))}
              {bundleTotals(selected.items).map((bundle) => (
                <p className="visit-bundle" key={bundle.name}><span>Paquete {bundle.name}</span><strong>{money(bundle.priceCents, locale, currency)}</strong></p>
              ))}
              <VisitDiscount key={`discount-${selected.id}`} appointment={selected} locale={locale} currency={currency} canEdit={role !== "TECHNICIAN"}
                onChanged={(appointment, notice) => { replace(appointment); showNotice(notice); }} />
            </section>
            {role !== "TECHNICIAN" ? <ClientDiscounts key={`gift-${selected.customer.id}-${selected.updatedAt}`} customerId={selected.customer.id} clientName={selected.customer.name} phone={selected.customer.phoneE164} locale={locale} currency={currency} timezone={timezone} canEdit /> : null}
            {["PENDING", "CONFIRMED", "CHECKED_IN"].includes(selected.status) ? (
              <LateArrival key={`late-${selected.id}`} appointment={selected} locale={locale} timezone={timezone} currency={currency} known={[...calendarItems, ...appointments]}
                onMoved={(appointment) => { replace(appointment); showNotice("Cita movida."); onMessagesChanged?.(); }}
                onOther={(appointment) => { replace(appointment); showNotice("La siguiente cita pasó a otra especialista."); }} />
            ) : null}

            {["CONFIRMED", "CHECKED_IN", "IN_SERVICE", "COMPLETED"].includes(selected.status) ? <VisitPhotos key={`photos-${selected.id}`} appointmentId={selected.id} clientName={selected.customer.name} /> : null}

            {selected.notes ? <div className="notice"><strong>Notas</strong><p>{selected.notes}</p></div> : null}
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
              {selected.payment?.status === "PENDING" && role !== "TECHNICIAN" ? (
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
              {asking && asking.id === selected.id ? (
                <div className="ask-box" role="group" aria-label={asking.kind === "REFUND" ? "Confirmar reembolso" : asking.kind === "CANCELLED" ? "Cancelar la cita" : "Marcar no asistió"}>
                  {asking.kind === "REFUND" ? (
                    <p>Confírmalo solo después de devolver el dinero a la clienta.</p>
                  ) : (
                    <>
                      <label>{asking.kind === "CANCELLED" ? "Motivo de cancelación" : "Nota sobre la inasistencia (opcional)"}
                        <input value={asking.reason} autoFocus maxLength={300} onChange={(event) => setAsking({ ...asking, reason: event.target.value })}
                          onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void changeStatus(asking.kind, asking.reason); } }}
                          placeholder={asking.kind === "CANCELLED" ? "Por ejemplo, cambio de planes" : ""} />
                      </label>
                      {canTouchAnticipo && selected.customer.anticipoPaid ? (
                        <div className="anticipo-remove">
                          <label className="checkbox-line"><input type="checkbox" checked={Boolean(asking.removeAnticipo)} onChange={(event) => setAsking({ ...asking, removeAnticipo: event.target.checked })} /><span>Quitar su anticipo</span></label>
                          {asking.removeAnticipo ? (
                            <label>Por qué se quita
                              <input value={asking.anticipoNote ?? ""} maxLength={300} onChange={(event) => setAsking({ ...asking, anticipoNote: event.target.value })} />
                            </label>
                          ) : <small className="muted">Su anticipo se queda para su próxima cita.</small>}
                        </div>
                      ) : null}
                    </>
                  )}
                  <div className="action-row">
                    {asking.kind === "REFUND"
                      ? <button type="button" className="button small" onClick={() => void confirmRefund(true)}>Ya lo devolví</button>
                      : <button type="button" className={`button small ${asking.kind === "CANCELLED" ? "danger-ghost" : ""}`} disabled={asking.kind === "CANCELLED" && !asking.reason.trim()} onClick={() => void changeStatus(asking.kind, asking.reason)}>{asking.kind === "CANCELLED" ? "Cancelar la cita" : "Marcar no asistió"}</button>}
                    <button type="button" className="text-button" onClick={() => setAsking(null)}>Volver</button>
                  </div>
                </div>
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
                  replace(appointment);
                  setRescheduleOpen(false);
                  showNotice("Visita reprogramada.");
                  onMessagesChanged?.();
                  void loadCalendar(true);
                }}
                onError={setError}
              />
            ) : null}

            {role !== "TECHNICIAN" ? <AppointmentMessages key={`${selected.id}-${selected.updatedAt}`} appointmentId={selected.id} phone={selected.customer.phoneE164 || selected.customer.phone} locale={locale} timezone={timezone} /> : null}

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
          </aside>
        </div>
      ) : null}

      {dropped ? (
        <MoveDialog key={`${dropped.itemId}-${dropped.technicianId}-${dropped.minutes}`} move={dropped} technicians={technicians} locale={locale} timezone={timezone}
          onClose={() => setDropped(null)}
          onMoved={(appointment) => { setDropped(null); replace(appointment); showNotice("Cita movida."); onMessagesChanged?.(); }} />
      ) : null}
      {newVisit ? (
        <NewVisit
          key={`${newVisit.date}-${newVisit.minutes}-${newVisit.technicianId}`}
          services={services}
          technicians={technicians}
          today={today}
          timezone={timezone}
          locale={locale}
          currency={currency}
          role={role}
          initial={newVisit}
          onClose={() => setNewVisit(null)}
          onCreated={(appointment) => {
            if (view !== "list") setDay(localDay(appointment.startAt, timezone));
            void loadCalendar(true);
            void loadAppointments(true);
            onMessagesChanged?.();
          }}
        />
      ) : null}
    </div>
  );
}

function VisitPlanner({
  services,
  technicians,
  today,
  initialDate,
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
  initialRequests?: VisitRequest[];
  excludeAppointmentId?: string;
  locale: string;
  timezone: string;
  currency: string;
  onPlan: (plan: AvailabilityPlan | null) => void;
  onError: (message: string) => void;
}) {
  const activeServices = useMemo(() => services.filter((item) => item.active), [services]);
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
      onPlan(null);
      return;
    }
    setLoading(true);
    setSelectedPlanId("");
    onPlan(null);
    void adminApi<{ plans: AvailabilityPlan[] }>("/api/admin/availability", {
      method: "POST",
      signal: controller.signal,
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        services: requests.map((item) => ({
          serviceId: item.serviceId,
          technicianId: item.technicianId || null,
        })),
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
  }, [date, excludeAppointmentId, requestKey]);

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
          <div><h4>Horarios disponibles</h4><p>Los servicios se realizan uno después de otro.</p></div>
        </div>
        {loading ? <div className="loading-card">Buscando combinaciones de agenda…</div> : null}
        {!loading && !plans.length ? <div className="empty-state compact"><strong>No hay combinaciones disponibles</strong><span>Prueba otra fecha o especialista.</span></div> : null}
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
                  onPlan(plan);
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
  const [saving, setSaving] = useState(false);
  const initialRequests = useMemo(
    () => appointment.items.map((item) => ({ serviceId: item.service.id, technicianId: item.technician.id })),
    [appointment.items],
  );

  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!plan) return onError("Selecciona el nuevo plan de horario.");
    setSaving(true);
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>(
        "/api/admin/appointments/reschedule",
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            id: appointment.id,
            items: plan.items.map((item) => ({
              position: item.position,
              serviceId: item.serviceId,
              technicianId: item.technicianId,
              startAt: item.startAt,
            })),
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
      <h4>Cambiar horario</h4>
      <VisitPlanner
        services={services}
        technicians={technicians}
        today={today}
        initialDate={localDateInput(appointment.startAt, timezone)}
        initialRequests={initialRequests}
        excludeAppointmentId={appointment.id}
        locale={locale}
        timezone={timezone}
        currency={currency}
        onPlan={setPlan}
        onError={onError}
      />
      <button className="button" disabled={saving || !plan}>{saving ? "Guardando…" : "Guardar nuevo horario"}</button>
    </form>
  );
}

type MovePreview = {
  ok: boolean;
  problem: { message: string; code: string } | null;
  collisions: { appointmentId: string; itemId: string; customerName: string; serviceName: string; startAt: string; endAt: string; technicianName: string; reassignTo: { id: string; name: string } | null }[];
  /** NAIL-703 trim: shorter services of the same category that end before the next visit. */
  trims?: { itemId: string; serviceId: string; serviceName: string; durationMinutes: number; priceCents: number; dropExtraIds?: string[] }[];
  endAt: string | null;
};

function json(method: string, body: unknown): RequestInit {
  return { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) };
}

/** The visit's services moved by `minutes`, as the reschedule route takes them. */
function shifted(appointment: AdminAppointment, minutes: number) {
  return appointment.items.map((item) => ({
    position: item.position,
    serviceId: item.service.id,
    technicianId: item.technician.id,
    startAt: new Date(new Date(item.startAt).getTime() + minutes * 60_000).toISOString(),
  }));
}

/**
 * 1.15: the visit with some extras of one service taken off (and moved `late` minutes): that
 * service gets shorter, and the parts that came after it in the visit start that much earlier.
 */
function withoutExtras(appointment: AdminAppointment, itemId: string, dropIds: string[], late = 0) {
  const target = appointment.items.find((item) => item.id === itemId);
  const freed = (target?.service.extras ?? []).filter((extra) => dropIds.includes(extra.id)).reduce((sum, extra) => sum + extra.minutes, 0);
  return appointment.items.map((item) => {
    const after = target && item.id !== target.id && new Date(item.startAt).getTime() >= new Date(target.endAt).getTime();
    return {
      position: item.position,
      serviceId: item.service.id,
      technicianId: item.technician.id,
      startAt: new Date(new Date(item.startAt).getTime() + (late - (after ? freed : 0)) * 60_000).toISOString(),
      extraIds: (item.service.extras ?? []).map((extra) => extra.id).filter((id) => item.id !== itemId || !dropIds.includes(id)),
    };
  });
}

/**
 * "Llegó tarde" (spec NAIL-703): tries the visit X minutes later without saving, shows what it
 * would run into for each specialist, and offers to move it, or to pass the next visit to
 * someone who is free.
 */
function LateArrival({ appointment, locale, timezone, currency, known, onMoved, onOther }: {
  appointment: AdminAppointment;
  locale: string;
  timezone: string;
  currency: string;
  known: AdminAppointment[];
  onMoved: (appointment: AdminAppointment) => void;
  onOther: (appointment: AdminAppointment) => void;
}) {
  const [minutes, setMinutes] = useState(0);
  const [preview, setPreview] = useState<MovePreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const time = (value: string) => new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(value));
  async function check(late: number) {
    setMinutes(late); setPreview(null); setError(""); setBusy(true);
    try {
      const data = await adminApi<{ preview: MovePreview }>("/api/admin/appointments/reschedule", json("PATCH", { id: appointment.id, items: shifted(appointment, late), dryRun: true }));
      setPreview(data.preview);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo revisar el cambio."));
    } finally {
      setBusy(false);
    }
  }
  async function move() {
    setBusy(true); setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>("/api/admin/appointments/reschedule", json("PATCH", { id: appointment.id, items: shifted(appointment, minutes) }));
      setPreview(null); setMinutes(0);
      onMoved(data.appointment);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo mover la cita."));
    } finally {
      setBusy(false);
    }
  }
  async function trim(option: NonNullable<MovePreview["trims"]>[number]) {
    setBusy(true); setError("");
    try {
      // 1.15: taking off the extras (Diseño, Cristales…) keeps the service, just shorter.
      if (option.dropExtraIds?.length) {
        const data = await adminApi<{ appointment: AdminAppointment }>("/api/admin/appointments/reschedule", json("PATCH", { id: appointment.id, items: withoutExtras(appointment, option.itemId, option.dropExtraIds, minutes) }));
        setPreview(null); setMinutes(0); setBusy(false);
        onMoved(data.appointment);
        return;
      }
      const items = shifted(appointment, minutes).map((item) => {
        const part = appointment.items.find((entry) => entry.position === item.position);
        return part?.id === option.itemId ? { ...item, serviceId: option.serviceId } : item;
      });
      const data = await adminApi<{ appointment: AdminAppointment }>("/api/admin/appointments/reschedule", json("PATCH", { id: appointment.id, items, swap: { itemId: option.itemId, serviceId: option.serviceId } }));
      setPreview(null); setMinutes(0); setBusy(false);
      onMoved(data.appointment);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cambiar el servicio."));
      setBusy(false);
    }
  }
  async function passOn(collision: MovePreview["collisions"][number]) {
    const other = known.find((item) => item.id === collision.appointmentId);
    if (!other || !collision.reassignTo) return;
    setBusy(true); setError("");
    try {
      const items = other.items.map((item) => ({
        position: item.position,
        serviceId: item.service.id,
        technicianId: item.id === collision.itemId ? collision.reassignTo!.id : item.technician.id,
        startAt: item.startAt,
      }));
      const data = await adminApi<{ appointment: AdminAppointment }>("/api/admin/appointments/reschedule", json("PATCH", { id: other.id, items }));
      onOther(data.appointment);
      await check(minutes);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo pasar la cita a otra especialista."));
      setBusy(false);
    }
  }
  return (
    <details className="late-tool">
      <summary>Llegó tarde</summary>
      <p className="muted">Revisa qué pasa si la cita empieza más tarde, antes de moverla.</p>
      <div className="action-row" role="group" aria-label="Minutos tarde">
        {[10, 15, 20, 30].map((late) => (
          <button key={late} type="button" className={`late-chip ${minutes === late ? "on" : ""}`} aria-pressed={minutes === late} onClick={() => void check(late)} disabled={busy}>+{late} min</button>
        ))}
      </div>
      {busy && !preview ? <p className="muted" role="status">Revisando…</p> : null}
      {preview ? (
        <div className="late-result" role="status">
          {preview.ok ? (
            <>
              <p><strong>Todo cabe.</strong>{preview.endAt ? ` La cita terminaría a las ${time(preview.endAt).replace(/\.$/, "")}.` : ""}</p>
              <button type="button" className="button small" onClick={() => void move()} disabled={busy}>Mover la cita {minutes} min</button>
            </>
          ) : (
            <>
              {preview.problem ? <p className="late-problem">{preview.problem.message}</p> : null}
              {preview.collisions.length ? (
                <ul className="late-collisions">
                  {preview.collisions.map((collision) => (
                    <li key={collision.itemId}>
                      <span>Choca con <strong>{collision.customerName}</strong> · {collision.serviceName} · {time(collision.startAt)} ({collision.technicianName})</span>
                      {collision.reassignTo && known.some((item) => item.id === collision.appointmentId) ? (
                        <button type="button" className="button small secondary" onClick={() => void passOn(collision)} disabled={busy}>Pasar a {collision.reassignTo.name}</button>
                      ) : <small className="muted">Nadie más está libre a esa hora.</small>}
                    </li>
                  ))}
                </ul>
              ) : null}
              {preview.trims?.length ? (
                <div className="late-trims">
                  <p>{preview.trims.some((option) => option.dropExtraIds?.length) ? "O hazlo más corto, para que termine antes de la siguiente cita:" : "O cámbialo a un servicio más corto, que termina antes de la siguiente cita:"}</p>
                  {preview.trims.map((option) => (
                    <button key={`${option.itemId}-${option.serviceId}-${option.dropExtraIds?.join("+") ?? ""}`} type="button" className="button small secondary" onClick={() => void trim(option)} disabled={busy}>
                      {option.serviceName} · {option.durationMinutes} min · {money(option.priceCents, locale, currency)}
                    </button>
                  ))}
                </div>
              ) : null}
            </>
          )}
        </div>
      ) : null}
      {error ? <p className="form-error" role="alert">{error}</p> : null}
    </details>
  );
}

/** The visit's services after a drag: the dragged one at its new time and specialist, the rest moved with it or left. */
function movedItems(move: DragMove, whole: boolean) {
  return move.appointment.items.map((item) => {
    const mine = item.id === move.itemId;
    return {
      position: item.position,
      serviceId: item.service.id,
      technicianId: mine ? move.technicianId : item.technician.id,
      startAt: whole || mine ? new Date(new Date(item.startAt).getTime() + move.minutes * 60_000).toISOString() : item.startAt,
    };
  });
}

function previewCheck(preview: MovePreview, locale: string, timezone: string): MoveCheck {
  if (preview.ok) return { ok: true };
  const hit = preview.collisions[0];
  if (hit) {
    const time = new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(new Date(hit.startAt));
    return { ok: false, reason: `Choca con ${hit.customerName} (${time})` };
  }
  return { ok: false, reason: preview.problem?.message || "No cabe aquí." };
}

/** Confirms a drag (spec NAIL-902): the whole visit or only that service, each checked first. */
function MoveDialog({ move, technicians, locale, timezone, onClose, onMoved }: {
  move: DragMove;
  technicians: AdminTechnician[];
  locale: string;
  timezone: string;
  onClose: () => void;
  onMoved: (appointment: AdminAppointment) => void;
}) {
  const several = move.appointment.items.length > 1;
  const [checks, setChecks] = useState<{ whole?: MoveCheck; one?: MoveCheck }>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const dialog = useRef<HTMLDivElement>(null);
  const item = move.appointment.items.find((part) => part.id === move.itemId)!;
  const technician = technicians.find((person) => person.id === move.technicianId);
  const start = new Date(new Date(item.startAt).getTime() + move.minutes * 60_000);
  const time = new Intl.DateTimeFormat(locale, { timeZone: timezone, hour: "numeric", minute: "2-digit" }).format(start);
  // "11:45 a.m." already ends with a period: at the end of the sentence it doesn't get another.
  const moveTech = technician && technician.id !== item.technician.id;
  useEffect(() => {
    dialog.current?.focus();
    const options: ("whole" | "one")[] = several ? ["whole", "one"] : ["whole"];
    for (const option of options) {
      adminApi<{ preview: MovePreview }>("/api/admin/appointments/reschedule", json("PATCH", { id: move.appointment.id, items: movedItems(move, option === "whole"), dryRun: true }))
        .then((data) => setChecks((current) => ({ ...current, [option]: previewCheck(data.preview, locale, timezone) })))
        .catch((reason) => setChecks((current) => ({ ...current, [option]: { ok: false, reason: userMessage(reason, "No se pudo revisar.") } })));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  async function apply(whole: boolean) {
    setBusy(true); setError("");
    try {
      const data = await adminApi<{ appointment: AdminAppointment }>("/api/admin/appointments/reschedule", json("PATCH", { id: move.appointment.id, items: movedItems(move, whole) }));
      onMoved(data.appointment);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo mover la cita."));
      setBusy(false);
    }
  }
  const line = (check: MoveCheck | undefined) => !check ? <span className="move-check checking">Revisando…</span>
    : check.ok ? <span className="move-check ok">Se puede</span> : <span className="move-check bad">{check.reason}</span>;
  return (
    <div className="move-backdrop" onClick={onClose}>
      <div className="move-dialog" role="dialog" aria-modal="true" aria-labelledby="move-title" tabIndex={-1} ref={dialog}
        onClick={(event) => event.stopPropagation()} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
        <h3 id="move-title">Mover la cita de {move.appointment.customer.name}</h3>
        <p>{item.service.name}: a las <strong>{moveTech ? time : time.replace(/\.$/, "")}</strong>{moveTech ? <> con <strong>{technician!.name}</strong></> : null}.</p>
        <div className="move-options">
          <button type="button" className="button" disabled={busy || !checks.whole?.ok} onClick={() => void apply(true)}>
            {several ? "Mover toda la cita" : "Mover"}
          </button>
          {line(checks.whole)}
          {several ? (
            <>
              <button type="button" className="button secondary" disabled={busy || !checks.one?.ok} onClick={() => void apply(false)}>Solo este servicio</button>
              {line(checks.one)}
            </>
          ) : null}
        </div>
        {error ? <p className="form-error" role="alert">{error}</p> : null}
        <button type="button" className="text-button" onClick={onClose}>No mover</button>
      </div>
    </div>
  );
}

