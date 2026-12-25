import { Prisma } from "@prisma/client";

export type ErrorDetails = Record<string, unknown> | undefined;

export class AppError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: ErrorDetails;

  constructor(message: string, status = 500, code = "INTERNAL_ERROR", details?: ErrorDetails) {
    super(message);
    this.name = "AppError";
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/**
 * A serialization conflict that is safe to retry: P2034 from Prisma's query
 * engine, or the same Postgres failure (40001) surfaced by a driver adapter.
 */
export function isPrismaRetryable(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) return error.code === "P2034";
  if (!(error instanceof Error)) return false;
  const cause = (error as { cause?: { kind?: string; originalCode?: string } }).cause;
  return (
    error.message.includes("TransactionWriteConflict") ||
    cause?.kind === "TransactionWriteConflict" ||
    cause?.originalCode === "40001"
  );
}

export function isAppointmentOverlapError(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const text = `${error.message} ${JSON.stringify(error.meta ?? {})}`;
    return text.includes("Appointment_no_technician_overlap") || text.includes("AppointmentItem_no_technician_overlap");
  }
  return error instanceof Error && (error.message.includes("Appointment_no_technician_overlap") || error.message.includes("AppointmentItem_no_technician_overlap"));
}

export function asAppError(error: unknown): AppError {
  if (error instanceof AppError) return error;
  if (isAppointmentOverlapError(error) || isPrismaRetryable(error)) {
    return new AppError(
      "Ese horario acaba de ocuparse. Selecciona otro.",
      409,
      "SLOT_TAKEN",
    );
  }
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") {
      return new AppError("Ya existe un registro con ese dato.", 409, "UNIQUE_CONSTRAINT");
    }
    if (error.code === "P2003") {
      return new AppError(
        "No se puede completar la operación porque el registro está en uso.",
        409,
        "RELATION_CONSTRAINT",
      );
    }
    if (error.code === "P2025") {
      return new AppError("El registro solicitado no existe.", 404, "NOT_FOUND");
    }
  }
  return new AppError("Ocurrió un error inesperado.", 500, "INTERNAL_ERROR");
}
