"use client";

import { useEffect, useState } from "react";
import { adminApi } from "./api";
import type { AdminSettings } from "./types";
import { userMessage } from "@/lib/user-message";

export default function AdminSettingsPanel() {
  const [settings, setSettings] = useState<AdminSettings | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    adminApi<{ settings: AdminSettings }>("/api/admin/settings")
      .then((data) => setSettings(data.settings))
      .catch((reason: unknown) => setError(userMessage(reason, "No se pudo cargar la configuración.")));
  }, []);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!settings) return;
    setSaving(true);
    setError("");
    try {
      const data = await adminApi<{ settings: AdminSettings }>("/api/admin/settings", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(settings),
      });
      setSettings(data.settings);
      setNotice("Configuración guardada.");
    } catch (reason) {
      setError(userMessage(reason, "No se pudo guardar la configuración."));
    } finally {
      setSaving(false);
    }
  }

  if (!settings) return <div className="loading-card">Cargando configuración…</div>;
  const update = <K extends keyof AdminSettings>(key: K, value: AdminSettings[K]) => setSettings({ ...settings, [key]: value });

  return (
    <div className="admin-section">
      <div className="section-toolbar"><div><h2>Configuración</h2><p>Datos de contacto del estudio y reglas para reservar.</p></div></div>
      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert success">{notice}<button type="button" onClick={() => setNotice("")}>×</button></div> : null}
      <form className="panel form-stack" onSubmit={save}>
        <h3>Contacto</h3>
        <div className="field-grid two-columns">
          <label>Nombre del estudio<input value={settings.name} onChange={(event) => update("name", event.target.value)} required /></label>
          <label>WhatsApp con código de país<input value={settings.whatsapp || ""} onChange={(event) => update("whatsapp", event.target.value || null)} placeholder="+52 33 1234 5678" /></label>
          <label className="span-two">Dirección<input value={settings.address} onChange={(event) => update("address", event.target.value)} /></label>
          <label>Teléfono<input value={settings.phone || ""} onChange={(event) => update("phone", event.target.value || null)} /></label>
          <label>Instagram<input value={settings.instagram || ""} onChange={(event) => update("instagram", event.target.value || null)} placeholder="blackrococo.gdl" /></label>
        </div>
        <label>Datos para el anticipo<textarea rows={3} maxLength={1000} value={settings.manualPaymentInstructions || ""} onChange={(event) => update("manualPaymentInstructions", event.target.value || null)} placeholder="Banco, CLABE y a nombre de quién" /></label>
        <h3>Reservas</h3>
        <div className="field-grid three-columns">
          <label>Horarios cada (min)<input type="number" min={5} max={120} value={settings.slotMinutes} onChange={(event) => update("slotMinutes", Number(event.target.value))} /></label>
          <label>Se puede reservar con (días) de anticipación<input type="number" min={1} max={365} value={settings.bookingHorizonDays} onChange={(event) => update("bookingHorizonDays", Number(event.target.value))} /></label>
          <label>Aviso mínimo para reservar (min)<input type="number" min={0} max={10080} value={settings.minLeadMinutes} onChange={(event) => update("minLeadMinutes", Number(event.target.value))} /></label>
          <label>Cancelar en línea hasta (horas antes)<input type="number" min={0} max={720} value={settings.cancellationCutoffHours} onChange={(event) => update("cancellationCutoffHours", Number(event.target.value))} /></label>
          <label>Tiempo para pagar el anticipo (min)<input type="number" min={5} max={10080} value={settings.paymentHoldMinutes} onChange={(event) => update("paymentHoldMinutes", Number(event.target.value))} /></label>
        </div>
        <button className="button" disabled={saving}>{saving ? "Guardando…" : "Guardar configuración"}</button>
      </form>
    </div>
  );
}
