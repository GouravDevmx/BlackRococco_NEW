"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";
import { uploadPhotos } from "./photo-resize";

export type VisitPhoto = { id: string; kind: string; width: number; height: number; url: string | null };
const MAX = 8;
const KINDS = [["BEFORE", "Antes"], ["AFTER", "Después"]] as const;

/**
 * 1.17: before and after photos of this visit, from the phone's camera. Private: only the team
 * sees them, through links that expire. Kept with the client's history in Clientes.
 */
export default function VisitPhotos({ appointmentId, clientName }: { appointmentId: string; clientName: string }) {
  const [photos, setPhotos] = useState<VisitPhoto[]>([]);
  const [ready, setReady] = useState(true);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState("");
  const [removing, setRemoving] = useState("");
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await adminApi<{ photos: VisitPhoto[]; photoStorageReady: boolean }>(`/api/admin/appointments/photos?appointmentId=${encodeURIComponent(appointmentId)}`);
      setPhotos(data.photos); setReady(data.photoStorageReady);
    } catch (reason) {
      setError(userMessage(reason, "No se pudieron cargar las fotos."));
    } finally {
      setLoaded(true);
    }
  }, [appointmentId]);
  useLoad(load);

  async function add(kind: string, files: FileList | null) {
    const chosen = [...(files ?? [])].slice(0, MAX - photos.length);
    if (!chosen.length) return;
    setError("");
    try {
      await uploadPhotos(chosen, "/api/admin/appointments/photos", { appointmentId, kind }, setBusy);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo subir la foto."));
    } finally {
      setBusy("");
      await load();
    }
  }

  async function remove(id: string) {
    setError(""); setRemoving("");
    try {
      const data = await adminApi<{ photos: VisitPhoto[] }>("/api/admin/appointments/photos", { method: "DELETE", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ id }) });
      setPhotos(data.photos);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo quitar la foto."));
    }
  }

  if (!loaded) return null;
  return (
    <section className="visit-photos" aria-label="Fotos de la visita">
      <h4>Fotos antes y después</h4>
      {!ready ? <p className="muted">Las fotos se activan cuando la clave de Supabase está en Railway.</p> : null}
      <div className="vp-columns">
        {KINDS.map(([kind, label]) => {
          const list = photos.filter((photo) => photo.kind === kind);
          return (
            <div className="vp-column" key={kind}>
              <div className="vp-head">
                <strong>{label}</strong>
                {ready && photos.length < MAX ? (
                  <label className="text-button vp-add">
                    {list.length ? "Agregar otra" : "Agregar foto"}
                    <input type="file" accept="image/*" capture="environment" disabled={Boolean(busy)} aria-label={`Agregar foto de ${label.toLowerCase()}`}
                      onChange={(event) => { void add(kind, event.target.files); event.target.value = ""; }} />
                  </label>
                ) : null}
              </div>
              {list.length ? (
                <ul className="vp-thumbs">
                  {list.map((photo, index) => (
                    <li key={photo.id}>
                      {photo.url
                        ? <a href={photo.url} target="_blank" rel="noreferrer"><img src={photo.url} alt={`${label} ${index + 1} de ${clientName}`} width={photo.width} height={photo.height} loading="lazy" /></a>
                        : <span className="vp-missing">Foto guardada</span>}
                      {removing === photo.id ? (
                        <span className="vp-remove" role="group" aria-label="Quitar foto">
                          <button type="button" className="button small danger-ghost" onClick={() => void remove(photo.id)}>Quitar</button>
                          <button type="button" className="text-button" onClick={() => setRemoving("")}>No</button>
                        </span>
                      ) : <button type="button" className="icon-button vp-x" aria-label={`Quitar ${label.toLowerCase()} ${index + 1}`} onClick={() => setRemoving(photo.id)}>×</button>}
                    </li>
                  ))}
                </ul>
              ) : <p className="muted vp-empty">Sin fotos</p>}
            </div>
          );
        })}
      </div>
      {busy ? <p className="muted" role="status"><span className="spinner" /> {busy}</p> : null}
      {error ? <div className="alert error" role="alert">{error}</div> : null}
    </section>
  );
}
