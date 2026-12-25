"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi, money } from "./api";
import type { AdminService } from "./types";
import { userMessage } from "@/lib/user-message";

type ServiceDraft = {
  name: string;
  category: string;
  description: string;
  imageUrl: string;
  price: string;
  durationMinutes: string;
  deposit: string;
  sortOrder: string;
  active: boolean;
};

const emptyDraft: ServiceDraft = {
  name: "",
  category: "",
  description: "",
  imageUrl: "",
  price: "",
  durationMinutes: "60",
  deposit: "0",
  sortOrder: "0",
  active: true,
};

function draftFrom(service: AdminService): ServiceDraft {
  return {
    name: service.name,
    category: service.category,
    description: service.description || "",
    imageUrl: service.imageUrl || "",
    price: String(service.priceCents / 100),
    durationMinutes: String(service.durationMinutes),
    deposit: String(service.depositCents / 100),
    sortOrder: String(service.sortOrder),
    active: service.active,
  };
}

function payload(draft: ServiceDraft) {
  return {
    name: draft.name,
    category: draft.category,
    description: draft.description,
    imageUrl: draft.imageUrl,
    priceCents: Math.round(Number(draft.price) * 100),
    durationMinutes: Number(draft.durationMinutes),
    depositCents: Math.round(Number(draft.deposit) * 100),
    sortOrder: Number(draft.sortOrder),
    active: draft.active,
  };
}

export default function AdminCatalog({ locale, currency }: { locale: string; currency: string }) {
  const [services, setServices] = useState<AdminService[]>([]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<ServiceDraft>(emptyDraft);
  const [creating, setCreating] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await adminApi<{ services: AdminService[] }>("/api/admin/services");
      setServices(data.services);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar el catálogo."));
    }
  }, []);
  useLoad(load);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    setError("");
    try {
      if (editingId) {
        await adminApi("/api/admin/services", {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: editingId, ...payload(draft) }),
        });
        setNotice("Servicio actualizado.");
      } else {
        await adminApi("/api/admin/services", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload(draft)),
        });
        setNotice("Servicio creado.");
      }
      setDraft(emptyDraft);
      setEditingId(null);
      setCreating(false);
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el servicio."));
    } finally {
      setSaving(false);
    }
  }

  async function toggle(service: AdminService) {
    setError("");
    try {
      await adminApi("/api/admin/services", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: service.id, active: !service.active }),
      });
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cambiar el estado."));
    }
  }

  return (
    <div className="admin-section">
      <div className="section-toolbar"><div><h2>Servicios</h2><p>Precios, depósitos, duración y visibilidad pública.</p></div><button className="button" type="button" onClick={() => { setEditingId(null); setDraft(emptyDraft); setCreating(true); }}>+ Nuevo servicio</button></div>
      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert success">{notice}<button type="button" onClick={() => setNotice("")}>×</button></div> : null}
      {creating || editingId ? (
        <form className="panel form-stack" onSubmit={save}>
          <div className="panel-title"><h3>{editingId ? "Editar servicio" : "Nuevo servicio"}</h3><button className="icon-button" type="button" onClick={() => { setEditingId(null); setCreating(false); }}>×</button></div>
          <div className="field-grid three-columns">
            <label>Nombre<input required value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} /></label>
            <label>Categoría<input required value={draft.category} onChange={(event) => setDraft({ ...draft, category: event.target.value })} /></label>
            <label>Duración (min)<input required type="number" min={5} max={720} value={draft.durationMinutes} onChange={(event) => setDraft({ ...draft, durationMinutes: event.target.value })} /></label>
            <label>Precio<input required type="number" min={0} step="0.01" value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} /></label>
            <label>Depósito<input required type="number" min={0} step="0.01" value={draft.deposit} onChange={(event) => setDraft({ ...draft, deposit: event.target.value })} /></label>
            <label>Orden<input required type="number" value={draft.sortOrder} onChange={(event) => setDraft({ ...draft, sortOrder: event.target.value })} /></label>
            <label className="span-three">Descripción<textarea rows={3} maxLength={500} value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} /></label>
            <label className="span-three">Imagen del servicio (URL)<input type="url" maxLength={1000} value={draft.imageUrl} onChange={(event) => setDraft({ ...draft, imageUrl: event.target.value })} placeholder="https://…" /></label>
          </div>
          <label className="checkbox-row"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>Disponible para nuevas reservas</span></label>
          <button className="button" disabled={saving}>{saving ? "Guardando…" : "Guardar servicio"}</button>
        </form>
      ) : null}
      <div className="admin-card-grid">
        {services.map((service) => (
          <article className={`panel catalog-card ${service.active ? "" : "inactive"}`} key={service.id}>
            {service.imageUrl ? <img className="catalog-card-image" src={service.imageUrl} alt={service.name} /> : null}
            <div className="panel-title"><div><span className="eyebrow">{service.category}</span><h3>{service.name}</h3></div><span className={`status ${service.active ? "status-confirmed" : "status-cancelled"}`}>{service.active ? "Activo" : "Oculto"}</span></div>
            <p className="muted">{service.description || "Sin descripción"}</p>
            <div className="metric-row"><div><small>Precio</small><strong>{money(service.priceCents, locale, currency)}</strong></div><div><small>Depósito</small><strong>{money(service.depositCents, locale, currency)}</strong></div><div><small>Duración</small><strong>{service.durationMinutes} min</strong></div></div>
            <div className="action-row"><button className="button secondary" type="button" onClick={() => { setEditingId(service.id); setDraft(draftFrom(service)); setCreating(false); }}>Editar</button><button className="button ghost" type="button" onClick={() => toggle(service)}>{service.active ? "Ocultar" : "Activar"}</button></div>
          </article>
        ))}
      </div>
    </div>
  );
}
