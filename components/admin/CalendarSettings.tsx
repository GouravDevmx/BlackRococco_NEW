"use client";

import { useCallback, useState } from "react";
import { useLoad } from "@/lib/use-load";
import { userMessage } from "@/lib/user-message";
import { adminApi } from "./api";

type Status = {
  keyReady: boolean;
  serviceAccountEmail: string | null;
  calendarId: string | null;
  connected: boolean;
  pending: number;
  lastError: { reference: string; message: string | null } | null;
  lastEventAt: string | null;
};

/**
 * 1.18: Configuración › Google Calendar. Shows whether confirmed citas are reaching the salon's
 * calendar, the e-mail to share the calendar with, and a test that writes one event.
 */
export default function CalendarSettings({ calendarId, onCalendarId }: { calendarId: string; onCalendarId: (value: string | null) => void }) {
  const [status, setStatus] = useState<Status | null>(null);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);

  const load = useCallback(async () => {
    try {
      setStatus(await adminApi<Status>("/api/admin/calendar"));
    } catch {
      setStatus(null);
    }
  }, []);
  useLoad(load);

  async function test() {
    setBusy(true); setResult(null);
    try {
      const data = await adminApi<{ calendar: string }>("/api/admin/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "test" }) });
      setResult({ ok: true, text: `Conectado con «${data.calendar}». Las citas confirmadas aparecerán en menos de un minuto.` });
      await adminApi("/api/admin/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "sync" }) }).catch(() => undefined);
      await load();
    } catch (reason) {
      setResult({ ok: false, text: userMessage(reason, "No se pudo conectar con Google Calendar.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <fieldset className="calendar-settings">
      <legend>Google Calendar del salón</legend>
      <p className="muted">Cada cita confirmada se agrega sola a tu Google Calendar, se mueve si cambia de hora y se borra si se cancela.</p>
      <label>Correo de tu Google Calendar<input type="email" inputMode="email" value={calendarId} placeholder="blackrococo@gmail.com" onChange={(event) => onCalendarId(event.target.value.trim() || null)} /></label>
      {status ? (
        <ul className="calendar-steps">
          <li className={status.keyReady ? "done" : ""}>{status.keyReady ? "Clave de Google guardada en Railway." : "Falta la clave de Google en Railway (variable GOOGLE_SERVICE_ACCOUNT_JSON). Los pasos están en tu reporte."}</li>
          {status.serviceAccountEmail ? (
            <li>Comparte tu calendario con <strong className="copyable">{status.serviceAccountEmail}</strong> y el permiso «Hacer cambios en eventos».</li>
          ) : null}
          <li className={status.calendarId ? "done" : ""}>{status.calendarId ? `Calendario: ${status.calendarId}` : "Escribe el correo de tu calendario y guarda."}</li>
          {status.connected ? <li>{status.pending ? `${status.pending} cita${status.pending === 1 ? "" : "s"} por actualizar en tu calendario.` : "Tu calendario está al día."}</li> : null}
          {status.lastError?.message ? <li className="warn">Último problema ({status.lastError.reference}): {status.lastError.message}</li> : null}
        </ul>
      ) : null}
      {status?.keyReady && status.calendarId ? <button type="button" className="button ghost small" disabled={busy} onClick={() => void test()}>{busy ? "Probando…" : "Probar conexión"}</button> : null}
      {result ? <div className={`alert ${result.ok ? "success" : "error"}`} role={result.ok ? "status" : "alert"}>{result.text}</div> : null}
    </fieldset>
  );
}
