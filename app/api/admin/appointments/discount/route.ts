import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { changeVisitDiscount } from "@/lib/booking/client-discounts";
import { adminAppointmentDto } from "@/lib/dto";
import { DISCOUNT_LIMITS } from "@/lib/discount-rules";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { getSalonSettings } from "@/lib/settings";

const appointmentId = z.string().trim().min(1).max(100);
const schema = z.discriminatedUnion("action", [
  z.object({ action: z.literal("remove"), appointmentId }),
  z.object({ action: z.literal("auto"), appointmentId }),
  z.object({
    action: z.literal("manual"), appointmentId,
    mode: z.enum(["PERCENT", "FIXED"]),
    percent: z.number().int().min(0).max(100).default(0),
    amountCents: z.number().int().min(0).max(DISCOUNT_LIMITS.maxAmountCents).default(0),
  }),
]);

/** 1.26: the front desk changes the discount of a booked visit. */
export async function PATCH(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("payments:write");
    const parsed = schema.safeParse(await readJson(request));
    const input = parsed.success ? parsed.data : null;
    if (!input || (input.action === "manual" && !(input.mode === "PERCENT" ? input.percent >= 1 : input.amountCents >= 100))) {
      throw new AppError("Revisa el descuento: de 1 a 100 %, o una cantidad desde $1.", 400, "INVALID_DISCOUNT");
    }
    const settings = await getSalonSettings();
    const appointment = await changeVisitDiscount({
      appointmentId: input.appointmentId, action: input.action, settings,
      value: input.action === "manual" ? { mode: input.mode, percent: input.percent, amountCents: input.amountCents } : undefined,
      actor: { id: user.id, name: user.name?.trim() || "Personal del salón" },
    });
    return jsonResponse({ appointment: adminAppointmentDto(appointment, user, settings.timezone) });
  });
}
