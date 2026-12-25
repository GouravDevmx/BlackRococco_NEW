import { db } from "@/lib/db";
import { apiHandler, jsonResponse } from "@/lib/http";

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    const services = await db.service.findMany({
      where: { active: true },
      orderBy: [{ category: "asc" }, { sortOrder: "asc" }, { name: "asc" }],
      select: {
        id: true,
        name: true,
        category: true,
        description: true,
        imageUrl: true,
        priceCents: true,
        durationMinutes: true,
        depositCents: true,
        technicians: { select: { technicianId: true } },
      },
    });
    return jsonResponse({
      services: services.map((service) => ({
        ...service,
        technicianIds: service.technicians.map((item) => item.technicianId),
        technicians: undefined,
      })),
    });
  });
}
