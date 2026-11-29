import type { LibraryVersion } from "./picture-style.js";

const HASH = /^[a-f0-9]{64}$/;

export const catalogPictureUrl = (hash: string) =>
  `https://docs.smithable.ai/images/files/${hash}.webp`;

/** Project-free metadata for browsing the pinned public catalog in Studio. */
export function publicCatalog(version: LibraryVersion) {
  const images = version.entries.flatMap((entry) => {
    if (
      typeof entry?.id !== "string" ||
      !entry.id ||
      typeof entry.sha256 !== "string" ||
      !HASH.test(entry.sha256) ||
      entry.url !== catalogPictureUrl(entry.sha256)
    )
      return [];
    return [
      {
        id: entry.id,
        thumbnail: `/api/image-catalog/preview/${entry.sha256}.webp`,
        alt: typeof entry.alt === "string" ? entry.alt : undefined,
        subject: typeof entry.subject === "string" ? entry.subject : undefined,
        tags: Array.isArray(entry.tags) ? entry.tags.filter((tag) => typeof tag === "string") : [],
        role: typeof entry.kind === "string" ? entry.kind : undefined,
        style: typeof entry.style === "string" ? entry.style : undefined,
        width: Number.isFinite(entry.width) ? entry.width : undefined,
        height: Number.isFinite(entry.height) ? entry.height : undefined,
      },
    ];
  });
  return { version: version.version, images };
}
