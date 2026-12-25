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
      <div className="section-toolbar"><div><h2>Configuración</h2><p>Reglas de reserva, identidad y contacto del salón.</p></div></div>
      {error ? <div className="alert error">{error}</div> : null}
      {notice ? <div className="alert success">{notice}<button type="button" onClick={() => setNotice("")}>×</button></div> : null}
      <form className="panel form-stack" onSubmit={save}>
        <h3>Datos públicos</h3>
        <div className="field-grid two-columns">
          <label>Nombre<input value={settings.name} onChange={(event) => update("name", event.target.value)} required /></label>
          <label>Zona horaria<input value={settings.timezone} onChange={(event) => update("timezone", event.target.value)} required /></label>
          <label className="span-two">Dirección<input value={settings.address} onChange={(event) => update("address", event.target.value)} /></label>
          <label>Teléfono<input value={settings.phone || ""} onChange={(event) => update("phone", event.target.value || null)} /></label>
          <label>WhatsApp con código de país<input value={settings.whatsapp || ""} onChange={(event) => update("whatsapp", event.target.value || null)} /></label>
          <label>Moneda<input maxLength={3} value={settings.currency} onChange={(event) => update("currency", event.target.value.toUpperCase())} /></label>
          <label>Configuración regional<input value={settings.locale} onChange={(event) => update("locale", event.target.value)} /></label>
        </div>
        <h3>Reglas de agenda</h3>
        <div className="field-grid three-columns">
          <label>Intervalo de horarios (min)<input type="number" min={5} max={120} value={settings.slotMinutes} onChange={(event) => update("slotMinutes", Number(event.target.value))} /></label>
          <label>Horizonte de reserva (días)<input type="number" min={1} max={365} value={settings.bookingHorizonDays} onChange={(event) => update("bookingHorizonDays", Number(event.target.value))} /></label>
          <label>Anticipación mínima (min)<input type="number" min={0} max={10080} value={settings.minLeadMinutes} onChange={(event) => update("minLeadMinutes", Number(event.target.value))} /></label>
          <label>Cierre de cancelación (h)<input type="number" min={0} max={720} value={settings.cancellationCutoffHours} onChange={(event) => update("cancellationCutoffHours", Number(event.target.value))} /></label>
          <label>Vencimiento de depósito (min)<input type="number" min={5} max={10080} value={settings.paymentHoldMinutes} onChange={(event) => update("paymentHoldMinutes", Number(event.target.value))} /></label>
          <label>Oferta de lista de espera (min)<input type="number" min={5} max={1440} value={settings.waitlistOfferMinutes} onChange={(event) => update("waitlistOfferMinutes", Number(event.target.value))} /></label>
          <label>Código de acceso cliente (min)<input type="number" min={5} max={60} value={settings.customerLoginCodeMinutes} onChange={(event) => update("customerLoginCodeMinutes", Number(event.target.value))} /></label>
        </div>
        <h3>Lealtad e inventario</h3>
        <div className="field-grid three-columns">
          <label>Importe para ganar 1 punto (centavos)<input type="number" min={1} value={settings.loyaltyEarnEveryCents} onChange={(event) => update("loyaltyEarnEveryCents", Number(event.target.value))} /></label>
          <label>Valor de 1 punto (centavos)<input type="number" min={1} value={settings.loyaltyRedemptionCents} onChange={(event) => update("loyaltyRedemptionCents", Number(event.target.value))} /></label>
          <label>Mínimo para canjear<input type="number" min={1} value={settings.loyaltyMinimumRedeemPoints} onChange={(event) => update("loyaltyMinimumRedeemPoints", Number(event.target.value))} /></label>
        </div>
        <label className="checkbox-line"><input type="checkbox" checked={settings.allowNegativeInventory} onChange={(event) => update("allowNegativeInventory", event.target.checked)} /> Permitir inventario negativo al completar servicios</label>
        <label>Instrucciones para depósito manual<textarea rows={4} maxLength={1000} value={settings.manualPaymentInstructions || ""} onChange={(event) => update("manualPaymentInstructions", event.target.value || null)} /></label>
        <button className="button" disabled={saving}>{saving ? "Guardando…" : "Guardar configuración"}</button>
      </form>
    </div>
  );
}
