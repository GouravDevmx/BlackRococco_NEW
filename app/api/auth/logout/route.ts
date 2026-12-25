import { clearSession } from "@/lib/auth";
import { apiHandler, assertSameOrigin, jsonResponse } from "@/lib/http";

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await clearSession();
    return jsonResponse({ ok: true });
  });
}
