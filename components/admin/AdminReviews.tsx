"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";

type Review = {
  id: string;
  name: string;
  rating: number;
  text: string;
  serviceName: string | null;
  status: "PENDING" | "PUBLISHED" | "HIDDEN";
  reply: string | null;
  verified: boolean;
  createdAt: string;
};
type Filter = "PENDING" | "PUBLISHED" | "HIDDEN";
const labels: Record<Filter, string> = { PENDING: "Por revisar", PUBLISHED: "Publicadas", HIDDEN: "Ocultas" };
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** 1.18: Admin › Reseñas. Reviews from the home page wait here until the salon publishes them. */
export default function AdminReviews({ locale, timezone, onCount }: { locale: string; timezone: string; onCount?: (pending: number) => void }) {
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [filter, setFilter] = useState<Filter>("PENDING");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [replying, setReplying] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const data = await adminApi<{ reviews: Review[]; pending: number }>("/api/admin/reviews");
      setReviews(data.reviews);
      onCount?.(data.pending);
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar las reseñas."));
    }
  }, [onCount]);
  useLoad(load);

  async function run(action: () => Promise<unknown>, done: string) {
    setError(""); setNotice("");
    try {
      await action();
      setNotice(done);
      setReplying(null); setConfirmDelete(null);
      await load();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el cambio."));
    }
  }

  const date = (iso: string) => new Intl.DateTimeFormat(locale, { timeZone: timezone, day: "numeric", month: "short", year: "numeric" }).format(new Date(iso));
  const shown = (reviews ?? []).filter((review) => review.status === filter);
  const count = (status: Filter) => (reviews ?? []).filter((review) => review.status === status).length;

  return (
    <div className="admin-section">
      <div className="section-toolbar">
        <div><h2>Reseñas</h2><p>Lo que escriben tus clientas en tu página. Solo se muestran las que publicas. Responder a cada reseña, buena o mala, da confianza a quien la lee.</p></div>
      </div>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      <div className="segmented" role="tablist" aria-label="Filtrar reseñas">
        {(Object.keys(labels) as Filter[]).map((key) => (
          <button key={key} type="button" role="tab" aria-selected={filter === key} className={filter === key ? "active" : ""} onClick={() => setFilter(key)}>
            {labels[key]} ({count(key)})
          </button>
        ))}
      </div>
      {!reviews ? <div className="loading-card">Cargando reseñas…</div> : null}
      {reviews && !shown.length ? (
        <div className="empty-state"><p>{filter === "PENDING" ? "No hay reseñas por revisar." : filter === "PUBLISHED" ? "Aún no has publicado reseñas." : "No hay reseñas ocultas."}</p></div>
      ) : null}
      <ul className="review-admin-list">
        {shown.map((review) => (
          <li key={review.id} className="panel">
            <div className="review-admin-head">
              <span className="review-admin-stars" aria-label={`${review.rating} de 5 estrellas`}>{"★".repeat(review.rating)}<span aria-hidden="true">{"★".repeat(5 - review.rating)}</span></span>
              <strong>{review.name}</strong>
              {review.verified ? <span className="status confirmed">Clienta verificada</span> : null}
              <span className="muted">{review.serviceName ? `${review.serviceName} · ` : ""}{date(review.createdAt)}</span>
            </div>
            <p className="review-admin-text">{review.text}</p>
            {review.reply && replying !== review.id ? <p className="review-admin-reply"><strong>Tu respuesta:</strong> {review.reply}</p> : null}
            {replying === review.id ? (
              <form className="form-stack" onSubmit={(event) => { event.preventDefault(); void run(() => adminApi("/api/admin/reviews", json("PATCH", { id: review.id, reply })), reply.trim() ? "Respuesta guardada." : "Respuesta quitada."); }}>
                <label>Tu respuesta (se publica debajo de la reseña)<textarea rows={3} maxLength={600} value={reply} onChange={(event) => setReply(event.target.value)} autoFocus /></label>
                <div className="row-actions"><button className="button small">Guardar respuesta</button><button type="button" className="button ghost small" onClick={() => setReplying(null)}>Cancelar</button></div>
              </form>
            ) : (
              <div className="row-actions">
                {review.status !== "PUBLISHED" ? <button type="button" className="button small" onClick={() => void run(() => adminApi("/api/admin/reviews", json("PATCH", { id: review.id, status: "PUBLISHED" })), "Reseña publicada.")}>Publicar</button> : null}
                {review.status !== "HIDDEN" ? <button type="button" className="button ghost small" onClick={() => void run(() => adminApi("/api/admin/reviews", json("PATCH", { id: review.id, status: "HIDDEN" })), "Reseña oculta.")}>Ocultar</button> : null}
                <button type="button" className="button ghost small" onClick={() => { setReplying(review.id); setReply(review.reply || ""); }}>{review.reply ? "Editar respuesta" : "Responder"}</button>
                {confirmDelete === review.id ? (
                  <button type="button" className="button danger small" onClick={() => void run(() => adminApi("/api/admin/reviews", json("DELETE", { id: review.id })), "Reseña eliminada.")}>Sí, eliminarla</button>
                ) : (
                  <button type="button" className="button danger-ghost small" onClick={() => setConfirmDelete(review.id)}>Eliminar</button>
                )}
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
