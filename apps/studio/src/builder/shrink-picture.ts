// A photo too big to send is scaled down in the browser first, as the app's own picture field
// does (kit/PictureInput.tsx): at most 1600 px on the long side, as webp.
export const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SIDE = 1600;
const SHRINKS = ["image/webp", "image/avif", "image/jpeg", "image/png"];

/**
 * Whether the file says it moves, read from its own header: a webp's animation flag, an acTL
 * chunk before a png's picture data, the sequence brand anywhere in an avif's file type box.
 */
async function animated(file: File): Promise<boolean> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const view = new DataView(bytes.buffer);
  const text = (at: number, length = 4) => String.fromCharCode(...bytes.subarray(at, at + length));
  if (file.type === "image/webp") return text(12) === "VP8X" && ((bytes[20] ?? 0) & 2) !== 0;
  if (file.type === "image/png")
    for (let at = 8; at + 8 <= bytes.length; at += 12 + view.getUint32(at)) {
      if (text(at + 4) === "acTL") return true;
      if (text(at + 4) === "IDAT") return false;
    }
  if (file.type === "image/avif" && bytes.length >= 8)
    for (let at = 8; at + 4 <= Math.min(view.getUint32(0), bytes.length); at += 4)
      if (text(at) === "avis") return true;
  return false;
}

/** `file` as it is when it is small enough, animated, of a type not shrunk, or unreadable. */
export async function shrinkPicture(file: File): Promise<File> {
  if (file.size <= MAX_BYTES || !SHRINKS.includes(file.type)) return file;
  try {
    // Drawn on a canvas an animation would become its first frame, so it is left to be refused.
    if (await animated(file)) return file;
    const bitmap = await createImageBitmap(file);
    try {
      const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement("canvas");
      canvas.width = Math.round(bitmap.width * scale);
      canvas.height = Math.round(bitmap.height * scale);
      const context = canvas.getContext("2d");
      if (!context) return file;
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const blob = await new Promise<Blob | null>((done) =>
        canvas.toBlob(done, "image/webp", 0.82),
      );
      // A browser that cannot write webp gives another type, which the server would refuse.
      return blob?.type === "image/webp"
        ? new File([blob], file.name.replace(/\.\w+$/, ".webp"), { type: blob.type })
        : file;
    } finally {
      bitmap.close();
    }
  } catch {
    return file;
  }
}
