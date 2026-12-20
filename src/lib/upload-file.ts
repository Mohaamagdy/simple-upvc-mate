/**
 * Make a file small before it goes to cloud storage (the free plan has 1 GB).
 *
 * Photos are redrawn at most 1600 px on their long side as JPEG: a phone photo
 * of an invoice or an InstaPay screenshot comes out around 100–250 KB and stays
 * easy to read. Other files go as they are, within a size cap.
 */

export const PHOTO_MAX_SIDE = 1600;
export const PHOTO_QUALITY = 0.72;
/** Bill and payment files that aren't photos (PDF, Excel). */
export const DOC_MAX_BYTES = 2 * 1024 * 1024;
/** Job files (materials, cutting) keep their old limit. */
export const JOB_FILE_MAX_BYTES = 10 * 1024 * 1024;

const PHOTO_EXT = /\.(jpe?g|png|webp)$/i;

export function isPhoto(file: { name: string; type?: string }): boolean {
  return /^image\/(jpeg|png|webp)$/i.test(file.type ?? "") || PHOTO_EXT.test(file.name);
}

/** The size a photo is redrawn at: never larger than it was. */
export function shrunkSize(width: number, height: number, maxSide = PHOTO_MAX_SIDE) {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)), scale };
}

/** "إيصال.PNG" → "إيصال.jpg" */
export function asJpgName(name: string): string {
  const base = name.replace(/\.[^./\\]+$/, "");
  return `${base || "photo"}.jpg`;
}

/** Shrink a photo; anything else (or a photo the browser can't read) comes back as it was. */
export async function shrinkPhoto(file: File): Promise<File> {
  if (!isPhoto(file) || typeof document === "undefined" || typeof createImageBitmap !== "function") return file;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch {
    return file;
  }
  try {
    const { width, height, scale } = shrunkSize(bmp.width, bmp.height);
    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    // A screenshot's transparent corners turn white, not black, in JPEG.
    ctx.fillStyle = "#fff";
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bmp, 0, 0, width, height);
    const blob = await new Promise<Blob | null>((res) => canvas.toBlob(res, "image/jpeg", PHOTO_QUALITY));
    if (!blob) return file;
    // A small photo that wasn't resized may already be smaller as it was.
    if (scale === 1 && blob.size >= file.size) return file;
    return new File([blob], asJpgName(file.name), { type: "image/jpeg", lastModified: Date.now() });
  } finally {
    bmp.close();
  }
}

/** Why a file can't be attached here, or null when it can. */
export function uploadProblem(
  file: { name: string; size: number; type?: string },
  limit: "doc" | "job",
): "tooBig" | null {
  if (isPhoto(file)) return null; // shrunk before upload
  const max = limit === "doc" ? DOC_MAX_BYTES : JOB_FILE_MAX_BYTES;
  return file.size > max ? "tooBig" : null;
}

export function safeStorageName(name: string): string {
  return name.replace(/[^\w.\-\u0600-\u06FF ]+/g, "_");
}

export function isPdf(file: { name: string; type?: string }): boolean {
  return /pdf/i.test(file.type ?? "") || /\.pdf$/i.test(file.name);
}
