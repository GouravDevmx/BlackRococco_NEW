import { clearCustomerSession } from "@/lib/customer-auth";
import { apiHandler, assertSameOrigin, jsonResponse } from "@/lib/http";

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await clearCustomerSession();
    return jsonResponse({ ok: true });
  });
}
