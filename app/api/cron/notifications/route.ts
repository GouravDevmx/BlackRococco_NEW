import { AppError } from "@/lib/errors";
import { apiHandler, jsonResponse } from "@/lib/http";
import { processNotificationOutbox } from "@/lib/notifications/service";
import { safeEqualText } from "@/lib/security";

async function notifications(request: Request) {
  return apiHandler(request, async () => {
    const secret = process.env.CRON_SECRET;
    const authorization = request.headers.get("authorization") || "";
    if (!secret || !safeEqualText(authorization, `Bearer ${secret}`)) {
      throw new AppError("No autorizado.", 401, "UNAUTHORIZED");
    }
    return jsonResponse(await processNotificationOutbox(100));
  });
}

export const GET = notifications;
export const POST = notifications;
