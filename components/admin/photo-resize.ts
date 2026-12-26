/**
 * Shrinks a phone photo before upload: longest side 1600 px, WebP (JPEG where the
 * browser cannot write WebP). A 4 MB camera photo becomes roughly 200–400 KB.
 */
export async function resizePhoto(file: File, maxSide = 1600): Promise<{ blob: Blob; width: number; height: number }> {
  const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" }).catch(() => null);
  const source = bitmap ?? (await loadImage(file));
  const scale = Math.min(1, maxSide / Math.max(source.width, source.height));
  const width = Math.round(source.width * scale);
  const height = Math.round(source.height * scale);
  const canvas = document.createElement("canvas");
  canvas.width = width;
  canvas.height = height;
  canvas.getContext("2d")!.drawImage(source, 0, 0, width, height);
  bitmap?.close();
  const encode = (type: string, quality: number) => new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
  const webp = await encode("image/webp", 0.82);
  const blob = webp?.type === "image/webp" ? webp : await encode("image/jpeg", 0.85);
  if (!blob) throw new Error("No pudimos preparar la foto. Prueba con otra.");
  return { blob, width, height };
}

function loadImage(file: File) {
  return new Promise<HTMLImageElement>((resolve, reject) => {
    const image = new Image();
    image.onload = () => { URL.revokeObjectURL(image.src); resolve(image); };
    image.onerror = () => reject(new Error("Ese archivo no es una foto que podamos abrir."));
    image.src = URL.createObjectURL(file);
  });
}
