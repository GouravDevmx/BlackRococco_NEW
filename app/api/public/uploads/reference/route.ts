import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse } from "@/lib/http";
import { enforceRateLimit } from "@/lib/rate-limit";
import { uploadImage } from "@/lib/uploads/images";

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await enforceRateLimit(request, "reference-image-upload", 5, 30 * 60_000);
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new AppError("Selecciona una imagen.", 400, "IMAGE_REQUIRED");
    return jsonResponse(await uploadImage(file, "references"), { status: 201 });
  });
}
