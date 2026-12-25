import { z } from "zod";
import { requirePermission, requireStaff } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { isHttpsUrl } from "@/lib/url-validation";

const descriptionSchema = z.union([z.string().trim().max(500), z.literal(""), z.null()]);
const imageSchema = z.union([z.string().trim().url().max(1000).refine(isHttpsUrl, "Usa una URL HTTPS."), z.literal(""), z.null()]);
const createSchema = z.object({
  name: z.string().trim().min(2).max(100),
  category: z.string().trim().min(2).max(60),
  description: descriptionSchema.optional(),
  imageUrl: imageSchema.optional(),
  priceCents: z.number().int().min(0).max(10_000_000),
  durationMinutes: z.number().int().min(5).max(720),
  depositCents: z.number().int().min(0).max(10_000_000),
  sortOrder: z.number().int().min(-1000).max(1000).default(0),
  active: z.boolean().default(true),
}).superRefine((value, context) => {
  if (value.depositCents > value.priceCents) {
    context.addIssue({
      code: "custom",
      message: "El depósito no puede ser mayor al precio.",
      path: ["depositCents"],
    });
  }
});

const updateSchema = z.object({
  id: z.string().min(1),
  name: z.string().trim().min(2).max(100).optional(),
  category: z.string().trim().min(2).max(60).optional(),
  description: descriptionSchema.optional(),
  imageUrl: imageSchema.optional(),
  priceCents: z.number().int().min(0).max(10_000_000).optional(),
  durationMinutes: z.number().int().min(5).max(720).optional(),
  depositCents: z.number().int().min(0).max(10_000_000).optional(),
  sortOrder: z.number().int().min(-1000).max(1000).optional(),
  active: z.boolean().optional(),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    if (!await requireStaff()) {
      throw new AppError("Inicia sesión para continuar.", 401, "UNAUTHORIZED");
    }
    const services = await db.service.findMany({
      orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      include: { technicians: { select: { technicianId: true } } },
    });
    return jsonResponse({
      services: services.map(({ technicians, ...service }) => ({
        ...service,
        technicianIds: technicians.map((item) => item.technicianId),
      })),
    });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("catalog:write");
    const parsed = createSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa los datos del servicio.", 400, "INVALID_SERVICE_INPUT", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    const service = await db.$transaction(async (tx) => {
      const created = await tx.service.create({
        data: { ...parsed.data, description: parsed.data.description || null, imageUrl: parsed.data.imageUrl || null },
      });
      await writeAudit(tx, {
        staffUserId: user.id,
        action: "service.create",
        entityType: "Service",
        entityId: created.id,
        details: { name: created.name },
      });
      return created;
    });
    return jsonResponse({ service }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("catalog:write");
    const parsed = updateSchema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Revisa los datos del servicio.", 400, "INVALID_SERVICE_INPUT", {
        fields: parsed.error.flatten().fieldErrors,
      });
    }
    const { id, ...patch } = parsed.data;
    const current = await db.service.findUnique({ where: { id } });
    if (!current) throw new AppError("Servicio no encontrado.", 404, "SERVICE_NOT_FOUND");
    const priceCents = patch.priceCents ?? current.priceCents;
    const depositCents = patch.depositCents ?? current.depositCents;
    if (depositCents > priceCents) {
      throw new AppError("El depósito no puede ser mayor al precio.", 400, "INVALID_DEPOSIT");
    }
    const service = await db.$transaction(async (tx) => {
      const updated = await tx.service.update({
        where: { id },
        data: {
          ...patch,
          ...(patch.description !== undefined ? { description: patch.description || null } : {}),
          ...(patch.imageUrl !== undefined ? { imageUrl: patch.imageUrl || null } : {}),
        },
      });
      await writeAudit(tx, {
        staffUserId: user.id,
        action: "service.update",
        entityType: "Service",
        entityId: id,
        details: patch,
      });
      return updated;
    });
    return jsonResponse({ service });
  });
}
