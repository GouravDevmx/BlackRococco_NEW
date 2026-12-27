"use client";

import { useCallback, useMemo, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";

export type MessageItem = {
  id: string;
  type: string;
  label: string;
  clientName: string;
  phoneDigits: string;
  message: string;
  reference: string;
  /** None for a waitlist message: there is no visit yet. */
  appointmentId: string | null;
  services: string;
  startAt: string;
  createdAt: string;
  failed: boolean;
  /** pending: waiting for the studio; sent / dismissed: done; outdated: the visit moved on; queued: going out automatically. */
  state: "pending" | "sent" | "dismissed" | "outdated" | "queued";
  sentAt: string | null;
};

const json = (body: unknown) => ({ method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
export const whatsappHref = (item: { phoneDigits: string; message: string }) => `https://wa.me/${item.phoneDigits}?text=${encodeURIComponent(item.message)}`;

/** Close a message: sent from the studio's WhatsApp, or not needed. */
export async function closeMessage(id: string, action: "sent" | "dismiss") {
  await adminApi("/api/admin/notifications", json({ id, action }));
}

/**
 * One message card: who, which visit, the text, and the actions. "Enviar por WhatsApp" opens
 * WhatsApp with the text ready; after that, "Ya lo envié" closes it.
 */
export function MessageCard({ item, when, onDone, onOpenAppointment, compact = false }: {
  item: MessageItem;
  when: (value: string) => string;
  onDone: (id: string, action: "sent" | "dismiss") => Promise<void> | void;
  onOpenAppointment?: (item: MessageItem) => void;
  compact?: boolean;
}) {
  const [opened, setOpened] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const waiting = item.state === "pending" || item.state === "outdated";
  return (
    <li className={`msg-card ${waiting ? "" : "done"}`}>
      <div className="msg-head">
        <span className={`msg-type type-${item.type.toLowerCase()}`}>{item.label}</span>
        {item.state === "sent" ? <span className="msg-state">Enviado{item.sentAt ? ` ${when(item.sentAt)}` : ""}</span> : null}
        {item.state === "dismissed" ? <span className="msg-state">Descartado</span> : null}
        {item.state === "outdated" ? <span className="msg-state">La cita ya cambió</span> : null}
        {item.state === "queued" ? <span className="msg-state">Se envía solo</span> : null}
        {item.failed ? <span className="msg-state warn">No salió automáticamente</span> : null}
      </div>
      {!compact ? (
        <p className="msg-who"><strong>{item.clientName}</strong><span>{item.type === "REBOOK_REMINDER" ? "Última visita: " : item.type === "WAITLIST_OPENING" ? "Horario libre: " : ""}{item.services} · {when(item.startAt)}</span></p>
      ) : null}
      <p className={`msg-text ${expanded ? "open" : ""}`}>{item.message}</p>
      {item.message.length > 140 ? (
        <button type="button" className="text-button small" onClick={() => setExpanded((value) => !value)}>{expanded ? "Ver menos" : "Ver mensaje completo"}</button>
      ) : null}
      <div className="msg-actions">
        <a className={`button small ${waiting ? "" : "secondary"}`} href={whatsappHref(item)} target="_blank" rel="noreferrer" onClick={() => setOpened(true)}>
          {waiting ? "Enviar por WhatsApp" : "Enviar de nuevo"}
        </a>
        {waiting ? (
          <button type="button" className={`button small ${opened ? "" : "secondary"}`} onClick={() => void onDone(item.id, "sent")}>Ya lo envié</button>
        ) : null}
        {waiting ? <button type="button" className="button ghost small" onClick={() => void onDone(item.id, "dismiss")}>Descartar</button> : null}
        {onOpenAppointment && item.appointmentId && item.type !== "REBOOK_REMINDER" ? <button type="button" className="text-button small" onClick={() => onOpenAppointment(item)}>Ver cita</button> : null}
      </div>
    </li>
  );
}

/**
 * Mensajes: the WhatsApp messages the studio sends to clients (booking received, confirmation,
 * reminders, changes). Waiting ones first, grouped by when the visit is; sent ones in their own tab.
 * Each also appears inside its visit in the Agenda.
 */
export default function AdminMessages({ locale, timezone, today, onOpenAppointment, onCount }: {
  locale: string;
  timezone: string;
  today: string;
  onOpenAppointment: (item: MessageItem) => void;
  onCount?: (count: number) => void;
}) {
  const [view, setView] = useState<"pending" | "sent">("pending");
  const [items, setItems] = useState<MessageItem[]>([]);
  const [pendingCount, setPendingCount] = useState(0);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [pending, shown] = await Promise.all([
        adminApi<{ items: MessageItem[] }>("/api/admin/notifications"),
        view === "sent" ? adminApi<{ items: MessageItem[] }>("/api/admin/notifications?view=sent") : Promise.resolve(null),
      ]);
      setPendingCount(pending.items.length);
      onCount?.(pending.items.length);
      setItems(shown ? shown.items : pending.items);
      setError("");
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar los mensajes."));
    } finally {
      setLoading(false);
    }
  }, [view, onCount]);
  useLoad(load);

  async function done(id: string, action: "sent" | "dismiss") {
    setError("");
    try {
      await closeMessage(id, action);
      setItems((current) => current.filter((item) => item.id !== id));
      setPendingCount((count) => {
        const next = Math.max(0, count - 1);
        onCount?.(next);
        return next;
      });
      setNotice(action === "sent" ? "Marcado como enviado." : "Mensaje descartado.");
    } catch (reason) {
      setError(userMessage(reason, "No se pudo actualizar el mensaje."));
    }
  }

  const dayOf = useCallback((value: string) => new Intl.DateTimeFormat("en-CA", { timeZone: timezone, year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date(value)), [timezone]);
  const when = useCallback((value: string) => new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value)), [locale, timezone]);
  const shown = items.filter((item) => {
    const query = search.trim().toLowerCase();
    return !query || item.clientName.toLowerCase().includes(query) || item.phoneDigits.includes(query.replace(/\D/g, "") || "~") || item.reference.toLowerCase().includes(query);
  });
  const groups = useMemo(() => {
    if (view === "sent") return [{ title: "Últimos 14 días", items: shown }];
    const tomorrow = new Date(`${today}T12:00:00Z`); tomorrow.setUTCDate(tomorrow.getUTCDate() + 1);
    const tomorrowDay = tomorrow.toISOString().slice(0, 10);
    const buckets = [
      { title: "Citas de hoy", items: [] as MessageItem[] },
      { title: "Citas de mañana", items: [] as MessageItem[] },
      { title: "Próximas citas", items: [] as MessageItem[] },
      { title: "Cancelaciones y cambios", items: [] as MessageItem[] },
      // NAIL-502/503: clients to invite back and waitlisted clients a time opened for.
      { title: "Lista de espera e invitaciones a volver", items: [] as MessageItem[] },
    ];
    for (const item of shown) {
      const day = dayOf(item.startAt);
      if (item.type === "WAITLIST_OPENING" || item.type === "REBOOK_REMINDER") buckets[4].items.push(item);
      else if (item.type === "BOOKING_CANCELLED") buckets[3].items.push(item);
      else if (day <= today) buckets[0].items.push(item);
      else if (day === tomorrowDay) buckets[1].items.push(item);
      else buckets[2].items.push(item);
    }
    for (const bucket of buckets) bucket.items.sort((a, b) => a.startAt.localeCompare(b.startAt));
    return buckets.filter((bucket) => bucket.items.length);
  }, [shown, view, today, dayOf]);

  return (
    <div className="admin-section messages-section">
      <div className="section-toolbar">
        <div>
          <h2>Mensajes</h2>
          <p>Toca «Enviar por WhatsApp»: se abre con el texto listo para la clienta. Después marca «Ya lo envié».</p>
        </div>
      </div>
      <div className="msg-toolbar">
        <div className="segmented" role="tablist" aria-label="Mensajes">
          <button type="button" role="tab" aria-selected={view === "pending"} onClick={() => setView("pending")}>Por enviar{pendingCount ? <span className="count-badge">{pendingCount}</span> : null}</button>
          <button type="button" role="tab" aria-selected={view === "sent"} onClick={() => setView("sent")}>Enviados</button>
        </div>
        <label className="msg-search">
          <span className="sr-only">Buscar clienta</span>
          <input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Buscar clienta, teléfono o referencia" />
        </label>
      </div>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {loading && !items.length ? <div className="loading-card">Cargando mensajes…</div> : null}
      {!loading && !shown.length ? (
        <div className="empty-state">
          <strong>{view === "pending" ? (search ? "Nada coincide con tu búsqueda" : "Todo al día") : "Aún no hay mensajes enviados"}</strong>
          <span>{view === "pending" ? "Cuando haya una reserva, un cambio o un recordatorio, el mensaje aparece aquí listo para enviar." : "Aquí verás lo que ya enviaste en los últimos 14 días."}</span>
        </div>
      ) : null}
      {groups.map((group) => (
        <section className="msg-group" key={group.title} aria-label={group.title}>
          <h3>{group.title} <span className="muted">({group.items.length})</span></h3>
          <ul className="msg-list">
            {group.items.map((item) => <MessageCard key={item.id} item={item} when={when} onDone={done} onOpenAppointment={onOpenAppointment} />)}
          </ul>
        </section>
      ))}
      <WaitlistList locale={locale} />
    </div>
  );
}

type WaitlistEntry = { id: string; name: string; phone: string; phoneDigits: string; date: string; services: string; technician: string | null; status: string; statusLabel: string };

/**
 * NAIL-503: clients who asked to hear if a time opens. When one opens, their message appears
 * above under "Lista de espera"; here is who is waiting, by day.
 */
function WaitlistList({ locale }: { locale: string }) {
  const [entries, setEntries] = useState<WaitlistEntry[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setEntries((await adminApi<{ entries: WaitlistEntry[] }>("/api/admin/waitlist")).entries);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar la lista de espera."));
    }
  }, []);
  useLoad(load);
  async function remove(id: string) {
    try {
      await adminApi("/api/admin/waitlist", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      setEntries((current) => (current ?? []).filter((entry) => entry.id !== id));
    } catch (reason) {
      setError(userMessage(reason, "No se pudo quitar."));
    }
  }
  const day = (value: string) => new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long", day: "numeric", month: "short" }).format(new Date(`${value}T12:00:00Z`));
  const waiting = (entries ?? []).filter((entry) => entry.status !== "BOOKED").length;
  return (
    <details className="msg-group waitlist">
      <summary><h3>Lista de espera <span className="muted">({waiting})</span></h3></summary>
      <p className="muted">Clientas que pidieron aviso si se libera un horario. Cuando se libera uno que les queda, su mensaje aparece arriba listo para enviar.</p>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {entries && !entries.length ? <p className="muted">Nadie en espera por ahora.</p> : null}
      {entries?.length ? (
        <ul className="waitlist-list">
          {entries.map((entry) => (
            <li key={entry.id}>
              <div><strong>{entry.name}</strong> <span className="muted">{entry.phone}</span></div>
              <div>{day(entry.date)} · {entry.services}{entry.technician ? ` · con ${entry.technician}` : ""}</div>
              <div className="waitlist-actions">
                <span className={`waitlist-status st-${entry.status.toLowerCase()}`}>{entry.statusLabel}</span>
                <a className="text-button small" href={`https://wa.me/${entry.phoneDigits}`} target="_blank" rel="noreferrer">Abrir chat</a>
                {entry.status !== "BOOKED" ? <button type="button" className="text-button small" onClick={() => void remove(entry.id)}>Quitar</button> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
    </details>
  );
}

/** The messages of one visit, inside its panel in the Agenda (the same ones as in Mensajes). */
export function AppointmentMessages({ appointmentId, phone, locale, timezone }: { appointmentId: string; phone: string; locale: string; timezone: string }) {
  const [items, setItems] = useState<MessageItem[] | null>(null);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setItems((await adminApi<{ items: MessageItem[] }>(`/api/admin/notifications?appointmentId=${encodeURIComponent(appointmentId)}`)).items);
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar los mensajes de la cita."));
    }
  }, [appointmentId]);
  useLoad(load);
  const when = (value: string) => new Intl.DateTimeFormat(locale, { timeZone: timezone, day: "numeric", month: "short", hour: "numeric", minute: "2-digit" }).format(new Date(value));
  const digits = phone.replace(/\D/g, "");
  return (
    <section className="visit-messages" aria-label="Mensajes de la cita">
      <div className="visit-messages-head">
        <h4>Mensajes</h4>
        {digits ? <a className="text-button small" href={`https://wa.me/${digits}`} target="_blank" rel="noreferrer">Abrir chat de WhatsApp</a> : null}
      </div>
      {error ? <p className="alert error">{error}</p> : null}
      {items === null && !error ? <p className="muted">Cargando…</p> : null}
      {items && !items.length ? <p className="muted">Esta cita aún no tiene mensajes.</p> : null}
      {items?.length ? (
        <ul className="msg-list">
          {items.map((item) => (
            <MessageCard key={item.id} item={item} when={when} compact onDone={async (id, action) => {
              try {
                await closeMessage(id, action);
                await load();
              } catch (reason) {
                setError(userMessage(reason, "No se pudo actualizar el mensaje."));
              }
            }} />
          ))}
        </ul>
      ) : null}
    </section>
  );
}
