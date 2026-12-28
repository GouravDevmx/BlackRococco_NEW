import type { Prisma, PrismaClient, SalonSettings, Service, Technician } from "@prisma/client";
import { categoryLabel, mainCategory, serviceCategoryInclude } from "../catalog";
import { AppError } from "../errors";
import { getSalonSettings } from "../settings";
import {
  addLocalDays,
  compareLocalDates,
  dateStringInTimeZone,
  dayOfWeekForLocalDate,
  localToday,
  minutesInTimeZone,
  zonedDateTimeToUtc,
} from "../timezone";
import { lockSalonConfigurationShared, lockTechnicianDay } from "../transaction";
import { loadVisitBundles } from "./bundles";
import { priceVisit, visitShape } from "./pricing";
import { NO_EXTRAS, resolveExtras, type ExtraSnapshot } from "./extras";
import { areaOfGroup, cleanupMinutes, fitsCapacity, partsAreContinuous, serviceStage, stationUse, visitGroups } from "./visit-plan";

export type BookingDb = PrismaClient | Prisma.TransactionClient;
export const EXPIRY_CLEANUP_BATCH_SIZE = 200;

export type VisitPlanRequestItem = {
  position: number;
  serviceId: string;
  technicianId: string;
  startAt: Date | string;
  /** Set when the service is booked as part of a bundle. */
  bundleId?: string | null;
  /** 1.15: extras chosen with this service (read from the catalog). */
  extraIds?: string[];
  /** 1.15: a booked visit being moved keeps its extras as sold (price and minutes). */
  extras?: ExtraSnapshot[];
};

type ValidatedVisitItem = {
  position: number;
  service: Service;
  /** "Manos · Gelish", kept on the visit as booked. */
  categoryName: string;
  technician: Technician;
  startAt: Date;
  endAt: Date;
  /** This specialist's minutes for the service (her own time when it differs from the menu). */
  durationMinutes: number;
  /** Cleanup after it (0 when the same specialist goes straight on with this client). */
  bufferMinutes: number;
  blockedUntil: Date;
  localStartMinutes: number;
  /** Price and deposit share of this service in this visit. */
  priceCents: number;
  depositCents: number;
  bundleId: string | null;
  bundleName: string | null;
  groupKey: string;
  groupOrder: number;
  /** 1.15: the extras done with it, in its minutes (durationMinutes) and price (priceCents). */
  extras: ExtraSnapshot[];
  extrasPriceCents: number;
  extrasMinutes: number;
};

export type ValidatedVisitPlan = {
  settings: SalonSettings;
  localDate: string;
  startAt: Date;
  endAt: Date;
  visitDurationMinutes: number;
  totalPriceCents: number;
  totalDepositCents: number;
  items: ValidatedVisitItem[];
};

export async function cleanupExpiredReservations(client: BookingDb, now = new Date()) {
  const deletedHolds = await client.bookingHold.deleteMany({ where: { expiresAt: { lte: now } } });
  const expired = await client.appointment.findMany({
    where: { status: "PENDING", paymentExpiresAt: { lte: now } },
    orderBy: { paymentExpiresAt: "asc" },
    take: EXPIRY_CLEANUP_BATCH_SIZE,
  });

  const cancelledAppointmentIds: string[] = [];
  for (const appointment of expired) {
    const updated = await client.appointment.updateMany({
      where: { id: appointment.id, status: "PENDING" },
      data: {
        status: "CANCELLED",
        paymentStatus: "FAILED",
        paymentExpiresAt: null,
        cancellationSource: "SYSTEM",
        cancellationReason: "Reserva vencida por falta de pago.",
        cancelledAt: now,
      },
    });
    if (!updated.count) continue;

    cancelledAppointmentIds.push(appointment.id);
    await client.appointmentItem.updateMany({
      where: { appointmentId: appointment.id },
      data: { blocksSchedule: false },
    });
    await client.payment.updateMany({
      where: { appointmentId: appointment.id, status: "PENDING" },
      data: { status: "FAILED" },
    });
    await client.appointmentStatusHistory.create({
      data: {
        appointmentId: appointment.id,
        fromStatus: appointment.status,
        toStatus: "CANCELLED",
        actorLabel: "Sistema",
        reason: "Reserva vencida por falta de pago.",
      },
    });
  }

  return {
    deletedHolds: deletedHolds.count,
    expiredAppointments: cancelledAppointmentIds.length,
    cancelledAppointmentIds,
  };
}

function parseStartAt(input: Date | string): Date {
  const startAt = input instanceof Date ? new Date(input) : new Date(input);
  if (Number.isNaN(startAt.getTime())) {
    throw new AppError("Selecciona un horario válido.", 400, "INVALID_START_AT");
  }
  if (startAt.getUTCSeconds() !== 0 || startAt.getUTCMilliseconds() !== 0) {
    throw new AppError(
      "El horario no coincide con la cuadrícula de reservas.",
      400,
      "INVALID_SLOT_ALIGNMENT",
    );
  }
  return startAt;
}

/**
 * The shape of a visit (the salon's spec):
 * - services of the same body area follow one another with no gap, removal first, and a removal
 *   and the service after it are done by the same specialist;
 * - the parts of the visit overlap (two specialists at once, one may join later) or follow one
 *   another: the client is never left waiting in between;
 * - a service that can't share the visit (parallelOk false) never runs at the same time as another area;
 * - nobody does two services at once; each position is used once.
 */
function assertPlanShape(items: ValidatedVisitItem[]) {
  const ordered = [...items].sort((left, right) => left.position - right.position);
  if (new Set(ordered.map((item) => item.position)).size !== ordered.length) {
    throw new AppError("El orden de los servicios no es válido.", 400, "INVALID_VISIT_PLAN");
  }
  const groups = visitGroups(ordered.map((item) => ({ ...item, service: { groupKey: item.groupKey, groupOrder: item.groupOrder, durationMinutes: item.durationMinutes, name: item.service.name, stage: item.service.stage, parallelOk: item.service.parallelOk } })));
  for (const group of groups) {
    for (let index = 1; index < group.items.length; index += 1) {
      const previous = group.items[index - 1];
      const current = group.items[index];
      if (current.startAt.getTime() !== previous.endAt.getTime()) {
        throw new AppError(
          "Los servicios de la misma zona van uno después de otro, el retiro primero.",
          400,
          "INVALID_SEQUENTIAL_PLAN",
        );
      }
      if (serviceStage(previous.service) === 1 && previous.technician.id !== current.technician.id) {
        throw new AppError(
          "El retiro y el servicio que sigue los hace la misma especialista.",
          400,
          "REMOVAL_SAME_TECHNICIAN",
        );
      }
    }
  }
  const parts = groups.map((group) => ({
    startAt: group.items[0].startAt,
    endAt: group.items[group.items.length - 1].endAt,
    together: group.items.every((item) => item.service.parallelOk !== false),
  }));
  if (!partsAreContinuous(parts)) {
    throw new AppError(
      "La visita debe ser continua: sin esperas entre una parte y otra.",
      400,
      "INVALID_PARALLEL_PLAN",
    );
  }
  for (const [index, part] of parts.entries()) {
    for (const other of parts.slice(index + 1)) {
      if ((!part.together || !other.together) && part.startAt < other.endAt && other.startAt < part.endAt) {
        throw new AppError(
          "Uno de los servicios no se puede hacer al mismo tiempo que otra zona.",
          400,
          "NOT_PARALLEL_SERVICE",
        );
      }
    }
  }
  for (const [index, item] of ordered.entries()) {
    for (const other of ordered.slice(index + 1)) {
      if (item.technician.id === other.technician.id && item.startAt < other.endAt && other.startAt < item.endAt) {
        throw new AppError(
          `${item.technician.name} no puede hacer dos servicios al mismo tiempo.`,
          400,
          "TECHNICIAN_DOUBLE_BOOKED",
        );
      }
    }
  }
}

/** Pedicure chairs and manicure tables, when the salon set how many it has, are never over-booked. */
async function assertStations(
  client: BookingDb,
  settings: SalonSettings,
  items: ValidatedVisitItem[],
  options: { now: Date; ownHolds: string[]; excludeAppointmentId?: string },
) {
  if (settings.pedicureChairs == null && settings.manicureTables == null) return;
  const startAt = new Date(Math.min(...items.map((item) => item.startAt.getTime())));
  const endAt = new Date(Math.max(...items.map((item) => item.blockedUntil.getTime())));
  const select = { startAt: true, endAt: true, blockedUntil: true, service: { select: { category: { select: { area: true } } } } } as const;
  const [booked, held] = await Promise.all([
    client.appointmentItem.findMany({
      where: {
        blocksSchedule: true,
        ...(options.excludeAppointmentId ? { appointmentId: { not: options.excludeAppointmentId } } : {}),
        NOT: { appointment: { status: "PENDING", paymentExpiresAt: { lte: options.now } } },
        startAt: { lt: endAt },
        blockedUntil: { gt: startAt },
      },
      select: { ...select, appointmentId: true },
    }),
    client.bookingHoldItem.findMany({
      where: {
        bookingHold: { expiresAt: { gt: options.now }, ...(options.ownHolds.length ? { tokenHash: { notIn: options.ownHolds } } : {}) },
        startAt: { lt: endAt },
        blockedUntil: { gt: startAt },
      },
      select: { ...select, bookingHoldId: true },
    }),
  ]);
  const visits = new Map<string, Parameters<typeof stationUse>[0]>();
  for (const item of [...booked.map((row) => ({ ...row, key: `a:${row.appointmentId}` })), ...held.map((row) => ({ ...row, key: `h:${row.bookingHoldId}` }))]) {
    const list = visits.get(item.key) ?? [];
    list.push({ startAt: item.startAt, endAt: item.endAt, blockedUntil: item.blockedUntil ?? item.endAt, area: item.service.category.area });
    visits.set(item.key, list);
  }
  const others = [...visits.values()].map(stationUse);
  const mine = stationUse(items.map((item) => ({ startAt: item.startAt, endAt: item.endAt, blockedUntil: item.blockedUntil, area: areaOfGroup(item.groupKey) })));
  if (!fitsCapacity(mine.chairs, others.flatMap((use) => use.chairs), settings.pedicureChairs)) {
    throw new AppError("No hay sillón de pedicura libre en ese horario. Elige otro.", 409, "NO_PEDICURE_CHAIR");
  }
  if (!fitsCapacity(mine.tables, others.flatMap((use) => use.tables), settings.manicureTables)) {
    throw new AppError("No hay mesa de manicura libre en ese horario. Elige otro.", 409, "NO_MANICURE_TABLE");
  }
}

export async function assertBookableVisitPlan(
  client: BookingDb,
  input: {
    items: VisitPlanRequestItem[];
    /** Holds that belong to this client and must not count as conflicts (current and replaced). */
    ownHoldTokenHash?: string | string[];
    excludeAppointmentId?: string;
    lock?: boolean;
    now?: Date;
    settings?: SalonSettings;
    allowInactiveService?: boolean;
    /**
     * Staff at the desk (NAIL-603 AC2): no minimum notice (a walk-in can start now, or up to
     * 15 minutes ago), and times on any 5-minute step (a late arrival moved by 10 minutes).
     */
    staff?: boolean;
  },
): Promise<ValidatedVisitPlan> {
  if (!input.items.length || input.items.length > 6) {
    throw new AppError("Selecciona entre uno y seis servicios.", 400, "INVALID_VISIT_PLAN");
  }
  const now = input.now ?? new Date();
  const ownHolds = [input.ownHoldTokenHash ?? []].flat();
  if (input.lock) {
    if (!("$queryRaw" in client)) throw new Error("Database client cannot take advisory locks");
    await lockSalonConfigurationShared(client as Prisma.TransactionClient);
  }
  const settings = input.settings ?? (await getSalonSettings(client));
  const parsedItems = input.items
    .map((item) => ({ ...item, startAt: parseStartAt(item.startAt) }))
    .sort((left, right) => left.position - right.position);
  const localDates = new Set(
    parsedItems.map((item) => dateStringInTimeZone(item.startAt, settings.timezone)),
  );
  if (localDates.size !== 1) {
    throw new AppError("Todos los servicios deben ocurrir el mismo día.", 400, "MULTI_DAY_VISIT");
  }
  const localDate = [...localDates][0];
  const serviceIds = parsedItems.map((item) => item.serviceId);
  if (new Set(serviceIds).size !== serviceIds.length) {
    throw new AppError(
      "Cada servicio puede seleccionarse una sola vez por cita.",
      400,
      "DUPLICATE_SERVICE_SELECTION",
    );
  }

  const [services, technicians] = await Promise.all([
    client.service.findMany({
      where: {
        id: { in: serviceIds },
        ...(input.allowInactiveService ? {} : { active: true }),
      },
      include: serviceCategoryInclude,
    }),
    client.technician.findMany({
      where: { id: { in: parsedItems.map((item) => item.technicianId) }, active: true },
      include: { services: { select: { serviceId: true, durationMinutes: true } } },
    }),
  ]);
  const serviceById = new Map<string, (typeof services)[number]>(
    services.map((service) => [service.id, service] as const),
  );
  const technicianById = new Map<string, (typeof technicians)[number]>(
    technicians.map((technician) => [technician.id, technician] as const),
  );
  if (services.length !== serviceIds.length) {
    throw new AppError("Uno de los servicios ya no está disponible.", 400, "INVALID_SELECTION");
  }

  const technicianIds = [...new Set(parsedItems.map((item) => item.technicianId))].sort();
  if (input.lock) {
    for (const technicianId of technicianIds) {
      await lockTechnicianDay(client as Prisma.TransactionClient, technicianId, localDate);
    }
  }
  await cleanupExpiredReservations(client, now);

  const today = localToday(settings.timezone, now);
  const latest = addLocalDays(today, settings.bookingHorizonDays);
  if (compareLocalDates(localDate, today) < 0) {
    throw new AppError("Ese horario ya pasó.", 400, "PAST_SLOT");
  }
  if (compareLocalDates(localDate, latest) > 0) {
    throw new AppError(
      `Las reservas se abren con ${settings.bookingHorizonDays} días de anticipación.`,
      400,
      "BEYOND_BOOKING_HORIZON",
    );
  }

  const earliest = parsedItems.reduce(
    (current, item) => (item.startAt < current ? item.startAt : current),
    parsedItems[0].startAt,
  );
  if (input.staff) {
    if (earliest.getTime() < now.getTime() - 15 * 60_000) {
      throw new AppError("Ese horario ya pasó.", 400, "PAST_SLOT");
    }
  } else if (earliest.getTime() < now.getTime() + settings.minLeadMinutes * 60_000) {
    throw new AppError(
      `Reserva con al menos ${settings.minLeadMinutes} minutos de anticipación.`,
      400,
      "MINIMUM_LEAD_TIME",
    );
  }
  const earliestMinutes = minutesInTimeZone(earliest, settings.timezone);
  if (earliestMinutes % (input.staff ? 5 : settings.slotMinutes) !== 0) {
    throw new AppError(
      "El inicio de la visita no coincide con la cuadrícula de reservas.",
      400,
      "INVALID_SLOT_ALIGNMENT",
    );
  }

  const dayOfWeek = dayOfWeekForLocalDate(localDate);
  // 1.15: each service's extras (checked against the catalog, or as sold for a booked visit).
  const chosenExtras = await resolveExtras(client, parsedItems);
  const validated: ValidatedVisitItem[] = [];
  // First pass: what each service is, who does it and when it ends (her own time for it).
  for (const item of parsedItems) {
    const service = serviceById.get(item.serviceId);
    const technician = technicianById.get(item.technicianId);
    const offer = technician?.services.find((relation) => relation.serviceId === service?.id);
    if (!service || !technician || !offer) {
      throw new AppError(
        "El servicio o especialista seleccionado ya no está disponible.",
        400,
        "INVALID_SELECTION",
      );
    }
    const localStartMinutes = minutesInTimeZone(item.startAt, settings.timezone);
    const canonicalStart = zonedDateTimeToUtc(localDate, localStartMinutes, settings.timezone);
    if (canonicalStart.getTime() !== item.startAt.getTime()) {
      throw new AppError(
        "El horario no pertenece a la zona horaria del salón.",
        400,
        "INVALID_TIMEZONE_SLOT",
      );
    }
    const extras = chosenExtras.get(item.position) ?? NO_EXTRAS;
    const durationMinutes = (offer.durationMinutes ?? service.durationMinutes) + extras.minutes;
    const endAt = new Date(item.startAt.getTime() + durationMinutes * 60_000);
    validated.push({
      position: item.position,
      service,
      categoryName: categoryLabel(service),
      technician,
      startAt: item.startAt,
      endAt,
      durationMinutes,
      bufferMinutes: 0,
      blockedUntil: endAt,
      localStartMinutes,
      priceCents: service.priceCents,
      depositCents: 0,
      bundleId: item.bundleId ?? null,
      bundleName: null,
      ...mainCategory(service.category),
      extras: extras.extras,
      extrasPriceCents: extras.priceCents,
      extrasMinutes: extras.minutes,
    });
  }
  // Cleanup after each specialist's last service of this visit keeps her busy (never shown).
  const buffers = cleanupMinutes(
    validated.map((item) => ({ technicianId: item.technician.id, startAt: item.startAt, endAt: item.endAt })),
    (_, index) => validated[index].service.bufferMinutes,
  );
  validated.forEach((item, index) => {
    item.bufferMinutes = buffers[index];
    item.blockedUntil = new Date(item.endAt.getTime() + item.bufferMinutes * 60_000);
  });
  // Second pass: hours, time off and other visits, with the cleanup included.
  for (const item of validated) {
    const { service, technician } = item;
    const lastMinute = item.localStartMinutes + item.durationMinutes + (settings.bufferBeforeClose ? item.bufferMinutes : 0);
    const schedules = await client.workSchedule.findMany({
      where: { technicianId: technician.id, dayOfWeek },
      orderBy: { startMinutes: "asc" },
    });
    if (!schedules.some((window) => window.startMinutes <= item.localStartMinutes && lastMinute <= window.endMinutes)) {
      throw new AppError(
        `El servicio ${service.name} no cabe dentro del horario laboral de ${technician.name}.`,
        400,
        "OUTSIDE_WORKING_HOURS",
      );
    }
    const timeOff = await client.timeOff.findFirst({
      where: {
        technicianId: technician.id,
        active: true,
        startAt: { lt: item.blockedUntil },
        endAt: { gt: item.startAt },
      },
      select: { id: true },
    });
    if (timeOff) {
      throw new AppError(
        `${technician.name} no está disponible en ese horario.`,
        409,
        "TECHNICIAN_TIME_OFF",
      );
    }
    const appointmentConflict = await client.appointmentItem.findFirst({
      where: {
        technicianId: technician.id,
        blocksSchedule: true,
        ...(input.excludeAppointmentId
          ? { appointmentId: { not: input.excludeAppointmentId } }
          : {}),
        startAt: { lt: item.blockedUntil },
        blockedUntil: { gt: item.startAt },
      },
      select: { id: true },
    });
    if (appointmentConflict) {
      throw new AppError(
        "Ese horario acaba de ocuparse. Selecciona otro.",
        409,
        "SLOT_TAKEN",
      );
    }
    const holdConflict = await client.bookingHoldItem.findFirst({
      where: {
        technicianId: technician.id,
        bookingHold: {
          expiresAt: { gt: now },
          ...(ownHolds.length ? { tokenHash: { notIn: ownHolds } } : {}),
        },
        startAt: { lt: item.blockedUntil },
        blockedUntil: { gt: item.startAt },
      },
      select: { id: true },
    });
    if (holdConflict) {
      throw new AppError(
        "Otra persona está terminando su reserva en ese horario.",
        409,
        "SLOT_HELD",
      );
    }
  }
  await assertStations(client, settings, validated, { now, ownHolds, excludeAppointmentId: input.excludeAppointmentId });

  assertPlanShape(validated);
  const bundles = await loadVisitBundles(client, validated.map((item) => ({ serviceId: item.service.id, bundleId: item.bundleId })));
  const priced = priceVisit(
    validated.map((item) => ({ serviceId: item.service.id, priceCents: item.service.priceCents, bundleId: item.bundleId, extraCents: item.extrasPriceCents })),
    bundles,
    settings,
    // The smart deposit (NAIL-501) looks at the visit as booked: its length and two specialists at once.
    visitShape(validated.map((item) => ({ technicianId: item.technician.id, startAt: item.startAt, endAt: item.endAt }))),
  );
  validated.forEach((item, index) => {
    // The service's share plus its extras: what this part of the visit costs.
    item.priceCents = priced.prices[index] + item.extrasPriceCents;
    item.depositCents = priced.deposits[index];
    item.bundleName = bundles.find((bundle) => bundle.id === item.bundleId)?.name ?? null;
  });
  const startAt = new Date(Math.min(...validated.map((item) => item.startAt.getTime())));
  const endAt = new Date(Math.max(...validated.map((item) => item.endAt.getTime())));
  return {
    settings,
    localDate,
    startAt,
    endAt,
    visitDurationMinutes: Math.round((endAt.getTime() - startAt.getTime()) / 60_000),
    totalPriceCents: priced.totalPriceCents,
    totalDepositCents: priced.totalDepositCents,
    items: validated,
  };
}
