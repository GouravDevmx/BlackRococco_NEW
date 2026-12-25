import type { AppointmentStatus } from "@prisma/client";
import { db } from "../db";
import { AppError } from "../errors";
import { getSalonSettings } from "../settings";
import {
  addLocalDays,
  dateStringInTimeZone,
  dayOfWeekForLocalDate,
  isValidLocalDate,
  localDayBounds,
  zonedDateTimeToUtc,
} from "../timezone";

function percent(numerator: number, denominator: number) {
  return denominator ? Math.round((numerator / denominator) * 10_000) / 100 : 0;
}

function dateRange(from: string, to: string) {
  const result: string[] = [];
  for (let value = from; value <= to; value = addLocalDays(value, 1)) result.push(value);
  return result;
}

function coveredMinutesWithinWindow(
  windowStart: Date,
  windowEnd: Date,
  intervals: { startAt: Date; endAt: Date }[],
) {
  const clipped = intervals
    .map((interval) => ({
      start: Math.max(windowStart.getTime(), interval.startAt.getTime()),
      end: Math.min(windowEnd.getTime(), interval.endAt.getTime()),
    }))
    .filter((interval) => interval.end > interval.start)
    .sort((left, right) => left.start - right.start);
  let coveredMs = 0;
  let currentStart = -1;
  let currentEnd = -1;
  for (const interval of clipped) {
    if (currentStart < 0) {
      currentStart = interval.start;
      currentEnd = interval.end;
      continue;
    }
    if (interval.start <= currentEnd) {
      currentEnd = Math.max(currentEnd, interval.end);
      continue;
    }
    coveredMs += currentEnd - currentStart;
    currentStart = interval.start;
    currentEnd = interval.end;
  }
  if (currentStart >= 0) coveredMs += currentEnd - currentStart;
  return Math.round(coveredMs / 60_000);
}

export async function getBusinessReport(input: { from: string; to: string }) {
  if (!isValidLocalDate(input.from) || !isValidLocalDate(input.to) || input.from > input.to) {
    throw new AppError("El rango del reporte no es válido.", 400, "INVALID_REPORT_RANGE");
  }
  const days = dateRange(input.from, input.to);
  if (days.length > 366) {
    throw new AppError("El reporte no puede superar 366 días.", 400, "REPORT_RANGE_TOO_LARGE");
  }
  const settings = await getSalonSettings();
  const start = localDayBounds(input.from, settings.timezone).start;
  const end = localDayBounds(input.to, settings.timezone).end;
  const [appointments, technicians] = await Promise.all([
    db.appointment.findMany({
      where: { startAt: { gte: start, lt: end } },
      include: {
        customer: { select: { id: true, createdAt: true } },
        items: { include: { service: true, technician: true } },
        payments: true,
      },
      orderBy: { startAt: "asc" },
    }),
    db.technician.findMany({
      include: {
        schedules: true,
        timeOff: { where: { active: true, startAt: { lt: end }, endAt: { gt: start } } },
      },
      orderBy: { name: "asc" },
    }),
  ]);

  const statusCounts: Record<AppointmentStatus, number> = {
    PENDING: 0,
    CONFIRMED: 0,
    CHECKED_IN: 0,
    IN_SERVICE: 0,
    COMPLETED: 0,
    CANCELLED: 0,
    NO_SHOW: 0,
  };
  let completedRevenueCents = 0;
  let collectedCents = 0;
  let refundedCents = 0;
  for (const appointment of appointments) {
    statusCounts[appointment.status] += 1;
    if (appointment.status === "COMPLETED") {
      completedRevenueCents += Math.max(0, appointment.bookedPriceCents - appointment.discountCents);
    }
    for (const payment of appointment.payments) {
      if (["PAID", "REFUND_PENDING", "REFUNDED"].includes(payment.status)) {
        collectedCents += payment.amountCents;
      }
      if (payment.status === "REFUNDED") refundedCents += payment.amountCents;
    }
  }

  const customerIds = [...new Set(appointments.map((appointment) => appointment.customerId))];
  const priorCustomers = customerIds.length
    ? await db.appointment.groupBy({
        by: ["customerId"],
        where: { customerId: { in: customerIds }, startAt: { lt: start } },
        _count: { _all: true },
      })
    : [];
  const returningSet = new Set(priorCustomers.map((item) => item.customerId));
  const customersInRange = new Set(customerIds);
  const returningCustomers = [...customersInRange].filter((id) => returningSet.has(id)).length;
  const newCustomers = customersInRange.size - returningCustomers;

  const serviceMap = new Map<string, { id: string; name: string; visits: number; revenueCents: number; minutes: number }>();
  const technicianMap = new Map<string, { id: string; name: string; visits: Set<string>; revenueCents: number; bookedMinutes: number }>();
  const dailyMap = new Map(days.map((date) => [date, { date, visits: 0, completed: 0, revenueCents: 0 }]));

  for (const appointment of appointments) {
    const localDate = dateStringInTimeZone(appointment.startAt, settings.timezone);
    const day = dailyMap.get(localDate);
    if (day) {
      day.visits += 1;
      if (appointment.status === "COMPLETED") {
        day.completed += 1;
        day.revenueCents += Math.max(0, appointment.bookedPriceCents - appointment.discountCents);
      }
    }
    const blocksCapacity = !["CANCELLED", "NO_SHOW"].includes(appointment.status);
    for (const item of appointment.items) {
      const duration = Math.round((item.endAt.getTime() - item.startAt.getTime()) / 60_000);
      if (blocksCapacity) {
        const technician = technicianMap.get(item.technicianId) ?? {
          id: item.technicianId,
          name: item.technician.name,
          visits: new Set<string>(),
          revenueCents: 0,
          bookedMinutes: 0,
        };
        technician.visits.add(appointment.id);
        technician.bookedMinutes += duration;
        technicianMap.set(item.technicianId, technician);
      }
      if (appointment.status !== "COMPLETED") continue;
      const discountShare = appointment.bookedPriceCents
        ? Math.round((appointment.discountCents * item.bookedPriceCents) / appointment.bookedPriceCents)
        : 0;
      const netRevenue = Math.max(0, item.bookedPriceCents - discountShare);
      const service = serviceMap.get(item.serviceId) ?? {
        id: item.serviceId,
        name: item.bookedServiceName,
        visits: 0,
        revenueCents: 0,
        minutes: 0,
      };
      service.visits += 1;
      service.revenueCents += netRevenue;
      service.minutes += duration;
      serviceMap.set(item.serviceId, service);
      const technician = technicianMap.get(item.technicianId) ?? {
        id: item.technicianId,
        name: item.technician.name,
        visits: new Set<string>(),
        revenueCents: 0,
        bookedMinutes: blocksCapacity ? duration : 0,
      };
      technician.visits.add(appointment.id);
      technician.revenueCents += netRevenue;
      technicianMap.set(item.technicianId, technician);
    }
  }

  const utilization = technicians.map((technician) => {
    let availableMinutes = 0;
    for (const date of days) {
      const dayOfWeek = dayOfWeekForLocalDate(date);
      for (const schedule of technician.schedules.filter((item) => item.dayOfWeek === dayOfWeek)) {
        let windowStart: Date;
        let windowEnd: Date;
        try {
          windowStart = zonedDateTimeToUtc(date, schedule.startMinutes, settings.timezone);
          windowEnd = schedule.endMinutes === 1440
            ? localDayBounds(addLocalDays(date, 1), settings.timezone).start
            : zonedDateTimeToUtc(date, schedule.endMinutes, settings.timezone);
        } catch {
          continue;
        }
        const scheduledMinutes = Math.max(0, Math.round((windowEnd.getTime() - windowStart.getTime()) / 60_000));
        const unavailableMinutes = coveredMinutesWithinWindow(
          windowStart,
          windowEnd,
          technician.timeOff,
        );
        availableMinutes += Math.max(0, scheduledMinutes - unavailableMinutes);
      }
    }
    const aggregate = technicianMap.get(technician.id);
    const bookedMinutes = aggregate?.bookedMinutes ?? 0;
    return {
      technicianId: technician.id,
      technicianName: technician.name,
      bookedMinutes,
      availableMinutes,
      utilizationPercent: percent(bookedMinutes, availableMinutes),
      visits: aggregate?.visits.size ?? 0,
      revenueCents: aggregate?.revenueCents ?? 0,
    };
  });

  const completedOrNoShow = statusCounts.COMPLETED + statusCounts.NO_SHOW;
  return {
    range: { from: input.from, to: input.to, days: days.length },
    timezone: settings.timezone,
    locale: settings.locale,
    currency: settings.currency,
    summary: {
      visits: appointments.length,
      completed: statusCounts.COMPLETED,
      completedRevenueCents,
      collectedDepositCents: collectedCents,
      refundedDepositCents: refundedCents,
      averageTicketCents: statusCounts.COMPLETED
        ? Math.round(completedRevenueCents / statusCounts.COMPLETED)
        : 0,
      noShowRatePercent: percent(statusCounts.NO_SHOW, completedOrNoShow),
      cancellationRatePercent: percent(statusCounts.CANCELLED, appointments.length),
      newCustomers,
      returningCustomers,
    },
    statusCounts,
    daily: [...dailyMap.values()],
    byService: [...serviceMap.values()].sort((left, right) => right.revenueCents - left.revenueCents),
    byTechnician: utilization.sort((left, right) => right.revenueCents - left.revenueCents),
  };
}
