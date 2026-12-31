import type { Prisma } from "@prisma/client";
import { AppError } from "../errors";
import { DISCOUNT_LIMITS, discountCents, isYearlyDate, ruleValue, type DiscountRule } from "../discount-rules";
import { appointmentInclude } from "../dto";
import { localToday } from "../timezone";
import { withSerializableRetry } from "../transaction";
import { bookedLines, clientDiscountInclude, describeClientDiscount, discountColumns, findDiscount, isDiscountTakenError, type AppliedDiscount } from "./discounts";

type Tx = Prisma.TransactionClient;
type Actor = { id: string; name: string };
type Value = { mode: "PERCENT" | "FIXED"; percent: number; amountCents: number };

export type NewClientDiscount = Value & {
  customerId: string;
  kind: "NEXT_VISIT" | "BIRTHDAY" | "ANNIVERSARY";
  /** For a birthday or anniversary: the date, saved on her profile. */
  month?: number | null;
  day?: number | null;
  dateWindow: "DAY" | "WEEK" | "MONTH";
  serviceIds: string[];
  bundles: boolean;
  validFrom: string | null;
  validUntil: string | null;
  note: string | null;
};

/** 1.26: staff attach a discount to a client's profile. */
export async function addClientDiscount(input: NewClientDiscount, actor: Actor, timezone: string) {
  const yearly = input.kind !== "NEXT_VISIT";
  if (input.validFrom && input.validUntil && input.validFrom > input.validUntil) throw new AppError("La fecha final va después de la inicial.", 400, "INVALID_DISCOUNT");
  if (input.validUntil && input.validUntil < localToday(timezone)) throw new AppError("Esa fecha ya pasó: elige otra.", 400, "INVALID_DISCOUNT");
  if (yearly && !isYearlyDate(input.month, input.day)) throw new AppError(input.kind === "BIRTHDAY" ? "Escribe el día y el mes de su cumpleaños." : "Escribe el día y el mes de su aniversario.", 400, "INVALID_DISCOUNT");
  try {
    return await withSerializableRetry(async (tx) => {
      const customer = await tx.customer.findUnique({ where: { id: input.customerId }, select: { id: true, _count: { select: { discounts: { where: { active: true } } } } } });
      if (!customer) throw new AppError("Cliente no encontrado.", 404, "CUSTOMER_NOT_FOUND");
      if (customer._count.discounts >= DISCOUNT_LIMITS.maxPerClient) throw new AppError(`Tiene ${DISCOUNT_LIMITS.maxPerClient} descuentos: quita uno antes de dar otro.`, 409, "TOO_MANY_DISCOUNTS");
      if (input.serviceIds.length) {
        const found = await tx.service.count({ where: { id: { in: input.serviceIds }, archivedAt: null } });
        if (found !== new Set(input.serviceIds).size) throw new AppError("Uno de los servicios ya no está en el menú.", 400, "INVALID_DISCOUNT");
      }
      if (yearly) {
        const twin = await tx.customerDiscount.findFirst({ where: { customerId: customer.id, kind: input.kind, active: true }, select: { id: true } });
        if (twin) throw twinError(input.kind);
        await tx.customer.update({ where: { id: customer.id }, data: input.kind === "BIRTHDAY" ? { birthMonth: input.month, birthDay: input.day } : { anniversaryMonth: input.month, anniversaryDay: input.day } });
      }
      return tx.customerDiscount.create({
        data: {
          customerId: customer.id, kind: input.kind, mode: input.mode,
          percent: input.mode === "PERCENT" ? input.percent : 0, amountCents: input.mode === "FIXED" ? input.amountCents : 0,
          dateWindow: yearly ? input.dateWindow : "DAY", serviceIds: [...new Set(input.serviceIds)], bundles: input.bundles,
          validFrom: input.validFrom, validUntil: input.validUntil, note: input.note, createdById: actor.id, createdByName: actor.name,
        },
      });
    });
  } catch (error) {
    if ((error as { code?: string } | null)?.code === "P2002") throw twinError(input.kind);
    throw error;
  }
}
const twinError = (kind: string) => new AppError(kind === "BIRTHDAY" ? "Ya tiene un descuento de cumpleaños. Quítalo para dar otro." : "Ya tiene un descuento de aniversario. Quítalo para dar otro.", 409, "DISCOUNT_EXISTS");

/** Taken off her profile. A visit already booked with it keeps its price. */
export async function removeClientDiscount(id: string, actor: Actor) {
  return withSerializableRetry(async (tx) => {
    const discount = await tx.customerDiscount.findUnique({ where: { id }, select: { id: true, customerId: true, active: true } });
    if (!discount) throw new AppError("Ese descuento ya no existe.", 404, "DISCOUNT_NOT_FOUND");
    if (discount.active) await tx.customerDiscount.update({ where: { id }, data: { active: false, removedAt: new Date(), removedByName: actor.name } });
    return discount.customerId;
  });
}

export async function clientDiscounts(tx: Tx, customerId: string, timezone: string, now = new Date()) {
  const customer = await tx.customer.findUnique({ where: { id: customerId }, include: { discounts: { orderBy: { createdAt: "desc" }, take: 40, include: clientDiscountInclude } } });
  if (!customer) throw new AppError("Cliente no encontrado.", 404, "CUSTOMER_NOT_FOUND");
  return {
    dates: { birthMonth: customer.birthMonth, birthDay: customer.birthDay, anniversaryMonth: customer.anniversaryMonth, anniversaryDay: customer.anniversaryDay },
    // A discount removed before anyone used it is only noise.
    discounts: customer.discounts.filter((item) => item.active || item.appointments.some((visit) => visit.status !== "CANCELLED")).map((item) => describeClientDiscount(item, customer, timezone, now)),
  };
}

/**
 * The discount of a booked visit, changed by the front desk: take it off, look again for the best
 * one she has, or type one by hand. A deposit still to be paid never asks for more than the new total.
 */
export async function changeVisitDiscount(input: { appointmentId: string; action: "remove" | "auto" | "manual"; value?: Value; actor: Actor; settings: { homeContent: Prisma.JsonValue | null; timezone: string } }) {
  try {
    return await withSerializableRetry(async (tx) => {
      const current = await tx.appointment.findUnique({ where: { id: input.appointmentId }, include: appointmentInclude });
      if (!current) throw new AppError("Cita no encontrada.", 404, "APPOINTMENT_NOT_FOUND");
      if (["CANCELLED", "NO_SHOW"].includes(current.status)) throw new AppError("La cita está cancelada: su descuento ya no cambia.", 409, "DISCOUNT_NOT_ALLOWED");
      const now = new Date();
      const lines = bookedLines(current.items);
      const gross = lines.reduce((sum, line) => sum + line.priceCents + line.extras.reduce((all, extra) => all + extra.priceCents, 0), 0);
      let applied: AppliedDiscount | null = null;
      if (input.action === "auto") {
        ({ applied } = await findDiscount(tx, { customerId: current.customerId, visitDate: localToday(input.settings.timezone, current.startAt), lines, settings: input.settings, now, exceptAppointmentId: current.id }));
        if (!applied) throw new AppError("No tiene descuentos para esta fecha y estos servicios.", 409, "NO_DISCOUNT_AVAILABLE");
      } else if (input.action === "manual") {
        const rule: DiscountRule = { mode: input.value!.mode, percent: input.value!.percent, amountCents: input.value!.amountCents, serviceIds: [], bundles: true };
        const value = ruleValue(rule);
        applied = {
          source: "MANUAL", customerDiscountId: null, offerId: null, period: "", cents: discountCents(rule, lines), label: `Descuento del estudio (${value})`,
          rule: { ...rule, from: null, until: null, publicLabel: { es: `Descuento del estudio (${value})`, en: `Studio discount (${value.replace(" %", "%")})` } },
        };
      }
      const total = gross - (applied?.cents ?? 0);
      const reason = applied ? `${applied.label}: −$${(applied.cents / 100).toLocaleString("en-US")}.` : `Se quitó el descuento${current.discountLabel ? `: ${current.discountLabel}` : ""}.`;
      await tx.payment.updateMany({ where: { appointmentId: current.id, status: "PENDING", amountCents: { gt: total } }, data: { amountCents: total } });
      return tx.appointment.update({
        where: { id: current.id },
        data: {
          ...discountColumns(applied),
          bookedPriceCents: total,
          bookedDepositCents: Math.min(current.bookedDepositCents, total),
          statusHistory: { create: { fromStatus: current.status, toStatus: current.status, actorStaffId: input.actor.id, actorLabel: input.actor.name, reason } },
        },
        include: appointmentInclude,
      });
    });
  } catch (error) {
    if (isDiscountTakenError(error)) throw new AppError("Ese descuento ya está en otra cita de la clienta.", 409, "DISCOUNT_TAKEN");
    throw error;
  }
}
