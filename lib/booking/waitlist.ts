import { db } from "../db";
import { AppError } from "../errors";
import { enqueueWaitlistOpening } from "../notifications/service";
import { normalizePhone } from "../phone";
import { getSalonSettings } from "../settings";
import { addLocalDays, compareLocalDates, isValidLocalDate, localToday } from "../timezone";
import { getAvailability } from "./availability-service";

/**
 * NAIL-503 waitlist gap-filler. A client asks to hear if a time opens on a day for her services.
 * When one opens (a cancellation, a removed service, a moved visit, a specialist back from time
 * off), a WhatsApp message with a ready booking link waits in Mensajes for the studio to send.
 * The first one to book gets the time: the booking itself still checks everything.
 */

/** Messages per day and per run, oldest requests first, so one gap doesn't reach everyone. */
const NOTIFY_PER_DAY = 3;

export async function joinWaitlist(input: { name: string; phone: string; date: string; serviceIds: string[]; technicianId?: string | null }, now = new Date()) {
  const settings = await getSalonSettings();
  const today = localToday(settings.timezone, now);
  if (!isValidLocalDate(input.date) || compareLocalDates(input.date, today) < 0 || compareLocalDates(input.date, addLocalDays(today, settings.bookingHorizonDays)) > 0) {
    throw new AppError("Elige un día dentro del periodo para reservar.", 400, "DATE_OUT_OF_RANGE");
  }
  const serviceIds = [...new Set(input.serviceIds)];
  const found = await db.service.count({ where: { id: { in: serviceIds }, active: true, archivedAt: null } });
  if (found !== serviceIds.length) throw new AppError("Uno de los servicios ya no está disponible.", 400, "INVALID_SERVICE");
  if (input.technicianId) {
    const technician = await db.technician.findFirst({ where: { id: input.technicianId, active: true }, select: { id: true } });
    if (!technician) throw new AppError("La especialista elegida no está disponible.", 400, "INVALID_TECHNICIAN");
  }
  const phone = normalizePhone(input.phone);
  const name = input.name.trim().replace(/\s+/g, " ").slice(0, 120);
  const customer = await db.customer.findUnique({ where: { phoneE164: phone.e164 }, select: { id: true } });
  const data = { name, phone: phone.display, serviceIds, technicianId: input.technicianId || null, status: "WAITING" as const, notifiedAt: null, customerId: customer?.id ?? null };
  await db.waitlistEntry.upsert({
    where: { phoneE164_date: { phoneE164: phone.e164, date: input.date } },
    create: { ...data, phoneE164: phone.e164, date: input.date },
    update: data,
  });
  return { date: input.date };
}

/**
 * Looks for a free time for each waiting request on the given days (all upcoming days with
 * requests when none are given) and queues the message for the first few that fit.
 */
export async function fillWaitlistGaps(dates?: string[], now = new Date()) {
  const settings = await getSalonSettings();
  const today = localToday(settings.timezone, now);
  // Days already gone close their requests.
  await db.waitlistEntry.updateMany({ where: { status: { in: ["WAITING", "NOTIFIED"] }, date: { lt: today } }, data: { status: "CLOSED" } });
  const days = dates
    ? [...new Set(dates)].filter((date) => compareLocalDates(date, today) >= 0)
    : (await db.waitlistEntry.findMany({ where: { status: "WAITING", date: { gte: today } }, distinct: ["date"], select: { date: true }, orderBy: { date: "asc" }, take: 31 })).map((row) => row.date);
  let notified = 0;
  for (const date of days) {
    const entries = await db.waitlistEntry.findMany({ where: { date, status: "WAITING" }, orderBy: { createdAt: "asc" }, take: 20 });
    let sentToday = 0;
    for (const entry of entries) {
      if (sentToday >= NOTIFY_PER_DAY) break;
      let first: { startAt: string } | undefined;
      try {
        const availability = await getAvailability({
          services: entry.serviceIds.map((serviceId, index) => ({ serviceId, technicianId: index === 0 ? entry.technicianId ?? undefined : undefined })),
          date,
          now,
          limit: 1,
        });
        first = availability.plans[0];
      } catch (error) {
        // A service was taken off the menu, or the day left the booking period: nothing to offer.
        if (error instanceof AppError) {
          await db.waitlistEntry.update({ where: { id: entry.id }, data: { status: "CLOSED" } });
          continue;
        }
        throw error;
      }
      if (!first) continue;
      const services = await db.service.findMany({ where: { id: { in: entry.serviceIds } }, select: { id: true, name: true } });
      await enqueueWaitlistOpening({
        entryId: entry.id,
        name: entry.name,
        recipient: entry.phoneE164,
        date,
        startAt: new Date(first.startAt),
        serviceIds: entry.serviceIds,
        serviceNames: entry.serviceIds.map((id) => services.find((service) => service.id === id)?.name ?? "").filter(Boolean),
        settings,
      });
      await db.waitlistEntry.update({ where: { id: entry.id }, data: { status: "NOTIFIED", notifiedAt: now } });
      sentToday += 1;
      notified += 1;
    }
  }
  return { notified };
}

/** A waitlisted client booked that day: her request is done. */
export async function markWaitlistBooked(phoneE164: string, date: string) {
  await db.waitlistEntry.updateMany({ where: { phoneE164, date, status: { in: ["WAITING", "NOTIFIED"] } }, data: { status: "BOOKED" } });
}
