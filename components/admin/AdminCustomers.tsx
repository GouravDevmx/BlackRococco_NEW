"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import ClientDiscounts from "./ClientDiscounts";
import { adminApi, money, statusLabels } from "./api";
import { userMessage } from "@/lib/user-message";

type CustomerListItem = {
  id: string;
  name: string;
  phone: string;
  phoneE164: string | null;
  email: string | null;
  appointmentCount: number;
  anticipoPaid?: boolean;
  lastAppointment: { startAt: string; status: string; bookedServiceName: string } | null;
};
type Photo = { id: string; kind: string; width: number; height: number; url: string | null };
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
  anticipoPaid: boolean;
  anticipoCents: number;
  anticipoChangedAt: string | null;
  favoriteDrink: string | null;
  nailShape: string | null;
  nailLength: string | null;
  favoriteColors: string | null;
  styleNotes: string | null;
  photoConsent: boolean;
  anticipoEvents: { id: string; paid: boolean; amountCents: number; note: string | null; reference: string | null; actorLabel: string; createdAt: string }[];
  appointments: {
    id: string;
    reference: string;
    startAt: string;
    status: string;
    bookedServiceName: string;
    bookedPriceCents: number;
    coveredByAnticipo: boolean;
    technician: { name: string };
    photos: Photo[];
  }[];
};
type Profile = Pick<CustomerDetail, "favoriteDrink" | "nailShape" | "nailLength" | "favoriteColors" | "styleNotes" | "allergies" | "photoConsent">;

const SHAPES = ["Almendra", "Cuadrada", "Squoval", "Redonda", "Ovalada", "Stiletto", "Ballerina"];
const LENGTHS = ["Corta", "Media", "Larga", "Extra larga"];
const DRINKS = ["Agua", "Café", "Capuchino", "Té", "Refresco", "Prosecco"];
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/**
 * Clientes: each client with her anticipo, her profile and her history of citas.
 * 1.17: the anticipo is one yes/no with a record of every change; the profile (drink, nail
 * shape and length, colors, style notes, before/after photos) is optional.
 */
export default function AdminCustomers({ locale, timezone, currency = "MXN", canPay = true }: { locale: string; timezone: string; currency?: string; canPay?: boolean }) {
  const [customers, setCustomers] = useState<CustomerListItem[]>([]);
  const [selected, setSelected] = useState<CustomerDetail | null>(null);
  // Opening her again reads her discounts again: she may have booked meanwhile.
  const [opened, setOpened] = useState(0);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [pages, setPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [anticipoAsk, setAnticipoAsk] = useState<{ paid: boolean; note: string } | null>(null);
  const [editing, setEditing] = useState<Profile | null>(null);
  const [saving, setSaving] = useState(false);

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
    setNotice(""); setAnticipoAsk(null); setEditing(null);
    try {
      const data = await adminApi<{ customer: CustomerDetail }>(`/api/admin/customers?id=${encodeURIComponent(id)}`);
      setSelected(data.customer);
      setOpened((count) => count + 1);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar el historial."));
    }
  }

  async function save(body: Record<string, unknown>, done: (confirmed: number) => string) {
    if (!selected) return;
    setSaving(true); setError(""); setNotice("");
    try {
      const data = await adminApi<{ customer: CustomerDetail; confirmed: number }>("/api/admin/customers", json("PATCH", { id: selected.id, ...body }));
      setSelected(data.customer);
      setCustomers((list) => list.map((item) => (item.id === data.customer.id ? { ...item, anticipoPaid: data.customer.anticipoPaid } : item)));
      setNotice(done(data.confirmed));
      setAnticipoAsk(null); setEditing(null);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar."));
    } finally {
      setSaving(false);
    }
  }

  const date = (value: string, style: Intl.DateTimeFormatOptions = { dateStyle: "medium" }) => new Intl.DateTimeFormat(locale, { timeZone: timezone, ...style }).format(new Date(value));
  const profileRows = (customer: CustomerDetail): [string, string][] => [
    ["Bebida", customer.favoriteDrink],
    ["Forma", customer.nailShape],
    ["Largo", customer.nailLength],
    ["Colores", customer.favoriteColors],
  ].filter((row): row is [string, string] => Boolean(row[1]));

  return (
    <div className="admin-section">
      <div className="section-toolbar"><div><h2>Clientes</h2><p>Cada clienta con su anticipo, sus gustos y su historial de citas.</p></div></div>
      <form className="filter-bar" onSubmit={(event) => { event.preventDefault(); setPage(1); load(); }}><label className="filter-search">Buscar<input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Nombre, teléfono o correo" /></label><button className="button secondary">Buscar</button></form>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      <div className="customer-layout">
        <div className="panel-list">
          {loading ? <div className="loading-card">Cargando clientes…</div> : null}
          {customers.map((customer) => (
            <button className={`list-row ${selected?.id === customer.id ? "selected" : ""}`} type="button" onClick={() => open(customer.id)} key={customer.id}>
              <span><strong>{customer.name}</strong><small>{customer.phone}{customer.email ? ` · ${customer.email}` : ""}</small>{customer.anticipoPaid ? <em className="anticipo-tag">Anticipo pagado</em> : null}</span>
              <span><strong>{customer.appointmentCount}</strong><small>{customer.appointmentCount === 1 ? "cita" : "citas"}</small></span>
            </button>
          ))}
          {!loading && !customers.length ? <div className="empty-state compact"><strong>Sin resultados</strong><span>Prueba otra búsqueda.</span></div> : null}
          {pages > 1 ? <div className="pagination"><button className="button secondary" disabled={page <= 1} onClick={() => setPage((value) => value - 1)}>Anterior</button><span>{page} / {pages}</span><button className="button secondary" disabled={page >= pages} onClick={() => setPage((value) => value + 1)}>Siguiente</button></div> : null}
        </div>
        <aside className="detail-panel customer-detail">
          {selected ? (
            <>
              <div className="detail-panel-head"><div><h3>{selected.name}</h3><p>{selected.phoneDisplay || selected.phone}</p></div><button className="icon-button" type="button" onClick={() => setSelected(null)} aria-label="Cerrar">×</button></div>
              {notice ? <div className="alert success" role="status">{notice}</div> : null}

              <section className={`anticipo-card ${selected.anticipoPaid ? "on" : ""}`} aria-label="Anticipo">
                <label className="checkbox-line">
                  <input type="checkbox" checked={anticipoAsk ? anticipoAsk.paid : selected.anticipoPaid} disabled={!canPay || saving}
                    onChange={(event) => setAnticipoAsk(event.target.checked === selected.anticipoPaid ? null : { paid: event.target.checked, note: "" })} />
                  <span><strong>Anticipo pagado</strong>{selected.anticipoPaid && selected.anticipoCents ? ` · ${money(selected.anticipoCents, locale, currency)}` : ""}</span>
                </label>
                <p className="muted">{selected.anticipoPaid
                  ? "Sus citas nuevas se confirman al reservar. En el salón paga el total."
                  : "Al reservar se le pide el anticipo para confirmar su cita."}</p>
                {anticipoAsk ? (
                  <div className="ask-box" role="group" aria-label={anticipoAsk.paid ? "Marcar anticipo pagado" : "Quitar anticipo"}>
                    <label>{anticipoAsk.paid ? "Nota (opcional)" : "Por qué se quita"}
                      <input value={anticipoAsk.note} autoFocus maxLength={300} onChange={(event) => setAnticipoAsk({ ...anticipoAsk, note: event.target.value })}
                        placeholder={anticipoAsk.paid ? "Por ejemplo, pagó en efectivo en el salón" : "Por ejemplo, no asistió el 28 dic"} />
                    </label>
                    <div className="action-row">
                      <button type="button" className={`button small ${anticipoAsk.paid ? "" : "danger-ghost"}`} disabled={saving || (!anticipoAsk.paid && !anticipoAsk.note.trim())}
                        onClick={() => void save({ anticipo: { paid: anticipoAsk.paid, note: anticipoAsk.note } }, (confirmed) => anticipoAsk.paid
                          ? `Anticipo marcado como pagado.${confirmed ? ` Se ${confirmed === 1 ? "confirmó 1 cita" : `confirmaron ${confirmed} citas`} que lo esperaban.` : ""}`
                          : "Se quitó su anticipo. En su próxima reserva se le pedirá de nuevo.")}>
                        {anticipoAsk.paid ? "Marcar como pagado" : "Quitar anticipo"}
                      </button>
                      <button type="button" className="text-button" onClick={() => setAnticipoAsk(null)}>Volver</button>
                    </div>
                  </div>
                ) : null}
                {selected.anticipoEvents.length ? (
                  <details className="anticipo-history">
                    <summary>Historial del anticipo</summary>
                    <ul>
                      {selected.anticipoEvents.map((event) => (
                        <li key={event.id}>
                          <strong>{event.paid ? "Pagado" : "Quitado"}</strong>
                          <small>{date(event.createdAt, { dateStyle: "medium", timeStyle: "short" })} · {event.actorLabel}{event.reference ? ` · ${event.reference}` : ""}</small>
                          {event.note ? <p>{event.note}</p> : null}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </section>

              <ClientDiscounts key={`${selected.id}-${opened}`} customerId={selected.id} clientName={selected.name} phone={selected.phoneE164} locale={locale} currency={currency} timezone={timezone} canEdit={canPay} />

              <section className="customer-profile" aria-label="Perfil y estilo">
                <div className="cp-head"><h4>Perfil y estilo</h4>{editing ? null : <button type="button" className="text-button" onClick={() => setEditing({ favoriteDrink: selected.favoriteDrink, nailShape: selected.nailShape, nailLength: selected.nailLength, favoriteColors: selected.favoriteColors, styleNotes: selected.styleNotes, allergies: selected.allergies, photoConsent: selected.photoConsent })}>Editar</button>}</div>
                {editing ? (
                  <form className="cp-form" onSubmit={(event) => { event.preventDefault(); void save({ ...editing }, () => "Perfil guardado."); }}>
                    <label>Bebida preferida
                      <input value={editing.favoriteDrink ?? ""} maxLength={80} list="cp-drinks" onChange={(event) => setEditing({ ...editing, favoriteDrink: event.target.value })} />
                      <datalist id="cp-drinks">{DRINKS.map((drink) => <option key={drink} value={drink} />)}</datalist>
                    </label>
                    <fieldset><legend>Forma de uñas</legend>
                      <div className="cp-chips">{SHAPES.map((shape) => <button type="button" key={shape} aria-pressed={editing.nailShape === shape} onClick={() => setEditing({ ...editing, nailShape: editing.nailShape === shape ? null : shape })}>{shape}</button>)}</div>
                    </fieldset>
                    <fieldset><legend>Largo</legend>
                      <div className="cp-chips">{LENGTHS.map((length) => <button type="button" key={length} aria-pressed={editing.nailLength === length} onClick={() => setEditing({ ...editing, nailLength: editing.nailLength === length ? null : length })}>{length}</button>)}</div>
                    </fieldset>
                    <label>Colores favoritos<input value={editing.favoriteColors ?? ""} maxLength={120} placeholder="Nude, rojo cereza, tonos pastel" onChange={(event) => setEditing({ ...editing, favoriteColors: event.target.value })} /></label>
                    <label>Estilo y gustos<textarea value={editing.styleNotes ?? ""} maxLength={600} rows={3} placeholder="Diseños que le gustan, lo que no le gusta, cómo prefiere el servicio" onChange={(event) => setEditing({ ...editing, styleNotes: event.target.value })} /></label>
                    <label>Alergias o cuidados<textarea value={editing.allergies ?? ""} maxLength={300} rows={2} onChange={(event) => setEditing({ ...editing, allergies: event.target.value })} /></label>
                    <label className="checkbox-line"><input type="checkbox" checked={editing.photoConsent} onChange={(event) => setEditing({ ...editing, photoConsent: event.target.checked })} /><span>Autoriza usar sus fotos para mejorar el servicio</span></label>
                    <div className="action-row"><button className="button small" disabled={saving}>{saving ? "Guardando…" : "Guardar perfil"}</button><button type="button" className="text-button" onClick={() => setEditing(null)}>Cancelar</button></div>
                  </form>
                ) : (
                  <>
                    {profileRows(selected).length ? <dl className="admin-details cp-rows">{profileRows(selected).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl> : null}
                    {selected.styleNotes ? <p className="client-care-note">{selected.styleNotes}</p> : null}
                    {selected.allergies ? <div className="client-care-alert"><strong>Alergias o cuidados</strong><p>{selected.allergies}</p></div> : null}
                    {!profileRows(selected).length && !selected.styleNotes && !selected.allergies ? <p className="muted">Sin datos todavía. Todo es opcional.</p> : null}
                    <p className="muted cp-consent">{selected.photoConsent ? "Autoriza usar sus fotos." : "No ha autorizado usar sus fotos."}</p>
                  </>
                )}
              </section>

              <dl className="admin-details"><div><dt>Correo</dt><dd>{selected.email || "No registrado"}</dd></div><div><dt>Cuenta</dt><dd>{selected.registeredAt ? "Registrada" : "Invitada"}</dd></div><div><dt>Cumpleaños</dt><dd>{selected.birthMonth && selected.birthDay ? `${selected.birthDay}/${selected.birthMonth}` : "Sin registrar"}</dd></div></dl>

              <h4>Historial de citas</h4>
              <div className="history">
                {selected.appointments.map((appointment) => (
                  <div className="history-item" key={appointment.id}>
                    <span>{appointment.bookedServiceName}</span>
                    <small>{date(appointment.startAt, { dateStyle: "medium", timeStyle: "short" })} · {statusLabels[appointment.status] || appointment.status} · {money(appointment.bookedPriceCents, locale, currency)}</small>
                    <p>{appointment.reference}{appointment.coveredByAnticipo ? " · con su anticipo" : ""}</p>
                    {appointment.photos.length ? (
                      <ul className="history-photos" aria-label={`Fotos de la cita ${appointment.reference}`}>
                        {appointment.photos.map((photo, index) => (
                          <li key={photo.id}>
                            {photo.url ? <a href={photo.url} target="_blank" rel="noreferrer"><img src={photo.url} alt={`${photo.kind === "BEFORE" ? "Antes" : "Después"} ${index + 1}`} width={photo.width} height={photo.height} loading="lazy" /></a> : null}
                            <small>{photo.kind === "BEFORE" ? "Antes" : "Después"}</small>
                          </li>
                        ))}
                      </ul>
                    ) : null}
                  </div>
                ))}
                {!selected.appointments.length ? <p className="muted">Sin citas todavía.</p> : null}
              </div>
            </>
          ) : <div className="empty-state compact"><strong>Selecciona un cliente</strong><span>Su anticipo, sus gustos y hasta 50 citas recientes.</span></div>}
        </aside>
      </div>
    </div>
  );
}
