"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi, money } from "./api";
import { resizePhoto } from "./photo-resize";
import type { AdminCategory, AdminService, AdminTechnician } from "./types";

const MAX_PHOTOS = 6;
type Draft = { id?: string; name: string; categoryId: string; description: string; durationMinutes: string; price: string; deposit: string; active: boolean; technicianIds: string[] };
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const pesos = (cents: number) => (cents / 100).toString();
const cents = (value: string) => Math.round(Number(value || 0) * 100);

/** Inline rename: the name turns into a field with Guardar / Cancelar. */
function NameEditor({ value, onSave, onCancel }: { value: string; onSave: (name: string) => void; onCancel: () => void }) {
  const [name, setName] = useState(value);
  return (
    <form className="inline-edit" onSubmit={(event) => { event.preventDefault(); onSave(name.trim()); }}>
      <input value={name} onChange={(event) => setName(event.target.value)} minLength={2} maxLength={60} required autoFocus aria-label="Nombre" />
      <button className="button small">Guardar</button>
      <button type="button" className="button ghost small" onClick={onCancel}>Cancelar</button>
    </form>
  );
}

export default function AdminCatalog({ locale, currency }: { locale: string; currency: string }) {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [technicians, setTechnicians] = useState<AdminTechnician[]>([]);
  const [photosReady, setPhotosReady] = useState(true);
  const [renaming, setRenaming] = useState("");
  const [adding, setAdding] = useState<{ parentId: string | null } | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [catalog, list, team] = await Promise.all([
        adminApi<{ categories: AdminCategory[] }>("/api/admin/categories"),
        adminApi<{ services: AdminService[]; photoStorageReady: boolean }>("/api/admin/services"),
        adminApi<{ technicians: AdminTechnician[] }>("/api/admin/technicians"),
      ]);
      setCategories(catalog.categories); setServices(list.services); setPhotosReady(list.photoStorageReady); setTechnicians(team.technicians);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar el menú de servicios."));
    }
  }, []);
  useLoad(load);

  async function run(action: () => Promise<unknown>, done?: string) {
    setError(""); setNotice("");
    try {
      await action();
      if (done) setNotice(done);
      await load();
      return true;
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el cambio."));
      return false;
    }
  }

  /** Swaps an item with its neighbour; the list order becomes the order clients see. */
  function move<T extends { id: string; sortOrder: number }>(list: T[], index: number, direction: -1 | 1, url: string) {
    const other = list[index + direction];
    if (!other) return;
    const ordered = list.map((item, position) => ({ id: item.id, sortOrder: (position + 1) * 10 }));
    [ordered[index].sortOrder, ordered[index + direction].sortOrder] = [ordered[index + direction].sortOrder, ordered[index].sortOrder];
    void run(() => Promise.all(ordered.map((item) => adminApi(url, json("PATCH", item)))));
  }

  async function saveService(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const body = {
      name: draft.name,
      categoryId: draft.categoryId,
      description: draft.description.trim() || null,
      durationMinutes: Number(draft.durationMinutes),
      priceCents: cents(draft.price),
      depositCents: cents(draft.deposit),
      active: draft.active,
      technicianIds: draft.technicianIds,
    };
    let savedId = draft.id;
    const ok = await run(async () => {
      if (draft.id) await adminApi("/api/admin/services", json("PATCH", { id: draft.id, ...body }));
      else savedId = (await adminApi<{ service: { id: string } }>("/api/admin/services", json("POST", body))).service.id;
    }, "Servicio guardado.");
    if (ok) setDraft({ ...draft, id: savedId });
  }

  async function addPhotos(serviceId: string, files: FileList | null) {
    const room = MAX_PHOTOS - (services.find((item) => item.id === serviceId)?.photos.length ?? 0);
    const chosen = [...(files ?? [])].slice(0, room);
    if (!chosen.length) return;
    setError(""); setNotice("");
    try {
      for (const [index, file] of chosen.entries()) {
        setUploading(`Subiendo foto ${index + 1} de ${chosen.length}…`);
        const { blob, width, height } = await resizePhoto(file);
        const form = new FormData();
        form.set("serviceId", serviceId);
        form.set("width", String(width));
        form.set("height", String(height));
        form.set("file", blob, blob.type === "image/webp" ? "foto.webp" : "foto.jpg");
        await adminApi("/api/admin/services/photos", { method: "POST", body: form });
      }
      setNotice(chosen.length === 1 ? "Foto agregada." : `${chosen.length} fotos agregadas.`);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo subir la foto."));
    } finally {
      setUploading("");
      await load();
    }
  }

  function movePhoto(service: AdminService, index: number, direction: -1 | 1) {
    const ids = service.photos.map((photo) => photo.id);
    if (!ids[index + direction]) return;
    [ids[index], ids[index + direction]] = [ids[index + direction], ids[index]];
    void run(() => adminApi("/api/admin/services/photos", json("PATCH", { serviceId: service.id, photoIds: ids })));
  }

  const tops = categories.filter((category) => !category.parentId);
  const subsOf = (id: string) => categories.filter((category) => category.parentId === id);
  const servicesOf = (id: string) => services.filter((service) => service.categoryId === id);
  const bookable = (id: string) => technicians.some((technician) => technician.active && technician.schedules.length && technician.services.some((item) => item.serviceId === id));
  const editing = draft?.id ? services.find((service) => service.id === draft.id) : null;
  const newDraft = (categoryId: string): Draft => ({ name: "", categoryId, description: "", durationMinutes: "60", price: "", deposit: "0", active: true, technicianIds: technicians.filter((item) => item.active).map((item) => item.id) });
  const editDraft = (service: AdminService): Draft => ({
    id: service.id, name: service.name, categoryId: service.categoryId, description: service.description || "", durationMinutes: String(service.durationMinutes),
    price: pesos(service.priceCents), deposit: pesos(service.depositCents), active: service.active, technicianIds: service.technicianIds,
  });

  const categoryActions = (category: AdminCategory, list: AdminCategory[], index: number, isTop: boolean) => (
    <div className="row-actions">
      <button type="button" className="icon-button" disabled={!index} onClick={() => move(list, index, -1, "/api/admin/categories")} aria-label={`Subir ${category.name}`}>↑</button>
      <button type="button" className="icon-button" disabled={index === list.length - 1} onClick={() => move(list, index, 1, "/api/admin/categories")} aria-label={`Bajar ${category.name}`}>↓</button>
      <button type="button" className="button ghost small" onClick={() => setRenaming(category.id)}>Renombrar</button>
      <button type="button" className="button ghost small" onClick={() => void run(() => adminApi("/api/admin/categories", json("PATCH", { id: category.id, active: !category.active })))}>{category.active ? "Ocultar" : "Mostrar"}</button>
      {(isTop ? !subsOf(category.id).length : !servicesOf(category.id).length) ? (
        <button type="button" className="button danger-ghost small" onClick={() => void run(() => adminApi("/api/admin/categories", json("DELETE", { id: category.id })), "Categoría eliminada.")}>Eliminar</button>
      ) : null}
    </div>
  );

  return (
    <div className="admin-section">
      <div className="section-toolbar">
        <div><h2>Servicios</h2><p>Tu menú: categorías, subcategorías y servicios con fotos. El orden aquí es el que ven tus clientas.</p></div>
        <button type="button" className="button" onClick={() => setAdding({ parentId: null })}>+ Nueva categoría</button>
      </div>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {!photosReady ? <div className="notice notice-warm">Las fotos aún no están conectadas. Cuando agreguemos la clave de Supabase en Railway podrás subirlas desde tu teléfono.</div> : null}
      {services.filter((service) => service.active && !bookable(service.id)).map((service) => (
        <div className="notice notice-warm" key={service.id}>Nadie con horario realiza «{service.name}», así que tus clientas no lo ven. Edítalo y elige quién lo realiza, o revisa los horarios en Equipo.</div>
      ))}

      {adding ? (
        <form className="panel inline-edit" onSubmit={(event) => {
          event.preventDefault();
          const name = String(new FormData(event.currentTarget).get("name") || "").trim();
          void run(() => adminApi("/api/admin/categories", json("POST", { name, parentId: adding.parentId })), adding.parentId ? "Subcategoría creada." : "Categoría creada.").then((ok) => ok && setAdding(null));
        }}>
          <label>{adding.parentId ? `Nueva subcategoría en ${categories.find((item) => item.id === adding.parentId)?.name}` : "Nueva categoría"}
            <input name="name" minLength={2} maxLength={60} required autoFocus placeholder={adding.parentId ? "Por ejemplo, Gelish" : "Por ejemplo, Manos"} />
          </label>
          <button className="button">Crear</button>
          <button type="button" className="button ghost" onClick={() => setAdding(null)}>Cancelar</button>
        </form>
      ) : null}

      {!tops.length && !adding ? <div className="empty-state"><strong>Empieza por una categoría</strong><span>Por ejemplo «Manos», y dentro subcategorías como «Manicure» o «Gelish».</span></div> : null}

      {tops.map((top, topIndex) => (
        <section className={`panel catalog-category ${top.active ? "" : "muted"}`} key={top.id}>
          <header className="catalog-head">
            {renaming === top.id
              ? <NameEditor value={top.name} onCancel={() => setRenaming("")} onSave={(name) => void run(() => adminApi("/api/admin/categories", json("PATCH", { id: top.id, name }))).then((ok) => ok && setRenaming(""))} />
              : <h3>{top.name}{top.active ? "" : " (oculta)"}</h3>}
            {categoryActions(top, tops, topIndex, true)}
          </header>
          {subsOf(top.id).map((sub, subIndex, subs) => (
            <div className={`catalog-sub ${sub.active ? "" : "muted"}`} key={sub.id}>
              <header className="catalog-head">
                {renaming === sub.id
                  ? <NameEditor value={sub.name} onCancel={() => setRenaming("")} onSave={(name) => void run(() => adminApi("/api/admin/categories", json("PATCH", { id: sub.id, name }))).then((ok) => ok && setRenaming(""))} />
                  : <h4>{sub.name}{sub.active ? "" : " (oculta)"}</h4>}
                {categoryActions(sub, subs, subIndex, false)}
              </header>
              <ul className="catalog-services">
                {servicesOf(sub.id).map((service, index, list) => (
                  <li key={service.id} className={service.active ? "" : "muted"}>
                    {service.photos[0] ? <img src={service.photos[0].url} alt="" className="catalog-thumb" /> : <span className="catalog-thumb empty" aria-hidden="true" />}
                    <div className="catalog-service-text">
                      <strong>{service.name}</strong>
                      <small>{service.durationMinutes} min, {money(service.priceCents, locale, currency)}{service.depositCents ? `, anticipo ${money(service.depositCents, locale, currency)}` : ""}</small>
                      <small>{service.photos.length} de {MAX_PHOTOS} fotos{service.active ? "" : ", oculto"}{bookable(service.id) ? "" : ", nadie lo realiza"}</small>
                    </div>
                    <div className="row-actions">
                      <button type="button" className="icon-button" disabled={!index} onClick={() => move(list, index, -1, "/api/admin/services")} aria-label={`Subir ${service.name}`}>↑</button>
                      <button type="button" className="icon-button" disabled={index === list.length - 1} onClick={() => move(list, index, 1, "/api/admin/services")} aria-label={`Bajar ${service.name}`}>↓</button>
                      <button type="button" className="button secondary small" onClick={() => setDraft(editDraft(service))}>Editar</button>
                    </div>
                  </li>
                ))}
              </ul>
              <button type="button" className="button ghost small" onClick={() => setDraft(newDraft(sub.id))}>+ Servicio en {sub.name}</button>
            </div>
          ))}
          <button type="button" className="button ghost small" onClick={() => setAdding({ parentId: top.id })}>+ Subcategoría en {top.name}</button>
        </section>
      ))}

      {draft ? (
        <div className="drawer" role="dialog" aria-modal="true" aria-label={draft.id ? "Editar servicio" : "Nuevo servicio"}>
          <form className="panel form-stack drawer-panel" onSubmit={saveService}>
            <div className="panel-title"><h3>{draft.id ? "Editar servicio" : "Nuevo servicio"}</h3><button type="button" className="icon-button" onClick={() => setDraft(null)} aria-label="Cerrar">×</button></div>
            <label>Nombre<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required minLength={2} maxLength={100} placeholder="Por ejemplo, Gelish con diseño" /></label>
            <label>Subcategoría
              <select value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })} required>
                {tops.map((top) => <optgroup label={top.name} key={top.id}>{subsOf(top.id).map((sub) => <option value={sub.id} key={sub.id}>{sub.name}</option>)}</optgroup>)}
              </select>
            </label>
            <label>Descripción<textarea value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} maxLength={500} rows={3} placeholder="Qué incluye y cuánto dura el resultado" /></label>
            <div className="field-grid three-columns">
              <label>Duración (min)<input type="number" min={5} max={720} step={5} value={draft.durationMinutes} onChange={(event) => setDraft({ ...draft, durationMinutes: event.target.value })} required /></label>
              <label>Precio ($)<input type="number" min={0} step="0.01" value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} required /></label>
              <label>Anticipo ($)<input type="number" min={0} step="0.01" value={draft.deposit} onChange={(event) => setDraft({ ...draft, deposit: event.target.value })} /></label>
            </div>
            <fieldset className="checkbox-group">
              <legend>Quién lo realiza</legend>
              {!technicians.length ? <p className="muted">Primero agrega a tu equipo en la sección Equipo.</p> : null}
              {technicians.map((technician) => (
                <label className="checkbox-row" key={technician.id}>
                  <input type="checkbox" checked={draft.technicianIds.includes(technician.id)} onChange={(event) => setDraft({ ...draft, technicianIds: event.target.checked ? [...draft.technicianIds, technician.id] : draft.technicianIds.filter((id) => id !== technician.id) })} />
                  <span>{technician.name}{technician.schedules.length ? "" : " (sin horario)"}{technician.active ? "" : " (inactiva)"}</span>
                </label>
              ))}
            </fieldset>
            <label className="checkbox-row"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>Visible para clientas</span></label>
            <button className="button">Guardar servicio</button>

            {editing ? (
              <section className="photo-manager" aria-label="Fotos del servicio">
                <h4>Fotos ({editing.photos.length} de {MAX_PHOTOS})</h4>
                <p className="muted">La primera es la portada. Sube fotos de trabajos reales desde tu teléfono.</p>
                <div className="photo-grid">
                  {editing.photos.map((photo, index) => (
                    <figure key={photo.id}>
                      <img src={photo.url} alt={`Foto ${index + 1} de ${editing.name}`} />
                      <figcaption className="row-actions">
                        <button type="button" className="icon-button" disabled={!index} onClick={() => movePhoto(editing, index, -1)} aria-label="Mover antes">←</button>
                        <button type="button" className="icon-button" disabled={index === editing.photos.length - 1} onClick={() => movePhoto(editing, index, 1)} aria-label="Mover después">→</button>
                        <button type="button" className="icon-button danger" onClick={() => void run(() => adminApi("/api/admin/services/photos", json("DELETE", { id: photo.id })), "Foto eliminada.")} aria-label="Eliminar foto">×</button>
                      </figcaption>
                    </figure>
                  ))}
                </div>
                {uploading ? <p className="muted" role="status"><span className="spinner" /> {uploading}</p> : null}
                {editing.photos.length < MAX_PHOTOS && photosReady ? (
                  <label className="button secondary photo-picker">
                    Agregar fotos
                    <input type="file" accept="image/*" multiple disabled={Boolean(uploading)} onChange={(event) => { void addPhotos(editing.id, event.target.files); event.target.value = ""; }} />
                  </label>
                ) : null}
              </section>
            ) : <p className="muted">Guarda el servicio para agregarle fotos.</p>}
            {editing ? (
              <button type="button" className="button danger-ghost small" onClick={() => void run(() => adminApi("/api/admin/services", json("DELETE", { id: editing.id })), "Servicio eliminado.").then((ok) => ok && setDraft(null))}>Eliminar servicio</button>
            ) : null}
          </form>
        </div>
      ) : null}
    </div>
  );
}
