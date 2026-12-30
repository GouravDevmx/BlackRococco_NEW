"use client";

import { useCallback, useState } from "react";
import { visitMinutes } from "@/lib/booking/pricing";
import { isRemovalService, visitGroupKey } from "@/lib/catalog";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi, money } from "./api";
import { uploadPhotos } from "./photo-resize";
import AdminMenuEnglish from "./AdminMenuEnglish";
import type { AdminBundle, AdminCategory, AdminExtra, AdminService, AdminSubcategory, AdminTechnician } from "./types";

const MAX_PHOTOS = 6;
/** `subcategoryId` is "" for none. */
type ServiceDraft = {
  id?: string; name: string; categoryId: string; subcategoryId: string; description: string; durationMinutes: number; price: string; active: boolean;
  /** 1.12: cleanup after, order in the visit, can share the visit with another area, specialists' own times. */
  bufferMinutes: number; stage: number; parallelOk: boolean; technicianDurations: Record<string, string>;
  /** 1.14: days to invite the client back ("" = never). */
  rebookDays: string;
};
type BundleDraft = { id?: string; name: string; description: string; price: string; serviceIds: string[]; active: boolean };
type ExtraDraft = { id?: string; name: string; description: string; price: string; minutes: number; wholeVisit: boolean; serviceIds: string[]; active: boolean };
/** Minutes an extra can add: none (a drink) up to two hours. */
const EXTRA_MINUTES = [0, 5, 10, 15, 20, 25, 30, 45, 60, 75, 90, 120];
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const pesos = (cents: number) => (cents / 100).toString();
const cents = (value: string) => Math.round(Number(value || 0) * 100);
const length = (total: number) => (total < 60 ? `${total} min` : `${Math.floor(total / 60)} h${total % 60 ? ` ${total % 60} min` : ""}`);
/** Durations offered when creating a service: every 15 minutes up to 6 hours. */
const DURATIONS = Array.from({ length: 24 }, (_, index) => (index + 1) * 15);

export default function AdminCatalog({ locale, currency }: { locale: string; currency: string }) {
  const [categories, setCategories] = useState<AdminCategory[]>([]);
  const [subcategories, setSubcategories] = useState<AdminSubcategory[]>([]);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [services, setServices] = useState<AdminService[]>([]);
  const [bundles, setBundles] = useState<AdminBundle[]>([]);
  const [technicians, setTechnicians] = useState<AdminTechnician[]>([]);
  const [photosReady, setPhotosReady] = useState(true);
  const [draft, setDraft] = useState<ServiceDraft | null>(null);
  const [bundleDraft, setBundleDraft] = useState<BundleDraft | null>(null);
  const [extras, setExtras] = useState<AdminExtra[]>([]);
  const [extraDraft, setExtraDraft] = useState<ExtraDraft | null>(null);
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const cash = (value: number) => money(value, locale, currency);

  const load = useCallback(async () => {
    try {
      const [catalog, subs, list, packs, team, extraList] = await Promise.all([
        adminApi<{ categories: AdminCategory[] }>("/api/admin/categories"),
        adminApi<{ subcategories: AdminSubcategory[] }>("/api/admin/subcategories"),
        adminApi<{ services: AdminService[]; photoStorageReady: boolean }>("/api/admin/services"),
        adminApi<{ bundles: AdminBundle[] }>("/api/admin/bundles"),
        adminApi<{ technicians: AdminTechnician[] }>("/api/admin/technicians"),
        adminApi<{ extras: AdminExtra[] }>("/api/admin/extras"),
      ]);
      setCategories(catalog.categories); setSubcategories(subs.subcategories); setServices(list.services); setPhotosReady(list.photoStorageReady);
      setBundles(packs.bundles); setTechnicians(team.technicians); setExtras(extraList.extras);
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
    const technicianDurations = Object.fromEntries(Object.entries(draft.technicianDurations).map(([id, minutes]) => [id, minutes ? Number(minutes) : null]));
    const body = {
      name: draft.name, categoryId: draft.categoryId, subcategoryId: draft.subcategoryId || null, description: draft.description.trim() || null,
      durationMinutes: draft.durationMinutes, priceCents: cents(draft.price), active: draft.active,
      bufferMinutes: draft.bufferMinutes, stage: draft.stage, parallelOk: draft.parallelOk, technicianDurations,
      rebookDays: draft.rebookDays ? Number(draft.rebookDays) : null,
    };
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

  async function saveExtra(event: React.FormEvent) {
    event.preventDefault();
    if (!extraDraft) return;
    if (extraDraft.active && !extraDraft.wholeVisit && !extraDraft.serviceIds.length) { setError("Elige con qué servicios se ofrece este extra, o márcalo para toda la visita."); return; }
    const body = {
      name: extraDraft.name, description: extraDraft.description.trim() || null, priceCents: cents(extraDraft.price),
      durationMinutes: extraDraft.minutes, wholeVisit: extraDraft.wholeVisit, serviceIds: extraDraft.wholeVisit ? [] : extraDraft.serviceIds, active: extraDraft.active,
    };
    const ok = await run(async () => {
      if (extraDraft.id) await adminApi("/api/admin/extras", json("PATCH", { id: extraDraft.id, ...body }));
      else await adminApi("/api/admin/extras", json("POST", body));
    }, "Extra guardado.");
    if (ok) setExtraDraft(null);
  }

  /** Swaps an extra with its neighbour: the order clients see on the booking page. */
  function moveExtra(index: number, direction: -1 | 1) {
    if (!extras[index + direction]) return;
    const ordered = extras.map((item, position) => ({ id: item.id, sortOrder: (position + 1) * 10 }));
    [ordered[index].sortOrder, ordered[index + direction].sortOrder] = [ordered[index + direction].sortOrder, ordered[index].sortOrder];
    void run(() => Promise.all(ordered.map((item) => adminApi("/api/admin/extras", json("PATCH", item)))));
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

  const servicesIn = (id: string) => services.filter((service) => service.categoryId === id);
  // The part of a visit a service belongs to (its category's body area), as booking plans it.
  const mainOf = (service: AdminService) => {
    const category = categories.find((item) => item.id === service.categoryId);
    return category ? visitGroupKey(category) : service.categoryId;
  };
  /** A category's services grouped by subcategory, in the subcategories' order; those without one first. */
  const groupsOf = (categoryId: string) => {
    const list = servicesIn(categoryId);
    return [
      { sub: null as AdminSubcategory | null, services: list.filter((service) => !service.subcategoryId) },
      ...subcategories.map((sub) => ({ sub, services: list.filter((service) => service.subcategoryId === sub.id) })),
    ].filter((group) => group.services.length);
  };
  const bookable = (id: string) => technicians.some((technician) => technician.active && technician.schedules.length && technician.services.some((item) => item.serviceId === id));
  const editing = draft?.id ? services.find((service) => service.id === draft.id) : null;
  const newDraft = (categoryId = categories[0]?.id ?? ""): ServiceDraft => ({ name: "", categoryId, subcategoryId: "", description: "", durationMinutes: 60, price: "", active: true, bufferMinutes: 0, stage: 2, parallelOk: true, technicianDurations: {}, rebookDays: "" });
  const editDraft = (service: AdminService): ServiceDraft => ({
    id: service.id, name: service.name, categoryId: service.categoryId, subcategoryId: service.subcategoryId ?? "", description: service.description || "", durationMinutes: service.durationMinutes, price: pesos(service.priceCents), active: service.active,
    bufferMinutes: service.bufferMinutes ?? 0, stage: service.stage ?? 2, parallelOk: service.parallelOk ?? true,
    rebookDays: service.rebookDays ? String(service.rebookDays) : "",
    technicianDurations: Object.fromEntries(Object.entries(service.technicianDurations ?? {}).map(([id, minutes]) => [id, String(minutes)])),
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
            <button type="button" className="button secondary small" onClick={() => { setConfirmDelete(false); setDraft(editDraft(service)); }}>Editar</button>
          </div>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="admin-section">
      <div className="section-toolbar">
        <div><h2>Servicios</h2><p>Tu menú, tus paquetes y los extras de la reserva. Las categorías y subcategorías se crean en Configuración.</p></div>
        {categories.length ? (
          <div className="row-actions">
            <button type="button" className="button" onClick={() => { setConfirmDelete(false); setDraft(newDraft()); }}>+ Nuevo servicio</button>
            {services.length >= 2 ? <button type="button" className="button secondary" onClick={() => setBundleDraft({ name: "", description: "", price: "", serviceIds: [], active: true })}>+ Nuevo paquete</button> : null}
            {services.length ? <button type="button" className="button secondary" onClick={() => setExtraDraft({ name: "", description: "", price: "", minutes: 15, wholeVisit: false, serviceIds: [], active: true })}>+ Nuevo extra</button> : null}
          </div>
        ) : null}
      </div>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {!photosReady ? <div className="notice notice-warm">Las fotos aún no están conectadas. Cuando agreguemos la clave de Supabase en Railway podrás subirlas desde tu teléfono.</div> : null}
      {services.filter((service) => service.active && !bookable(service.id)).map((service) => (
        <div className="notice notice-warm" key={service.id}>Nadie con horario realiza «{service.name}», así que tus clientas no lo ven. Revisa en Equipo quién lo hace y sus horarios.</div>
      ))}

      {!categories.length ? (
        <div className="empty-state"><strong>Primero crea tus categorías</strong><span>Ve a Configuración › Categorías y crea, por ejemplo, «Manos» y «Pies». Después vuelve aquí para agregar servicios.</span></div>
      ) : null}

      {categories.map((category) => {
        const groups = groupsOf(category.id);
        return (
          <section className={`panel catalog-category ${category.active ? "" : "muted"}`} key={category.id}>
            <header className="catalog-head">
              <h3>{category.name}{category.active ? "" : " (oculta)"}</h3>
              <button type="button" className="text-button small" onClick={() => { setConfirmDelete(false); setDraft(newDraft(category.id)); }}>+ Servicio en {category.name}</button>
            </header>
            {groups.map((group) => group.sub ? (
              <div className={`catalog-sub ${group.sub.active ? "" : "muted"}`} key={group.sub.id}>
                <header className="catalog-head"><h4>{group.sub.name}{group.sub.active ? "" : " (oculta)"}</h4></header>
                {serviceList(group.services)}
              </div>
            ) : <div key="direct">{serviceList(group.services)}</div>)}
            {!groups.length ? <p className="muted">Aún no hay servicios en {category.name}.</p> : null}
          </section>
        );
      })}

      {categories.length ? (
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

      {categories.length ? (
        <section className="panel catalog-category" aria-labelledby="extras-title">
          <header className="catalog-head">
            <h3 id="extras-title">Extras (solo en la reserva)</h3>
            {services.length ? <button type="button" className="text-button small" onClick={() => setExtraDraft({ name: "", description: "", price: "", minutes: 15, wholeVisit: false, serviceIds: [], active: true })}>+ Extra</button> : null}
          </header>
          <p className="muted">Se agregan con casillas en la página de reserva, antes de elegir la hora: suman su precio y su tiempo a la visita. No aparecen en la página de inicio.</p>
          {!extras.length ? <p className="muted">Aún no tienes extras. Por ejemplo: retiro de gel, diseño a mano alzada, masaje de cabeza o una bebida.</p> : (
            <ul className="catalog-services">
              {extras.map((extra, index) => {
                const names = extra.serviceIds.map((id) => services.find((service) => service.id === id)?.name).filter(Boolean);
                return (
                  <li key={extra.id} className={extra.active ? "" : "muted"} data-extra-row={extra.name}>
                    <span className="catalog-thumb empty" aria-hidden="true" />
                    <div className="catalog-service-text">
                      <strong>{extra.name}</strong>
                      <small>{extra.wholeVisit ? "Para toda la visita (una vez)" : names.length ? `Con ${names.length > 3 ? `${names.slice(0, 3).join(", ")} y ${names.length - 3} más` : names.join(", ")}` : "Sin servicios elegidos"}</small>
                      <small>{extra.priceCents ? `+${cash(extra.priceCents)}` : "Sin costo"} · {extra.durationMinutes ? `+${length(extra.durationMinutes)}` : "sin tiempo extra"}{extra.active ? "" : ", oculto"}</small>
                    </div>
                    <div className="row-actions">
                      <button type="button" className="icon-button" disabled={index === 0} onClick={() => moveExtra(index, -1)} aria-label={`Subir ${extra.name}`}>↑</button>
                      <button type="button" className="icon-button" disabled={index === extras.length - 1} onClick={() => moveExtra(index, 1)} aria-label={`Bajar ${extra.name}`}>↓</button>
                      <button type="button" className="button secondary small" onClick={() => setExtraDraft({ id: extra.id, name: extra.name, description: extra.description || "", price: pesos(extra.priceCents), minutes: extra.durationMinutes, wholeVisit: extra.wholeVisit, serviceIds: extra.serviceIds, active: extra.active })}>Editar</button>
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
            <label>Nombre<input value={draft.name} onChange={(event) => {
              const name = event.target.value;
              // A new gel service suggests inviting the client back at 3 weeks (it can be changed below).
              const gel = !draft.id && /\bgel/i.test(name) && !isRemovalService(name);
              const wasSuggested = !draft.id && draft.rebookDays === "21" && /\bgel/i.test(draft.name) && !isRemovalService(draft.name);
              setDraft({ ...draft, name, rebookDays: gel && !draft.rebookDays ? "21" : !gel && wasSuggested ? "" : draft.rebookDays });
            }} required minLength={2} maxLength={100} placeholder="Por ejemplo, Gelish" /></label>
            <div className="field-grid two-columns">
              <label>Categoría
                <select value={draft.categoryId} onChange={(event) => setDraft({ ...draft, categoryId: event.target.value })} required>
                  {categories.map((category) => <option value={category.id} key={category.id}>{category.name}{category.active ? "" : " (oculta)"}</option>)}
                </select>
              </label>
              <label>Subcategoría
                <select value={draft.subcategoryId} onChange={(event) => setDraft({ ...draft, subcategoryId: event.target.value })}>
                  <option value="">Sin subcategoría</option>
                  {subcategories.map((sub) => <option value={sub.id} key={sub.id}>{sub.name}{sub.active ? "" : " (oculta)"}</option>)}
                </select>
              </label>
            </div>
            <div className="field-grid two-columns">
              <label>Precio ($)<input type="number" min={0} step="0.01" inputMode="decimal" value={draft.price} onChange={(event) => setDraft({ ...draft, price: event.target.value })} required /></label>
              <label>Duración
                <select value={draft.durationMinutes} onChange={(event) => setDraft({ ...draft, durationMinutes: Number(event.target.value) })}>
                  {[...new Set([...DURATIONS, draft.durationMinutes])].sort((a, b) => a - b).map((minutes) => <option value={minutes} key={minutes}>{length(minutes)}</option>)}
                </select>
              </label>
            </div>
            <label>Descripción (opcional)<textarea aria-describedby="service-description-help" value={draft.description} onChange={(event) => setDraft({ ...draft, description: event.target.value })} maxLength={1200} rows={7} placeholder={"Resumen en una frase\n\n- Una cosa que incluye\n- Otra cosa que incluye\n\nCuánto dura o para quién es"} /></label>
            <small id="service-description-help">La primera línea sale en las tarjetas. Las líneas que empiezan con «-» salen como «Qué incluye» en la ventana de detalles.</small>
            <label className="checkbox-row"><input type="checkbox" checked={draft.active} onChange={(event) => setDraft({ ...draft, active: event.target.checked })} /><span>Visible para clientas</span></label>
            <details className="service-smart" open={draft.bufferMinutes > 0 || draft.stage !== 2 || !draft.parallelOk || Boolean(draft.rebookDays) || Object.values(draft.technicianDurations).some(Boolean)}>
              <summary>Cómo se agenda</summary>
              <div className="field-grid two-columns">
                <label>Limpieza después
                  <select value={draft.bufferMinutes} onChange={(event) => setDraft({ ...draft, bufferMinutes: Number(event.target.value) })}>
                    {[0, 5, 10, 15, 20, 30].map((minutes) => <option value={minutes} key={minutes}>{minutes ? `${minutes} min` : "Sin limpieza"}</option>)}
                  </select>
                </label>
                <label>Orden en la cita
                  <select value={draft.stage} onChange={(event) => setDraft({ ...draft, stage: Number(event.target.value) })}>
                    <option value={1}>Primero (retiro)</option>
                    <option value={2}>Servicio principal</option>
                    <option value={3}>Al final (arte, extras)</option>
                  </select>
                </label>
              </div>
              <p className="muted">La limpieza no se le muestra a la clienta: solo aparta a la especialista después del servicio.</p>
              <label>Invitar a volver
                <select value={draft.rebookDays} onChange={(event) => setDraft({ ...draft, rebookDays: event.target.value })}>
                  <option value="">No invitar</option>
                  {[14, 21, 28, 35, 42, 56].map((days) => <option value={days} key={days}>{days % 7 === 0 ? `A las ${days / 7} semanas` : `A los ${days} días`}</option>)}
                </select>
              </label>
              <p className="muted">Ese día aparece en Mensajes un WhatsApp listo para invitarla a reservar de nuevo, si aún no tiene otra cita.</p>
              <label className="checkbox-row"><input type="checkbox" checked={draft.parallelOk} onChange={(event) => setDraft({ ...draft, parallelOk: event.target.checked })} /><span>Se puede hacer al mismo tiempo que otra zona (por ejemplo, manos mientras le hacen pies)</span></label>
              {technicians.filter((technician) => technician.active).length ? (
                <fieldset className="tech-durations">
                  <legend>Tiempo de cada especialista (si no es el de arriba)</legend>
                  {technicians.filter((technician) => technician.active).map((technician) => (
                    <label key={technician.id}>{technician.name}
                      <select value={draft.technicianDurations[technician.id] ?? ""} onChange={(event) => setDraft({ ...draft, technicianDurations: { ...draft.technicianDurations, [technician.id]: event.target.value } })}>
                        <option value="">Igual: {length(draft.durationMinutes)}</option>
                        {DURATIONS.filter((minutes) => minutes !== draft.durationMinutes).map((minutes) => <option value={minutes} key={minutes}>{length(minutes)}</option>)}
                      </select>
                    </label>
                  ))}
                </fieldset>
              ) : null}
            </details>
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
            {editing && !confirmDelete ? (
              <button type="button" className="button danger-ghost small" onClick={() => setConfirmDelete(true)}>Eliminar servicio</button>
            ) : null}
            {editing && confirmDelete ? (
              <div className="confirm-row" role="group" aria-label="Confirmar eliminación">
                <span>¿Eliminar «{editing.name}»? Las citas que ya tiene lo seguirán mostrando.</span>
                <button type="button" className="button danger small" onClick={() => void run(async () => {
                  const result = await adminApi<{ archived: boolean }>("/api/admin/services", json("DELETE", { id: editing.id }));
                  setConfirmDelete(false);
                  return result;
                }, "Servicio eliminado.").then((ok) => ok && setDraft(null))}>Sí, eliminar</button>
                <button type="button" className="button ghost small" onClick={() => setConfirmDelete(false)}>Cancelar</button>
              </div>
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
                {categories.map((category) => {
                  const list = groupsOf(category.id).flatMap((group) => group.services);
                  if (!list.length) return null;
                  return (
                    <div key={category.id} className="bundle-pick">
                      <strong>{category.name}</strong>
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

      {extraDraft ? (
        <div className="drawer" role="dialog" aria-modal="true" aria-label={extraDraft.id ? "Editar extra" : "Nuevo extra"}>
          <form className="panel form-stack drawer-panel" onSubmit={saveExtra}>
            <div className="panel-title"><h3>{extraDraft.id ? "Editar extra" : "Nuevo extra"}</h3><button type="button" className="icon-button" onClick={() => setExtraDraft(null)} aria-label="Cerrar">×</button></div>
            <label>Nombre<input value={extraDraft.name} onChange={(event) => setExtraDraft({ ...extraDraft, name: event.target.value })} required minLength={2} maxLength={80} placeholder="Por ejemplo, Retiro de gel" /></label>
            <div className="field-grid two-columns">
              <label>Precio extra ($)<input type="number" min={0} step="0.01" inputMode="decimal" value={extraDraft.price} onChange={(event) => setExtraDraft({ ...extraDraft, price: event.target.value })} required /></label>
              <label>Tiempo extra
                <select value={extraDraft.minutes} onChange={(event) => setExtraDraft({ ...extraDraft, minutes: Number(event.target.value) })}>
                  {[...new Set([...EXTRA_MINUTES, extraDraft.minutes])].sort((a, b) => a - b).map((value) => <option key={value} value={value}>{value ? `+${length(value)}` : "Sin tiempo extra"}</option>)}
                </select>
              </label>
            </div>
            <fieldset className="checkbox-group">
              <legend>¿Con qué se ofrece?</legend>
              <label className="checkbox-row"><input type="radio" name="extra-scope" checked={!extraDraft.wholeVisit} onChange={() => setExtraDraft({ ...extraDraft, wholeVisit: false })} /><span>Con algunos servicios (aparece debajo de cada uno)</span></label>
              <label className="checkbox-row"><input type="radio" name="extra-scope" checked={extraDraft.wholeVisit} onChange={() => setExtraDraft({ ...extraDraft, wholeVisit: true })} /><span>Para toda la visita, una vez (masaje, bebida)</span></label>
            </fieldset>
            {!extraDraft.wholeVisit ? (
              <fieldset className="checkbox-group">
                <legend>Se ofrece con</legend>
                {categories.map((category) => {
                  const list = groupsOf(category.id).flatMap((group) => group.services);
                  if (!list.length) return null;
                  const all = list.every((service) => extraDraft.serviceIds.includes(service.id));
                  return (
                    <div key={category.id} className="bundle-pick">
                      <strong>{category.name} <button type="button" className="text-button small" onClick={() => setExtraDraft({ ...extraDraft, serviceIds: all ? extraDraft.serviceIds.filter((id) => !list.some((service) => service.id === id)) : [...new Set([...extraDraft.serviceIds, ...list.map((service) => service.id)])] })}>{all ? `Quitar todos de ${category.name}` : `Todos de ${category.name}`}</button></strong>
                      <div className="bundle-chips">
                        {list.map((service) => {
                          const checked = extraDraft.serviceIds.includes(service.id);
                          return (
                            <label className={`chip ${checked ? "on" : ""}`} key={service.id}>
                              <input type="checkbox" checked={checked} onChange={(event) => setExtraDraft({ ...extraDraft, serviceIds: event.target.checked ? [...extraDraft.serviceIds, service.id] : extraDraft.serviceIds.filter((id) => id !== service.id) })} />
                              <span>{service.name}</span>
                            </label>
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
              </fieldset>
            ) : null}
            <label>Nota corta para la clienta (opcional)<textarea value={extraDraft.description} onChange={(event) => setExtraDraft({ ...extraDraft, description: event.target.value })} maxLength={300} rows={2} placeholder="Por ejemplo, Si traes gel de otro salón" /></label>
            <label className="checkbox-row"><input type="checkbox" checked={extraDraft.active} onChange={(event) => setExtraDraft({ ...extraDraft, active: event.target.checked })} /><span>Visible para clientas</span></label>
            <p className="muted">Las citas ya reservadas guardan el precio y el tiempo con que se vendió cada extra.</p>
            <button className="button">{extraDraft.id ? "Guardar cambios" : "Crear extra"}</button>
            {extraDraft.id ? (
              <button type="button" className="button danger-ghost small" onClick={() => void run(() => adminApi("/api/admin/extras", json("DELETE", { id: extraDraft.id })), "Extra eliminado.").then((ok) => ok && setExtraDraft(null))}>Eliminar extra</button>
            ) : null}
          </form>
        </div>
      ) : null}
      {/* 1.20: the English names of the menu, for the English pages. */}
      {categories.length ? <AdminMenuEnglish /> : null}
    </div>
  );
}
