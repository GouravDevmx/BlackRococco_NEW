"use client";

import { useCallback, useState } from "react";
import { brand } from "@/lib/brand";
import { DEFAULT_HOME, type HomeContent, type SectionKey, type TextPair } from "@/lib/home-content";
import { MAX_OFFERS, OFFER_KINDS, NO_OFFER_DISCOUNT, SHOWN_OFFERS, offerState, type Offer, type OfferKind, type OfferState } from "@/lib/offers";
import { localToday } from "@/lib/timezone";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";
import { uploadPhotos } from "./photo-resize";
import type { AdminSettings } from "./types";

const OFFER_LABELS: Record<OfferKind, string> = { first: "Primera cita", christmas: "Navidad", newyear: "Año Nuevo", valentine: "San Valentín", mothers: "Día de las Madres", birthday: "Cumpleaños", other: "Otra" };
const OFFER_STATES: Record<OfferState, string> = { live: "Visible ahora", waiting: "Programada", ended: "Terminó", off: "Oculta", incomplete: "Falta el título" };

/** A new offer with its name and its usual dates filled in; the salon writes what she gives. */
function newOffer(kind: OfferKind, today: string): Offer {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  const dates: Partial<Record<OfferKind, [string, string]>> = {
    christmas: [`${year}-12-01`, `${year}-12-25`],
    newyear: month === 12 ? [`${year}-12-26`, `${year + 1}-01-15`] : month === 1 ? [`${year}-01-01`, `${year}-01-31`] : [`${year}-12-26`, `${year + 1}-01-15`],
    valentine: today > `${year}-02-14` ? [`${year + 1}-02-01`, `${year + 1}-02-14`] : [`${year}-02-01`, `${year}-02-14`],
    mothers: today > `${year}-05-10` ? [`${year + 1}-05-01`, `${year + 1}-05-10`] : [`${year}-05-01`, `${year}-05-10`],
  };
  const titles: Record<OfferKind, TextPair> = {
    first: { es: "en tu primera cita", en: "off your first visit" },
    christmas: { es: "Regalo de Navidad", en: "Christmas treat" },
    newyear: { es: "Año Nuevo, uñas nuevas", en: "New year, new nails" },
    valentine: { es: "San Valentín", en: "Valentine's Day" },
    mothers: { es: "Para mamá", en: "For Mom" },
    birthday: { es: "En tu mes de cumpleaños", en: "In your birthday month" },
    other: { es: "", en: "" },
  };
  const [from, until] = dates[kind] ?? ["", ""];
  const id = Array.from(crypto.getRandomValues(new Uint8Array(5)), (byte) => byte.toString(16).padStart(2, "0")).join("");
  return { id, kind, active: true, value: { es: "", en: "" }, title: titles[kind], detail: { es: "", en: "" }, from, until, target: "booking", discount: { ...NO_OFFER_DISCOUNT, mode: "PERCENT", percent: 10, newClients: kind === "first" } };
}

type Slot = "hero" | "about";
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

const SECTION_LABELS: Record<SectionKey, string> = {
  promos: "Paquetes y promociones",
  services: "Servicios y precios",
  steps: "Tu cita en tres pasos",
  why: "Sobre el estudio y por qué elegirnos",
  work: "Nuestro trabajo (fotos de la Galería)",
  reviews: "Reseñas",
  groups: "Eventos y empresas",
  faq: "Preguntas frecuentes",
  visit: "Visítanos (dirección y horario)",
};

/** 1.26: what an offer takes off, and for whom. "Solo aviso": nothing; it goes as a note on the visit. */
function OfferRule({ offer, services, set }: { offer: Offer; services: { id: string; name: string }[]; set: (offer: Offer) => void }) {
  const { discount } = offer;
  const change = (part: Partial<Offer["discount"]>) => set({ ...offer, discount: { ...discount, ...part } });
  const some = discount.serviceIds.length > 0;
  const [picking, setPicking] = useState(some);
  return (
    <fieldset className="hp-pair hp-rule">
      <legend>Descuento</legend>
      <div className="cd-row">
        <div className="segmented small" role="group" aria-label="Tipo de descuento">
          <button type="button" aria-pressed={discount.mode === "PERCENT"} onClick={() => change({ mode: "PERCENT", percent: discount.percent || 10 })}>%</button>
          <button type="button" aria-pressed={discount.mode === "FIXED"} onClick={() => change({ mode: "FIXED", amountCents: discount.amountCents || 10000 })}>Pesos</button>
          <button type="button" aria-pressed={discount.mode === "NONE"} onClick={() => change({ mode: "NONE" })}>Solo aviso</button>
        </div>
        {discount.mode === "PERCENT" ? <label>Porcentaje<input type="number" min={1} max={100} step={1} value={discount.percent || ""} onChange={(event) => change({ percent: Math.min(100, Math.max(0, Math.round(Number(event.target.value)))) })} /></label> : null}
        {discount.mode === "FIXED" ? <label>Pesos<input type="number" min={1} max={10000} step={1} value={discount.amountCents ? discount.amountCents / 100 : ""} onChange={(event) => change({ amountCents: Math.min(1_000_000, Math.max(0, Math.round(Number(event.target.value) * 100))) })} /></label> : null}
      </div>
      {discount.mode === "NONE" ? <p className="muted">No cambia el precio: queda como nota en la cita para que el equipo dé el regalo.</p> : (
        <>
          <label className="checkbox-row"><input type="checkbox" checked={discount.newClients} onChange={(event) => change({ newClients: event.target.checked })} /><span>Solo clientas nuevas (su número no tiene citas anteriores)</span></label>
          <label className="checkbox-row"><input type="checkbox" checked={discount.bundles} onChange={(event) => change({ bundles: event.target.checked })} /><span>También en paquetes (ya tienen su propio ahorro)</span></label>
          <label className="checkbox-row"><input type="checkbox" checked={picking} onChange={(event) => { setPicking(event.target.checked); if (!event.target.checked) change({ serviceIds: [] }); }} /><span>Solo en algunos servicios</span></label>
          {picking ? (
            <div className="cp-chips" role="group" aria-label="Servicios con descuento">
              {services.map((service) => { const on = discount.serviceIds.includes(service.id); return <button type="button" key={service.id} aria-pressed={on} onClick={() => change({ serviceIds: on ? discount.serviceIds.filter((id) => id !== service.id) : [...discount.serviceIds, service.id] })}>{service.name}</button>; })}
            </div>
          ) : null}
          {picking && !some ? <p className="muted">Elige al menos uno; si no, vale para todos.</p> : null}
        </>
      )}
    </fieldset>
  );
}

/** Spanish and English side by side; the English can stay empty (the Spanish shows instead). */
function Pair({ label, value, max, rows, onChange, placeholder }: { label: string; value: TextPair; max: number; rows?: number; placeholder?: TextPair; onChange: (value: TextPair) => void }) {
  const Field = rows ? "textarea" : "input";
  return (
    <fieldset className="hp-pair">
      <legend>{label}</legend>
      <label><span>Español</span><Field aria-label={`${label} (español)`} value={value.es} maxLength={max} rows={rows} placeholder={placeholder?.es} onChange={(event) => onChange({ ...value, es: event.target.value })} /></label>
      <label><span>English</span><Field aria-label={`${label} (English)`} lang="en" value={value.en} maxLength={max} rows={rows} placeholder={placeholder?.en} onChange={(event) => onChange({ ...value, en: event.target.value })} /></label>
    </fieldset>
  );
}

/** A list of up to `max` items with add / remove / move. */
function ListEditor<T>({ items, max, blank, onChange, render, addLabel }: { items: T[]; max: number; blank: () => T; onChange: (items: T[]) => void; render: (item: T, update: (item: T) => void, index: number) => React.ReactNode; addLabel: string }) {
  const set = (index: number, item: T) => onChange(items.map((current, at) => (at === index ? item : current)));
  const move = (index: number, step: number) => {
    const next = [...items];
    const [item] = next.splice(index, 1);
    next.splice(index + step, 0, item);
    onChange(next);
  };
  return (
    <div className="hp-list">
      {items.map((item, index) => (
        <div className="hp-item" key={index}>
          <div className="hp-item-body">{render(item, (value) => set(index, value), index)}</div>
          <div className="hp-item-tools">
            <button type="button" className="icon-button" disabled={!index} onClick={() => move(index, -1)} aria-label="Subir">↑</button>
            <button type="button" className="icon-button" disabled={index === items.length - 1} onClick={() => move(index, 1)} aria-label="Bajar">↓</button>
            <button type="button" className="button ghost small" onClick={() => onChange(items.filter((_, at) => at !== index))}>Quitar</button>
          </div>
        </div>
      ))}
      {items.length < max ? <button type="button" className="button secondary small" onClick={() => onChange([...items, blank()])}>{addLabel}</button> : null}
    </div>
  );
}

const emptyPair = (): TextPair => ({ es: "", en: "" });

/**
 * Admin › Página de inicio. 1.18: the two photos, the main text, the story, the Google rating.
 * 1.20 (GS, 28 Dec 18:21): every section's text in Spanish and English, the highlights at the
 * top ("4,000+ clientas satisfechas"), the steps, the reasons, groups, and which sections show.
 */
export default function AdminHomePage() {
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [ready, setReady] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  // What an offer can lead to: the menu as it is today.
  const [services, setServices] = useState<{ id: string; name: string }[]>([]);
  const [targets, setTargets] = useState<{ value: string; label: string }[]>([]);

  const load = useCallback(async () => {
    try {
      const [data, gallery] = await Promise.all([
        adminApi<{ settings: AdminSettings }>("/api/admin/settings"),
        adminApi<{ photoStorageReady: boolean }>("/api/admin/gallery").catch(() => ({ photoStorageReady: true })),
      ]);
      setSettings(data.settings);
      const [menu, packs] = await Promise.all([
        adminApi<{ services: { id: string; name: string; active: boolean }[] }>("/api/admin/services").catch(() => ({ services: [] })),
        adminApi<{ bundles: { id: string; name: string; active: boolean }[] }>("/api/admin/bundles").catch(() => ({ bundles: [] })),
      ]);
      setServices(menu.services.filter((item) => item.active));
      setTargets([
        ...packs.bundles.filter((item) => item.active).map((item) => ({ value: `bundle:${item.id}`, label: `Paquete: ${item.name}` })),
        ...menu.services.filter((item) => item.active).map((item) => ({ value: `service:${item.id}`, label: item.name })),
      ]);
      setReady(gallery.photoStorageReady);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar la página de inicio."));
    }
  }, []);
  useLoad(load);

  async function run(action: () => Promise<unknown>, done: string) {
    setError(""); setNotice("");
    try {
      await action();
      setNotice(done);
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el cambio."));
    } finally {
      setBusy("");
    }
  }

  function upload(slot: Slot, files: FileList | null) {
    const file = files?.[0];
    if (!file) return;
    void run(() => uploadPhotos([file], "/api/admin/settings/photo", { slot }, () => setBusy(slot === "hero" ? "Subiendo la foto principal…" : "Subiendo la foto del estudio…")), "Foto guardada. Ya se ve en tu página de inicio.");
  }

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setBusy("Guardando…");
    await run(() => adminApi("/api/admin/settings", json("PATCH", settings)), "Página de inicio guardada.");
  }

  if (!settings) return error ? <div className="alert error" role="alert">{error}</div> : <div className="loading-card">Cargando la página de inicio…</div>;
  const update = <K extends keyof AdminSettings>(key: K, value: AdminSettings[K]) => setSettings({ ...settings, [key]: value });
  const content: HomeContent = settings.homeContent ?? DEFAULT_HOME;
  const setContent = <K extends keyof HomeContent>(key: K, value: HomeContent[K]) => setSettings({ ...settings, homeContent: { ...content, [key]: value } });
  const today = localToday(settings.timezone);
  const live = content.offers.filter((offer) => offerState(offer, today) === "live");
  const spanishAndEnglish = (spanishKey: "heroTitle" | "heroSubtitle" | "aboutTitle" | "aboutText" | "announcementText", label: string, max: number, rows?: number, placeholder?: TextPair) => (
    <Pair
      label={label}
      max={max}
      rows={rows}
      placeholder={placeholder}
      value={{ es: settings[spanishKey] || "", en: content.english[spanishKey] }}
      onChange={(value) => setSettings({ ...settings, [spanishKey]: value.es || null, homeContent: { ...content, english: { ...content.english, [spanishKey]: value.en } } })}
    />
  );

  const photoField = (slot: Slot, title: string, help: string, url: string | null | undefined) => (
    <div className="home-photo">
      <div className="home-photo-preview">{url ? <img src={url} alt={title} /> : <span>Sin foto</span>}</div>
      <div>
        <h4>{title}</h4>
        <p className="muted">{help}</p>
        <div className="row-actions">
          {ready ? (
            <label className="button small photo-picker">
              {url ? "Cambiar foto" : "Elegir foto"}
              <input type="file" accept="image/*" disabled={Boolean(busy)} onChange={(event) => { upload(slot, event.target.files); event.target.value = ""; }} />
            </label>
          ) : null}
          {url ? <button type="button" className="button ghost small" disabled={Boolean(busy)} onClick={() => void run(() => adminApi("/api/admin/settings/photo", json("DELETE", { slot })), "Foto quitada.")}>Quitar</button> : null}
        </div>
      </div>
    </div>
  );

  return (
    <div className="admin-section">
      <div className="section-toolbar">
        <div>
          <h2>Página de inicio</h2>
          <p>Las fotos y los textos que ven tus clientas al entrar, en español y en inglés. <a className="text-link" href="/" target="_blank" rel="noreferrer">Ver en español</a> · <a className="text-link" href="/en" target="_blank" rel="noreferrer">Ver en inglés</a></p>
        </div>
      </div>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {!ready ? <div className="notice notice-warm">Las fotos aún no están conectadas. Cuando agreguemos la clave de Supabase en Railway podrás subirlas desde tu teléfono.</div> : null}
      {busy ? <p className="muted" role="status"><span className="spinner" /> {busy}</p> : null}

      <section className="panel form-stack">
        <h3>Fotos</h3>
        {photoField("hero", "Foto principal", "Lo primero que se ve, dentro del arco. Una foto vertical y luminosa de uñas terminadas o del estudio.", settings.heroPhotoUrl)}
        {photoField("about", "Foto del estudio", "Va junto a «Sobre el estudio». Si no eliges una, se usa una foto de tu Galería.", settings.aboutPhotoUrl)}
      </section>

      <form className="hp-form" onSubmit={save}>
        <p className="muted hp-help">Cada texto tiene su versión en español y en inglés. Si dejas el inglés vacío, la página en inglés muestra el español. Los campos vacíos usan el texto que ves en gris.</p>

        <details className="panel hp-group" open>
          <summary><h3>Primera pantalla</h3><span>Título, frase y datos destacados</span></summary>
          {spanishAndEnglish("heroTitle", "Título", 90, undefined, { es: brand.home.heroTitle, en: DEFAULT_HOME.english.heroTitle })}
          {spanishAndEnglish("heroSubtitle", "Frase debajo del título", 220, 2, { es: brand.home.heroSubtitle, en: DEFAULT_HOME.english.heroSubtitle })}
          <h4>Datos destacados</h4>
          <p className="muted">Hasta 4, debajo de los botones. Una cifra corta (opcional) y su texto: por ejemplo «4,000+» y «clientas satisfechas». Usa solo datos reales.</p>
          <ListEditor
            items={content.highlights}
            max={4}
            addLabel="+ Agregar dato"
            blank={() => ({ value: "", label: emptyPair() })}
            onChange={(items) => setContent("highlights", items)}
            render={(item, set) => (
              <div className="hp-highlight">
                <label className="hp-value">Cifra<input value={item.value} maxLength={16} placeholder="Opcional" onChange={(event) => set({ ...item, value: event.target.value })} /></label>
                <Pair label="Texto" max={70} value={item.label} onChange={(label) => set({ ...item, label })} />
              </div>
            )}
          />
          <label className="checkbox-row"><input type="checkbox" checked={content.showGoogleRating} onChange={(event) => setContent("showGoogleRating", event.target.checked)} /><span>Mostrar también la calificación de Google (la que pones abajo en «Reseñas»)</span></label>
          <h4>Lo que puedes esperar</h4>
          <p className="muted">Hasta 4 frases cortas en la franja debajo de la primera pantalla.</p>
          <ListEditor items={content.facts} max={4} addLabel="+ Agregar frase" blank={emptyPair} onChange={(items) => setContent("facts", items)} render={(item, set, index) => <Pair label={`Frase ${index + 1}`} max={70} value={item} onChange={set} />} />
        </details>

        <details className="panel hp-group" id="ofertas" open={content.offers.length > 0 || undefined}>
          <summary><h3>Ofertas en la foto principal</h3><span>{live.length ? `${Math.min(live.length, SHOWN_OFFERS)} ${live.length === 1 ? "visible" : "visibles"} ahora` : "Navidad, Año Nuevo, primera cita…"}</span></summary>
          <p className="muted">Se ven sobre la foto principal, arriba del título, solo si las agregas aquí. Cada una empieza y termina sola en sus fechas. Caben {SHOWN_OFFERS} a la vez: las primeras de la lista. El descuento se resta solo al reservar, una vez por clienta y solo si su cita cae en las fechas. No se suman: cada cita lleva el descuento que más le ahorra.</p>
          {content.offers.length ? (
            <ListEditor
              items={content.offers}
              max={0}
              addLabel=""
              blank={() => newOffer("other", today)}
              onChange={(items) => setContent("offers", items)}
              render={(offer, set) => {
                const state = offerState(offer, today);
                const waitingTurn = state === "live" && live.indexOf(offer) >= SHOWN_OFFERS;
                return (
                  <>
                    <div className="hp-offer-head">
                      <strong>{OFFER_LABELS[offer.kind]}</strong>
                      <span className={`hp-offer-state ${waitingTurn ? "waiting" : state}`}>{waitingTurn ? "No cabe: súbela en la lista" : OFFER_STATES[state]}</span>
                      <label className="checkbox-row"><input type="checkbox" checked={offer.active} onChange={(event) => set({ ...offer, active: event.target.checked })} /><span>Mostrar</span></label>
                    </div>
                    <OfferRule offer={offer} services={services} set={set} />
                    {offer.discount.mode === "NONE" ? <Pair label="En grande (opcional)" max={14} value={offer.value} placeholder={{ es: "Gratis", en: "Free" }} onChange={(value) => set({ ...offer, value })} /> : null}
                    <Pair label="Título" max={44} value={offer.title} placeholder={{ es: "en tu primera cita", en: "off your first visit" }} onChange={(title) => set({ ...offer, title })} />
                    <Pair label="Condición (opcional)" max={90} value={offer.detail} placeholder={{ es: "En cualquier gelish, de lunes a miércoles", en: "On any gel manicure, Monday to Wednesday" }} onChange={(detail) => set({ ...offer, detail })} />
                    <div className="field-grid three-columns">
                      <label>Desde (opcional)<input type="date" value={offer.from} onChange={(event) => set({ ...offer, from: event.target.value })} /></label>
                      <label>Hasta (incluido)<input type="date" value={offer.until} min={offer.from || undefined} onChange={(event) => set({ ...offer, until: event.target.value })} /></label>
                      <label>Al tocarla abre<select value={offer.target} onChange={(event) => set({ ...offer, target: event.target.value })}>
                        <option value="booking">La reserva, para elegir servicio</option>
                        {targets.map((target) => <option key={target.value} value={target.value}>{target.label}</option>)}
                        {offer.target !== "booking" && !targets.some((target) => target.value === offer.target) ? <option value={offer.target}>Ya no está en el menú: elige otro</option> : null}
                      </select></label>
                    </div>
                  </>
                );
              }}
            />
          ) : null}
          {content.offers.length < MAX_OFFERS ? (
            <div className="hp-offer-add" role="group" aria-label="Agregar una oferta">
              <span>Agregar:</span>
              {OFFER_KINDS.map((kind) => <button key={kind} type="button" className="button secondary small" onClick={() => setContent("offers", [...content.offers, newOffer(kind, today)])}>{OFFER_LABELS[kind]}</button>)}
            </div>
          ) : <p className="muted">Llegaste a {MAX_OFFERS} ofertas. Quita una para agregar otra.</p>}
        </details>

        <details className="panel hp-group">
          <summary><h3>Secciones visibles</h3><span>Muestra u oculta partes de la página</span></summary>
          <div className="hp-sections">
            {(Object.keys(SECTION_LABELS) as SectionKey[]).map((key) => (
              <label className="checkbox-row" key={key}><input type="checkbox" checked={content.sections[key]} onChange={(event) => setContent("sections", { ...content.sections, [key]: event.target.checked })} /><span>{SECTION_LABELS[key]}</span></label>
            ))}
          </div>
        </details>

        <details className="panel hp-group">
          <summary><h3>Servicios y pasos</h3><span>Títulos del menú y cómo se reserva</span></summary>
          <Pair label="Título del menú" max={60} value={content.servicesTitle} onChange={(value) => setContent("servicesTitle", value)} />
          <Pair label="Frase debajo del título" max={160} value={content.servicesNote} onChange={(value) => setContent("servicesNote", value)} />
          <p className="muted">Los nombres, precios y descripciones de cada servicio se cambian en Servicios (y su inglés en Servicios › Menú en inglés).</p>
          <Pair label="Título de los pasos" max={60} value={content.stepsTitle} onChange={(value) => setContent("stepsTitle", value)} />
          <ListEditor
            items={content.steps}
            max={4}
            addLabel="+ Agregar paso"
            blank={() => ({ title: emptyPair(), text: emptyPair() })}
            onChange={(items) => setContent("steps", items)}
            render={(item, set, index) => (<><Pair label={`Paso ${index + 1}: título`} max={50} value={item.title} onChange={(title) => set({ ...item, title })} /><Pair label={`Paso ${index + 1}: texto`} max={160} rows={2} value={item.text} onChange={(text) => set({ ...item, text })} /></>)}
          />
        </details>

        <details className="panel hp-group">
          <summary><h3>Sobre el estudio y por qué elegirnos</h3><span>Tu historia y tus razones</span></summary>
          {spanishAndEnglish("aboutTitle", "Título", 90, undefined, { es: brand.home.aboutTitle, en: DEFAULT_HOME.english.aboutTitle })}
          {spanishAndEnglish("aboutText", "Texto", 1200, 5, { es: brand.home.aboutText, en: DEFAULT_HOME.english.aboutText })}
          <p className="muted">Cuenta tu historia con datos reales: desde cuándo atienden, quién está detrás, qué las hace distintas. Deja una línea vacía para separar párrafos.</p>
          <h4>Razones</h4>
          <ListEditor
            items={content.pillars}
            max={4}
            addLabel="+ Agregar razón"
            blank={() => ({ title: emptyPair(), text: emptyPair() })}
            onChange={(items) => setContent("pillars", items)}
            render={(item, set, index) => (<><Pair label={`Razón ${index + 1}: título`} max={50} value={item.title} onChange={(title) => set({ ...item, title })} /><Pair label={`Razón ${index + 1}: texto`} max={220} rows={2} value={item.text} onChange={(text) => set({ ...item, text })} /></>)}
          />
        </details>

        <details className="panel hp-group">
          <summary><h3>Reseñas</h3><span>Texto de la sección y datos de Google</span></summary>
          <Pair label="Título" max={60} value={content.reviewsTitle} onChange={(value) => setContent("reviewsTitle", value)} />
          <Pair label="Invitación a dejar una reseña" max={200} rows={2} value={content.reviewsInvite} onChange={(value) => setContent("reviewsInvite", value)} />
          <label className="checkbox-row"><input type="checkbox" checked={settings.reviewsOpen ?? true} onChange={(event) => update("reviewsOpen", event.target.checked)} /><span>Las clientas pueden dejar una reseña en tu página (tú decides cuáles se publican, en Reseñas)</span></label>
          <div className="field-grid three-columns">
            <label className="span-two">Enlace a tu perfil de Google<input type="url" inputMode="url" value={settings.googleReviewsUrl || ""} placeholder="https://www.google.com/maps/place/…" onChange={(event) => update("googleReviewsUrl", event.target.value || null)} /></label>
            <label>Calificación<input type="number" min={1} max={5} step={0.1} value={settings.googleRating ?? ""} placeholder="4.9" onChange={(event) => update("googleRating", event.target.value ? Number(event.target.value) : null)} /></label>
            <label>Número de reseñas<input type="number" min={0} step={1} value={settings.googleReviewCount ?? ""} placeholder="23" onChange={(event) => update("googleReviewCount", event.target.value ? Number(event.target.value) : null)} /></label>
          </div>
          <label>Seguidoras en Instagram (opcional)<input type="number" min={0} step={1} value={settings.instagramFollowers ?? ""} placeholder="4200" onChange={(event) => update("instagramFollowers", event.target.value ? Number(event.target.value) : null)} /><small className="muted">Se muestra como «4.2 mil seguidoras en Instagram». Actualízalo de vez en cuando.</small></label>
        </details>

        <details className="panel hp-group">
          <summary><h3>Eventos y empresas</h3><span>Grupos, novias, eventos corporativos</span></summary>
          <Pair label="Título" max={60} value={content.groupsTitle} onChange={(value) => setContent("groupsTitle", value)} />
          <Pair label="Texto" max={320} rows={3} value={content.groupsText} onChange={(value) => setContent("groupsText", value)} />
          <Pair label="Botón (abre WhatsApp)" max={40} value={content.groupsCta} onChange={(value) => setContent("groupsCta", value)} />
        </details>

        <details className="panel hp-group">
          <summary><h3>Aviso arriba de la página</h3><span>Una línea corta con fecha final</span></summary>
          <p className="muted">Por ejemplo «Agenda de enero abierta». Se quita solo después de la fecha final. Si no escribes el inglés, la página en inglés no muestra aviso. Usa solo avisos reales.</p>
          {spanishAndEnglish("announcementText", "Texto del aviso", 120, undefined, { es: "Agenda de enero abierta", en: "January bookings are open" })}
          <div className="field-grid two-columns">
            <label>Enlace (opcional)<input value={settings.announcementLink || ""} placeholder="/booking" onChange={(event) => update("announcementLink", event.target.value || null)} /></label>
            <label>Mostrar hasta (incluido)<input type="date" value={settings.announcementUntil || ""} onChange={(event) => update("announcementUntil", event.target.value || null)} /></label>
          </div>
        </details>

        <div className="hp-save">
          <button className="button" disabled={Boolean(busy)}>Guardar página de inicio</button>
          <button type="button" className="button ghost small" disabled={Boolean(busy)} onClick={() => { setSettings({ ...settings, homeContent: { ...structuredClone(DEFAULT_HOME), offers: content.offers } }); setNotice("Se cargaron los textos originales. Guarda para usarlos."); }}>Volver a los textos originales</button>
        </div>
      </form>
    </div>
  );
}
