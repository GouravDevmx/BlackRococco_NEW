import type {
  Prisma,
  PrismaClient,
  SalonSettings,
  Appointment,
  Service,
  Technician,
  VisitLayout,
} from "@prisma/client";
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
import { restoreRedeemedPoints } from "../loyalty/service";
import { restoreCustomerPlanCredits } from "../offers/service";
import { restoreCustomerCoupon } from "../coupons/service";

export type BookingDb = PrismaClient | Prisma.TransactionClient;
export const EXPIRY_CLEANUP_BATCH_SIZE = 200;

export type SlotContext = {
  settings: SalonSettings;
  service: Service;
  technician: Technician;
  startAt: Date;
  endAt: Date;
  localDate: string;
  localStartMinutes: number;
};

export type VisitPlanRequestItem = {
  position: number;
  serviceId: string;
  technicianId: string;
  startAt: Date | string;
};

export type ValidatedVisitItem = {
  position: number;
  service: Service;
  technician: Technician;
  startAt: Date;
  endAt: Date;
  localStartMinutes: number;
};

export type ValidatedVisitPlan = {
  settings: SalonSettings;
  layout: VisitLayout;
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
    await restoreRedeemedPoints(client as Prisma.TransactionClient, appointment as Appointment);
    await restoreCustomerPlanCredits(client as Prisma.TransactionClient, appointment.id);
    await restoreCustomerCoupon(client as Prisma.TransactionClient, appointment.id);
    await client.payment.updateMany({
      where: { appointmentId: appointment.id, status: "PENDING" },
      data: { status: "FAILED", providerStatus: "payment_window_expired" },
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

function overlaps(leftStart: Date, leftEnd: Date, rightStart: Date, rightEnd: Date) {
  return leftStart < rightEnd && leftEnd > rightStart;
}

function assertPlanShape(layout: VisitLayout, items: ValidatedVisitItem[]) {
  const ordered = [...items].sort((left, right) => left.position - right.position);
  if (new Set(ordered.map((item) => item.position)).size !== ordered.length) {
    throw new AppError("El orden de los servicios no es válido.", 400, "INVALID_VISIT_PLAN");
  }
  if (layout === "PARALLEL") {
    const start = ordered[0]?.startAt.getTime();
    if (ordered.some((item) => item.startAt.getTime() !== start)) {
      throw new AppError(
        "Los servicios paralelos deben comenzar al mismo tiempo.",
        400,
        "INVALID_PARALLEL_PLAN",
      );
    }
  } else {
    for (let index = 1; index < ordered.length; index += 1) {
      if (ordered[index].startAt.getTime() !== ordered[index - 1].endAt.getTime()) {
        throw new AppError(
          "Los servicios consecutivos deben formar una visita continua.",
          400,
          "INVALID_SEQUENTIAL_PLAN",
        );
      }
    }
  }
  for (let left = 0; left < ordered.length; left += 1) {
    for (let right = left + 1; right < ordered.length; right += 1) {
      if (
        ordered[left].technician.id === ordered[right].technician.id &&
        overlaps(ordered[left].startAt, ordered[left].endAt, ordered[right].startAt, ordered[right].endAt)
      ) {
        throw new AppError(
          "Una especialista no puede realizar dos servicios al mismo tiempo.",
          400,
          "TECHNICIAN_PLAN_OVERLAP",
        );
      }
    }
  }
}

export async function assertBookableVisitPlan(
  client: BookingDb,
  input: {
    layout: VisitLayout;
    items: VisitPlanRequestItem[];
    /** Holds that belong to this client and must not count as conflicts (current and replaced). */
    ownHoldTokenHash?: string | string[];
    excludeAppointmentId?: string;
    lock?: boolean;
    now?: Date;
    settings?: SalonSettings;
    allowInactiveService?: boolean;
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
    }),
    client.technician.findMany({
      where: { id: { in: parsedItems.map((item) => item.technicianId) }, active: true },
      include: { services: { select: { serviceId: true } } },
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
  if (earliest.getTime() < now.getTime() + settings.minLeadMinutes * 60_000) {
    throw new AppError(
      `Reserva con al menos ${settings.minLeadMinutes} minutos de anticipación.`,
      400,
      "MINIMUM_LEAD_TIME",
    );
  }
  const earliestMinutes = minutesInTimeZone(earliest, settings.timezone);
  if (earliestMinutes % settings.slotMinutes !== 0) {
    throw new AppError(
      "El inicio de la visita no coincide con la cuadrícula de reservas.",
      400,
      "INVALID_SLOT_ALIGNMENT",
    );
  }

  const dayOfWeek = dayOfWeekForLocalDate(localDate);
  const validated: ValidatedVisitItem[] = [];
  for (const item of parsedItems) {
    const service = serviceById.get(item.serviceId);
    const technician = technicianById.get(item.technicianId);
    if (
      !service ||
      !technician ||
      !technician.services.some((relation) => relation.serviceId === service.id)
    ) {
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
    const endAt = new Date(item.startAt.getTime() + service.durationMinutes * 60_000);
    const schedules = await client.workSchedule.findMany({
      where: { technicianId: technician.id, dayOfWeek },
      orderBy: { startMinutes: "asc" },
    });
    if (
      !schedules.some(
        (window) =>
          window.startMinutes <= localStartMinutes &&
          localStartMinutes + service.durationMinutes <= window.endMinutes,
      )
    ) {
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
        startAt: { lt: endAt },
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
        startAt: { lt: endAt },
        endAt: { gt: item.startAt },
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
        startAt: { lt: endAt },
        endAt: { gt: item.startAt },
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
    validated.push({
      position: item.position,
      service,
      technician,
      startAt: item.startAt,
      endAt,
      localStartMinutes,
    });
  }

  assertPlanShape(input.layout, validated);
  const startAt = new Date(Math.min(...validated.map((item) => item.startAt.getTime())));
  const endAt = new Date(Math.max(...validated.map((item) => item.endAt.getTime())));
  return {
    settings,
    layout: input.layout,
    localDate,
    startAt,
    endAt,
    visitDurationMinutes: Math.round((endAt.getTime() - startAt.getTime()) / 60_000),
    totalPriceCents: validated.reduce((total, item) => total + item.service.priceCents, 0),
    totalDepositCents: validated.reduce((total, item) => total + item.service.depositCents, 0),
    items: validated,
  };
}

export async function assertBookableSlot(
  client: BookingDb,
  input: {
    serviceId: string;
    technicianId: string;
    startAt: Date | string;
    ownHoldTokenHash?: string;
    excludeAppointmentId?: string;
    lock?: boolean;
    now?: Date;
    settings?: SalonSettings;
    allowInactiveService?: boolean;
    durationMinutesOverride?: number;
  },
): Promise<SlotContext> {
  const plan = await assertBookableVisitPlan(client, {
    layout: "SEQUENTIAL",
    items: [{ position: 0, serviceId: input.serviceId, technicianId: input.technicianId, startAt: input.startAt }],
    ownHoldTokenHash: input.ownHoldTokenHash,
    excludeAppointmentId: input.excludeAppointmentId,
    lock: input.lock,
    now: input.now,
    settings: input.settings,
    allowInactiveService: input.allowInactiveService,
  });
  const item = plan.items[0];
  if (input.durationMinutesOverride && input.durationMinutesOverride !== item.service.durationMinutes) {
    throw new AppError(
      "La duración histórica requiere una reprogramación por segmentos.",
      400,
      "DURATION_OVERRIDE_UNSUPPORTED",
    );
  }
  return {
    settings: plan.settings,
    service: item.service,
    technician: item.technician,
    startAt: item.startAt,
    endAt: item.endAt,
    localDate: plan.localDate,
    localStartMinutes: item.localStartMinutes,
  };
}
