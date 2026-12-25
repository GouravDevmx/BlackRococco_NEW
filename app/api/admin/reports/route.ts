import { requirePermission } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { apiHandler, jsonResponse } from "@/lib/http";
import { getBusinessReport } from "@/lib/reporting/service";
import { addLocalDays, localToday } from "@/lib/timezone";
import { getSalonSettings } from "@/lib/settings";

export async function GET(request: Request) {
  return apiHandler(request, async () => {
    await requirePermission("reports:read");
    const settings = await getSalonSettings();
    const today = localToday(settings.timezone);
    const url = new URL(request.url);
    const from = url.searchParams.get("from") || addLocalDays(today, -29);
    const to = url.searchParams.get("to") || today;
    if (!from || !to) throw new AppError("Falta el rango del reporte.", 400, "INVALID_REPORT_RANGE");
    return jsonResponse(await getBusinessReport({ from, to }));
  });
}
