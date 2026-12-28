"use client";

import { useEffect, useState } from "react";
import AdminCategories from "./AdminCategories";
import CalendarSettings from "./CalendarSettings";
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
      <div className="section-toolbar"><div><h2>Configuración</h2><p>Categorías del menú, datos de contacto y reglas para reservar.</p></div></div>
      <AdminCategories />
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
        <fieldset className="studio-stations">
          <legend>Tu estudio</legend>
          <p className="muted">Si lo llenas, nunca se agendan más pedicuras o manicuras al mismo tiempo que sillones o mesas tienes. Mientras le hacen pies, las manos se hacen en el mismo sillón. Déjalo vacío si no hace falta.</p>
          <div className="field-grid two-columns">
            <label>Sillones de pedicura<input type="number" min={1} max={20} value={settings.pedicureChairs ?? ""} placeholder="Sin límite" onChange={(event) => update("pedicureChairs", event.target.value ? Number(event.target.value) : null)} /></label>
            <label>Mesas de manicura<input type="number" min={1} max={20} value={settings.manicureTables ?? ""} placeholder="Sin límite" onChange={(event) => update("manicureTables", event.target.value ? Number(event.target.value) : null)} /></label>
          </div>
          <label className="checkbox-row"><input type="checkbox" checked={settings.bufferBeforeClose ?? true} onChange={(event) => update("bufferBeforeClose", event.target.checked)} /><span>La limpieza después del último servicio debe caber antes de que termine el turno</span></label>
        </fieldset>
        <fieldset className="deposit-rule">
          <legend>Anticipo para apartar</legend>
          <p className="muted">Una sola regla para todas las citas. Se calcula sobre el total de la visita (los paquetes con su precio especial).</p>
          <label className="checkbox-row"><input type="radio" name="depositMode" checked={settings.depositMode === "NONE"} onChange={() => update("depositMode", "NONE")} /><span>Sin anticipo: la cita queda confirmada al reservar</span></label>
          <label className="checkbox-row"><input type="radio" name="depositMode" checked={settings.depositMode === "PERCENT"} onChange={() => setSettings({ ...settings, depositMode: "PERCENT", depositPercent: settings.depositPercent || 30 })} /><span>Un porcentaje del total</span></label>
          {settings.depositMode === "PERCENT" ? (
            <label className="deposit-value">Porcentaje (%)<input type="number" min={1} max={100} value={settings.depositPercent} onChange={(event) => update("depositPercent", Number(event.target.value))} required /></label>
          ) : null}
          <label className="checkbox-row"><input type="radio" name="depositMode" checked={settings.depositMode === "FIXED"} onChange={() => setSettings({ ...settings, depositMode: "FIXED", depositFixedCents: settings.depositFixedCents || 20000 })} /><span>Un monto fijo por cita</span></label>
          {settings.depositMode === "FIXED" ? (
            <label className="deposit-value">Monto ($)<input type="number" min={1} step="1" value={settings.depositFixedCents / 100} onChange={(event) => update("depositFixedCents", Math.round(Number(event.target.value) * 100))} required /></label>
          ) : null}
          {settings.depositMode !== "NONE" ? (
            <div className="deposit-smart">
              <label className="checkbox-row"><input type="checkbox" checked={settings.depositSmart ?? false} onChange={(event) => update("depositSmart", event.target.checked)} /><span>Anticipo inteligente: pedirlo solo en citas largas o con dos especialistas al mismo tiempo</span></label>
              {settings.depositSmart ? (
                <label className="deposit-value">Citas de más de
                  <select value={settings.depositSmartMinutes ?? 90} onChange={(event) => update("depositSmartMinutes", Number(event.target.value))}>
                    {[60, 90, 120, 150, 180].map((minutes) => <option key={minutes} value={minutes}>{minutes % 60 ? `${Math.floor(minutes / 60)} h ${minutes % 60} min` : `${minutes / 60} h`}</option>)}
                  </select>
                </label>
              ) : null}
              <p className="muted">Las citas cortas con una sola especialista quedan confirmadas al reservar, sin anticipo.</p>
            </div>
          ) : null}
        </fieldset>
        <CalendarSettings calendarId={settings.googleCalendarId || ""} onCalendarId={(value) => update("googleCalendarId", value)} />
        <button className="button" disabled={saving}>{saving ? "Guardando…" : "Guardar configuración"}</button>
      </form>
    </div>
  );
}
