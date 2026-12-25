"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { adminApi } from "./api";
import type { AdminService, AdminTechnician } from "./types";
import { userMessage } from "@/lib/user-message";

type GalleryItem = {
  id: string;
  title: string;
  description: string | null;
  imageUrl: string;
  thumbnailUrl: string | null;
  serviceId: string | null;
  technicianId: string | null;
  sortOrder: number;
  featured: boolean;
  active: boolean;
};
type Draft = Omit<GalleryItem, "id">;
const empty: Draft = { title: "", description: null, imageUrl: "", thumbnailUrl: null, serviceId: null, technicianId: null, sortOrder: 0, featured: false, active: true };

export default function AdminGallery() {
  const [items, setItems] = useState<GalleryItem[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [technicians, setTechnicians] = useState<AdminTechnician[]>([]);
  const [draft, setDraft] = useState<Draft>(empty);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setError("");
    try {
      const [gallery, catalog, team] = await Promise.all([
        adminApi<{ items: GalleryItem[] }>("/api/admin/gallery"),
        adminApi<{ services: AdminService[] }>("/api/admin/services"),
        adminApi<{ technicians: AdminTechnician[] }>("/api/admin/technicians"),
      ]);
      setItems(gallery.items); setServices(catalog.services); setTechnicians(team.technicians);
    } catch (reason) { setError(userMessage(reason, "No se pudo cargar la galería.")); }
  }, []);
  useLoad(load);

  function edit(item: GalleryItem) { setEditingId(item.id); setDraft({ ...item }); setFile(null); window.scrollTo({ top: 0, behavior: "smooth" }); }
  function reset() { setEditingId(null); setDraft(empty); setFile(null); }

  async function uploadSelected(): Promise<string> {
    if (!file) return draft.imageUrl;
    const form = new FormData(); form.set("file", file);
    const response = await fetch("/api/admin/uploads/image", { method: "POST", body: form });
    const payload = (await response.json().catch(() => ({}))) as { url?: string; error?: string };
    if (!response.ok || !payload.url) throw new Error(payload.error || "No se pudo cargar la imagen.");
    return payload.url;
  }

  async function save(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(""); setNotice("");
    try {
      const imageUrl = await uploadSelected();
      if (!imageUrl) throw new Error("Carga una imagen o pega una URL segura.");
      await adminApi(editingId ? "/api/admin/gallery" : "/api/admin/gallery", {
        method: editingId ? "PATCH" : "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, imageUrl, ...(editingId ? { id: editingId } : {}) }),
      });
      setNotice(editingId ? "Trabajo actualizado." : "Trabajo agregado a la galería."); reset(); await load();
    } catch (reason) { setError(userMessage(reason, "No se pudo guardar la foto.")); }
    finally { setBusy(false); }
  }

  async function remove(id: string) {
    if (!window.confirm("¿Eliminar esta foto de la galería?")) return;
    try { await adminApi("/api/admin/gallery", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) }); await load(); }
    catch (reason) { setError(userMessage(reason, "No se pudo eliminar la foto.")); }
  }

  return <div className="admin-section">
    <div className="section-toolbar"><div><h2>Galería</h2><p>Portafolio público y referencias por servicio o especialista.</p></div><a className="button ghost" href="/gallery" target="_blank">Ver galería pública</a></div>
    {error ? <div className="alert error">{error}</div> : null}{notice ? <div className="alert success">{notice}<button onClick={() => setNotice("")} type="button">×</button></div> : null}
    <form className="panel form-stack" onSubmit={save}>
      <h3>{editingId ? "Editar trabajo" : "Agregar trabajo"}</h3>
      <div className="field-grid two-columns">
        <label>Título<input value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} required /></label>
        <label>Archivo<input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" onChange={(event) => setFile(event.target.files?.[0] || null)} /></label>
        <label className="span-two">URL de imagen<input type="url" value={draft.imageUrl} onChange={(event) => setDraft({ ...draft, imageUrl: event.target.value })} placeholder="Se completa al cargar un archivo" /></label>
        <label>Servicio<select value={draft.serviceId || ""} onChange={(event) => setDraft({ ...draft, serviceId: event.target.value || null })}><option value="">Sin servicio específico</option>{services.map((service) => <option value={service.id} key={service.id}>{service.name}</option>)}</select></label>
        <label>Especialista<select value={draft.technicianId || ""} onChange={(event) => setDraft({ ...draft, technicianId: event.target.value || null })}><option value="">Sin especialista específica</option>{technicians.map((technician) => <option value={technician.id} key={technician.id}>{technician.name}</option>)}</select></label>
        <label className="span-two">Descripción<textarea rows={3} value={draft.description || ""} onChange={(event) => setDraft({ ...draft, description: event.target.value || null })} /></label>
        <label>Orden<input type="number" min={0} value={draft.sortOrder} onChange={(event) => setDraft({ ...draft, sortOrder: Number(event.target.value) })} /></label>
        <label className="checkbox-line"><input type="checkbox" checked={draft.featured} onChange={(event) => setDraft({ ...draft, featured: event.target.checked })} /> Destacar en portada</label>
        <label className="checkbox-line"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /> Visible públicamente</label>
      </div>
      <div className="action-row"><button className="button" disabled={busy}>{busy ? "Guardando…" : editingId ? "Guardar cambios" : "Publicar trabajo"}</button>{editingId ? <button className="button ghost" type="button" onClick={reset}>Cancelar</button> : null}</div>
    </form>
    <div className="admin-gallery-grid">{items.map((item) => <article className="admin-gallery-card" key={item.id}><img src={item.thumbnailUrl || item.imageUrl} alt={item.title} loading="lazy" /><div><div className="gallery-card-head"><h3>{item.title}</h3><span className={`status ${item.active ? "status-confirmed" : "status-cancelled"}`}>{item.active ? "Visible" : "Oculto"}</span></div><p>{item.description}</p><div className="action-row"><button className="button secondary small" type="button" onClick={() => edit(item)}>Editar</button><button className="button danger-ghost small" type="button" onClick={() => remove(item.id)}>Eliminar</button></div></div></article>)}</div>
  </div>;
}
