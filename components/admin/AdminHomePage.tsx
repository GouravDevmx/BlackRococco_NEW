"use client";

import { useCallback, useState } from "react";
import { brand } from "@/lib/brand";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";
import { uploadPhotos } from "./photo-resize";
import type { AdminSettings } from "./types";

type Slot = "hero" | "about";
const json = (method: string, body: unknown) => ({ method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });

/**
 * 1.18 (GS, 28 Dec): Admin › Página de inicio. The two home page photos, the main text and the
 * studio's story, and the Google rating shown at the top. Empty text fields use the built-in text.
 */
export default function AdminHomePage() {
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [ready, setReady] = useState(true);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const load = useCallback(async () => {
    try {
      const [data, gallery] = await Promise.all([
        adminApi<{ settings: AdminSettings }>("/api/admin/settings"),
        adminApi<{ photoStorageReady: boolean }>("/api/admin/gallery").catch(() => ({ photoStorageReady: true })),
      ]);
      setSettings(data.settings);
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
        <div><h2>Página de inicio</h2><p>Las fotos y el texto que ven tus clientas al entrar a tu sitio. <a className="text-link" href="/" target="_blank" rel="noreferrer">Ver la página</a></p></div>
      </div>
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {notice ? <div className="alert success" role="status">{notice}</div> : null}
      {!ready ? <div className="notice notice-warm">Las fotos aún no están conectadas. Cuando agreguemos la clave de Supabase en Railway podrás subirlas desde tu teléfono.</div> : null}
      {busy ? <p className="muted" role="status"><span className="spinner" /> {busy}</p> : null}

      <section className="panel form-stack">
        <h3>Fotos</h3>
        {photoField("hero", "Foto principal", "Lo primero que se ve. Una foto horizontal y luminosa de uñas terminadas o del estudio. En el teléfono se recorta al centro.", settings.heroPhotoUrl)}
        {photoField("about", "Foto del estudio", "Va junto al texto «Sobre el estudio». Si no eliges una, se usa una foto de tu Galería.", settings.aboutPhotoUrl)}
      </section>

      <form className="panel form-stack" onSubmit={save}>
        <h3>Texto principal</h3>
        <label>Título<input value={settings.heroTitle || ""} maxLength={90} placeholder={brand.home.heroTitle} onChange={(event) => update("heroTitle", event.target.value || null)} /></label>
        <label>Frase debajo del título<textarea rows={2} maxLength={220} value={settings.heroSubtitle || ""} placeholder={brand.home.heroSubtitle} onChange={(event) => update("heroSubtitle", event.target.value || null)} /></label>
        <p className="muted">Si dejas un campo vacío se usa el texto que ves en gris.</p>

        <h3>Sobre el estudio</h3>
        <label>Título<input value={settings.aboutTitle || ""} maxLength={90} placeholder={brand.home.aboutTitle} onChange={(event) => update("aboutTitle", event.target.value || null)} /></label>
        <label>Texto<textarea rows={5} maxLength={1200} value={settings.aboutText || ""} placeholder={brand.home.aboutText} onChange={(event) => update("aboutText", event.target.value || null)} /></label>
        <p className="muted">Cuenta tu historia con datos reales: desde cuándo atienden, quién está detrás, qué las hace distintas. Deja una línea vacía para separar párrafos.</p>

        <h3>Aviso arriba de la página</h3>
        <p className="muted">Una línea corta en la parte de arriba de todo el sitio, por ejemplo «Agenda de enero abierta» o «San Valentín: reserva antes del 10 de febrero». Se quita sola después de la fecha final. Usa solo avisos reales.</p>
        <label>Texto del aviso<input value={settings.announcementText || ""} maxLength={120} placeholder="Agenda de enero abierta" onChange={(event) => update("announcementText", event.target.value || null)} /></label>
        <div className="field-grid two-columns">
          <label>Enlace (opcional)<input value={settings.announcementLink || ""} placeholder="/booking" onChange={(event) => update("announcementLink", event.target.value || null)} /></label>
          <label>Mostrar hasta (incluido)<input type="date" value={settings.announcementUntil || ""} onChange={(event) => update("announcementUntil", event.target.value || null)} /></label>
        </div>

        <h3>Reseñas de Google</h3>
        <p className="muted">Se muestran arriba en tu página, con un enlace a tu perfil. Actualiza la calificación cuando cambie en Google.</p>
        <div className="field-grid three-columns">
          <label className="span-two">Enlace a tu perfil de Google<input type="url" inputMode="url" value={settings.googleReviewsUrl || ""} placeholder="https://www.google.com/maps/place/…" onChange={(event) => update("googleReviewsUrl", event.target.value || null)} /></label>
          <label>Calificación<input type="number" min={1} max={5} step={0.1} value={settings.googleRating ?? ""} placeholder="4.9" onChange={(event) => update("googleRating", event.target.value ? Number(event.target.value) : null)} /></label>
          <label>Número de reseñas<input type="number" min={0} step={1} value={settings.googleReviewCount ?? ""} placeholder="23" onChange={(event) => update("googleReviewCount", event.target.value ? Number(event.target.value) : null)} /></label>
        </div>
        <label>Seguidoras en Instagram (opcional)<input type="number" min={0} step={1} value={settings.instagramFollowers ?? ""} placeholder="4200" onChange={(event) => update("instagramFollowers", event.target.value ? Number(event.target.value) : null)} /><small className="muted">Se muestra como «4.2 mil seguidoras en Instagram». Actualízalo de vez en cuando.</small></label>
        <label className="checkbox-row"><input type="checkbox" checked={settings.reviewsOpen ?? true} onChange={(event) => update("reviewsOpen", event.target.checked)} /><span>Las clientas pueden dejar una reseña en tu página (tú decides cuáles se publican, en Reseñas)</span></label>
        <button className="button" disabled={Boolean(busy)}>Guardar página de inicio</button>
      </form>
    </div>
  );
}
