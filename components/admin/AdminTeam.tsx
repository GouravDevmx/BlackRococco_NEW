"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi } from "./api";
import type { AdminService, AdminTechnician, ScheduleWindow } from "./types";
import { userMessage } from "@/lib/user-message";

const dayLabels = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
const shortDays = ["Dom", "Lun", "Mar", "Mié", "Jue", "Vie", "Sáb"];
const WEEK = [1, 2, 3, 4, 5, 6, 0];
type Draft = {
  name: string;
  active: boolean;
  serviceIds: string[];
  schedules: ScheduleWindow[];
};
/** A new specialist starts with Monday to Saturday, 10:00 to 19:00, and every service. */
function newDraft(services: AdminService[]): Draft {
  return {
    name: "",
    active: true,
    serviceIds: services.filter((service) => service.active).map((service) => service.id),
    schedules: [1, 2, 3, 4, 5, 6].map((dayOfWeek) => ({ dayOfWeek, startMinutes: 600, endMinutes: 1140 })),
  };
}

function timeValue(minutes: number) {
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}
function timeMinutes(value: string) {
  const [hour, minute] = value.split(":").map(Number);
  return hour * 60 + minute;
}
const sameHours = (left: ScheduleWindow[], right: ScheduleWindow[]) =>
  left.length === right.length && left.every((item, index) => item.startMinutes === right[index].startMinutes && item.endMinutes === right[index].endMinutes);
const windowsOf = (schedules: ScheduleWindow[], day: number) => schedules.filter((item) => item.dayOfWeek === day).sort((a, b) => a.startMinutes - b.startMinutes);

/** "8 a.m.", "6:30 p.m.": the Mexican way, as on the rest of the site. */
function friendlyTime(minutes: number) {
  const hours = Math.floor(minutes / 60) % 24;
  const rest = minutes % 60;
  const twelve = hours % 12 === 0 ? 12 : hours % 12;
  return `${twelve}${rest ? `:${String(rest).padStart(2, "0")}` : ""} ${hours < 12 ? "a.m." : "p.m."}`;
}

/** "Lun–Sáb 10 a.m.–7 p.m. · Dom 10 a.m.–2 p.m.": consecutive days with the same hours together. */
function scheduleSummary(schedules: ScheduleWindow[]) {
  const groups: { days: number[]; windows: ScheduleWindow[] }[] = [];
  for (const day of WEEK) {
    const windows = windowsOf(schedules, day);
    if (!windows.length) continue;
    const last = groups.at(-1);
    if (last && WEEK.indexOf(last.days.at(-1)!) === WEEK.indexOf(day) - 1 && sameHours(last.windows, windows)) last.days.push(day);
    else groups.push({ days: [day], windows });
  }
  return groups.map(({ days, windows }) => `${shortDays[days[0]]}${days.length > 1 ? `–${shortDays[days.at(-1)!]}` : ""} ${windows.map((item) => `${friendlyTime(item.startMinutes)}–${friendlyTime(item.endMinutes)}`).join(" y ")}`);
}

/** One row per day: works or not, from-to, and an optional break. */
function WeekHours({ schedules, onChange }: { schedules: ScheduleWindow[]; onChange: (schedules: ScheduleWindow[]) => void }) {
  const setDay = (day: number, windows: ScheduleWindow[]) => onChange([...schedules.filter((item) => item.dayOfWeek !== day), ...windows]);
  const firstWorking = WEEK.find((day) => windowsOf(schedules, day).length);
  return (
    <fieldset className="week-hours">
      <legend>Horario semanal</legend>
      {WEEK.map((day) => {
        const windows = windowsOf(schedules, day);
        const working = windows.length > 0;
        const change = (index: number, patch: Partial<ScheduleWindow>) => setDay(day, windows.map((item, position) => (position === index ? { ...item, ...patch } : item)));
        return (
          <div className={`week-day ${working ? "" : "off"}`} key={day}>
            <label className="checkbox-row"><input type="checkbox" checked={working} onChange={(event) => setDay(day, event.target.checked ? (firstWorking !== undefined ? windowsOf(schedules, firstWorking) : [{ dayOfWeek: day, startMinutes: 600, endMinutes: 1140 }]).map((item) => ({ ...item, dayOfWeek: day })) : [])} /><span>{dayLabels[day]}</span></label>
            {working ? (
              <div className="week-times">
                {windows.map((item, index) => (
                  <span className="week-window" key={index}>
                    {index ? <small>y</small> : null}
                    <input type="time" step={900} aria-label={`${dayLabels[day]}${index ? ", después del descanso" : ""}, desde`} value={timeValue(item.startMinutes)} onChange={(event) => event.target.value && change(index, { startMinutes: timeMinutes(event.target.value) })} />
                    <small>a</small>
                    <input type="time" step={900} aria-label={`${dayLabels[day]}${index ? ", después del descanso" : ""}, hasta`} value={timeValue(item.endMinutes)} onChange={(event) => event.target.value && change(index, { endMinutes: timeMinutes(event.target.value) })} />
                  </span>
                ))}
                {windows.length === 1 && windows[0].endMinutes - windows[0].startMinutes >= 180 ? (
                  <button type="button" className="text-button" onClick={() => {
                    const middle = windows[0].startMinutes + Math.floor((windows[0].endMinutes - windows[0].startMinutes) / 120) * 60;
                    setDay(day, [{ ...windows[0], endMinutes: middle }, { ...windows[0], startMinutes: middle + 60 }]);
                  }}>+ Descanso</button>
                ) : null}
                {windows.length === 2 ? <button type="button" className="text-button" onClick={() => setDay(day, [{ ...windows[0], endMinutes: windows[1].endMinutes }])}>Quitar descanso</button> : null}
              </div>
            ) : <span className="muted">Descansa</span>}
          </div>
        );
      })}
      {firstWorking !== undefined ? (
        <button type="button" className="button ghost small" onClick={() => onChange(WEEK.flatMap((day) => (windowsOf(schedules, day).length ? windowsOf(schedules, firstWorking).map((item) => ({ ...item, dayOfWeek: day })) : [])))}>
          Usar el horario del {dayLabels[firstWorking].toLowerCase()} en todos sus días
        </button>
      ) : null}
    </fieldset>
  );
}

function draftFrom(technician: AdminTechnician): Draft {
  return {
    name: technician.name,
    active: technician.active,
    serviceIds: technician.services.map((item) => item.serviceId),
    schedules: technician.schedules.map(({ dayOfWeek, startMinutes, endMinutes }) => ({ dayOfWeek, startMinutes, endMinutes })),
  };
}

export default function AdminTeam({ locale, timezone }: { locale: string; timezone: string }) {
  const [technicians, setTechnicians] = useState<AdminTechnician[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => newDraft([]));
  const [timeOffFor, setTimeOffFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [teamData, serviceData] = await Promise.all([
        adminApi<{ technicians: AdminTechnician[] }>("/api/admin/technicians"),
        adminApi<{ services: AdminService[] }>("/api/admin/services"),
      ]);
      setTechnicians(teamData.technicians);
      setServices(serviceData.services);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar el equipo."));
    }
  }, []);
  useLoad(load);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (draft.active && !draft.schedules.length) {
      setError("Marca al menos un día de trabajo: sin horario no aparece ningún espacio para reservar.");
      return;
    }
    if (draft.schedules.some((item) => item.endMinutes <= item.startMinutes)) {
      setError("Revisa el horario: la hora de salida debe ser después de la de entrada.");
      return;
    }
    setSaving(true);
    try {
      const body = {
        name: draft.name,
        active: draft.active,
        serviceIds: draft.serviceIds,
        schedules: draft.schedules.map(({ dayOfWeek, startMinutes, endMinutes }) => ({ dayOfWeek, startMinutes, endMinutes })),
      };
      await adminApi("/api/admin/technicians", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(editingId ? { id: editingId, ...body } : body),
      });
      setNotice(editingId ? "Especialista actualizada." : "Especialista creada.");
      setEditingId(null);
      setCreating(false);
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar la especialista."));
    } finally {
      setSaving(false);
    }
  }

  async function createTimeOff(event: React.FormEvent<HTMLFormElement>, technicianId: string) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError("");
    try {
      await adminApi("/api/admin/time-off", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          technicianId,
          startLocal: form.get("startLocal"),
          endLocal: form.get("endLocal"),
          reason: form.get("reason"),
        }),
      });
      setTimeOffFor(null);
      setNotice("Ausencia registrada.");
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo registrar la ausencia."));
    } finally {
      setSaving(false);
    }
  }

  const [removingOff, setRemovingOff] = useState<string | null>(null);
  async function removeTimeOff(id: string) {
    setRemovingOff(null);
    try {
      await adminApi("/api/admin/time-off", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo eliminar la ausencia."));
    }
  }

  return (
    <div className="admin-section">
      <div className="section-toolbar"><div><h2>Equipo y horarios</h2><p>Quién atiende, qué servicios hace y en qué horario.</p></div><button className="button" type="button" onClick={() => { setCreating(true); setEditingId(null); setDraft(newDraft(services)); }}>+ Nueva especialista</button></div>
      {technicians.filter((technician) => technician.active && !technician.schedules.length).map((technician) => (
        <div className="notice notice-warm" key={technician.id}>{technician.name} no tiene horario, así que no aparece ningún espacio para reservar con ella. Edítala y marca sus días de trabajo.</div>
      ))}
      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert success">{notice}<button type="button" onClick={() => setNotice("")}>×</button></div> : null}

      {creating || editingId ? (
        <form className="panel form-stack" onSubmit={save}>
          <div className="panel-title"><h3>{editingId ? "Editar especialista" : "Nueva especialista"}</h3><button className="icon-button" type="button" onClick={() => { setCreating(false); setEditingId(null); }}>×</button></div>
          <label>Nombre<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required placeholder="Por ejemplo, Paola" /></label>
          <fieldset className="service-chips">
            <legend>Servicios que hace</legend>
            {services.length > 1 ? (
              <button type="button" className="text-button" onClick={() => setDraft({ ...draft, serviceIds: draft.serviceIds.length === services.length ? [] : services.map((service) => service.id) })}>
                {draft.serviceIds.length === services.length ? "Quitar todos" : "Elegir todos"}
              </button>
            ) : null}
            <div>
              {services.map((service) => (
                <label className="chip" key={service.id}>
                  <input type="checkbox" checked={draft.serviceIds.includes(service.id)} onChange={(event) => setDraft({ ...draft, serviceIds: event.target.checked ? [...draft.serviceIds, service.id] : draft.serviceIds.filter((id) => id !== service.id) })} />
                  <span>{service.name}</span>
                </label>
              ))}
            </div>
            {!services.length ? <p className="muted">Primero crea tus servicios en la sección Servicios.</p> : null}
          </fieldset>
          <WeekHours schedules={draft.schedules} onChange={(schedules) => setDraft({ ...draft, schedules })} />
          <label className="checkbox-row"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>Especialista activa</span></label>
          <button className="button" disabled={saving}>{saving ? "Guardando…" : "Guardar especialista"}</button>
        </form>
      ) : null}

      <div className="admin-card-grid">
        {technicians.map((technician) => (
          <article className={`panel team-card ${technician.active ? "" : "inactive"}`} key={technician.id}>
            <div className="panel-title"><div><h3>{technician.name}</h3></div><span className={`status ${technician.active ? "status-confirmed" : "status-cancelled"}`}>{technician.active ? "Activa" : "Inactiva"}</span></div>
            <div><small className="label">Servicios</small><div className="tag-list">{technician.services.map((relation) => <span className="tag" key={relation.serviceId}>{services.find((service) => service.id === relation.serviceId)?.name || "Servicio"}</span>)}</div></div>
            <div><small className="label">Horario</small><div className="schedule-summary">{scheduleSummary(technician.schedules).map((line) => <span key={line}>{line}</span>)}</div></div>
            {technician.timeOff.length ? <div><small className="label">Próximas ausencias</small>{technician.timeOff.map((item) => <div className="time-off" key={item.id}><span>{new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(item.startAt))} – {new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(item.endAt))}<small>{item.reason || "Sin motivo"}</small></span>{removingOff === item.id ? (
                <span className="time-off-confirm" role="group" aria-label="Eliminar bloqueo">
                  <button type="button" className="button small danger-ghost" onClick={() => void removeTimeOff(item.id)}>Eliminar</button>
                  <button type="button" className="text-button" onClick={() => setRemovingOff(null)}>No</button>
                </span>
              ) : <button className="icon-button danger" type="button" aria-label="Eliminar bloqueo de agenda" onClick={() => setRemovingOff(item.id)}>×</button>}</div>)}</div> : null}
            <div className="action-row"><button className="button secondary" type="button" onClick={() => { setEditingId(technician.id); setCreating(false); setDraft(draftFrom(technician)); }}>Editar</button><button className="button ghost" type="button" onClick={() => setTimeOffFor(timeOffFor === technician.id ? null : technician.id)}>Bloquear agenda</button></div>
            {timeOffFor === technician.id ? <form className="subpanel form-stack" onSubmit={(event) => createTimeOff(event, technician.id)}><h4>Nueva ausencia</h4><label>Desde<input name="startLocal" type="datetime-local" required /></label><label>Hasta<input name="endLocal" type="datetime-local" required /></label><label>Motivo<input name="reason" maxLength={300} /></label><button className="button" disabled={saving}>Guardar bloqueo</button></form> : null}
          </article>
        ))}
      </div>
    </div>
  );
}
