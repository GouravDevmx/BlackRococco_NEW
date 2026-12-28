import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { ANTICIPO_NOTE_MAX, setAnticipo } from "@/lib/booking/anticipo";
import { notifyConfirmed } from "@/lib/booking/appointment-service";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { clientPhotoUrls } from "@/lib/photo-storage";
import { withSerializableRetry } from "@/lib/transaction";

/** 1.17: the optional profile the team keeps; empty text clears a field. */
const text = (max: number) => z.string().trim().max(max).nullable().optional().transform((value) => (value === undefined ? undefined : value || null));
const patchSchema = z.object({
  id: z.string().trim().min(1).max(100),
  favoriteDrink: text(80),
  nailShape: text(40),
  nailLength: text(40),
  favoriteColors: text(120),
  styleNotes: text(600),
  allergies: text(300),
  photoConsent: z.boolean().optional(),
  /** Tick or untick her anticipo; unticking needs a note. */
  anticipo: z.object({ paid: z.boolean(), note: z.string().trim().max(ANTICIPO_NOTE_MAX).optional() }).optional(),
});

const querySchema = z.object({
  search: z.string().trim().max(100).default(""),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(10).max(100).default(30),
  id: z.string().trim().max(100).optional(),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("customers:read");
    const url = new URL(request.url);
    const parsed = querySchema.safeParse({
      search: url.searchParams.get("search") || "",
      page: url.searchParams.get("page") || "1",
      pageSize: url.searchParams.get("pageSize") || "30",
      id: url.searchParams.get("id") || undefined,
    });
    if (!parsed.success) throw new AppError("Consulta de clientes inválida.", 400, "INVALID_CUSTOMER_QUERY");

    if (parsed.data.id) return jsonResponse({ customer: await customerDetail(parsed.data.id) });

    const search = parsed.data.search;
    const digits = search.replace(/\D/g, "");
    const where: Prisma.CustomerWhereInput = search
      ? {
          OR: [
            { name: { contains: search, mode: "insensitive" } },
            { email: { contains: search, mode: "insensitive" } },
            { phone: { contains: search } },
            ...(digits ? [{ phoneE164: { contains: digits } } as Prisma.CustomerWhereInput] : []),
          ],
        }
      : {};
    const skip = (parsed.data.page - 1) * parsed.data.pageSize;
    const [customers, total] = await Promise.all([
      db.customer.findMany({
        where,
        orderBy: { updatedAt: "desc" },
        skip,
        take: parsed.data.pageSize,
        include: {
          _count: { select: { appointments: true } },
          appointments: {
            orderBy: { startAt: "desc" },
            take: 1,
            select: { startAt: true, status: true, bookedServiceName: true },
          },
        },
      }),
      db.customer.count({ where }),
    ]);
    return jsonResponse({
      customers: customers.map((customer) => ({
        id: customer.id,
        name: customer.name,
        phone: customer.phoneDisplay || customer.phone,
        phoneE164: customer.phoneE164,
        email: customer.email,
        appointmentCount: customer._count.appointments,
        anticipoPaid: customer.anticipoPaid,
        lastAppointment: customer.appointments[0]
          ? {
              ...customer.appointments[0],
              startAt: customer.appointments[0].startAt.toISOString(),
            }
          : null,
      })),
      pagination: {
        page: parsed.data.page,
        pageSize: parsed.data.pageSize,
        total,
        pages: Math.max(1, Math.ceil(total / parsed.data.pageSize)),
      },
    });
  });
}

/** One client: her details, profile, anticipo record, citas (with their photos). */
async function customerDetail(id: string) {
  const customer = await db.customer.findUnique({
    where: { id },
    include: {
      appointments: {
        orderBy: { startAt: "desc" },
        take: 50,
        select: {
          id: true,
          reference: true,
          startAt: true,
          status: true,
          bookedServiceName: true,
          bookedPriceCents: true,
          coveredByAnticipo: true,
          technician: { select: { name: true } },
          photos: { orderBy: { createdAt: "asc" }, select: { id: true, kind: true, path: true, width: true, height: true } },
        },
      },
      anticipoEvents: { orderBy: { createdAt: "desc" }, take: 30 },
    },
  });
  if (!customer) throw new AppError("Cliente no encontrado.", 404, "CUSTOMER_NOT_FOUND");
  const urls = await clientPhotoUrls(customer.appointments.flatMap((appointment) => appointment.photos.map((photo) => photo.path)));
  return {
    ...customer,
    phoneVerifiedAt: undefined,
    sessionsRevokedAt: undefined,
    appointments: customer.appointments.map(({ photos, ...appointment }) => ({
      ...appointment,
      photos: photos.map(({ path, ...photo }) => ({ ...photo, url: urls.get(path) ?? null })),
    })),
    anticipoEvents: customer.anticipoEvents.map((event) => ({
      id: event.id,
      paid: event.paid,
      amountCents: event.amountCents,
      note: event.note,
      reference: event.reference,
      actorLabel: event.actorLabel,
      createdAt: event.createdAt.toISOString(),
    })),
  };
}

/** 1.17: staff update her profile, or tick / untick her anticipo (with a note). */
export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("customers:write");
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos de la clienta.", 400, "INVALID_CUSTOMER_INPUT", { fields: parsed.error.flatten().fieldErrors });
    const { id, anticipo, ...profile } = parsed.data;
    if (anticipo) await requirePermission("payments:write");
    const data = Object.fromEntries(Object.entries(profile).filter(([, value]) => value !== undefined));
    const confirmed = await withSerializableRetry(async (tx) => {
      const exists = await tx.customer.findUnique({ where: { id }, select: { id: true } });
      if (!exists) throw new AppError("Cliente no encontrado.", 404, "CUSTOMER_NOT_FOUND");
      if (Object.keys(data).length) await tx.customer.update({ where: { id }, data });
      if (!anticipo) return [];
      const result = await setAnticipo(tx, {
        customerId: id,
        paid: anticipo.paid,
        note: anticipo.note || (anticipo.paid ? "Marcado a mano en Clientes." : null),
        actor: { id: user.id, label: user.name?.trim() || "Personal del salón" },
      });
      return result.confirmed;
    });
    await notifyConfirmed(confirmed);
    return jsonResponse({ customer: await customerDetail(id), confirmed: confirmed.length });
  });
}
