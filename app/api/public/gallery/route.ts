import { z } from "zod";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, jsonResponse } from "@/lib/http";

const schema = z.object({
  serviceId: z.string().trim().max(100).optional(),
  technicianId: z.string().trim().max(100).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(60),
});

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    const url = new URL(request.url);
    const parsed = schema.safeParse({
      serviceId: url.searchParams.get("serviceId") || undefined,
      technicianId: url.searchParams.get("technicianId") || undefined,
      limit: url.searchParams.get("limit") || "60",
    });
    if (!parsed.success) throw new AppError("Consulta de galería inválida.", 400, "INVALID_GALLERY_QUERY");
    const items = await db.galleryItem.findMany({
      where: {
        active: true,
        ...(parsed.data.serviceId ? { serviceId: parsed.data.serviceId } : {}),
        ...(parsed.data.technicianId ? { technicianId: parsed.data.technicianId } : {}),
      },
      orderBy: [{ featured: "desc" }, { sortOrder: "asc" }, { createdAt: "desc" }],
      take: parsed.data.limit,
      include: { service: { select: { id: true, name: true } }, technician: { select: { id: true, name: true } } },
    });
    return jsonResponse({ items });
  });
}
