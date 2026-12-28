// The image library's own words in a website's app (T3692): which texts about a picture are the
// library's, proven by what this build selected and fetched, never by a file it wrote.

import { lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  creditLine,
  type PictureRecord,
  type PictureRecords,
  recordsText,
  type VersionEntry,
} from "./picture-style.js";
import type { PlacedPicture } from "./pictures.js";
import type { WebsiteContext } from "./website-context.js";
import { digest } from "./website-input.js";

interface Proven {
  /** Of the file as this build made it: the library's own, or a smaller copy. */
  sha256: string;
  alt: string;
  record: PictureRecord;
}
export interface LibraryProof {
  /** By the file under public/images/. */
  pictures: ReadonlyMap<string, Proven>;
  /** Where the build put a picture's words: a landing section's image, by its path in the content. */
  places: ReadonlyMap<string, string>;
}

// In memory only: a draft saved and built later has none, and is checked as any other text.
const proofs = new WeakMap<WebsiteContext, LibraryProof>();
export const libraryProof = (context: WebsiteContext) => proofs.get(context);

/** For a check with no build behind it: nothing is the library's. */
export const NO_LIBRARY: LibraryProof = { pictures: new Map(), places: new Map() };

const placeOf = (path: (string | number)[]) => JSON.stringify(path.map(String));

/** What each library entry says of its picture. */
type Words = ReadonlyMap<VersionEntry, Omit<Proven, "sha256">>;

/**
 * The entries whose own bytes and words these pictures are. Asked before the build makes its smaller
 * copies: their bytes are no longer the entry's, and each copy keeps the entry it was made of.
 */
export function libraryWords(pictures: PlacedPicture[]): Words {
  return new Map(
    pictures.flatMap(({ entry, record, alt, why, bytes }) => {
      if (!entry || !record?.version || digest(bytes) !== entry.sha256) return [];
      if (alt !== entry.alt || why?.some((tag) => !entry.tags.includes(tag))) return [];
      const said = {
        generated: entry.generated ?? true,
        version: record.version,
        entry: entry.id,
        style: entry.style,
        sha256: entry.sha256,
        role: "hero",
        why,
        alt,
        credit: entry.credit,
      };
      // As the file will hold it: no undefined fields.
      return [[entry, { alt, record: JSON.parse(JSON.stringify(said)) }] as const];
    }),
  );
}

/** Kept for this context: the files as this build made them, and the content paths that show them. */
export function proveLibrary(
  context: WebsiteContext,
  words: Words,
  pictures: PlacedPicture[],
  places: { path: (string | number)[]; file: string }[],
): void {
  const found = new Map(
    pictures.flatMap(({ entry, file, bytes }) => {
      const said = entry && words.get(entry);
      return said ? [[file, { ...said, sha256: digest(bytes) }] as const] : [];
    }),
  );
  proofs.set(context, {
    pictures: found,
    places: new Map(
      places.filter(({ file }) => found.has(file)).map(({ path, file }) => [placeOf(path), file]),
    ),
  });
}

/** The proof for the files as they now lie in `dir`: a picture whose bytes changed proves nothing. */
export function proofOnDisk(dir: string, context: WebsiteContext): LibraryProof | undefined {
  const proof = libraryProof(context);
  if (!proof) return undefined;
  const pictures = new Map(
    [...proof.pictures].filter(([file, { sha256 }]) => {
      try {
        const path = join(dir, "public", "images", file);
        return lstatSync(path).isFile() && digest(readFileSync(path)) === sha256;
      } catch {
        return false;
      }
    }),
  );
  return { pictures, places: new Map([...proof.places].filter(([, file]) => pictures.has(file))) };
}

/** Whether `image`, at this path of the content file, shows a library picture in its own words. */
export function saysLibraryWords(
  proof: LibraryProof | undefined,
  path: (string | number)[],
  image: unknown,
): boolean {
  const file = proof?.places.get(placeOf(path));
  const { src, alt } = (image ?? {}) as { src?: unknown; alt?: unknown };
  return file !== undefined && src === `images/${file}` && alt === proof?.pictures.get(file)?.alt;
}

/** The content with `neutral` for the library's words, where they are proven. */
export function withoutLibraryWords<T>(
  content: T,
  proof: LibraryProof | undefined,
  neutral: string,
): T {
  const walk = (value: unknown, path: (string | number)[]): unknown => {
    if (Array.isArray(value)) return value.map((child, i) => walk(child, [...path, i]));
    if (!value || typeof value !== "object") return value;
    // pages.<page>.sections.<section> here is pages.<page>.<section> in the file.
    const written = path[0] === "pages" && path[2] === "sections" ? path.toSpliced(2, 1) : path;
    if (saysLibraryWords(proof, written, value)) return { ...value, alt: neutral };
    return Object.fromEntries(
      Object.entries(value).map(([key, child]) => [key, walk(child, [...path, key])]),
    );
  };
  return proof?.places.size ? (walk(content, []) as T) : content;
}

/** What is left to check of the picture record or the credits, without what the library proves. */
export function besideLibraryRecords(
  name: string,
  source: string,
  proof: LibraryProof | undefined,
): string {
  if (!proof?.pictures.size) return source;
  if (name === "public/images/CREDITS.md") {
    const lines = new Set(
      [...proof.pictures].flatMap(([file, { record }]) =>
        record.credit ? [creditLine(file, record.credit)] : [],
      ),
    );
    return source
      .split("\n")
      .filter((line) => !lines.has(line))
      .join("\n");
  }
  if (name !== "public/images/pictures.json") return source;
  let records: PictureRecords;
  try {
    records = JSON.parse(source);
    // Only as the engine writes it: a key given twice would hide one of its values here.
    if (recordsText(records) !== source) return source;
  } catch {
    return source;
  }
  return recordsText(
    Object.fromEntries(
      Object.entries(records).filter(
        ([file, record]) => !isDeepStrictEqual(record, proof.pictures.get(file)?.record),
      ),
    ),
  );
}
