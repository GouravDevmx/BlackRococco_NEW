"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";
import { uploadPhotos } from "./photo-resize";
import type { AdminPhoto } from "./types";

const MAX_PHOTOS = 60;
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/** Photos of the studio's work for the public "Galería": upload from the phone, order, delete. */
export default function AdminGallery() {
  const [photos, setPhotos] = useState<AdminPhoto[]>([]);
  const [ready, setReady] = useState(true);
  const [uploading, setUploading] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const data = await adminApi<{ photos: AdminPhoto[]; photoStorageReady: boolean }>("/api/admin/gallery");
      setPhotos(data.photos); setReady(data.photoStorageReady);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo cargar la galería."));
    }
  }, []);
  useLoad(load);

  async function run(action: () => Promise<unknown>, done: string) {
    setError(""); setNotice("");
    try {
      await action();
      setNotice(done);
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar el cambio."));
    } finally {
      setUploading("");
      await load();
    }
  }

  function add(files: FileList | null) {
    const chosen = [...(files ?? [])].slice(0, MAX_PHOTOS - photos.length);
    if (chosen.length) void run(() => uploadPhotos(chosen, "/api/admin/gallery", {}, setUploading), chosen.length === 1 ? "Foto agregada." : `${chosen.length} fotos agregadas.`);
  }

  function move(index: number, direction: -1 | 1) {
    const ids = photos.map((photo) => photo.id);
    [ids[index], ids[index + direction]] = [ids[index + direction], ids[index]];
    void run(() => adminApi("/api/admin/gallery", json("PATCH", { photoIds: ids })), "Orden guardado.");
  }

  return (
    <div className="admin-section">
      <div className="section-toolbar">
        <div><h2>Galería</h2><p>Fotos de tus trabajos. Se ven en la pestaña Galería de tu sitio, en este orden. Las primeras también aparecen en la página de inicio.</p></div>
        {ready && photos.length < MAX_PHOTOS ? (
          <label className="button photo-picker">
            Agregar fotos
            <input type="file" accept="image/*" multiple disabled={Boolean(uploading)} onChange={(event) => { add(event.target.files); event.target.value = ""; }} />
          </label>
        ) : null}
      </div>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {!ready ? <div className="notice notice-warm">Las fotos aún no están conectadas. Cuando agreguemos la clave de Supabase en Railway podrás subirlas desde tu teléfono.</div> : null}
      {uploading ? <p className="muted" role="status"><span className="spinner" /> {uploading}</p> : null}
      {photos.length ? (
        <section className="panel">
          <p className="muted">{photos.length} de {MAX_PHOTOS} fotos</p>
          <div className="photo-grid gallery-admin">
            {photos.map((photo, index) => (
              <figure key={photo.id}>
                <img src={photo.url} alt={`Foto ${index + 1} de la galería`} />
                <figcaption className="row-actions">
                  <button type="button" className="icon-button" disabled={!index} onClick={() => move(index, -1)} aria-label="Mover antes">←</button>
                  <button type="button" className="icon-button" disabled={index === photos.length - 1} onClick={() => move(index, 1)} aria-label="Mover después">→</button>
                  <button type="button" className="icon-button danger" onClick={() => void run(() => adminApi("/api/admin/gallery", json("DELETE", { id: photo.id })), "Foto eliminada.")} aria-label="Eliminar foto">×</button>
                </figcaption>
              </figure>
            ))}
          </div>
        </section>
      ) : ready ? <div className="empty-state"><strong>Sube tus mejores trabajos</strong><span>Toca «Agregar fotos» y elige varias desde tu teléfono a la vez.</span></div> : null}
    </div>
  );
}
