import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, jsonResponse } from "@/lib/http";
import { APP_VERSION, RELEASE_ID } from "@/lib/version";

export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    try {
      await db.$queryRaw`SELECT 1`;
    } catch {
      throw new AppError("El servicio no está disponible.", 503, "DATABASE_UNAVAILABLE");
    }
    return jsonResponse({
      ok: true,
      service: "black-rococo",
      version: APP_VERSION,
      release: RELEASE_ID,
      timestamp: new Date().toISOString(),
    });
  });
}
