"use client";

import { useCallback, useState } from "react";
import { visitMinutes } from "@/lib/booking/pricing";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi, money } from "./api";
import { uploadPhotos } from "./photo-resize";
import type { AdminBundle, AdminCategory, AdminService, AdminTechnician } from "./types";

const MAX_PHOTOS = 6;
type ServiceDraft = { id?: string; name: string; categoryId: string; description: string; durationMinutes: number; price: string; active: boolean };
type BundleDraft = { id?: string; name: string; description: string; price: string; serviceIds: string[]; active: boolean };
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const pesos = (cents: number) => (cents / 100).toString();
const cents = (value: string) => Math.round(Number(value || 0) * 100);
const length = (total: number) => (total < 60 ? `${total} min` : `${Math.floor(total / 60)} h${total % 60 ? ` ${total % 60} min` : ""}`);
/** Durations offered when creating a service: every 15 minutes up to 6 hours. */
const DURATIONS = Array.from({ length: 24 }, (_, index) => (index + 1) * 15);

export default function AdminCatalog({ locale, currency }: { locale: string; currency: string }) {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [services, setServices] = useState<AdminService[]>([]);
  const [bundles, setBundles] = useState<AdminBundle[]>([]);
  const [technicians, setTechnicians] = useState<AdminTechnician[]>([]);
  const [photosReady, setPhotosReady] = useState(true);
  const [draft, setDraft] = useState<ServiceDraft | null>(null);
  const [bundleDraft, setBundleDraft] = useState<BundleDraft | null>(null);
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const cash = (value: number) => money(value, locale, currency);

  const load = useCallback(async () => {
    try {
      const [catalog, list, packs, team] = await Promise.all([
        adminApi<{ categories: AdminCategory[] }>("/api/admin/categories"),
        adminApi<{ services: AdminService[]; photoStorageReady: boolean }>("/api/admin/services"),
        adminApi<{ bundles: AdminBundle[] }>("/api/admin/bundles"),
        adminApi<{ technicians: AdminTechnician[] }>("/api/admin/technicians"),
      ]);
      setCategories(catalog.categories); setServices(list.services); setPhotosReady(list.photoStorageReady);
      setBundles(packs.bundles); setTechnicians(team.technicians);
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

  /** Swaps a service with its neighbour; the list order is the order clients see. */
  function move(list: AdminService[], index: number, direction: -1 | 1) {
    if (!list[index + direction]) return;
    const ordered = list.map((item, position) => ({ id: item.id, sortOrder: (position + 1) * 10 }));
    [ordered[index].sortOrder, ordered[index + direction].sortOrder] = [ordered[index + direction].sortOrder, ordered[index].sortOrder];
    void run(() => Promise.all(ordered.map((item) => adminApi("/api/admin/services", json("PATCH", item)))));
  }

  async function saveService(event: React.FormEvent) {
    event.preventDefault();
    if (!draft) return;
    const body = { name: draft.name, categoryId: draft.categoryId, description: draft.description.trim() || null, durationMinutes: draft.durationMinutes, priceCents: cents(draft.price), active: draft.active };
    let savedId = draft.id;
    const ok = await run(async () => {
      if (draft.id) await adminApi("/api/admin/services", json("PATCH", { id: draft.id, ...body }));
      else savedId = (await adminApi<{ service: { id: string } }>("/api/admin/services", json("POST", body))).service.id;
    }, draft.id ? "Servicio guardado." : "Servicio creado. Ahora puedes agregarle fotos.");
    if (ok) setDraft({ ...draft, id: savedId });
  }

  async function saveBundle(event: React.FormEvent) {
    event.preventDefault();
    if (!bundleDraft) return;
    if (bundleDraft.serviceIds.length < 2) { setError("Elige al menos dos servicios para el paquete."); return; }
    const body = { name: bundleDraft.name, description: bundleDraft.description.trim() || null, priceCents: cents(bundleDraft.price), serviceIds: bundleDraft.serviceIds, active: bundleDraft.active };
    const ok = await run(async () => {
      if (bundleDraft.id) await adminApi("/api/admin/bundles", json("PATCH", { id: bundleDraft.id, ...body }));
      else await adminApi("/api/admin/bundles", json("POST", body));
    }, "Paquete guardado.");
    if (ok) setBundleDraft(null);
  }

  async function addPhotos(serviceId: string, files: FileList | null) {
    const room = MAX_PHOTOS - (services.find((item) => item.id === serviceId)?.photos.length ?? 0);
    const chosen = [...(files ?? [])].slice(0, room);
    if (!chosen.length) return;
    setError(""); setNotice("");
    try {
      await uploadPhotos(chosen, "/api/admin/services/photos", { serviceId }, setUploading);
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
  const servicesIn = (id: string) => services.filter((service) => service.categoryId === id);
  const mainOf = (service: AdminService) => {
    const category = categories.find((item) => item.id === service.categoryId);
    return category?.parentId ?? category?.id ?? "";
  };
  const categoryName = (id: string) => {
    const category = categories.find((item) => item.id === id);
    const parent = category?.parentId ? categories.find((item) => item.id === category.parentId) : null;
    return parent ? `${parent.name} › ${category?.name}` : category?.name ?? "";
  };
  const bookable = (id: string) => technicians.some((technician) => technician.active && technician.schedules.length && technician.services.some((item) => item.serviceId === id));
  const editing = draft?.id ? services.find((service) => service.id === draft.id) : null;
  const newDraft = (): ServiceDraft => ({ name: "", categoryId: tops[0]?.id ?? "", description: "", durationMinutes: 60, price: "", active: true });
  const editDraft = (service: AdminService): ServiceDraft => ({
    id: service.id, name: service.name, categoryId: service.categoryId, description: service.description || "", durationMinutes: service.durationMinutes, price: pesos(service.priceCents), active: service.active,
  });
  const bundleFacts = (serviceIds: string[]) => {
    const parts = serviceIds.map((id) => services.find((service) => service.id === id)).filter((service): service is AdminService => Boolean(service));
    const groups = new Set(parts.map(mainOf));
    return {
      regular: parts.reduce((total, part) => total + part.priceCents, 0),
      minutes: visitMinutes(parts.map((part) => ({ durationMinutes: part.durationMinutes, groupKey: mainOf(part) }))),
      together: groups.size > 1,
      names: parts.map((part) => part.name).join(" + "),
    };
  };

  const serviceList = (list: AdminService[]) => (
    <ul className="catalog-services">
      {list.map((service, index) => (
        <li key={service.id} className={service.active ? "" : "muted"}>
          {service.photos[0] ? <img src={service.photos[0].url} alt="" className="catalog-thumb" /> : <span className="catalog-thumb empty" aria-hidden="true" />}
          <div className="catalog-service-text">
            <strong>{service.name}</strong>
            <small>{length(service.durationMinutes)} · {cash(service.priceCents)}</small>
            <small>{service.photos.length ? `${service.photos.length} ${service.photos.length === 1 ? "foto" : "fotos"}` : "Sin fotos"}{service.active ? "" : ", oculto"}{bookable(service.id) ? "" : ", nadie lo realiza"}</small>
          </div>
          <div className="row-actions">
            <button type="button" className="icon-button" disabled={!index} onClick={() => move(list, index, -1)} aria-label={`Subir ${service.name}`}>↑</button>
            <button type="button" className="icon-button" disabled={index === list.length - 1} onClick={() => move(list, index, 1)} aria-label={`Bajar ${service.name}`}>↓</button>
            <button type="button" className="button secondary small" onClick={() => setDraft(editDraft(service))}>Editar</button>
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="admin-section">
      <div className="section-toolbar">
        <div><h2>Servicios</h2><p>Tu menú y tus paquetes. Las categorías se crean en Configuración.</p></div>
        {tops.length ? (
          <div className="row-actions">
            <button type="button" className="button" onClick={() => setDraft(newDraft())}>+ Nuevo servicio</button>
            {services.length >= 2 ? <button type="button" className="button secondary" onClick={() => setBundleDraft({ name: "", description: "", price: "", serviceIds: [], active: true })}>+ Nuevo paquete</button> : null}
          </div>
        ) : null}
      </div>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {!photosReady ? <div className="notice notice-warm">Las fotos aún no están conectadas. Cuando agreguemos la clave de Supabase en Railway podrás subirlas desde tu teléfono.</div> : null}
      {services.filter((service) => service.active && !bookable(service.id)).map((service) => (
        <div className="notice notice-warm" key={service.id}>Nadie con horario realiza «{service.name}», así que tus clientas no lo ven. Revisa en Equipo quién lo hace y sus horarios.</div>
      ))}

      {!tops.length ? (
        <div className="empty-state"><strong>Primero crea tus categorías</strong><span>Ve a Configuración › Categorías y crea, por ejemplo, «Manos» y «Pies». Después vuelve aquí para agregar servicios.</span></div>
      ) : null}

      {tops.map((top) => {
        const direct = servicesIn(top.id);
        const subs = subsOf(top.id).filter((sub) => servicesIn(sub.id).length);
        return (
          <section className={`panel catalog-category ${top.active ? "" : "muted"}`} key={top.id}>
            <header className="catalog-head"><h3>{top.name}{top.active ? "" : " (oculta)"}</h3></header>
            {direct.length ? serviceList(direct) : null}
            {subs.map((sub) => (
              <div className={`catalog-sub ${sub.active ? "" : "muted"}`} key={sub.id}>
                <header className="catalog-head"><h4>{sub.name}{sub.active ? "" : " (oculta)"}</h4></header>
                {serviceList(servicesIn(sub.id))}
              </div>
            ))}
            {!direct.length && !subs.length ? <p className="muted">Aún no hay servicios en {top.name}.</p> : null}
          </section>
        );
      })}

      {tops.length ? (
        <section className="panel catalog-category" aria-labelledby="bundles-title">
          <header className="catalog-head"><h3 id="bundles-title">Paquetes</h3></header>
          <p className="muted">Servicios que se reservan juntos a un precio especial. Si son de categorías distintas (Manos y Pies), se hacen al mismo tiempo.</p>
          {!bundles.length ? <p className="muted">Aún no tienes paquetes.</p> : (
            <ul className="catalog-services">
              {bundles.map((bundle) => {
                const facts = bundleFacts(bundle.serviceIds);
                return (
                  <li key={bundle.id} className={bundle.active ? "" : "muted"}>
                    <span className="catalog-thumb empty" aria-hidden="true" />
                    <div className="catalog-service-text">
                      <strong>{bundle.name}</strong>
                      <small>{facts.names}</small>
                      <small>{length(facts.minutes)}{facts.together ? " (al mismo tiempo)" : ""} · {cash(bundle.priceCents)}{facts.regular > bundle.priceCents ? `, por separado ${cash(facts.regular)}` : ""}{bundle.active ? "" : ", oculto"}</small>
                    </div>
                    <div className="row-actions">
                      <button type="button" className="button secondary small" onClick={() => setBundleDraft({ id: bundle.id, name: bundle.name, description: bundle.description || "", price: pesos(bundle.priceCents), serviceIds: bundle.serviceIds, active: bundle.active })}>Editar</button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      ) : null}

      {draft ? (
        <div className="drawer" role="dialog" aria-modal="true" aria-label={draft.id ? "Editar servicio" : "Nuevo servicio"}>
          <form className="panel form-stack drawer-panel" onSubmit={saveService}>
            <div className="panel-title"><h3>{draft.id ? "Editar servicio" : "Nuevo servicio"}</h3><button type="button" className="icon-button" onClick={() => setDraft(null)} aria-label="Cerrar">×</button></div>
            <label>Nombre<input value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} required minLength={2} maxLength={100} placeholder="Por ejemplo, Gelish" /></label>
            <label>Categoría
              <select value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })} required>
                {tops.flatMap((top) => [top, ...subsOf(top.id)]).map((category) => <option value={category.id} key={category.id}>{categoryName(category.id)}</option>)}
              </select>
            </label>
            <div className="field-grid two-columns">
              <label>Precio ($)<input type="number" min={0} step="0.01" inputMode="decimal" value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} required /></label>
              <label>Duración
                <select value={draft.durationMinutes} onChange={(event) => setDraft({ ...draft, durationMinutes: Number(event.target.value) })}>
                  {[...new Set([...DURATIONS, draft.durationMinutes])].sort((a, b) => a - b).map((minutes) => <option value={minutes} key={minutes}>{length(minutes)}</option>)}
                </select>
              </label>
            </div>
            <label>Descripción corta (opcional)<textarea value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} maxLength={500} rows={2} placeholder="Qué incluye, en una frase" /></label>
            <label className="checkbox-row"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>Visible para clientas</span></label>
            <button className="button">{draft.id ? "Guardar cambios" : "Crear servicio"}</button>
            {!draft.id ? <p className="muted">Todo tu equipo podrá hacerlo. Si alguien no lo hace, quítalo en Equipo.</p> : null}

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
            ) : null}
            {editing ? (
              <button type="button" className="button danger-ghost small" onClick={() => void run(() => adminApi("/api/admin/services", json("DELETE", { id: editing.id })), "Servicio eliminado.").then((ok) => ok && setDraft(null))}>Eliminar servicio</button>
            ) : null}
          </form>
        </div>
      ) : null}

      {bundleDraft ? (() => {
        const facts = bundleFacts(bundleDraft.serviceIds);
        return (
          <div className="drawer" role="dialog" aria-modal="true" aria-label={bundleDraft.id ? "Editar paquete" : "Nuevo paquete"}>
            <form className="panel form-stack drawer-panel" onSubmit={saveBundle}>
              <div className="panel-title"><h3>{bundleDraft.id ? "Editar paquete" : "Nuevo paquete"}</h3><button type="button" className="icon-button" onClick={() => setBundleDraft(null)} aria-label="Cerrar">×</button></div>
              <label>Nombre<input value={bundleDraft.name} onChange={(event) => setBundleDraft({ ...bundleDraft, name: event.target.value })} required minLength={2} maxLength={100} placeholder="Por ejemplo, Manos y pies" /></label>
              <fieldset className="checkbox-group">
                <legend>Servicios del paquete</legend>
                {tops.map((top) => {
                  const list = [top, ...subsOf(top.id)].flatMap((category) => servicesIn(category.id));
                  if (!list.length) return null;
                  return (
                    <div key={top.id} className="bundle-pick">
                      <strong>{top.name}</strong>
                      <div className="bundle-chips">
                        {list.map((service) => {
                          const checked = bundleDraft.serviceIds.includes(service.id);
                          return (
                            <label className={`chip ${checked ? "on" : ""}`} key={service.id}>
                              <input type="checkbox" checked={checked} onChange={(event) => setBundleDraft({ ...bundleDraft, serviceIds: event.target.checked ? [...bundleDraft.serviceIds, service.id] : bundleDraft.serviceIds.filter((id) => id !== service.id) })} />
                              <span>{service.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </fieldset>
              <label>Precio del paquete ($)<input type="number" min={0} step="0.01" inputMode="decimal" value={bundleDraft.price} onChange={(event) => setBundleDraft({ ...bundleDraft, price: event.target.value })} required /></label>
              {bundleDraft.serviceIds.length ? (
                <p className="muted" role="status">Por separado: {cash(facts.regular)}. Duración: {length(facts.minutes)}{facts.together ? ", porque se hacen al mismo tiempo con dos especialistas" : ""}.</p>
              ) : null}
              <label>Descripción corta (opcional)<textarea value={bundleDraft.description} onChange={(event) => setBundleDraft({ ...bundleDraft, description: event.target.value })} maxLength={500} rows={2} /></label>
              <label className="checkbox-row"><input type="checkbox" checked={bundleDraft.active} onChange={(event) => setBundleDraft({ ...bundleDraft, active: event.target.checked })} /><span>Visible para clientas</span></label>
              <button className="button">{bundleDraft.id ? "Guardar cambios" : "Crear paquete"}</button>
              {bundleDraft.id ? (
                <button type="button" className="button danger-ghost small" onClick={() => void run(() => adminApi("/api/admin/bundles", json("DELETE", { id: bundleDraft.id })), "Paquete eliminado.").then((ok) => ok && setBundleDraft(null))}>Eliminar paquete</button>
              ) : null}
            </form>
          </div>
        );
      })() : null}
    </div>
  );
}
