import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { db } from "@/lib/db";
import { AppError } from "@/lib/errors";
import { apiHandler, assertSameOrigin, jsonResponse, readJson } from "@/lib/http";
import { deletePhotos, photoUrl, readPhotoUpload, uploadPhoto } from "@/lib/photo-storage";
import { forgetSalonSettings, getSalonSettings } from "@/lib/settings";

/**
 * 1.18: the two home page photos, chosen in Configuración: "hero" (the first screen) and
 * "about" (next to the studio's story). One photo per slot; a new one replaces the old.
 */
const slotSchema = z.enum(["hero", "about"]);
const columns = {
  hero: { path: "heroPhotoPath", width: "heroPhotoWidth", height: "heroPhotoHeight" },
  about: { path: "aboutPhotoPath", width: "aboutPhotoWidth", height: "aboutPhotoHeight" },
} as const;

function slotFrom(value: unknown) {
  const parsed = slotSchema.safeParse(value);
  if (!parsed.success) throw new AppError("Elige qué foto cambiar.", 400, "INVALID_PHOTO_SLOT");
  return parsed.data;
}

export async function POST(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("settings:write");
    const { form, bytes, type, width, height } = await readPhotoUpload(request);
    const slot = slotFrom(form.get("slot"));
    const column = columns[slot];
    const current = await getSalonSettings(undefined, { fresh: true });
    const path = await uploadPhoto(`home/${slot}`, bytes, type);
    await db.salonSettings.upsert({
      where: { id: "primary" },
      create: { id: "primary", [column.path]: path, [column.width]: width, [column.height]: height },
      update: { [column.path]: path, [column.width]: width, [column.height]: height },
    });
    forgetSalonSettings();
    const old = current[column.path];
    if (old && old !== path) await deletePhotos([old]);
    return jsonResponse({ slot, url: photoUrl(path) }, { status: 201 });
  });
}

export async function DELETE(request: Request) {
  return apiHandler(request, async () => {
    assertSameOrigin(request);
    await requirePermission("settings:write");
    const body = (await readJson(request)) as { slot?: unknown } | null;
    const slot = slotFrom(body?.slot);
    const column = columns[slot];
    const current = await getSalonSettings(undefined, { fresh: true });
    const old = current[column.path];
    if (current.id === "primary" && old) {
      await db.salonSettings.update({ where: { id: "primary" }, data: { [column.path]: null, [column.width]: null, [column.height]: null } });
      forgetSalonSettings();
      await deletePhotos([old]);
    }
    return jsonResponse({ slot, url: null });
  });
}
