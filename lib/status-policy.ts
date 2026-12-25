import type { AppointmentStatus, Role } from "@prisma/client";
import { AppError } from "./errors";
import { cancellationWindow } from "./policy-copy";

/** Staff-facing names, as in the agenda. */
const STATUS_NAMES: Record<AppointmentStatus, string> = {
  PENDING: "Pendiente",
  CONFIRMED: "Confirmada",
  CHECKED_IN: "Llegó",
  IN_SERVICE: "En servicio",
  COMPLETED: "Completada",
  CANCELLED: "Cancelada",
  NO_SHOW: "No asistió",
};

const transitions: Record<AppointmentStatus, readonly AppointmentStatus[]> = {
  PENDING: ["CONFIRMED", "CANCELLED"],
  CONFIRMED: ["CHECKED_IN", "CANCELLED", "NO_SHOW"],
  CHECKED_IN: ["IN_SERVICE", "CANCELLED"],
  IN_SERVICE: ["COMPLETED"],
  COMPLETED: [],
  CANCELLED: [],
  NO_SHOW: [],
};

export function allowedNextStatuses(status: AppointmentStatus, role: Role): AppointmentStatus[] {
  const values = [...transitions[status]];
  if (role === "TECHNICIAN") {
    return values.filter((next) => ["CHECKED_IN", "IN_SERVICE", "COMPLETED"].includes(next));
  }
  return values;
}

export function assertStatusTransition(
  current: AppointmentStatus,
  next: AppointmentStatus,
  role: Role,
): void {
  if (current === next) return;
  if (!allowedNextStatuses(current, role).includes(next)) {
    throw new AppError(
      `No se puede pasar una cita de “${STATUS_NAMES[current]}” a “${STATUS_NAMES[next]}”.`,
      409,
      "INVALID_STATUS_TRANSITION",
      { current, next },
    );
  }
}

export function canCustomerCancel(
  status: AppointmentStatus,
  startAt: Date,
  cutoffHours: number,
  now = new Date(),
): boolean {
  if (status !== "PENDING" && status !== "CONFIRMED") return false;
  return startAt.getTime() - now.getTime() >= cutoffHours * 60 * 60 * 1000;
}

export function assertCustomerCancellationAllowed(
  status: AppointmentStatus,
  startAt: Date,
  cutoffHours: number,
  now = new Date(),
): void {
  if (status !== "PENDING" && status !== "CONFIRMED") {
    throw new AppError("Esta cita ya no se puede cancelar en línea.", 409, "CANCELLATION_NOT_ALLOWED");
  }
  if (!canCustomerCancel(status, startAt, cutoffHours, now)) {
    throw new AppError(
      `La cancelación en línea era ${cancellationWindow(cutoffHours)}. Para cancelar o cambiar tu horario ahora, comunícate con el estudio.`,
      409,
      "CANCELLATION_CUTOFF",
      { cutoffHours },
    );
  }
}
