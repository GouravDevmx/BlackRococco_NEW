"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";

type Item = {
  id: string;
  label: string;
  clientName: string;
  phoneDigits: string;
  message: string;
  reference: string;
  startAt: string;
  failed: boolean;
};

/**
 * WhatsApp messages waiting for the studio. One tap opens WhatsApp with the text
 * ready; after sending, "Ya lo envié" clears it. With Meta connected only messages
 * that failed to go out automatically appear here.
 */
export default function AdminMessages({ locale, timezone }: { locale: string; timezone: string }) {
  const [items, setItems] = useState<Item[]>([]);
  const [opened, setOpened] = useState<string[]>([]);
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    try {
      setItems((await adminApi<{ items: Item[] }>("/api/admin/notifications")).items);
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar los mensajes por enviar."));
    }
  }, []);
  useLoad(load);

  async function close(id: string, action: "sent" | "dismiss") {
    try {
      await adminApi("/api/admin/notifications", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id, action }) });
      setItems((current) => current.filter((item) => item.id !== id));
    } catch (reason) {
      setError(userMessage(reason, "No se pudo actualizar el aviso."));
    }
  }

  if (!items.length && !error) return null;
  const when = (value: string) => new Intl.DateTimeFormat(locale, { timeZone: timezone, weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).format(new Date(value));
  return (
    <section className="panel messages-panel" aria-label="Mensajes por enviar">
      <div className="panel-title">
        <h2>Mensajes por enviar <span className="count-badge">{items.length}</span></h2>
        <p>Cada uno abre WhatsApp con el texto listo para la clienta.</p>
      </div>
      {error ? <p className="alert error" role="alert">{error}</p> : null}
      <ul className="message-list">
        {items.map((item) => (
          <li key={item.id}>
            <div>
              <strong>{item.label}: {item.clientName}</strong>
              <small>{item.reference}, cita {when(item.startAt)}{item.failed ? ". No salió automáticamente" : ""}</small>
              <p>{item.message}</p>
            </div>
            <div className="action-row">
              <a className="button small" href={`https://wa.me/${item.phoneDigits}?text=${encodeURIComponent(item.message)}`} target="_blank" rel="noreferrer" onClick={() => setOpened((current) => [...current, item.id])}>Enviar por WhatsApp</a>
              {opened.includes(item.id) ? <button type="button" className="button secondary small" onClick={() => void close(item.id, "sent")}>Ya lo envié</button> : null}
              <button type="button" className="button ghost small" onClick={() => void close(item.id, "dismiss")}>Descartar</button>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}
