export class AdminApiError extends Error {
  readonly code?: string;
  constructor(message: string, code?: string) {
    super(message);
    this.name = "AdminApiError";
    this.code = code;
  }
}

/** Fired when the staff session has ended (sessions last 12 hours), so the panel can say so once. */
export const SESSION_EXPIRED_EVENT = "admin:session-expired";

export async function adminApi<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: "no-store", ...init });
  const data = (await response.json().catch(() => ({}))) as T & { error?: string; code?: string };
  if (response.status === 401 && data.code === "UNAUTHORIZED" && typeof window !== "undefined") {
    window.dispatchEvent(new Event(SESSION_EXPIRED_EVENT));
  }
  if (!response.ok) throw new AdminApiError(data.error || "La operación no pudo completarse.", data.code);
  return data;
}

export function money(cents: number, locale: string, currency: string): string {
  return new Intl.NumberFormat(locale, { style: "currency", currency }).format(cents / 100);
}

export const statusLabels: Record<string, string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmada",
  CHECKED_IN: "Llegó",
  IN_SERVICE: "En servicio",
  COMPLETED: "Completada",
  CANCELLED: "Cancelada",
  NO_SHOW: "No asistió",
};

export const paymentLabels: Record<string, string> = {
  NOT_REQUIRED: "Sin depósito",
  PENDING: "Pago pendiente",
  PAID: "Pagado",
  FAILED: "Pago fallido",
  REFUND_PENDING: "Reembolso pendiente",
  REFUNDED: "Reembolsado",
};
