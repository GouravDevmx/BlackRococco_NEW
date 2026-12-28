import { syncCalendar } from "@/lib/calendar-sync";
import { AppError } from "@/lib/errors";
import { apiHandler, jsonResponse } from "@/lib/http";
import { safeEqualText } from "@/lib/security";

/** 1.18: brings the salon's Google Calendar up to date (every minute, from the built-in scheduler). */
async function calendar(request: Request) {
  return apiHandler(request, async () => {
    const secret = process.env.CRON_SECRET;
    const authorization = request.headers.get("authorization") || "";
    if (!secret || !safeEqualText(authorization, `Bearer ${secret}`)) throw new AppError("No autorizado.", 401, "UNAUTHORIZED");
    return jsonResponse(await syncCalendar());
  });
}

export const GET = calendar;
export const POST = calendar;
