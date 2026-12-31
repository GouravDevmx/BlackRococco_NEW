import { Prisma, type CustomerDiscount } from "@prisma/client";
import { AppError } from "../errors";
import { homeContent } from "../home-content";
import { liveOffers, offerRule, offerText, type Offer } from "../offers";
import { discountCents, isYearlyDate, ruleValue, yearlyMatch, yearlyWindow, type DateWindow, type DiscountLine, type DiscountRule } from "../discount-rules";
import { localToday } from "../timezone";
import { storedExtras } from "./extras";
import { depositFor, splitCents, visitShape } from "./pricing";
import type { ValidatedVisitPlan } from "./slot-policy";

/**
 * 1.26 (GS, 31 Dec): the one place that decides which discount a visit gets.
 *
 * Two sources: discounts attached to a client's profile (next visit, birthday, anniversary) and the
 * offers of the home page that have a price rule. Each visit gets one: the one that saves her most.
 * On a tie the public offer goes first, so her own discount stays for another day.
 *
 * The dates of a discount are about the day of the visit, not the day she books. "Already used"
 * comes from her visits: any visit that carries it and is not cancelled. The database has the same
 * rule as a unique index, so two bookings at the same instant can't both get it.
 */
type Tx = Prisma.TransactionClient;
type Settings = { homeContent: Prisma.JsonValue | null; timezone: string };

export type StoredRule = DiscountRule & {
  /** Visit days it is good for, as resolved when it was applied (null = no limit). */
  from: string | null;
  until: string | null;
  /** What the client reads, in both languages. */
  publicLabel: { es: string; en: string };
};
export type AppliedDiscount = {
  source: "CUSTOMER" | "OFFER" | "MANUAL";
  customerDiscountId: string | null;
  offerId: string | null;
  period: string;
  /** For the team: "Descuento de cumpleaños (15 %)". */
  label: string;
  cents: number;
  rule: StoredRule;
};
/** Why the offer she tapped is not applied (the form explains it in her language). */
export type OfferRefusal = "ENDED" | "VISIT_DATE" | "SERVICES" | "NEW_CLIENTS" | "USED" | "NEEDS_PHONE" | "BETTER";

export const KIND_LABELS: Record<string, string> = { NEXT_VISIT: "Descuento de regalo", BIRTHDAY: "Descuento de cumpleaños", ANNIVERSARY: "Descuento de aniversario" };
/** Visits that count as "she has already used it" / "she has already come". */
const COUNTS = { not: "CANCELLED" as const };

/** The visit day a discount of hers covers, or null when that day is not in it. */
export function personalWindow(discount: Pick<CustomerDiscount, "kind" | "dateWindow" | "validFrom" | "validUntil">, customer: { birthMonth: number | null; birthDay: number | null; anniversaryMonth: number | null; anniversaryDay: number | null }, visitDate: string) {
  if (discount.validFrom && visitDate < discount.validFrom) return null;
  if (discount.validUntil && visitDate > discount.validUntil) return null;
  if (discount.kind === "NEXT_VISIT") return { period: "", from: discount.validFrom, until: discount.validUntil };
  const [month, day] = discount.kind === "BIRTHDAY" ? [customer.birthMonth, customer.birthDay] : [customer.anniversaryMonth, customer.anniversaryDay];
  if (!isYearlyDate(month, day)) return null;
  return yearlyMatch(month!, day!, discount.dateWindow as DateWindow, visitDate);
}

const ruleOf = (discount: CustomerDiscount): DiscountRule => ({ mode: discount.mode === "FIXED" ? "FIXED" : "PERCENT", percent: discount.percent, amountCents: discount.amountCents, serviceIds: discount.serviceIds, bundles: discount.bundles });

/** The discount for a visit (or none), and why the offer she tapped didn't apply. */
export async function findDiscount(tx: Tx, input: {
  phoneE164?: string | null;
  customerId?: string | null;
  visitDate: string;
  lines: DiscountLine[];
  settings: Settings;
  now: Date;
  /** A visit being repriced does not count as "already used" for itself. */
  exceptAppointmentId?: string;
  tappedOfferId?: string | null;
}): Promise<{ applied: AppliedDiscount | null; refusal: OfferRefusal | null }> {
  const known = Boolean(input.phoneE164 || input.customerId);
  const customer = known ? await tx.customer.findUnique({
    where: input.customerId ? { id: input.customerId } : { phoneE164: input.phoneE164! },
    include: { discounts: { where: { active: true }, orderBy: { createdAt: "asc" } } },
  }) : null;
  const visits = customer ? await tx.appointment.findMany({
    where: { customerId: customer.id, status: COUNTS, ...(input.exceptAppointmentId ? { id: { not: input.exceptAppointmentId } } : {}) },
    select: { customerDiscountId: true, discountPeriod: true, offerId: true },
  }) : [];

  const options: AppliedDiscount[] = [];
  for (const discount of customer?.discounts ?? []) {
    const window = personalWindow(discount, customer!, input.visitDate);
    if (!window || visits.some((visit) => visit.customerDiscountId === discount.id && visit.discountPeriod === window.period)) continue;
    const rule = ruleOf(discount);
    const cents = discountCents(rule, input.lines);
    if (!cents) continue;
    const value = ruleValue(rule);
    options.push({
      source: "CUSTOMER", customerDiscountId: discount.id, offerId: null, period: window.period, cents,
      label: `${KIND_LABELS[discount.kind] ?? "Descuento"} (${value})`,
      // Before she proves the number is hers the page never says it is about her birthday.
      rule: { ...rule, from: window.from, until: window.until, publicLabel: { es: `Tu descuento (${value})`, en: `Your discount (${value.replace(" %", "%")})` } },
    });
  }

  const refuse = (offer: Offer): OfferRefusal | null => {
    const rule = offerRule(offer)!;
    if ((offer.from && input.visitDate < offer.from) || (offer.until && input.visitDate > offer.until)) return "VISIT_DATE";
    if (!discountCents(rule, input.lines)) return "SERVICES";
    if (offer.discount.newClients && !known) return "NEEDS_PHONE";
    if (offer.discount.newClients && visits.length) return "NEW_CLIENTS";
    if (visits.some((visit) => visit.offerId === offer.id)) return "USED";
    return null;
  };
  const offers = liveOffers(homeContent(input.settings.homeContent).offers, input.settings.timezone, input.now);
  for (const offer of offers) {
    const rule = offerRule(offer);
    if (!rule || refuse(offer)) continue;
    const es = offerText(offer, "es");
    const en = offerText(offer, "en");
    options.push({
      source: "OFFER", customerDiscountId: null, offerId: offer.id, period: "", cents: discountCents(rule, input.lines),
      label: `Oferta: ${es.value} ${es.title}`,
      rule: { ...rule, from: offer.from || null, until: offer.until || null, publicLabel: { es: `${es.value} ${es.title}`, en: `${en.value} ${en.title}` } },
    });
  }
  options.sort((a, b) => b.cents - a.cents || Number(b.source === "OFFER") - Number(a.source === "OFFER"));
  const applied = options[0] ?? null;

  let refusal: OfferRefusal | null = null;
  if (input.tappedOfferId && applied?.offerId !== input.tappedOfferId) {
    const tapped = offers.find((offer) => offer.id === input.tappedOfferId);
    if (!tapped) refusal = "ENDED";
    else if (offerRule(tapped)) refusal = refuse(tapped) ?? "BETTER";
  }
  return { applied, refusal };
}

/** A checked plan as the discount sees it. */
export const planLines = (plan: Pick<ValidatedVisitPlan, "items">): DiscountLine[] => plan.items.map((item) => ({
  serviceId: item.service.id, inBundle: Boolean(item.bundleId), priceCents: item.priceCents - item.extrasPriceCents, extras: item.extras,
}));
/** A saved visit's services, at the prices they were booked at. */
export const bookedLines = (items: { serviceId: string; bookedBundleName: string | null; bookedPriceCents: number; extras?: unknown }[]): DiscountLine[] => items.map((item) => ({
  serviceId: item.serviceId, inBundle: Boolean(item.bookedBundleName), priceCents: item.bookedPriceCents, extras: storedExtras(item.extras),
}));

/** The plan with the discount taken off: her total, and the deposit worked out on that total. */
export function discountedPlan(plan: ValidatedVisitPlan, applied: AppliedDiscount | null): ValidatedVisitPlan {
  if (!applied?.cents) return plan;
  const totalPriceCents = Math.max(0, plan.totalPriceCents - applied.cents);
  const totalDepositCents = depositFor(totalPriceCents, plan.settings, visitShape(plan.items.map((item) => ({ technicianId: item.technician.id, startAt: item.startAt, endAt: item.endAt }))));
  const deposits = splitCents(totalDepositCents, plan.items.map((item) => item.priceCents));
  return { ...plan, totalPriceCents, totalDepositCents, items: plan.items.map((item, index) => ({ ...item, depositCents: deposits[index] })) };
}

/** The columns of a visit that carry its discount. */
export function discountColumns(applied: AppliedDiscount | null) {
  return applied?.cents
    ? { discountCents: applied.cents, discountSource: applied.source, discountLabel: applied.label, discountRule: applied.rule as unknown as Prisma.InputJsonValue, customerDiscountId: applied.customerDiscountId, offerId: applied.offerId, discountPeriod: applied.period }
    : NO_DISCOUNT;
}
const NO_DISCOUNT = { discountCents: 0, discountSource: null, discountLabel: null, discountRule: Prisma.DbNull, customerDiscountId: null, offerId: null, discountPeriod: "" };

export function storedRule(value: unknown): StoredRule | null {
  if (!value || typeof value !== "object" || !("mode" in value)) return null;
  const rule = value as Partial<StoredRule>;
  return {
    mode: rule.mode === "FIXED" ? "FIXED" : "PERCENT", percent: Number(rule.percent) || 0, amountCents: Number(rule.amountCents) || 0,
    serviceIds: Array.isArray(rule.serviceIds) ? rule.serviceIds.map(String) : [], bundles: rule.bundles !== false,
    from: rule.from ?? null, until: rule.until ?? null,
    publicLabel: rule.publicLabel ?? { es: "Descuento", en: "Discount" },
  };
}

/**
 * What a visit costs after its services change: the same rule on what is left. When nothing it
 * applies to is left, the discount is let go (and she can use it on another visit).
 */
export function repriced(current: { discountCents: number; discountRule: unknown }, items: Parameters<typeof bookedLines>[0]) {
  const lines = bookedLines(items);
  const gross = lines.reduce((sum, line) => sum + line.priceCents + line.extras.reduce((all, extra) => all + extra.priceCents, 0), 0);
  const rule = current.discountCents > 0 ? storedRule(current.discountRule) : null;
  if (!rule) return { total: gross, columns: {}, note: "" };
  const cents = discountCents(rule, lines);
  if (cents) return { total: gross - cents, columns: { discountCents: cents }, note: cents === current.discountCents ? "" : ` Descuento ajustado a $${(cents / 100).toLocaleString("en-US")}.` };
  return { total: gross, columns: NO_DISCOUNT, note: " El descuento ya no aplica a lo que quedó." };
}

/** The unique index refused a second visit with the same discount (two bookings at the same instant). */
export function isDiscountTakenError(error: unknown) {
  const text = error instanceof Error ? `${error.message} ${JSON.stringify((error as { meta?: unknown }).meta ?? "")}` : "";
  return (error as { code?: string } | null)?.code === "P2002" && /discount|offer/i.test(text);
}
export const discountTaken = () => new AppError("Ese descuento ya está en otra de tus citas. Revisa el nuevo total antes de confirmar.", 409, "QUOTE_CHANGED");

export type ClientDiscountState = "AVAILABLE" | "SCHEDULED" | "BOOKED" | "USED" | "EXPIRED" | "NO_DATE" | "REMOVED";
type WithVisits = CustomerDiscount & { appointments: { reference: string; startAt: Date; status: string; discountPeriod: string; discountCents: number }[] };

/** How the team sees one discount of a client: its state today, and the visit that has it. */
export function describeClientDiscount(discount: WithVisits, customer: Parameters<typeof personalWindow>[1], timezone: string, now = new Date()) {
  const today = localToday(timezone, now);
  const yearly = discount.kind !== "NEXT_VISIT";
  const [month, day] = discount.kind === "BIRTHDAY" ? [customer.birthMonth, customer.birthDay] : [customer.anniversaryMonth, customer.anniversaryDay];
  const live = discount.appointments.filter((visit) => visit.status !== "CANCELLED");
  // The yearly ones: the celebration that is on now or comes next.
  let next: { period: string; from: string; until: string } | null = null;
  if (yearly && isYearlyDate(month, day)) {
    const year = Number(today.slice(0, 4));
    for (const candidate of [year - 1, year, year + 1, year + 2]) {
      const range = yearlyWindow(month!, day!, discount.dateWindow as DateWindow, candidate);
      if (range.until < today || live.some((visit) => visit.discountPeriod === String(candidate) && visit.startAt < now)) continue;
      next = { period: String(candidate), ...range };
      break;
    }
  }
  const visit = yearly ? live.find((item) => item.discountPeriod === next?.period) : live[0];
  const last = [...live].sort((a, b) => b.startAt.getTime() - a.startAt.getTime())[0];
  let state: ClientDiscountState;
  if (!discount.active) state = "REMOVED";
  else if (visit) state = ["PENDING", "CONFIRMED"].includes(visit.status) ? "BOOKED" : "USED";
  else if (discount.validUntil && discount.validUntil < today) state = "EXPIRED";
  else if (yearly && !next) state = "NO_DATE";
  else if (yearly ? next!.from > today : Boolean(discount.validFrom && discount.validFrom > today)) state = "SCHEDULED";
  else state = "AVAILABLE";
  const rule = ruleOf(discount);
  return {
    id: discount.id, kind: discount.kind, label: KIND_LABELS[discount.kind] ?? "Descuento", value: ruleValue(rule), ...rule,
    dateWindow: discount.dateWindow, validFrom: discount.validFrom, validUntil: discount.validUntil, note: discount.note,
    state, next, createdByName: discount.createdByName, createdAt: discount.createdAt.toISOString(),
    visit: (visit ?? last) ? { reference: (visit ?? last)!.reference, startAt: (visit ?? last)!.startAt.toISOString(), cents: (visit ?? last)!.discountCents } : null,
  };
}
export type ClientDiscount = ReturnType<typeof describeClientDiscount>;
export const clientDiscountInclude = { appointments: { select: { reference: true, startAt: true, status: true, discountPeriod: true, discountCents: true } } } as const;
