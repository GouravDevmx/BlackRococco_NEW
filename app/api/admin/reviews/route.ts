import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

/** 1.18: Admin › Reseñas. The owner or a manager publishes, hides, answers or deletes reviews. */
const view = (row: { id: string; name: string; rating: number; text: string; serviceName: string | null; status: string; reply: string | null; repliedAt: Date | null; verified: boolean; publishedAt: Date | null; createdAt: Date }) => ({
  id: row.id,
  name: row.name,
  rating: row.rating,
  text: row.text,
  serviceName: row.serviceName,
  status: row.status,
  reply: row.reply,
  repliedAt: row.repliedAt?.toISOString() ?? null,
  verified: row.verified,
  publishedAt: row.publishedAt?.toISOString() ?? null,
  createdAt: row.createdAt.toISOString(),
});

const patchSchema = z.object({
  id: z.string().min(1).max(100),
  status: z.enum(["PENDING", "PUBLISHED", "HIDDEN"]).optional(),
  reply: z.union([z.string().trim().max(600), z.literal(""), z.null()]).optional(),
});
const deleteSchema = z.object({ id: z.string().min(1).max(100) });

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("catalog:write");
    const rows = await db.review.findMany({ orderBy: { createdAt: "desc" }, take: 300 });
    const pending = rows.filter((row) => row.status === "PENDING").length;
    return jsonResponse({ reviews: rows.map(view), pending });
  });
}

export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = patchSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa la reseña.", 400, "INVALID_REVIEW_INPUT");
    const current = await db.review.findUnique({ where: { id: parsed.data.id } });
    if (!current) throw new AppError("La reseña ya no existe.", 404, "REVIEW_NOT_FOUND");
    const data: Record<string, unknown> = {};
    if (parsed.data.status && parsed.data.status !== current.status) {
      data.status = parsed.data.status;
      if (parsed.data.status === "PUBLISHED" && !current.publishedAt) data.publishedAt = new Date();
    }
    if (parsed.data.reply !== undefined) {
      const reply = parsed.data.reply || null;
      data.reply = reply;
      data.repliedAt = reply ? new Date() : null;
    }
    const updated = Object.keys(data).length ? await db.review.update({ where: { id: current.id }, data }) : current;
    return jsonResponse({ review: view(updated) });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("catalog:write");
    const parsed = deleteSchema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Revisa la reseña.", 400, "INVALID_REVIEW_INPUT");
    await db.review.deleteMany({ where: { id: parsed.data.id } });
    return jsonResponse({ ok: true });
  });
}
