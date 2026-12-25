import { requirePermission } from "@/lib/auth";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse } from "@/lib/http";
import { uploadImage } from "@/lib/uploads/images";

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("gallery:write");
    const form = await request.formData().catch(() => null);
    const file = form?.get("file");
    if (!(file instanceof File)) throw new AppError("Selecciona una imagen.", 400, "IMAGE_REQUIRED");
    return jsonResponse(await uploadImage(file, "gallery"), { status: 201 });
  });
}
