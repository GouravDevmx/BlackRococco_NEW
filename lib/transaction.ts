import { Prisma } from "@prisma/client";
import { db } from "./db";
import { isPrismaRetryable } from "./errors";

export async function withSerializableRetry<T>(
  operation: (tx: Prisma.TransactionClient) => Promise<T>,
  maxAttempts = 3,
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await db.$transaction(operation, {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
        maxWait: 5_000,
        timeout: 10_000,
      });
    } catch (error) {
      lastError = error;
      if (!isPrismaRetryable(error) || attempt === maxAttempts) throw error;
    }
  }
  throw lastError;
}


export async function lockSalonConfigurationShared(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${"salon-configuration"}))`;
}

export async function lockSalonConfiguration(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"salon-configuration"}))`;
}

export async function lockTechnicianDay(
  tx: Prisma.TransactionClient,
  technicianId: string,
  localDate: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock_shared(hashtext(${"technician-config"}), hashtext(${technicianId}))`;
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`technician:${technicianId}`}), hashtext(${localDate}))`;
}

export async function lockTechnicianConfiguration(
  tx: Prisma.TransactionClient,
  technicianId: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"technician-config"}), hashtext(${technicianId}))`;
}

export async function lockStaffAdministration(
  tx: Prisma.TransactionClient,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"staff-administration"}))`;
}

export async function lockIdempotencyKey(
  tx: Prisma.TransactionClient,
  key: string,
): Promise<void> {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${"booking-idempotency"}), hashtext(${key}))`;
}
