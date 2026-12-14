/** Matches the API's limits, so a prepared file is always accepted. */
const maxEdge = 2400;
const maxBytes = 1_536 * 1024;

export const acceptedImageTypes = "image/jpeg,image/png,image/webp";

function encode(canvas: HTMLCanvasElement, type: string, quality: number) {
  return new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, quality));
}

/**
 * Resizes a chosen photo to at most 2400 px on its long edge and re-encodes it as WebP, or JPEG
 * where the browser can't write WebP. Re-encoding drops EXIF and other metadata. Returns null
 * when the browser can't read the file as an image.
 */
export async function prepareEventImage(file: File): Promise<File | null> {
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return null;
  }
  try {
    for (const edge of [maxEdge, 1800, 1200]) {
      const scale = Math.min(1, edge / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      for (const quality of [0.85, 0.72]) {
        let blob = await encode(canvas, "image/webp", quality);
        if (blob?.type !== "image/webp") blob = await encode(canvas, "image/jpeg", quality);
        if (blob && blob.size <= maxBytes) {
          const extension = blob.type === "image/webp" ? "webp" : "jpg";
          return new File([blob], `event-image.${extension}`, { type: blob.type });
        }
      }
    }
    return null;
  } finally {
    bitmap.close();
  }
}
