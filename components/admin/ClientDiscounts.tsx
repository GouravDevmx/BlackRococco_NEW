"use client";

import { useCallback, useState } from "react";
import type { ClientDiscount, ClientDiscountState } from "@/lib/booking/discounts";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi, money } from "./api";
import type { AdminService } from "./types";

type Dates = { birthMonth: number | null; birthDay: number | null; anniversaryMonth: number | null; anniversaryDay: number | null };
type Data = { dates: Dates; discounts: ClientDiscount[] };
type Kind = "NEXT_VISIT" | "BIRTHDAY" | "ANNIVERSARY";
type Draft = {
  kind: Kind; mode: "PERCENT" | "FIXED"; amount: string; month: string; day: string; dateWindow: "DAY" | "WEEK" | "MONTH";
  validUntil: string; serviceIds: string[]; onlySome: boolean; bundles: boolean; note: string;
};

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const KINDS: [Kind, string, string][] = [
  ["NEXT_VISIT", "Próxima cita", "Se aplica una vez, en la siguiente cita que reserve."],
  ["BIRTHDAY", "Cumpleaños", "Se aplica solo cada año, si su cita cae en esa fecha."],
  ["ANNIVERSARY", "Aniversario", "Se aplica solo cada año, si su cita cae en esa fecha."],
];
const WINDOWS: Record<Draft["dateWindow"], string> = { DAY: "Solo ese día", WEEK: "3 días antes y después", MONTH: "Todo ese mes" };
const STATES: Record<ClientDiscountState, string> = { AVAILABLE: "Disponible", SCHEDULED: "Programado", BOOKED: "En una cita", USED: "Usado", EXPIRED: "Venció", NO_DATE: "Falta la fecha", REMOVED: "Quitado" };
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const localDay = (value: string, locale: string, year = false) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", day: "numeric", month: "short", ...(year ? { year: "numeric" } : {}) }).format(new Date(`${value}T12:00:00Z`));

/**
 * 1.26 (GS, 31 Dec): the discounts of one client. Staff attach one for her next visit, her birthday
 * or her anniversary; it comes off by itself when she books, and here it shows as used.
 */
export default function ClientDiscounts({ customerId, clientName, phone, locale, currency, timezone, canEdit, startOpen = false }: {
  customerId: string; clientName: string; phone: string | null; locale: string; currency: string; timezone: string; canEdit: boolean;
  /** Open the form at once (from the visit's panel). */
  startOpen?: boolean;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [services, setServices] = useState<AdminService[]>([]);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState("");
  const [fresh, setFresh] = useState("");
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const [mine, menu] = await Promise.all([
        adminApi<Data>(`/api/admin/discounts?customerId=${encodeURIComponent(customerId)}`),
        adminApi<{ services: AdminService[] }>("/api/admin/services").catch(() => ({ services: [] as AdminService[] })),
      ]);
      setData(mine); setServices(menu.services);
      if (startOpen && !mine.discounts.some((item) => ["AVAILABLE", "SCHEDULED"].includes(item.state))) setDraft((current) => current ?? blank("NEXT_VISIT", mine.dates));
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar sus descuentos."));
    }
  }, [customerId, startOpen]);
  useLoad(load);

  function blank(kind: Kind, dates: Dates): Draft {
    const [month, day] = kind === "BIRTHDAY" ? [dates.birthMonth, dates.birthDay] : [dates.anniversaryMonth, dates.anniversaryDay];
    return { kind, mode: "PERCENT", amount: "", month: kind !== "NEXT_VISIT" && month ? String(month) : "", day: kind !== "NEXT_VISIT" && day ? String(day) : "", dateWindow: "DAY", validUntil: "", serviceIds: [], onlySome: false, bundles: true, note: "" };
  }

  async function send(method: "POST" | "DELETE", body: unknown) {
    setSaving(true); setError("");
    try {
      const before = new Set(data?.discounts.map((item) => item.id));
      const next = await adminApi<Data>("/api/admin/discounts", json(method, body));
      setData(next); setDraft(null); setRemoving("");
      setFresh(method === "POST" ? next.discounts.find((item) => !before.has(item.id))?.id ?? "" : "");
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el descuento."));
    } finally {
      setSaving(false);
    }
  }

  function save() {
    if (!draft) return;
    const amount = Number(draft.amount);
    void send("POST", {
      customerId, kind: draft.kind, mode: draft.mode,
      percent: draft.mode === "PERCENT" ? Math.round(amount) : 0,
      amountCents: draft.mode === "FIXED" ? Math.round(amount * 100) : 0,
      month: draft.month ? Number(draft.month) : null, day: draft.day ? Number(draft.day) : null, dateWindow: draft.dateWindow,
      serviceIds: draft.onlySome ? draft.serviceIds : [], bundles: draft.bundles, validFrom: null, validUntil: draft.validUntil || null, note: draft.note || null,
    });
  }

  const amount = Number(draft?.amount);
  const ready = Boolean(draft && amount >= 1 && (draft.mode === "FIXED" ? amount <= 10_000 : amount <= 100 && Number.isInteger(amount))
    && (draft.kind === "NEXT_VISIT" || (draft.month && draft.day)) && (!draft.onlySome || draft.serviceIds.length));
  const names = (ids: string[]) => ids.map((id) => services.find((service) => service.id === id)?.name).filter(Boolean).join(", ") || "algunos servicios";
  const describe = (item: ClientDiscount) => [
    item.next ? `${item.next.from === item.next.until ? localDay(item.next.from, locale, true) : `del ${localDay(item.next.from, locale)} al ${localDay(item.next.until, locale, true)}`}` : "",
    item.validUntil ? `hasta el ${localDay(item.validUntil, locale, true)}` : "",
    item.serviceIds.length ? `solo ${names(item.serviceIds)}` : "",
    item.bundles ? "" : "sin paquetes",
  ].filter(Boolean).join(" · ");
  const message = (item: ClientDiscount) => {
    const first = clientName.split(" ")[0];
    const what = item.kind === "BIRTHDAY" ? `para tu cumpleaños te regalamos ${item.value} de descuento` : item.kind === "ANNIVERSARY" ? `para tu aniversario te regalamos ${item.value} de descuento` : `tienes ${item.value} de descuento en tu próxima cita`;
    const when = item.next ? ` si tu cita es ${item.next.from === item.next.until ? `el ${localDay(item.next.from, locale)}` : `del ${localDay(item.next.from, locale)} al ${localDay(item.next.until, locale)}`}` : item.validUntil ? `, hasta el ${localDay(item.validUntil, locale)}` : "";
    return `Hola ${first}, ${what}${when}. Se aplica solo al reservar con este número: ${window.location.origin}/booking`;
  };
  const digits = phone?.replace(/\D/g, "") ?? "";
  const shown = data?.discounts ?? [];

  return (
    <section className="client-discounts" aria-label="Descuentos">
      <div className="cp-head">
        <h4>Descuentos</h4>
        {canEdit && data && !draft ? <button type="button" className="text-button" onClick={() => { setFresh(""); setDraft(blank("NEXT_VISIT", data.dates)); }}>+ Dar un descuento</button> : null}
      </div>
      {error ? <p className="form-error" role="alert">{error}</p> : null}
      {!data && !error ? <p className="muted">Cargando…</p> : null}

      {draft && data ? (
        <div className="cd-form ask-box" role="group" aria-label="Dar un descuento">
          <div className="cp-chips" role="group" aria-label="Para cuándo">
            {KINDS.map(([kind, label]) => <button type="button" key={kind} aria-pressed={draft.kind === kind} onClick={() => setDraft({ ...blank(kind, data.dates), mode: draft.mode, amount: draft.amount })}>{label}</button>)}
          </div>
          <p className="muted">{KINDS.find(([kind]) => kind === draft.kind)?.[2]}</p>
          <div className="cd-row">
            <label>Descuento<input inputMode="decimal" type="number" min={1} max={draft.mode === "PERCENT" ? 100 : 10000} step={1} value={draft.amount} onChange={(event) => setDraft({ ...draft, amount: event.target.value })} placeholder={draft.mode === "PERCENT" ? "15" : "100"} /></label>
            <div className="segmented small" role="group" aria-label="Tipo de descuento">
              <button type="button" aria-pressed={draft.mode === "PERCENT"} onClick={() => setDraft({ ...draft, mode: "PERCENT" })}>%</button>
              <button type="button" aria-pressed={draft.mode === "FIXED"} onClick={() => setDraft({ ...draft, mode: "FIXED" })}>Pesos</button>
            </div>
          </div>
          {draft.kind !== "NEXT_VISIT" ? (
            <div className="cd-row">
              <label>Día<select value={draft.day} onChange={(event) => setDraft({ ...draft, day: event.target.value })}><option value="">Día</option>{Array.from({ length: 31 }, (_, index) => <option key={index + 1} value={index + 1}>{index + 1}</option>)}</select></label>
              <label>Mes<select value={draft.month} onChange={(event) => setDraft({ ...draft, month: event.target.value })}><option value="">Mes</option>{MONTHS.map((month, index) => <option key={month} value={index + 1}>{month}</option>)}</select></label>
              <label>Vale<select value={draft.dateWindow} onChange={(event) => setDraft({ ...draft, dateWindow: event.target.value as Draft["dateWindow"] })}>{Object.entries(WINDOWS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
            </div>
          ) : null}
          <label>Válido para citas hasta (opcional)<input type="date" value={draft.validUntil} onChange={(event) => setDraft({ ...draft, validUntil: event.target.value })} /></label>
          <label className="checkbox-line"><input type="checkbox" checked={draft.bundles} onChange={(event) => setDraft({ ...draft, bundles: event.target.checked })} /><span>También en paquetes</span></label>
          <label className="checkbox-line"><input type="checkbox" checked={draft.onlySome} onChange={(event) => setDraft({ ...draft, onlySome: event.target.checked })} /><span>Solo en algunos servicios</span></label>
          {draft.onlySome ? (
            <div className="cp-chips" role="group" aria-label="Servicios con descuento">
              {services.filter((service) => service.active).map((service) => { const on = draft.serviceIds.includes(service.id); return <button type="button" key={service.id} aria-pressed={on} onClick={() => setDraft({ ...draft, serviceIds: on ? draft.serviceIds.filter((id) => id !== service.id) : [...draft.serviceIds, service.id] })}>{service.name}</button>; })}
            </div>
          ) : null}
          <label>Nota para el equipo (opcional)<input value={draft.note} maxLength={200} onChange={(event) => setDraft({ ...draft, note: event.target.value })} placeholder="Por ejemplo, primera visita" /></label>
          <div className="action-row">
            <button type="button" className="button small" disabled={!ready || saving} onClick={save}>{saving ? "Guardando…" : "Dar descuento"}</button>
            <button type="button" className="text-button" onClick={() => setDraft(null)}>Cancelar</button>
          </div>
        </div>
      ) : null}

      {data && !shown.length && !draft ? <p className="muted">Sin descuentos.</p> : null}
      {shown.length ? (
        <ul className="cd-list">
          {shown.map((item) => (
            <li key={item.id} className={`cd-${item.state.toLowerCase()}`}>
              <p><strong>{item.value}</strong> {item.kind === "NEXT_VISIT" ? "en su próxima cita" : item.kind === "BIRTHDAY" ? "de cumpleaños" : "de aniversario"}<span className="cd-state">{STATES[item.state]}</span></p>
              {describe(item) ? <small>{describe(item)}</small> : null}
              {item.visit ? <small>{item.state === "BOOKED" ? "En su cita del" : "Usado el"} {new Intl.DateTimeFormat(locale, { timeZone: timezone, dateStyle: "medium" }).format(new Date(item.visit.startAt))} · −{money(item.visit.cents, locale, currency)} · {item.visit.reference}</small> : null}
              {item.note ? <small>{item.note}</small> : null}
              {item.id === fresh ? <p className="cd-done" role="status">Listo: se aplica solo cuando reserve con su número.</p> : null}
              {canEdit && item.state !== "REMOVED" ? (
                removing === item.id ? (
                  <span className="segment-remove" role="group" aria-label={`Quitar ${item.value}`}>
                    <span>{item.state === "BOOKED" ? "La cita que ya lo tiene conserva su precio." : "¿Quitar este descuento?"}</span>
                    <button type="button" className="button small danger-ghost" disabled={saving} onClick={() => void send("DELETE", { id: item.id })}>Sí, quitar</button>
                    <button type="button" className="text-button" onClick={() => setRemoving("")}>No</button>
                  </span>
                ) : (
                  <span className="cd-actions">
                    {digits && ["AVAILABLE", "SCHEDULED"].includes(item.state) ? <a className="text-button" href={`https://wa.me/${digits}?text=${encodeURIComponent(message(item))}`} target="_blank" rel="noreferrer">Avisarle por WhatsApp</a> : null}
                    <button type="button" className="text-button" onClick={() => setRemoving(item.id)}>Quitar</button>
                  </span>
                )
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
