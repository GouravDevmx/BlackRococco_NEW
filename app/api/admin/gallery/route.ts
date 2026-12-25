import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { writeAudit } from "@/lib/audit";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { withSerializableRetry } from "@/lib/transaction";
import { isHttpsUrl } from "@/lib/url-validation";

const base = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.union([z.string().trim().max(500), z.literal(""), z.null()]).optional(),
  imageUrl: z.string().trim().url().max(1000).refine(isHttpsUrl, "Usa una URL HTTPS."),
  thumbnailUrl: z.union([z.string().trim().url().max(1000).refine(isHttpsUrl, "Usa una URL HTTPS."), z.literal(""), z.null()]).optional(),
  serviceId: z.union([z.string().trim().max(100), z.literal(""), z.null()]).optional(),
  technicianId: z.union([z.string().trim().max(100), z.literal(""), z.null()]).optional(),
  sortOrder: z.number().int().min(0).max(100000).default(0),
  featured: z.boolean().default(false),
  active: z.boolean().default(true),
});
const patch = base.extend({ id: z.string().trim().min(1).max(100) });
const remove = z.object({ id: z.string().trim().min(1).max(100) });

async function validateLinks(serviceId?: string | null, technicianId?: string | null) {
  if (serviceId && !await db.service.findUnique({ where: { id: serviceId }, select: { id: true } })) throw new AppError("Servicio no encontrado.", 400, "INVALID_SERVICE");
  if (technicianId && !await db.technician.findUnique({ where: { id: technicianId }, select: { id: true } })) throw new AppError("Especialista no encontrada.", 400, "INVALID_TECHNICIAN");
}

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("gallery:write");
    const items = await db.galleryItem.findMany({ orderBy: [{ sortOrder: "asc" }, { createdAt: "desc" }], include: { service: true, technician: true } });
    return jsonResponse({ items });
  });
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("gallery:write");
    const parsed = base.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos de la foto.", 400, "INVALID_GALLERY_INPUT", { fields: parsed.error.flatten().fieldErrors });
    await validateLinks(parsed.data.serviceId || null, parsed.data.technicianId || null);
    const item = await withSerializableRetry(async (tx) => {
      const created = await tx.galleryItem.create({ data: { ...parsed.data, description: parsed.data.description || null, thumbnailUrl: parsed.data.thumbnailUrl || null, serviceId: parsed.data.serviceId || null, technicianId: parsed.data.technicianId || null } });
      await writeAudit(tx, { staffUserId: user.id, action: "gallery.create", entityType: "GalleryItem", entityId: created.id, details: { title: created.title } });
      return created;
    });
    return jsonResponse({ item }, { status: 201 });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("gallery:write");
    const parsed = patch.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa los datos de la foto.", 400, "INVALID_GALLERY_INPUT", { fields: parsed.error.flatten().fieldErrors });
    await validateLinks(parsed.data.serviceId || null, parsed.data.technicianId || null);
    const { id, ...data } = parsed.data;
    const item = await withSerializableRetry(async (tx) => {
      const updated = await tx.galleryItem.update({ where: { id }, data: { ...data, description: data.description || null, thumbnailUrl: data.thumbnailUrl || null, serviceId: data.serviceId || null, technicianId: data.technicianId || null } });
      await writeAudit(tx, { staffUserId: user.id, action: "gallery.update", entityType: "GalleryItem", entityId: updated.id, details: { title: updated.title } });
      return updated;
    });
    return jsonResponse({ item });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("gallery:write");
    const parsed = remove.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Foto inválida.", 400, "INVALID_GALLERY_ID");
    await withSerializableRetry(async (tx) => {
      const item = await tx.galleryItem.delete({ where: { id: parsed.data.id } });
      await writeAudit(tx, { staffUserId: user.id, action: "gallery.delete", entityType: "GalleryItem", entityId: item.id, details: { title: item.title } });
    });
    return jsonResponse({ ok: true });
  });
}
