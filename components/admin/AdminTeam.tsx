"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi } from "./api";
import type { AdminService, AdminTechnician, ScheduleWindow } from "./types";
import { userMessage } from "@/lib/user-message";

const dayLabels = ["Domingo", "Lunes", "Martes", "Miércoles", "Jueves", "Viernes", "Sábado"];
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

  function updateSchedule(index: number, patch: Partial<ScheduleWindow>) {
    setDraft({
      ...draft,
      schedules: draft.schedules.map((item, itemIndex) => itemIndex === index ? { ...item, ...patch } : item),
    });
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (draft.active && !draft.schedules.length) {
      setError("Agrega al menos un turno: sin horario no aparece ningún espacio para reservar.");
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

  async function removeTimeOff(id: string) {
    if (!window.confirm("¿Eliminar este bloqueo de agenda?")) return;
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
        <div className="notice notice-warm" key={technician.id}>{technician.name} no tiene horario, así que no aparece ningún espacio para reservar con ella. Edítala y agrega sus turnos.</div>
      ))}
      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert success">{notice}<button type="button" onClick={() => setNotice("")}>×</button></div> : null}

      {creating || editingId ? (
        <form className="panel form-stack" onSubmit={save}>
          <div className="panel-title"><h3>{editingId ? "Editar especialista" : "Nueva especialista"}</h3><button className="icon-button" type="button" onClick={() => { setCreating(false); setEditingId(null); }}>×</button></div>
          <label>Nombre<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required /></label>
          <fieldset><legend>Servicios que puede realizar</legend><div className="checkbox-grid">{services.map((service) => <label className="checkbox-row" key={service.id}><input type="checkbox" checked={draft.serviceIds.includes(service.id)} onChange={(event) => setDraft({ ...draft, serviceIds: event.target.checked ? [...draft.serviceIds, service.id] : draft.serviceIds.filter((id) => id !== service.id) })} /><span>{service.name}</span></label>)}</div></fieldset>
          <div className="panel-title"><div><h4>Turnos semanales</h4><p className="muted">Para un descanso a mediodía, agrega dos turnos el mismo día.</p></div><button className="button secondary" type="button" onClick={() => setDraft({ ...draft, schedules: [...draft.schedules, { dayOfWeek: 1, startMinutes: 600, endMinutes: 840 }] })}>+ Agregar turno</button></div>
          <div className="schedule-list">
            {draft.schedules.map((window, index) => (
              <div className="schedule-row" key={index}>
                <select aria-label={`Día del turno ${index + 1}`} value={window.dayOfWeek} onChange={(event) => updateSchedule(index, { dayOfWeek: Number(event.target.value) })}>{dayLabels.map((label, day) => <option key={label} value={day}>{label}</option>)}</select>
                <input type="time" aria-label={`Inicio del turno ${index + 1}`} value={timeValue(window.startMinutes)} onChange={(event) => updateSchedule(index, { startMinutes: timeMinutes(event.target.value) })} />
                <span>a</span>
                <input type="time" aria-label={`Fin del turno ${index + 1}`} value={timeValue(window.endMinutes)} onChange={(event) => updateSchedule(index, { endMinutes: timeMinutes(event.target.value) })} />
                <button className="icon-button danger" type="button" onClick={() => setDraft({ ...draft, schedules: draft.schedules.filter((_, itemIndex) => itemIndex !== index) })} aria-label="Eliminar turno">×</button>
              </div>
            ))}
            {!draft.schedules.length ? <p className="muted">Sin turnos no aparece ningún espacio para reservar con ella.</p> : null}
          </div>
          <label className="checkbox-row"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>Especialista activa</span></label>
          <button className="button" disabled={saving}>{saving ? "Guardando…" : "Guardar especialista"}</button>
        </form>
      ) : null}

      <div className="admin-card-grid">
        {technicians.map((technician) => (
          <article className={`panel team-card ${technician.active ? "" : "inactive"}`} key={technician.id}>
            <div className="panel-title"><div><h3>{technician.name}</h3></div><span className={`status ${technician.active ? "status-confirmed" : "status-cancelled"}`}>{technician.active ? "Activa" : "Inactiva"}</span></div>
            <div><small className="label">Servicios</small><div className="tag-list">{technician.services.map((relation) => <span className="tag" key={relation.serviceId}>{services.find((service) => service.id === relation.serviceId)?.name || "Servicio"}</span>)}</div></div>
            <div><small className="label">Horario</small><div className="schedule-summary">{technician.schedules.map((window, index) => <span key={`${window.dayOfWeek}-${window.startMinutes}-${index}`}>{dayLabels[window.dayOfWeek]} {timeValue(window.startMinutes)}–{timeValue(window.endMinutes)}</span>)}</div></div>
            {technician.timeOff.length ? <div><small className="label">Próximas ausencias</small>{technician.timeOff.map((item) => <div className="time-off" key={item.id}><span>{new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(item.startAt))} – {new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "medium", timeStyle: "short" }).format(new Date(item.endAt))}<small>{item.reason || "Sin motivo"}</small></span><button className="icon-button danger" type="button" onClick={() => removeTimeOff(item.id)}>×</button></div>)}</div> : null}
            <div className="action-row"><button className="button secondary" type="button" onClick={() => { setEditingId(technician.id); setCreating(false); setDraft(draftFrom(technician)); }}>Editar</button><button className="button ghost" type="button" onClick={() => setTimeOffFor(timeOffFor === technician.id ? null : technician.id)}>Bloquear agenda</button></div>
            {timeOffFor === technician.id ? <form className="subpanel form-stack" onSubmit={(event) => createTimeOff(event, technician.id)}><h4>Nueva ausencia</h4><label>Desde<input name="startLocal" type="datetime-local" required /></label><label>Hasta<input name="endLocal" type="datetime-local" required /></label><label>Motivo<input name="reason" maxLength={300} /></label><button className="button" disabled={saving}>Guardar bloqueo</button></form> : null}
          </article>
        ))}
      </div>
    </div>
  );
}
