import type { NotificationChannel } from "@prisma/client";
import { AppError } from "../errors";

/** Automatic attempts per message. After this, staff decide. */
export const MAX_NOTIFICATION_ATTEMPTS = 8;

export type FailureKind =
  | "TEMPORARY"
  | "RATE_LIMITED"
  | "TIMEOUT"
  | "PERMANENT"
  | "UNCONFIGURED"
  | "UNCERTAIN"
  | "EXPIRED";

/** Reasons staff can read. They never include message bodies, codes, contact data or credentials. */
const FAILURE_REASONS: Record<FailureKind, string> = {
  TEMPORARY: "El proveedor no respondió correctamente; se reintentará automáticamente.",
  RATE_LIMITED: "El proveedor pidió esperar por límite de envíos; se reintentará automáticamente.",
  TIMEOUT: "El proveedor tardó demasiado; se reintentará con la misma clave para no duplicar el mensaje.",
  PERMANENT: "El proveedor rechazó el mensaje (por ejemplo, destinatario o plantilla inválidos). Revisa los datos antes de reintentar.",
  UNCONFIGURED: "El canal de mensajes no está configurado por completo; se reintentará cuando lo esté.",
  UNCERTAIN: "No sabemos si el mensaje llegó: el proveedor no confirmó el envío. Confirma con la clienta antes de reenviar.",
  EXPIRED: "El código de acceso venció antes de enviarse; la clienta debe pedir uno nuevo.",
};

/** Kinds that stop automatic retries until staff act. */
export const NEEDS_STAFF: ReadonlySet<FailureKind> = new Set(["PERMANENT", "UNCERTAIN", "EXPIRED"]);

/** Channels where repeating a send after a timeout cannot duplicate a message. */
function channelIsIdempotent(channel: NotificationChannel) {
  return channel === "CONSOLE";
}

/**
 * Turns a send error into a safe category. Timeouts on a provider without
 * idempotency are UNCERTAIN: the message may have been delivered, so it is
 * not re-sent automatically.
 */
export function classifyFailure(error: unknown, channel: NotificationChannel): { kind: FailureKind; httpStatus: number | null } {
  if (error instanceof AppError) {
    if (/CONFIGURATION_ERROR|TEMPLATE_REQUIRED|CHANNEL_UNSUPPORTED/.test(error.code)) return { kind: "UNCONFIGURED", httpStatus: null };
    const status = typeof error.details?.status === "number" ? error.details.status : null;
    if (status === 429) return { kind: "RATE_LIMITED", httpStatus: status };
    if (status === 408) return { kind: channelIsIdempotent(channel) ? "TIMEOUT" : "UNCERTAIN", httpStatus: status };
    if (status !== null && status >= 400 && status < 500) return { kind: "PERMANENT", httpStatus: status };
    return { kind: "TEMPORARY", httpStatus: status };
  }
  const name = error instanceof Error ? error.name : "";
  if (name === "TimeoutError" || name === "AbortError") {
    return { kind: channelIsIdempotent(channel) ? "TIMEOUT" : "UNCERTAIN", httpStatus: null };
  }
  return { kind: "TEMPORARY", httpStatus: null };
}

export function safeLastError(kind: FailureKind, httpStatus: number | null) {
  return httpStatus ? `${FAILURE_REASONS[kind]} (HTTP ${httpStatus})` : FAILURE_REASONS[kind];
}

/** Minutes until the next automatic attempt: 2, 4, 8 … capped at 6 hours. */
export function retryDelayMinutes(attempts: number) {
  return Math.min(2 ** Math.max(1, attempts), 360);
}
