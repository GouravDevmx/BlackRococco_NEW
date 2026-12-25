import type { VisitLayout } from "@prisma/client";
import { db } from "../db";
import { hashToken } from "../security";
import { withSerializableRetry } from "../transaction";
import { assertBookableVisitPlan, type VisitPlanRequestItem } from "./slot-policy";

function holdMinutes() {
  const value = Number(process.env.SLOT_HOLD_MINUTES || 5);
  return Number.isFinite(value) ? Math.min(Math.max(value, 2), 15) : 5;
}

export async function createOrMoveHold(input: {
  token: string;
  layout: VisitLayout;
  items: VisitPlanRequestItem[];
  /**
   * The client's earlier hold tokens (an earlier click whose hold may not be released yet).
   * They do not count as conflicts and are removed in the same transaction, so switching
   * from 10:00 to 10:30 with the same specialist never trips over the client's own hold.
   * Only the tokens themselves can do this; holds of other clients are untouched.
   */
  replaces?: string[];
  now?: Date;
}) {
  const now = input.now ?? new Date();
  const tokenHash = hashToken(input.token);
  const replacedHashes = [...new Set((input.replaces ?? []).map(hashToken))].filter((hash) => hash !== tokenHash);
  return withSerializableRetry(async (tx) => {
    const plan = await assertBookableVisitPlan(tx, {
      layout: input.layout,
      items: input.items,
      ownHoldTokenHash: [tokenHash, ...replacedHashes],
      lock: true,
      now,
    });
    if (replacedHashes.length) await tx.bookingHold.deleteMany({ where: { tokenHash: { in: replacedHashes } } });
    const expiresAt = new Date(now.getTime() + holdMinutes() * 60_000);
    const primary = plan.items[0];
    const itemData = plan.items.map((item) => ({
      position: item.position,
      serviceId: item.service.id,
      technicianId: item.technician.id,
      startAt: item.startAt,
      endAt: item.endAt,
    }));
    const hold = await tx.bookingHold.upsert({
      where: { tokenHash },
      create: {
        tokenHash,
        serviceId: primary.service.id,
        technicianId: primary.technician.id,
        layout: plan.layout,
        startAt: plan.startAt,
        endAt: plan.endAt,
        visitDurationMinutes: plan.visitDurationMinutes,
        totalPriceCents: plan.totalPriceCents,
        totalDepositCents: plan.totalDepositCents,
        expiresAt,
        items: { create: itemData },
      },
      update: {
        serviceId: primary.service.id,
        technicianId: primary.technician.id,
        layout: plan.layout,
        startAt: plan.startAt,
        endAt: plan.endAt,
        visitDurationMinutes: plan.visitDurationMinutes,
        totalPriceCents: plan.totalPriceCents,
        totalDepositCents: plan.totalDepositCents,
        expiresAt,
        items: { deleteMany: {}, create: itemData },
      },
      include: { items: { orderBy: { position: "asc" } } },
    });
    return {
      expiresAt: hold.expiresAt.toISOString(),
      layout: hold.layout,
      startAt: hold.startAt.toISOString(),
      endAt: hold.endAt.toISOString(),
      items: hold.items.map((item) => ({
        position: item.position,
        serviceId: item.serviceId,
        technicianId: item.technicianId,
        startAt: item.startAt.toISOString(),
        endAt: item.endAt.toISOString(),
      })),
    };
  });
}

export async function releaseHold(token: string) {
  const tokenHash = hashToken(token);
  await db.bookingHold.deleteMany({ where: { tokenHash } });
}
