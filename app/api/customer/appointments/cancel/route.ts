import { z } from "zod";
import { cancelAppointmentForAuthenticatedCustomer } from "@/lib/booking/appointment-service";
import { requireCustomerSession } from "@/lib/customer-auth";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";

const schema = z.object({
  appointmentId: z.string().trim().min(1).max(100),
  reason: z.string().trim().max(300).optional(),
});

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    const customer = await requireCustomerSession();
    await enforceRateLimit(request, "customer-account-cancel", 5, 30 * 60_000);
    const parsed = schema.safeParse(await readJson(request));
    if (!parsed.success) {
      throw new AppError("Solicitud de cancelación inválida.", 400, "INVALID_CANCELLATION_INPUT");
    }
    return jsonResponse(await cancelAppointmentForAuthenticatedCustomer({
      ...parsed.data,
      customerId: customer.id,
    }));
  });
}
