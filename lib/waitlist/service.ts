import { appOrigin } from "@/lib/app-url";
import type { NotificationChannel, Prisma, VisitLayout, WaitlistStatus } from "@prisma/client";
import { db } from "../db";
import { createWaitlistAccessToken } from "../auth";
import { AppError } from "../errors";
import { enqueueCustomNotification, processNotificationOutbox } from "../notifications/service";
import { normalizePhone } from "../phone";
import { hashToken } from "../security";
import { getSalonSettings } from "../settings";
import { dateStringInTimeZone, isValidLocalDate, minutesInTimeZone } from "../timezone";
import { withSerializableRetry } from "../transaction";
import { getAvailability, type AvailabilityPlan } from "../booking/availability-service";

function notificationChannelFor(customer: { email: string | null; phoneE164: string | null; phone: string }) {
  const configured = (process.env.NOTIFICATION_PROVIDER || "console").toLowerCase();
  if (configured === "email") {
    return customer.email
      ? { channel: "EMAIL" as NotificationChannel, recipient: customer.email }
      : null;
  }
  if (configured === "whatsapp") {
    const recipient = customer.phoneE164 || customer.phone;
    return recipient ? { channel: "WHATSAPP" as NotificationChannel, recipient } : null;
  }
  if (configured === "console") {
    return {
      channel: "CONSOLE" as NotificationChannel,
      recipient: customer.phoneE164 || customer.phone || customer.email || "customer",
    };
  }
  if (configured === "none") return null;
  throw new AppError(
    `Proveedor de notificaciones no soportado: ${configured}`,
    500,
    "INVALID_NOTIFICATION_PROVIDER",
  );
}

function publicAppOrigin() {
  return appOrigin({ requireHttpsInProduction: true });
}

export async function createWaitlistEntry(input: {
  managementToken: string;
  name: string;
  phone: string;
  email?: string | null;
  layout: VisitLayout;
  dateFrom: string;
  dateTo: string;
  preferredStartMinutes?: number | null;
  preferredEndMinutes?: number | null;
  notes?: string | null;
  services: { serviceId: string; technicianId?: string | null }[];
}) {
  if (!isValidLocalDate(input.dateFrom) || !isValidLocalDate(input.dateTo) || input.dateFrom > input.dateTo) {
    throw new AppError("El rango de fechas de la lista de espera no es válido.", 400, "INVALID_WAITLIST_DATES");
  }
  if (!input.services.length || input.services.length > 6) {
    throw new AppError("Selecciona entre uno y seis servicios.", 400, "INVALID_WAITLIST_SERVICES");
  }
  if (new Set(input.services.map((item) => item.serviceId)).size !== input.services.length) {
    throw new AppError("No repitas servicios en la lista de espera.", 400, "DUPLICATE_SERVICE_SELECTION");
  }
  const phone = normalizePhone(input.phone);
  const name = input.name.trim().replace(/\s+/g, " ");
  const email = input.email?.trim().toLowerCase() || null;
  const settings = await getSalonSettings();
  const services = await db.service.findMany({
    where: { id: { in: input.services.map((item) => item.serviceId) }, active: true },
    include: { technicians: true },
  });
  if (services.length !== input.services.length) {
    throw new AppError("Uno de los servicios ya no está disponible.", 400, "INVALID_SERVICE");
  }
  for (const requested of input.services) {
    if (!requested.technicianId) continue;
    const service = services.find((item) => item.id === requested.serviceId);
    if (!service?.technicians.some((item) => item.technicianId === requested.technicianId)) {
      throw new AppError("La especialista elegida no ofrece uno de los servicios.", 400, "INVALID_TECHNICIAN");
    }
  }
  const tokenHash = hashToken(input.managementToken);
  const expiresAt = new Date(Date.now() + Math.max(1, settings.bookingHorizonDays + 7) * 86_400_000);
  const entry = await withSerializableRetry(async (tx) => {
    const customer = await tx.customer.upsert({
      where: { phoneE164: phone.e164 },
      create: {
        name,
        phone: phone.display,
        phoneDisplay: phone.display,
        phoneE164: phone.e164,
        email,
      },
      update: {
        name,
        phone: phone.display,
        phoneDisplay: phone.display,
        email: email ?? undefined,
      },
    });
    return tx.waitlistEntry.create({
      data: {
        customerId: customer.id,
        managementTokenHash: tokenHash,
        layout: input.layout,
        dateFrom: input.dateFrom,
        dateTo: input.dateTo,
        preferredStartMinutes: input.preferredStartMinutes ?? null,
        preferredEndMinutes: input.preferredEndMinutes ?? null,
        notes: input.notes?.trim() || null,
        expiresAt,
        services: {
          create: input.services.map((item, position) => ({
            position,
            serviceId: item.serviceId,
            technicianId: item.technicianId || null,
          })),
        },
      },
      include: {
        services: { orderBy: { position: "asc" }, include: { service: true, technician: true } },
      },
    });
  });
  return {
    id: entry.id,
    status: entry.status,
    expiresAt: entry.expiresAt?.toISOString() ?? null,
    services: entry.services.map((item) => ({
      serviceId: item.serviceId,
      serviceName: item.service.name,
      technicianName: item.technician?.name ?? null,
    })),
  };
}

export async function cancelWaitlistEntry(managementToken: string) {
  const result = await db.waitlistEntry.updateMany({
    where: {
      managementTokenHash: hashToken(managementToken),
      status: { in: ["ACTIVE", "CONTACTED"] },
    },
    data: { status: "CANCELLED" },
  });
  if (!result.count) {
    throw new AppError("La entrada de lista de espera no existe o ya terminó.", 404, "WAITLIST_NOT_FOUND");
  }
}

export async function notifyWaitlistForOpening(appointmentId: string) {
  const appointment = await db.appointment.findUnique({
    where: { id: appointmentId },
    include: { items: { orderBy: { position: "asc" } } },
  });
  if (!appointment?.items.length) return { matched: 0, queued: 0 };
  const settings = await getSalonSettings();
  const localDate = dateStringInTimeZone(appointment.startAt, settings.timezone);
  const openingStartMinutes = minutesInTimeZone(appointment.startAt, settings.timezone);
  const openingServiceIds = [...new Set(appointment.items.map((item) => item.serviceId))];
  const candidates = await db.waitlistEntry.findMany({
    where: {
      status: { in: ["ACTIVE", "CONTACTED"] },
      dateFrom: { lte: localDate },
      dateTo: { gte: localDate },
      OR: [{ expiresAt: null }, { expiresAt: { gt: new Date() } }],
      services: { some: { serviceId: { in: openingServiceIds } } },
    },
    include: {
      customer: true,
      services: { orderBy: { position: "asc" }, include: { service: true } },
    },
    orderBy: [{ lastContactedAt: "asc" }, { createdAt: "asc" }],
    take: 50,
  });

  const matched: { entry: (typeof candidates)[number]; plan: AvailabilityPlan }[] = [];
  for (const entry of candidates) {
    let plans: AvailabilityPlan[] = [];
    try {
      const availability = await getAvailability({
        services: entry.services.map((item) => ({
          serviceId: item.serviceId,
          technicianId: item.technicianId || undefined,
        })),
        layout: entry.layout,
        date: localDate,
        limit: 120,
      });
      plans = availability.plans;
    } catch {
      continue;
    }
    const eligible = plans.filter((plan) => {
      const startMinutes = minutesInTimeZone(plan.startAt, settings.timezone);
      const endDate = dateStringInTimeZone(plan.endAt, settings.timezone);
      const endMinutes = endDate === localDate
        ? minutesInTimeZone(plan.endAt, settings.timezone)
        : 1440;
      if (entry.preferredStartMinutes != null && startMinutes < entry.preferredStartMinutes) return false;
      if (entry.preferredEndMinutes != null && endMinutes > entry.preferredEndMinutes) return false;
      return true;
    });
    eligible.sort((left, right) => {
      const leftStart = minutesInTimeZone(left.startAt, settings.timezone);
      const rightStart = minutesInTimeZone(right.startAt, settings.timezone);
      return Math.abs(leftStart - openingStartMinutes) - Math.abs(rightStart - openingStartMinutes);
    });
    if (eligible[0]) matched.push({ entry, plan: eligible[0] });
  }

  let queued = 0;
  for (const { entry, plan } of matched) {
    const destination = notificationChannelFor(entry.customer);
    if (!destination) continue;
    const serviceNames = entry.services.map((item) => item.service.name).join(" + ");
    const accessToken = await createWaitlistAccessToken(
      entry.id,
      Math.max(5, settings.waitlistOfferMinutes) * 60,
    );
    const bookingUrl = `${publicAppOrigin()}/booking?services=${encodeURIComponent(
      entry.services.map((item) => item.serviceId).join(","),
    )}&date=${encodeURIComponent(localDate)}&layout=${entry.layout.toLowerCase()}&waitlist=${encodeURIComponent(accessToken)}`;
    const result = await enqueueCustomNotification({
      type: "WAITLIST_SLOT_AVAILABLE",
      channel: destination.channel,
      recipient: destination.recipient,
      subject: `${settings.name}: se abrió un horario`,
      message: `Se abrió disponibilidad para ${serviceNames} el ${localDate}, a partir de ${minutesInTimeZone(plan.startAt, settings.timezone) === 0 ? "00:00" : new Intl.DateTimeFormat(settings.locale, { timeZone: settings.timezone, hour: "numeric", minute: "2-digit" }).format(new Date(plan.startAt))}. Reserva antes de que otra persona la tome: ${bookingUrl}`,
      dedupeKey: `waitlist-opening:${entry.id}:${appointmentId}`,
      payload: { parameters: [serviceNames, localDate, bookingUrl] },
    });
    if (result) {
      queued += 1;
      await db.waitlistEntry.update({
        where: { id: entry.id },
        data: { status: "CONTACTED", lastContactedAt: new Date() },
      });
    }
  }
  if (queued) await processNotificationOutbox(Math.min(queued, 20)).catch(() => undefined);
  return { matched: matched.length, queued };
}

export async function expireWaitlistEntries(now = new Date()) {
  const result = await db.waitlistEntry.updateMany({
    where: {
      status: { in: ["ACTIVE", "CONTACTED"] },
      expiresAt: { lte: now },
    },
    data: { status: "EXPIRED" },
  });
  return { expired: result.count };
}

export async function updateWaitlistStatus(
  id: string,
  status: WaitlistStatus,
  client: Prisma.TransactionClient | typeof db = db,
) {
  return client.waitlistEntry.update({ where: { id }, data: { status } });
}
