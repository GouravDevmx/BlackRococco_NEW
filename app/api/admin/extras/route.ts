import { z } from "zod";
import { requirePermission, requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

/**
 * 1.15 Extras: small additions the client ticks on the booking page before choosing a time
 * (Retiro de gel, Diseño, a drink…). Each has its own price and minutes, and is offered either
 * with some services or once for the whole visit. They never show on the home page.
 */
const fields = {
  name: z.string().trim().min(2).max(80),
  description: z.string().trim().max(300).nullable(),
  priceCents: z.number().int().min(0).max(10_000_000),
  durationMinutes: z.number().int().min(0).max(240),
  active: z.boolean(),
  sortOrder: z.number().int().min(-10_000).max(10_000),
  wholeVisit: z.boolean(),
  serviceIds: z.array(z.string().min(1).max(100)).max(200),
};
const createSchema = z.object({
  ...fields,
  description: fields.description.optional(),
  active: fields.active.default(true),
  sortOrder: fields.sortOrder.optional(),
  wholeVisit: fields.wholeVisit.default(false),
  serviceIds: fields.serviceIds.default([]),
});
const updateSchema = z.object({ id: z.string().min(1).max(100) }).extend(z.object(fields).partial().shape);
const deleteSchema = z.object({ id: z.string().min(1).max(100) });

function invalid(message = "Revisa los datos del extra.") {
  return new AppError(message, 400, "INVALID_EXTRA_INPUT");
}

/** Services that exist, each once. */
async function extraServices(ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length && (await db.service.count({ where: { id: { in: unique }, archivedAt: null } })) !== unique.length) {
    throw invalid("Uno de los servicios ya no existe.");
  }
  return unique;
}

/** A visible extra is offered somewhere: with the whole visit or with at least one service. */
function assertOffered(active: boolean, wholeVisit: boolean, serviceIds: string[]) {
  if (active && !wholeVisit && !serviceIds.length) {
    throw invalid("Elige con qué servicios se ofrece, o márcalo para toda la visita.");
  }
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    if (!(await requireStaff())) throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    const extras = await db.serviceExtra.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { services: { select: { serviceId: true } } },
    });
    return jsonResponse({ extras: extras.map(({ services, ...extra }) => ({ ...extra, serviceIds: services.map((link) => link.serviceId) })) });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) throw invalid("Ponle nombre, precio y minutos al extra.");
    const { serviceIds, sortOrder, ...data } = parsed.data;
    const ids = data.wholeVisit ? [] : await extraServices(serviceIds);
    assertOffered(data.active, data.wholeVisit, ids);
    const last = await db.serviceExtra.aggregate({ _max: { sortOrder: true } });
    const extra = await db.serviceExtra.create({
      data: {
        ...data,
        description: data.description || null,
        sortOrder: sortOrder ?? (last._max.sortOrder ?? 0) + 10,
        services: { create: ids.map((serviceId) => ({ serviceId })) },
      },
    });
    return jsonResponse({ extra: { ...extra, serviceIds: ids } }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) throw invalid();
    const { id, serviceIds, ...data } = parsed.data;
    const current = await db.serviceExtra.findUnique({ where: { id }, include: { services: { select: { serviceId: true } } } });
    if (!current) throw new AppError("Extra no encontrado.", 404, "EXTRA_NOT_FOUND");
    const wholeVisit = data.wholeVisit ?? current.wholeVisit;
    const ids = wholeVisit ? [] : serviceIds ? await extraServices(serviceIds) : current.services.map((link) => link.serviceId);
    assertOffered(data.active ?? current.active, wholeVisit, ids);
    const relink = wholeVisit !== current.wholeVisit || serviceIds !== undefined;
    const extra = await db.serviceExtra.update({
      where: { id },
      data: {
        ...data,
        ...(data.description !== undefined ? { description: data.description || null } : {}),
        ...(relink ? { services: { deleteMany: {}, create: ids.map((serviceId) => ({ serviceId })) } } : {}),
      },
    });
    return jsonResponse({ extra: { ...extra, serviceIds: ids } });
  });
}

/** Booked visits keep their own copy of each extra (name, price, minutes), so an extra can always be deleted. */
export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw invalid();
    const deleted = await db.serviceExtra.deleteMany({ where: { id: parsed.data.id } });
    if (!deleted.count) throw new AppError("Extra no encontrado.", 404, "EXTRA_NOT_FOUND");
    return jsonResponse({ ok: true });
  });
}
