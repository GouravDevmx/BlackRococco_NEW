import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import {
  confirmManualPayment,
  markRefundComplete,
} from "@/lib/booking/appointment-service";
import { adminAppointmentDto } from "@/lib/dto";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";

const schema = z.discriminatedUnion("action", [
  z.object({
    action: z.literal("CONFIRM"),
    id: z.string().min(1),
    method: z.enum(["CASH", "CARD", "TRANSFER"]),
  }),
  z.object({
    action: z.literal("REFUND"),
    id: z.string().min(1),
    reference: z.string().trim().max(120).optional(),
  }),
]);

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const user = await requirePermission("payments:write");
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) throw new AppError("Datos de pago inválidos.", 400, "INVALID_PAYMENT_INPUT");

    const appointment = parsed.data.action === "CONFIRM"
      ? await confirmManualPayment({
          appointmentId: parsed.data.id,
          method: parsed.data.method,
          actor: user,
        })
      : await markRefundComplete({
          appointmentId: parsed.data.id,
          reference: parsed.data.reference,
          actor: user,
        });

    return jsonResponse({ appointment: adminAppointmentDto(appointment, user) });
  });
}
