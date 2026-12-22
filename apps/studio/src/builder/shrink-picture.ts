// A photo too big to send is scaled down in the browser first, as the app's own picture field
// does (kit/PictureInput.tsx): at most 1600 px on the long side, as webp.
export const MAX_BYTES = 2 * 1024 * 1024;
const MAX_SIDE = 1600;
const SHRINKS = ["image/webp", "image/avif", "image/jpeg", "image/png"];

/** `file` as it is when it is small enough, of a type not shrunk, or cannot be read. */
export async function shrinkPicture(file: File): Promise<File> {
  if (file.size <= MAX_BYTES || !SHRINKS.includes(file.type)) return file;
  try {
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
