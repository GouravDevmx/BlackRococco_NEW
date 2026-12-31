"use client";

import { formatMoney } from "@/lib/format-money";
import { useCallback, useEffect, useRef, useState } from "react";
import AppointmentDetails from "./AppointmentDetails";
import type { PublicAppointment } from "./appointment-types";
import { userMessage } from "@/lib/user-message";
import { useI18n } from "@/components/LangProvider";
import { tr, type Lang } from "@/lib/i18n";

const STORAGE_KEY = "blackrococcov1-appointment-token";

type ManageResponse = { appointment?: PublicAppointment; error?: string; refundPending?: boolean };

type AppointmentCredential = { managementToken: string } | { accessToken: string };

function credentialFromFragment(value: string): AppointmentCredential | null {
  if (value.startsWith("m:")) {
    const managementToken = value.slice(2);
    return managementToken ? { managementToken } : null;
  }
  if (value.startsWith("a:")) {
    const accessToken = value.slice(2);
    return accessToken ? { accessToken } : null;
  }
  // Backward compatibility for links created before credential prefixes were added.
  return value ? { managementToken: value } : null;
}

/** The headline for each state. "Aún no confirmada" is only ever said of a PENDING booking. */
export function bannerFor(appointment: Pick<PublicAppointment, "status" | "totalDepositCents" | "salon">, lang: Lang = "es") {
  const t = (es: string, vars?: Record<string, string | number>) => tr(lang, es, vars);
  switch (appointment.status) {
    case "CONFIRMED":
      return { title: t("Cita confirmada"), message: t("Guarda esta página o tu código para consultar cambios.") };
    case "CHECKED_IN":
      return { title: t("Ya estás en el salón"), message: t("Registramos tu llegada. Tu especialista te atenderá en unos momentos.") };
    case "IN_SERVICE":
      return { title: t("Tu servicio está en curso"), message: t("Disfruta tu visita. Al terminar verás aquí el resumen.") };
    case "COMPLETED":
      return { title: t("Servicio completado"), message: t("Gracias por visitarnos. Tu código sigue disponible aquí.") };
    case "CANCELLED":
      return { title: t("Cita cancelada"), message: t("Cuando quieras, reserva otra fecha.") };
    case "NO_SHOW":
      return { title: t("Cita cerrada"), message: t("Comunícate con el salón para agendar una nueva visita.") };
    case "PENDING": {
      // The slot is held, but the visit is not confirmed until the deposit arrives.
      const deposit = formatMoney(appointment.totalDepositCents, appointment.salon.locale, appointment.salon.currency);
      return {
        title: appointment.totalDepositCents > 0 ? t("Falta tu anticipo para confirmar") : t("Reserva recibida · aún no confirmada"),
        message: appointment.totalDepositCents > 0
          ? t("Apartamos tu horario. Tu cita queda confirmada al recibir {amount}.", { amount: deposit })
          : t("Apartamos tu horario. Te avisaremos en cuanto el estudio la confirme."),
      };
    }
    default:
      // A state added later must not borrow another state's promise.
      return { title: t("Tu cita"), message: t("Consulta abajo el estado actual de tu visita.") };
  }
}

export default function AppointmentManager() {
  const [token, setToken] = useState("");
  const [appointment, setAppointment] = useState<PublicAppointment | null>(null);
  const [loading, setLoading] = useState(true);
  const [cancelling, setCancelling] = useState(false);
  const [error, setError] = useState("");
  const { t, lang, lp } = useI18n();

  useEffect(() => {
    // Read the access key from the link (or this tab's storage) after the first render.
    let active = true;
    queueMicrotask(() => {
      if (active) restore();
    });
    return () => {
      active = false;
    };

    function restore() {
    let storedCredential = "";
    const hash = window.location.hash.slice(1);
    if (hash) {
      try {
        storedCredential = decodeURIComponent(hash);
      } catch {
        storedCredential = hash;
      }
      sessionStorage.setItem(STORAGE_KEY, storedCredential);
      history.replaceState(null, "", window.location.pathname);
    } else {
      storedCredential = sessionStorage.getItem(STORAGE_KEY) || "";
    }
    setToken(storedCredential);
    const credential = credentialFromFragment(storedCredential);
    if (!credential) {
      setLoading(false);
      setError(tr(lang, "Este enlace no contiene una clave de acceso. Busca la cita con tu código y teléfono."));
      return;
    }

    fetch("/api/public/appointments/manage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credential),
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as ManageResponse;
        if (!response.ok || !data.appointment) throw new Error(data.error || tr(lang, "No se pudo cargar la cita."));
        setAppointment(data.appointment);
      })
      .catch((reason: unknown) => {
        setError(userMessage(reason, tr(lang, "No se pudo cargar la cita.")));
      })
      .finally(() => setLoading(false));
    }
  }, []);

  // Reload the authoritative state after the deposit deadline, or when the
  // client comes back to this tab.
  const lastRefresh = useRef(0);
  const refresh = useCallback(() => {
    const credential = credentialFromFragment(token);
    if (!credential) return;
    lastRefresh.current = Date.now();
    fetch("/api/public/appointments/manage", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(credential),
      cache: "no-store",
    })
      .then(async (response) => {
        const data = (await response.json().catch(() => ({}))) as ManageResponse;
        if (response.ok && data.appointment) setAppointment(data.appointment);
      })
      .catch(() => undefined);
  }, [token]);
  useEffect(() => {
    if (!appointment || !["PENDING", "CONFIRMED"].includes(appointment.status)) return;
    const onReturn = () => {
      if (document.visibilityState === "visible" && Date.now() - lastRefresh.current > 5_000) refresh();
    };
    window.addEventListener("focus", onReturn);
    document.addEventListener("visibilitychange", onReturn);
    return () => {
      window.removeEventListener("focus", onReturn);
      document.removeEventListener("visibilitychange", onReturn);
    };
  }, [appointment, refresh]);

  async function cancel() {
    setCancelling(true);
    setError("");
    try {
      const credential = credentialFromFragment(token);
      if (!credential) throw new Error(t("La clave de acceso ya no está disponible."));
      const response = await fetch("/api/public/appointments/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(credential),
      });
      const data = (await response.json().catch(() => ({}))) as ManageResponse;
      if (!response.ok || !data.appointment) throw new Error(data.error || t("No se pudo cancelar la cita."));
      setAppointment(data.appointment);
      if (data.refundPending) {
        setError(t("La cita fue cancelada. El reembolso está en proceso y el salón dará seguimiento."));
      }
    } catch (reason) {
      setError(userMessage(reason, t("No se pudo cancelar la cita.")));
    } finally {
      setCancelling(false);
    }
  }

  if (loading) return <div className="loading-card">{t("Cargando tu confirmación…")}</div>;

  const banner = appointment ? bannerFor(appointment, lang) : null;

  return (
    <div className="manage-container">
      {error ? <div className="alert error" role="alert">{error}</div> : null}
      {appointment ? (
        <>
          <div className={`success-banner ${appointment.status === "PENDING" ? "pending" : ["CANCELLED", "NO_SHOW"].includes(appointment.status) ? "closed" : ""}`} data-testid="status-banner"><span aria-hidden="true">{appointment.status === "PENDING" ? "…" : ["CANCELLED", "NO_SHOW"].includes(appointment.status) ? "×" : "✓"}</span><div><strong>{banner?.title}</strong><p>{banner?.message}</p></div></div>
          <AppointmentDetails
            appointment={appointment}
            cancelling={cancelling}
            onCancel={cancel}
            onRefresh={refresh}
            reviewAccess={credentialFromFragment(token)}
          />
        </>
      ) : (
        <div className="empty-state tall">
          <h2>{t("No pudimos abrir la cita")}</h2>
          <p>{t("Usa el código y el teléfono de la reserva para recuperar el acceso.")}</p>
          <a className="button" href={lp("/appointment")}>{t("Buscar mi cita")}</a>
        </div>
      )}
    </div>
  );
}
