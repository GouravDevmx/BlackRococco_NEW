import { randomUUID } from "node:crypto";
import type { AppointmentStatus, Prisma } from "@prisma/client";
import { z } from "zod";
import { extraIdsSchema } from "@/lib/booking/visit-schema";
import { requirePermission } from "@/lib/auth";
import { confirmManualPayment } from "@/lib/booking/appointment-service";
import { createBooking } from "@/lib/booking/booking-service";
import { db } from "@/lib/db";
import { adminAppointmentDto, appointmentInclude } from "@/lib/dto";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { hasPermission } from "@/lib/permissions";
import { randomToken } from "@/lib/security";
import { getSalonSettings } from "@/lib/settings";
import { addLocalDays, isValidLocalDate, localDayBounds, localToday } from "@/lib/timezone";

const appointmentStatuses = [
  "PENDING",
  "CONFIRMED",
  "CHECKED_IN",
  "IN_SERVICE",
  "COMPLETED",
  "CANCELLED",
  "NO_SHOW",
] as const;

const querySchema = z.object({
  status: z.enum(appointmentStatuses).optional(),
  technicianId: z.string().trim().min(1).max(100).optional(),
  search: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(50),
});

const planItemSchema = z.object({
  position: z.number().int().min(0).max(5),
  serviceId: z.string().min(1).max(100),
  technicianId: z.string().min(1).max(100),
  startAt: z.string().datetime({ offset: true }),
  extraIds: extraIdsSchema,
});
const createSchema = z.object({
  items: z.array(planItemSchema).min(1).max(6),
  name: z.string().trim().min(2).max(100),
  phone: z.string().trim().min(7).max(30),
  email: z.union([z.string().trim().email(), z.literal(""), z.null()]).optional(),
  notes: z.union([z.string().trim().max(500), z.literal(""), z.null()]).optional(),
  /** REQUEST (default): the salon's deposit rule; WAIVE: no deposit for this visit; PAID: received now. */
  deposit: z.enum(["REQUEST", "WAIVE", "PAID"]).default("REQUEST"),
  paymentMethod: z.enum(["CASH", "CARD", "TRANSFER"]).optional(),
  /** 1.26: "auto" (default) takes off her best discount; "none" charges the full price. */
  discount: z.enum(["auto", "none"]).default("auto"),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    const user = await requirePermission("appointments:read");
    const settings = await getSalonSettings();
    const url = new URL(request.url);
    const today = localToday(settings.timezone);
    const from = url.searchParams.get("from") || today;
    const to = url.searchParams.get("to") || addLocalDays(today, 7);
    if (!isValidLocalDate(from) || !isValidLocalDate(to) || from > to) {
      throw new AppError("El rango de fechas no es válido.", 400, "INVALID_DATE_RANGE");
    }
    const parsedQuery = querySchema.safeParse({
      status: url.searchParams.get("status") || undefined,
      technicianId: url.searchParams.get("technicianId") || undefined,
      search: url.searchParams.get("search") || "",
      page: url.searchParams.get("page") || 1,
      pageSize: url.searchParams.get("pageSize") || 50,
    });
    if (!parsedQuery.success) {
      throw new AppError("Los filtros de agenda no son válidos.", 400, "INVALID_APPOINTMENT_FILTERS");
    }

    const { status, search, page, pageSize } = parsedQuery.data;
    const requestedTechnicianId = parsedQuery.data.technicianId;
    const technicianId =
      user.role === "TECHNICIAN" ? user.technicianId || "__unlinked__" : requestedTechnicianId;
    const start = localDayBounds(from, settings.timezone).start;
    const end = localDayBounds(to, settings.timezone).end;
    const digits = search.replace(/\D/g, "");
    const searchConditions: Prisma.AppointmentWhereInput[] = search
      ? [
          { reference: { contains: search, mode: "insensitive" } },
          { customer: { name: { contains: search, mode: "insensitive" } } },
          { customer: { phone: { contains: search } } },
          ...(digits ? [{ customer: { phoneE164: { contains: digits } } } as Prisma.AppointmentWhereInput] : []),
        ]
      : [];

    const where: Prisma.AppointmentWhereInput = {
      startAt: { gte: start, lt: end },
      ...(status ? { status: status as AppointmentStatus } : {}),
      ...(technicianId ? { items: { some: { technicianId } } } : {}),
      ...(searchConditions.length ? { OR: searchConditions } : {}),
    };

    const [appointments, total] = await Promise.all([
      db.appointment.findMany({
        where,
        include: appointmentInclude,
        orderBy: { startAt: "asc" },
        skip: (page - 1) * pageSize,
        take: pageSize,
      }),
      db.appointment.count({ where }),
    ]);
    return jsonResponse({
      appointments: appointments.map((appointment) => adminAppointmentDto(appointment, user)),
      pagination: { page, pageSize, total, pages: Math.max(1, Math.ceil(total / pageSize)) },
      range: { from, to },
      timezone: settings.timezone,
    });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("appointments:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa los datos de la cita.", 400, "INVALID_BOOKING_INPUT", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    if (
      user.role === "TECHNICIAN" &&
      parsed.data.items.some((item) => item.technicianId !== user.technicianId)
    ) {
      throw new AppError(
        "Solo puedes crear visitas atendidas completamente por ti.",
        403,
        "FORBIDDEN",
      );
    }
    const { deposit, paymentMethod, discount, ...visit } = parsed.data;
    if (deposit === "PAID" && !paymentMethod) throw new AppError("Indica cómo pagó el anticipo.", 400, "INVALID_BOOKING_INPUT");
    if (deposit !== "REQUEST" && !hasPermission(user.role, "payments:write")) {
      throw new AppError("Solo quien registra pagos puede quitar o marcar el anticipo.", 403, "FORBIDDEN");
    }
    const result = await createBooking({
      ...visit,
      idempotencyKey: randomUUID(),
      managementToken: randomToken(32),
      createdByStaffId: user.id,
      waiveDeposit: deposit === "WAIVE",
      useDiscount: discount === "auto",
    });
    // Paid on the spot or by transfer already: record it now, which confirms the visit.
    if (deposit === "PAID" && result.created && result.appointment.paymentStatus === "PENDING") {
      const created = await db.appointment.findUniqueOrThrow({ where: { reference: result.appointment.reference }, select: { id: true } });
      await confirmManualPayment({ appointmentId: created.id, method: paymentMethod!, actor: user });
    }
    const appointment = await db.appointment.findUnique({
      where: { reference: result.appointment.reference },
      include: appointmentInclude,
    });
    if (!appointment) throw new AppError("No se pudo cargar la cita creada.", 500, "APPOINTMENT_LOAD_FAILED");
    return jsonResponse(
      {
        appointment: adminAppointmentDto(appointment, user),
        customerManageToken: result.managementToken,
      },
      { status: result.created ? 201 : 200 },
    );
  });
}
