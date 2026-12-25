import { db } from "@/lib/db";
import { apiHandler, jsonResponse } from "@/lib/http";

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    const technicians = await db.technician.findMany({
      where: { active: true },
      orderBy: { name: "asc" },
      select: {
        id: true,
        name: true,
        bio: true,
        services: { select: { serviceId: true } },
      },
    });
    return jsonResponse({
      technicians: technicians.map((technician) => ({
        ...technician,
        serviceIds: technician.services.map((item) => item.serviceId),
        services: undefined,
      })),
    });
  });
}
