import { z } from "zod";
import { requirePermission, requireStaff } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const fields = {
  name: z.string().trim().min(2).max(100),
  description: z.string().trim().max(500).nullable(),
  priceCents: z.number().int().min(0).max(10_000_000),
  serviceIds: z.array(z.string().min(1).max(100)).min(2).max(6),
  active: z.boolean(),
  sortOrder: z.number().int().min(-10_000).max(10_000),
};
const createSchema = z.object({ ...fields, active: fields.active.default(true), sortOrder: fields.sortOrder.optional() });
const updateSchema = z.object({ id: z.string().min(1).max(100) }).extend(z.object(fields).partial().shape);
const deleteSchema = z.object({ id: z.string().min(1).max(100) });

function invalid(message = "Revisa los datos del paquete.") {
  return new AppError(message, 400, "INVALID_BUNDLE_INPUT");
}

/** Two to six different services that exist; returns them in the order given. */
async function bundleServices(ids: string[]) {
  const unique = [...new Set(ids)];
  if (unique.length !== ids.length) throw invalid("Cada servicio va una sola vez en el paquete.");
  if ((await db.service.count({ where: { id: { in: unique }, archivedAt: null } })) !== unique.length) throw invalid("Uno de los servicios ya no existe.");
  return unique;
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    if (!(await requireStaff())) throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    const bundles = await db.serviceBundle.findMany({
      orderBy: [{ sortOrder: "asc" }, { name: "asc" }],
      include: { items: { orderBy: { position: "asc" }, select: { serviceId: true } } },
    });
    return jsonResponse({ bundles: bundles.map(({ items, ...bundle }) => ({ ...bundle, serviceIds: items.map((item) => item.serviceId) })) });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) throw invalid("Ponle nombre y precio al paquete, y elige al menos dos servicios.");
    const { serviceIds, sortOrder, ...data } = parsed.data;
    const ids = await bundleServices(serviceIds);
    const last = await db.serviceBundle.aggregate({ _max: { sortOrder: true } });
    const bundle = await db.serviceBundle.create({
      data: {
        ...data,
        description: data.description || null,
        sortOrder: sortOrder ?? (last._max.sortOrder ?? 0) + 10,
        items: { create: ids.map((serviceId, position) => ({ serviceId, position })) },
      },
    });
    return jsonResponse({ bundle }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) throw invalid();
    const { id, serviceIds, ...data } = parsed.data;
    if (!(await db.serviceBundle.findUnique({ where: { id }, select: { id: true } }))) {
      throw new AppError("Paquete no encontrado.", 404, "BUNDLE_NOT_FOUND");
    }
    const ids = serviceIds && (await bundleServices(serviceIds));
    const bundle = await db.serviceBundle.update({
      where: { id },
      data: {
        ...data,
        ...(data.description !== undefined ? { description: data.description || null } : {}),
        ...(ids ? { items: { deleteMany: {}, create: ids.map((serviceId, position) => ({ serviceId, position })) } } : {}),
      },
    });
    return jsonResponse({ bundle });
  });
}

/** Booked visits keep their own copy of the bundle name and prices, so a bundle can always be deleted. */
export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw invalid();
    const deleted = await db.serviceBundle.deleteMany({ where: { id: parsed.data.id } });
    if (!deleted.count) throw new AppError("Paquete no encontrado.", 404, "BUNDLE_NOT_FOUND");
    return jsonResponse({ ok: true });
  });
}
