import { randomUUID } from "node:crypto";
import { z } from "zod";
import { AppError } from "./errors";

/**
 * Service photos live in a public Supabase Storage bucket. Uploads go through
 * the server with SUPABASE_SECRET_KEY (never sent to browsers); clients load
 * the public URLs directly.
 */
const BUCKET = process.env.SUPABASE_PHOTO_BUCKET?.trim() || "service-photos";
const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
export const MAX_PHOTOS_PER_SERVICE = 6;
export const MAX_GALLERY_PHOTOS = 60;
const TYPES = { "image/jpeg": "jpg", "image/webp": "webp", "image/png": "png" } as const;
export type PhotoType = keyof typeof TYPES;

function storageUrl() {
  return process.env.SUPABASE_URL?.trim().replace(/\/+$/, "") || null;
}

function secretKey() {
  return process.env.SUPABASE_SECRET_KEY?.trim() || null;
}

export function photoStorageReady() {
  return Boolean(storageUrl() && secretKey());
}

export function photoUrl(path: string) {
  return `${storageUrl() ?? ""}/storage/v1/object/public/${BUCKET}/${path.split("/").map(encodeURIComponent).join("/")}`;
}

/** Only real JPEG, WebP or PNG files, whatever the browser claims. */
function detectPhotoType(bytes: Uint8Array): PhotoType | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
  const text = (from: number, to: number) => String.fromCharCode(...bytes.slice(from, to));
  if (text(0, 4) === "RIFF" && text(8, 12) === "WEBP") return "image/webp";
  return null;
}

function headers(contentType?: string) {
  const key = secretKey()!;
  return { apikey: key, Authorization: `Bearer ${key}`, ...(contentType ? { "Content-Type": contentType } : {}) };
}

function assertReady() {
  if (!photoStorageReady()) {
    throw new AppError(
      "Las fotos aún no están conectadas: falta SUPABASE_SECRET_KEY en Railway.",
      503,
      "PHOTO_STORAGE_NOT_CONFIGURED",
    );
  }
}

const dimension = z.coerce.number().int().min(1).max(10_000);
const tooLarge = () => new AppError("La foto es demasiado pesada.", 413, "PHOTO_TOO_LARGE");

/** Reads one photo (already resized on the phone, see components/admin/photo-resize.ts) from a multipart request. */
export async function readPhotoUpload(request: Request) {
  if (Number(request.headers.get("content-length") || 0) > MAX_PHOTO_BYTES + 64 * 1024) throw tooLarge();
  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  const width = dimension.safeParse(form?.get("width"));
  const height = dimension.safeParse(form?.get("height"));
  if (!form || !(file instanceof File) || !width.success || !height.success) throw new AppError("Elige una foto.", 400, "INVALID_PHOTO_INPUT");
  if (file.size > MAX_PHOTO_BYTES) throw tooLarge();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const type = detectPhotoType(bytes);
  if (!type) throw new AppError("Usa una foto JPG, PNG o WebP.", 415, "UNSUPPORTED_PHOTO_TYPE");
  return { form, bytes, type, width: width.data, height: height.data };
}

/** Stores a photo under `folder` ("services/<id>" or "gallery") and returns its path. */
export async function uploadPhoto(folder: string, bytes: Uint8Array, type: PhotoType) {
  assertReady();
  const path = `${folder}/${randomUUID()}.${TYPES[type]}`;
  const response = await fetch(`${storageUrl()}/storage/v1/object/${BUCKET}/${path}`, {
    method: "POST",
    headers: { ...headers(type), "cache-control": "31536000", "x-upsert": "false" },
    body: Buffer.from(bytes),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  if (!response.ok) {
    console.error("PHOTO_UPLOAD_FAILED", { status: response.status, body: (await response.text()).slice(0, 300) });
    throw new AppError("No se pudo guardar la foto. Intenta de nuevo.", 502, "PHOTO_UPLOAD_FAILED");
  }
  return path;
}

/** Best effort: a file left behind costs a little storage, never a broken page. */
export async function deletePhotos(paths: string[]) {
  if (!paths.length || !photoStorageReady()) return;
  await fetch(`${storageUrl()}/storage/v1/object/${BUCKET}`, {
    method: "DELETE",
    headers: headers("application/json"),
    body: JSON.stringify({ prefixes: paths }),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  }).catch((error) => console.error("PHOTO_DELETE_FAILED", { error }));
}

/**
 * 1.17: before/after photos of a client's visit. They are personal, so they live in a second,
 * private bucket (created on the first upload) and are shown to staff only through links
 * that expire after an hour.
 */
const CLIENT_BUCKET = process.env.SUPABASE_CLIENT_PHOTO_BUCKET?.trim() || "client-photos";
export const MAX_PHOTOS_PER_VISIT = 8;
const SIGNED_SECONDS = 3600;

async function createClientBucket() {
  const response = await fetch(`${storageUrl()}/storage/v1/bucket`, {
    method: "POST",
    headers: headers("application/json"),
    body: JSON.stringify({ id: CLIENT_BUCKET, name: CLIENT_BUCKET, public: false, file_size_limit: MAX_PHOTO_BYTES, allowed_mime_types: Object.keys(TYPES) }),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  // "already exists" (409, or 400 with that message) means another upload created it first.
  if (!response.ok && response.status !== 409) {
    const body = (await response.text()).slice(0, 300);
    if (!/already exists|duplicate/i.test(body)) console.error("CLIENT_BUCKET_CREATE_FAILED", { status: response.status, body });
  }
}

/** Stores a visit photo in the private bucket and returns its path. */
export async function uploadClientPhoto(folder: string, bytes: Uint8Array, type: PhotoType) {
  assertReady();
  const path = `${folder}/${randomUUID()}.${TYPES[type]}`;
  const send = () => fetch(`${storageUrl()}/storage/v1/object/${CLIENT_BUCKET}/${path}`, {
    method: "POST",
    headers: { ...headers(type), "cache-control": "3600", "x-upsert": "false" },
    body: Buffer.from(bytes),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  });
  let response = await send();
  if (!response.ok) {
    const body = (await response.text()).slice(0, 300);
    if (/bucket not found|not_found|404/i.test(body) || response.status === 404) {
      await createClientBucket();
      response = await send();
      if (!response.ok) console.error("CLIENT_PHOTO_UPLOAD_FAILED", { status: response.status, body: (await response.text()).slice(0, 300) });
    } else {
      console.error("CLIENT_PHOTO_UPLOAD_FAILED", { status: response.status, body });
    }
    if (!response.ok) throw new AppError("No se pudo guardar la foto. Intenta de nuevo.", 502, "PHOTO_UPLOAD_FAILED");
  }
  return path;
}

/** Links that open each private photo for an hour; a photo whose link fails gets null. */
export async function clientPhotoUrls(paths: string[]): Promise<Map<string, string | null>> {
  const urls = new Map<string, string | null>(paths.map((path) => [path, null]));
  if (!paths.length || !photoStorageReady()) return urls;
  try {
    const response = await fetch(`${storageUrl()}/storage/v1/object/sign/${CLIENT_BUCKET}`, {
      method: "POST",
      headers: headers("application/json"),
      body: JSON.stringify({ expiresIn: SIGNED_SECONDS, paths }),
      signal: AbortSignal.timeout(10_000),
      cache: "no-store",
    });
    if (!response.ok) {
      console.error("CLIENT_PHOTO_SIGN_FAILED", { status: response.status });
      return urls;
    }
    const signed = (await response.json()) as { path?: string | null; signedURL?: string | null; error?: string | null }[];
    for (const item of Array.isArray(signed) ? signed : []) {
      if (item.path && item.signedURL && urls.has(item.path)) urls.set(item.path, encodeURI(`${storageUrl()}/storage/v1${item.signedURL}`));
    }
  } catch (error) {
    console.error("CLIENT_PHOTO_SIGN_FAILED", { error });
  }
  return urls;
}

/** Best effort, as for the public photos. */
export async function deleteClientPhotos(paths: string[]) {
  if (!paths.length || !photoStorageReady()) return;
  await fetch(`${storageUrl()}/storage/v1/object/${CLIENT_BUCKET}`, {
    method: "DELETE",
    headers: headers("application/json"),
    body: JSON.stringify({ prefixes: paths }),
    signal: AbortSignal.timeout(20_000),
    cache: "no-store",
  }).catch((error) => console.error("CLIENT_PHOTO_DELETE_FAILED", { error }));
}
