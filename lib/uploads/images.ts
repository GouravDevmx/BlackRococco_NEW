import { createHash } from "node:crypto";
import { AppError } from "../errors";

const MAX_BYTES = 8 * 1024 * 1024;
const ALLOWED = new Set(["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif"]);

function hasSupportedSignature(bytes: Uint8Array, mime: string) {
  if (mime === "image/jpeg") return bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  if (mime === "image/png") return bytes.slice(0, 8).every((value, index) => value === [0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a][index]);
  if (mime === "image/webp") return new TextDecoder().decode(bytes.slice(0, 4)) === "RIFF" && new TextDecoder().decode(bytes.slice(8, 12)) === "WEBP";
  if (mime === "image/heic" || mime === "image/heif") return new TextDecoder().decode(bytes.slice(4, 12)).includes("ftyp");
  return false;
}

export async function uploadImage(file: File, folder: "gallery" | "references" | "visits") {
  if (!ALLOWED.has(file.type)) {
    throw new AppError("Usa una imagen JPG, PNG, WebP o HEIC.", 400, "INVALID_IMAGE_TYPE");
  }
  if (file.size < 1 || file.size > MAX_BYTES) {
    throw new AppError("La imagen debe pesar menos de 8 MB.", 400, "IMAGE_TOO_LARGE");
  }
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (!hasSupportedSignature(bytes, file.type)) {
    throw new AppError("El archivo no contiene una imagen válida.", 400, "INVALID_IMAGE_CONTENT");
  }
  const cloudName = process.env.CLOUDINARY_CLOUD_NAME?.trim();
  const uploadPreset = process.env.CLOUDINARY_UPLOAD_PRESET?.trim();
  if (!cloudName || !uploadPreset) {
    throw new AppError(
      "Configura CLOUDINARY_CLOUD_NAME y CLOUDINARY_UPLOAD_PRESET para cargar imágenes.",
      503,
      "IMAGE_UPLOAD_NOT_CONFIGURED",
    );
  }
  const checksum = createHash("sha256").update(bytes).digest("hex").slice(0, 20);
  const form = new FormData();
  form.set("file", new Blob([bytes], { type: file.type }), file.name || `${checksum}.jpg`);
  form.set("upload_preset", uploadPreset);
  form.set("folder", `blackrococcov1/${folder}`);
  form.set("public_id", `${Date.now()}-${checksum}`);
  form.set("context", `source=${folder}`);
  const response = await fetch(`https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`, {
    method: "POST",
    body: form,
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  const result = (await response.json().catch(() => ({}))) as { secure_url?: string; public_id?: string; width?: number; height?: number; error?: { message?: string } };
  if (!response.ok || !result.secure_url) {
    throw new AppError("No se pudo cargar la imagen.", 502, "IMAGE_UPLOAD_FAILED", { providerMessage: result.error?.message?.slice(0, 300) });
  }
  return { url: result.secure_url, publicId: result.public_id || null, width: result.width || null, height: result.height || null };
}
