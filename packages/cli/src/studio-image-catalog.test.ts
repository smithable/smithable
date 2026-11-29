import { expect, test } from "vitest";
import { publicCatalog } from "./studio-image-catalog.js";

const hash = "a".repeat(64);
const entry = {
  id: "cafe-garden",
  url: `https://docs.smithable.ai/images/files/${hash}.webp`,
  sha256: hash,
  alt: "A café garden",
  tags: ["coffee", "outdoor"],
  subject: "cafe",
  kind: "hero",
  style: "lifelike",
  width: 1000,
  height: 600,
};

test("the pinned catalog exposes browser fields and only same-origin thumbnail paths", () => {
  expect(
    publicCatalog({
      version: "v1",
      styles: [],
      entries: [
        entry,
        { ...entry, id: "different-origin", url: `https://elsewhere.invalid/${hash}.webp` },
        { ...entry, id: "different-file", url: entry.url.replace(hash, "b".repeat(64)) },
        { ...entry, id: "bad-hash", sha256: "../image" },
      ],
    }),
  ).toEqual({
    version: "v1",
    images: [
      {
        id: "cafe-garden",
        thumbnail: `/api/image-catalog/preview/${hash}.webp`,
        alt: "A café garden",
        tags: ["coffee", "outdoor"],
        subject: "cafe",
        role: "hero",
        style: "lifelike",
        width: 1000,
        height: 600,
      },
    ],
  });
});
