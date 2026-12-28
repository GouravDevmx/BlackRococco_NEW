import type { Prisma } from "@prisma/client";
import { AppError } from "../errors";

/**
 * 1.17 (GS, 27 Dec 23:40 and 23:49): the anticipo is one yes/no per client.
 *
 * - Staff confirm her payment: the box ticks itself, and every other cita of hers still waiting
 *   for an anticipo is confirmed too (one anticipo covers all her citas).
 * - While it is ticked, a new cita is confirmed at once, online or at the desk.
 * - It never comes off the bill and is never refunded: an on-time cancellation keeps it.
 * - Staff untick it, with a note, after a no-show or a late cancellation. Every change is kept
 *   with who, when and why.
 */

export type AnticipoActor = { id: string | null; label: string };
type Tx = Prisma.TransactionClient;

export const ANTICIPO_NOTE_MAX = 300;

const METHOD_LABELS: Record<string, string> = { TRANSFER: "transferencia", CASH: "efectivo", CARD: "tarjeta" };

/** "Recibido por transferencia (BR-20261228-D96C8375C3)". */
export function paymentNote(method: string, reference: string) {
  return `Recibido por ${METHOD_LABELS[method] ?? "pago"} (${reference}).`;
}

/** The note staff see filled in when they mark a no-show or cancel: "No asistió a su cita del 28 dic". */
export function defaultRemovalNote(kind: "NO_SHOW" | "CANCELLED", startAt: Date, timezone: string, locale = "es-MX") {
  const day = new Intl.DateTimeFormat(locale, { timeZone: timezone, day: "numeric", month: "short" }).format(startAt).replace(".", "");
  return kind === "NO_SHOW" ? `No asistió a su cita del ${day}.` : `Canceló tarde su cita del ${day}.`;
}

/**
 * Ticks or unticks a client's anticipo inside the caller's transaction and records why.
 * Returns the ids of the citas this confirmed (when it was ticked), so the caller can tell her.
 */
export async function setAnticipo(
  tx: Tx,
  input: {
    customerId: string;
    paid: boolean;
    amountCents?: number;
    note?: string | null;
    appointment?: { id: string; reference: string } | null;
    actor: AnticipoActor;
    now?: Date;
  },
) {
  const note = input.note?.trim().slice(0, ANTICIPO_NOTE_MAX) || null;
  if (!input.paid && !note) throw new AppError("Escribe por qué se quita el anticipo.", 400, "ANTICIPO_NOTE_REQUIRED");
  const now = input.now ?? new Date();
  const customer = await tx.customer.findUnique({ where: { id: input.customerId }, select: { id: true, anticipoPaid: true, anticipoCents: true } });
  if (!customer) throw new AppError("Cliente no encontrado.", 404, "CUSTOMER_NOT_FOUND");
  const confirmed: string[] = [];
  if (customer.anticipoPaid !== input.paid) {
    const amountCents = input.paid ? Math.max(0, Math.round(input.amountCents ?? customer.anticipoCents)) : customer.anticipoCents;
    await tx.customer.update({
      where: { id: customer.id },
      data: { anticipoPaid: input.paid, anticipoCents: amountCents, anticipoChangedAt: now },
    });
    await tx.customerAnticipoEvent.create({
      data: {
        customerId: customer.id,
        paid: input.paid,
        amountCents,
        note,
        appointmentId: input.appointment?.id ?? null,
        reference: input.appointment?.reference ?? null,
        actorStaffId: input.actor.id,
        actorLabel: input.actor.label,
        createdAt: now,
      },
    });
  }
  if (input.paid) confirmed.push(...(await confirmWaitingCitas(tx, customer.id, input.appointment?.id ?? null, input.actor, now)));
  return { confirmed };
}

/** Her other citas still waiting for an anticipo: she has one now, so they are confirmed. */
async function confirmWaitingCitas(tx: Tx, customerId: string, exceptId: string | null, actor: AnticipoActor, now: Date) {
  const waiting = await tx.appointment.findMany({
    where: {
      customerId,
      status: "PENDING",
      paymentStatus: "PENDING",
      startAt: { gt: now },
      OR: [{ paymentExpiresAt: null }, { paymentExpiresAt: { gt: now } }],
      ...(exceptId ? { id: { not: exceptId } } : {}),
    },
    select: { id: true },
  });
  for (const { id } of waiting) {
    await tx.payment.deleteMany({ where: { appointmentId: id, status: "PENDING" } });
    await tx.appointmentItem.updateMany({ where: { appointmentId: id }, data: { bookedDepositCents: 0 } });
    await tx.appointment.update({
      where: { id },
      data: {
        status: "CONFIRMED",
        paymentStatus: "NOT_REQUIRED",
        paymentExpiresAt: null,
        bookedDepositCents: 0,
        coveredByAnticipo: true,
        statusHistory: {
          create: { fromStatus: "PENDING", toStatus: "CONFIRMED", actorStaffId: actor.id, actorLabel: actor.label, reason: "Confirmada con su anticipo." },
        },
      },
    });
  }
  return waiting.map((item) => item.id);
}
