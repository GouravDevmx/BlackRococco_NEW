import type { Appointment, Prisma, SalonSettings } from "@prisma/client";

export async function awardCompletionPoints(
  tx: Prisma.TransactionClient,
  appointment: Appointment,
  settings: SalonSettings,
) {
  if (appointment.loyaltyPointsEarned > 0) return appointment.loyaltyPointsEarned;
  const eligibleCents = Math.max(0, appointment.bookedPriceCents - appointment.discountCents);
  const points = Math.floor(eligibleCents / settings.loyaltyEarnEveryCents);
  if (points <= 0) return 0;
  const existing = await tx.loyaltyTransaction.findUnique({
    where: { dedupeKey: `appointment-earn:${appointment.id}` },
  });
  if (existing) return Math.max(0, existing.points);
  const account = await tx.loyaltyAccount.upsert({
    where: { customerId: appointment.customerId },
    create: { customerId: appointment.customerId },
    update: {},
  });
  const balanceAfter = account.points + points;
  await tx.loyaltyAccount.update({
    where: { customerId: appointment.customerId },
    data: { points: balanceAfter, lifetimeEarned: { increment: points } },
  });
  await tx.loyaltyTransaction.create({
    data: {
      customerId: appointment.customerId,
      appointmentId: appointment.id,
      type: "EARN",
      points,
      balanceAfter,
      dedupeKey: `appointment-earn:${appointment.id}`,
      note: "Puntos obtenidos por una visita completada.",
    },
  });
  await tx.appointment.update({
    where: { id: appointment.id },
    data: { loyaltyPointsEarned: points },
  });
  return points;
}

export async function restoreRedeemedPoints(
  tx: Prisma.TransactionClient,
  appointment: Appointment,
) {
  if (appointment.loyaltyPointsRedeemed <= 0) return 0;
  const existing = await tx.loyaltyTransaction.findUnique({
    where: { dedupeKey: `appointment-restore:${appointment.id}` },
  });
  if (existing) return existing.points;
  const account = await tx.loyaltyAccount.upsert({
    where: { customerId: appointment.customerId },
    create: { customerId: appointment.customerId },
    update: {},
  });
  const balanceAfter = account.points + appointment.loyaltyPointsRedeemed;
  await tx.loyaltyAccount.update({
    where: { customerId: appointment.customerId },
    data: {
      points: balanceAfter,
      lifetimeRedeemed: {
        decrement: Math.min(account.lifetimeRedeemed, appointment.loyaltyPointsRedeemed),
      },
    },
  });
  await tx.loyaltyTransaction.create({
    data: {
      customerId: appointment.customerId,
      appointmentId: appointment.id,
      type: "RESTORE",
      points: appointment.loyaltyPointsRedeemed,
      balanceAfter,
      dedupeKey: `appointment-restore:${appointment.id}`,
      note: "Puntos devueltos por cancelación.",
    },
  });
  return appointment.loyaltyPointsRedeemed;
}
