"use client";

import { useState } from "react";
import { adminApi } from "./api";
import type { AdminAppointment } from "./types";
import { userMessage } from "@/lib/user-message";

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** What the specialist should know before starting: allergies, drink, birthday. */
export function AdminClientCare({ appointment }: { appointment: AdminAppointment }) {
  const { customer } = appointment;
  const birthday = customer.birthMonth && customer.birthDay ? `${customer.birthDay} de ${MONTHS[customer.birthMonth - 1]}` : null;
  if (!customer.allergies && !customer.drink && !birthday) return null;
  return (
    <section className="client-care" aria-label="Preferencias de la clienta">
      {customer.allergies ? (
        <div className="client-care-alert">
          <strong>Alergias o sensibilidades</strong>
          <p>{customer.allergies}</p>
        </div>
      ) : null}
      <div className="client-care-row">
        {customer.drink ? <span><b>Bebida</b>{customer.drink}</span> : null}
        {birthday ? <span><b>Cumpleaños</b>{birthday}</span> : null}
        <span><b>Cuenta</b>{customer.registered ? "Registrada" : "Invitada"}</span>
      </div>
    </section>
  );
}

/** Finished-work photos for one visit. The client sees them in her profile album. */
export function AdminVisitPhotos({ appointment, onChanged }: { appointment: AdminAppointment; onChanged: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [caption, setCaption] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const canAdd = !["CANCELLED", "NO_SHOW"].includes(appointment.status);

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    if (!file) return;
    setBusy(true); setError("");
    try {
      const form = new FormData();
      form.set("file", file);
      form.set("appointmentId", appointment.id);
      if (caption.trim()) form.set("caption", caption.trim());
      await adminApi("/api/admin/appointments/photos", { method: "POST", body: form });
      setFile(null); setCaption("");
      (event.target as HTMLFormElement).reset();
      onChanged();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo subir la foto."));
    } finally {
      setBusy(false);
    }
  }

  async function remove(id: string) {
    if (!window.confirm("¿Quitar esta foto del álbum de la clienta?")) return;
    setBusy(true); setError("");
    try {
      await adminApi("/api/admin/appointments/photos", {
        method: "DELETE",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id }),
      });
      onChanged();
    } catch (reason) {
      setError(userMessage(reason, "No se pudo quitar la foto."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="visit-photos">
      <h4>Fotos del resultado</h4>
      {appointment.photos.length ? (
        <div className="visit-photo-grid">
          {appointment.photos.map((photo) => (
            <figure key={photo.id}>
              <a href={photo.imageUrl} target="_blank" rel="noreferrer"><img src={photo.imageUrl} alt={photo.caption || "Resultado de la visita"} /></a>
              <button type="button" className="icon-button danger" aria-label="Quitar foto" disabled={busy} onClick={() => void remove(photo.id)}>×</button>
            </figure>
          ))}
        </div>
      ) : (
        <p className="fine-print">La clienta verá aquí las fotos de su diseño terminado.</p>
      )}
      {canAdd ? (
        <form className="visit-photo-form" onSubmit={upload}>
          <input type="file" accept="image/jpeg,image/png,image/webp,image/heic,image/heif" capture="environment" onChange={(event) => setFile(event.target.files?.[0] || null)} aria-label="Foto del resultado" />
          <input value={caption} onChange={(event) => setCaption(event.target.value)} maxLength={120} placeholder="Descripción (opcional)" aria-label="Descripción" />
          <button className="button small" disabled={busy || !file}>{busy ? "Subiendo…" : "Subir foto"}</button>
        </form>
      ) : null}
      {error ? <div className="alert error">{error}</div> : null}
    </section>
  );
}
