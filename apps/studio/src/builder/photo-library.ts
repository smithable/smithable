// The Media library's calls (docs/design/media-storage.md §6; T1458). Hosted, the
// owner's library is the service's, at Studio's own address (/_smithable/media: the owner's session
// and the same-origin rule cover it), and a chosen file goes in as an asset whose sizes the host
// reads from the record. Locally the panel lists the project's own pictures under public/images/.
// Every answer is checked here: a name or id that is not one is never shown or sent.
import { ASSET_ID, BATCH_STEPS } from "@smithable/core";
import type { LibraryFields } from "./library-filters";

export const LIBRARY_PATH = "/_smithable/media";

/** The most steps one change takes (core's BATCH_STEPS): the most places filled at once. */
export const MOST_AT_ONCE = BATCH_STEPS;

export type StoredFile = LibraryFields & {
  id: string;
  name: string;
  kind: "image" | "video";
  state: "processing" | "ready" | "failed";
  error?: string;
  /** Granted to this project already: only a granted file may be placed or published. */
  here: boolean;
};
export type Library =
  | { hosted: true; files: StoredFile[]; more: boolean; next?: string }
  | { hosted: false; files: string[] };

export type CatalogImage = LibraryFields & { id: string; thumbnail: string };
type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** What the button and the window call the place pictures are kept in. */
export const MEDIA_LIBRARY = "Media library";

const COULD_NOT = `The ${MEDIA_LIBRARY.toLowerCase()} could not be reached. Try again in a moment.`;
// The app's own, in up to two folders below images/ too, as /api/photos lists them (T1818).
const LOCAL_PICTURE = /^images\/(?:[\w-][\w.-]*\/){0,2}[\w-][\w.-]*\.(webp|avif|jpe?g|png)$/i;

async function json(response: Response): Promise<Record<string, unknown> | undefined> {
  if (!(response.headers.get("content-type") ?? "").includes("application/json")) return;
  const body: unknown = await response.json().catch(() => undefined);
  return body && typeof body === "object" && !Array.isArray(body)
    ? (body as Record<string, unknown>)
    : undefined;
}

function metadata(row: Record<string, unknown>): LibraryFields {
  const fields: LibraryFields = {};
  for (const key of ["alt", "subject", "role", "style"] as const) {
    const value = row[key];
    if (typeof value === "string" && value.trim()) fields[key] = value.trim();
  }
  for (const key of ["width", "height"] as const) {
    const value = row[key];
    if (typeof value === "number" && Number.isFinite(value) && value > 0) fields[key] = value;
  }
  if (Array.isArray(row.tags)) {
    fields.tags = row.tags.filter((tag): tag is string => typeof tag === "string");
  }
  return fields;
}

const CATALOG_PREVIEW = /^\/api\/image-catalog\/preview\/[a-f0-9]{64}\.webp$/;

export async function readCatalog(
  fetcher: Fetch = fetch,
): Promise<CatalogImage[] | { why: string }> {
  const unavailable = { why: "The public catalog could not be reached." };
  try {
    const response = await fetcher("/api/image-catalog", {
      headers: { accept: "application/json" },
    });
    if (!response.ok) return unavailable;
    const catalog = await json(response);
    if (!Array.isArray(catalog?.images)) return unavailable;
    return catalog.images.flatMap((value: unknown) => {
      if (!value || typeof value !== "object") return [];
      const row = value as Record<string, unknown>;
      if (
        typeof row.id !== "string" ||
        !row.id ||
        typeof row.thumbnail !== "string" ||
        !CATALOG_PREVIEW.test(row.thumbnail)
      )
        return [];
      return [{ id: row.id, thumbnail: row.thumbnail, ...metadata(row) }];
    });
  } catch {
    return unavailable;
  }
}

/** One stored file from the service's answer, or undefined when it is not one. */
export function storedFile(value: unknown): StoredFile | undefined {
  if (!value || typeof value !== "object") return;
  const o = value as Record<string, unknown>;
  if (typeof o.id !== "string" || !ASSET_ID.test(o.id)) return;
  if (o.kind !== "image" && o.kind !== "video") return;
  if (o.state !== "processing" && o.state !== "ready" && o.state !== "failed") return;
  const name = typeof o.name === "string" && o.name.trim() ? o.name.trim().slice(0, 120) : o.id;
  const error = typeof o.error === "string" && o.error ? o.error : undefined;
  return {
    id: o.id,
    name,
    kind: o.kind,
    state: o.state,
    ...(error ? { error } : {}),
    here: o.here === true,
    ...metadata(o),
  };
}

/**
 * The service's library when it answers here, else the project's own pictures (local Studio, where
 * /_smithable/media is no route of Studio's: its page or a 404, no JSON). Any other refusal (a
 * sign-in that ended, the service down) is said, never shown as the local list.
 */
export async function readLibrary(
  fetcher: Fetch = fetch,
  cursor?: string,
): Promise<Library | { why: string }> {
  try {
    const page = cursor ? `${LIBRARY_PATH}?cursor=${encodeURIComponent(cursor)}` : LIBRARY_PATH;
    const response = await fetcher(page, { headers: { accept: "application/json" } });
    const hosted = await json(response);
    if (!response.ok && response.status !== 404) return { why: COULD_NOT };
    if (response.ok && hosted && Array.isArray(hosted.assets))
      return {
        hosted: true,
        files: hosted.assets.map(storedFile).filter((f): f is StoredFile => !!f),
        more: hosted.more === true || (typeof hosted.next === "string" && !!hosted.next),
        // The next page's cursor (T1890); older services say only `more`.
        ...(typeof hosted.next === "string" && hosted.next ? { next: hosted.next } : {}),
      };
    const local = await json(await fetcher("/api/photos"));
    if (!local || !Array.isArray(local.photos)) return { why: COULD_NOT };
    return {
      hosted: false,
      files: local.photos.filter(
        (p): p is string => typeof p === "string" && LOCAL_PICTURE.test(p),
      ),
    };
  } catch {
    return { why: COULD_NOT };
  }
}

/**
 * Sends the owner's file to the library: its id while it is made ready, or the service's reason.
 * With `importId` (one per file, kept across its retries, T1890) the service answers a file it
 * already has with the same id (200) instead of storing it twice.
 */
export async function uploadFile(
  file: { name: string; type: string; size: number },
  body: BodyInit,
  fetcher: Fetch = fetch,
  importId?: string,
): Promise<{ id: string } | { why: string }> {
  try {
    const response = await fetcher(LIBRARY_PATH, {
      method: "POST",
      headers: {
        accept: "application/json",
        "content-type": file.type || "application/octet-stream",
        "x-file-name": encodeURIComponent(file.name),
        ...(importId ? { "x-import-id": importId } : {}),
      },
      body,
    });
    const answer = await json(response);
    if (
      (response.status === 202 || response.status === 200) &&
      typeof answer?.id === "string" &&
      ASSET_ID.test(answer.id)
    )
      return { id: answer.id };
    if (response.status === 409 && answer?.error === "import-id-reused") return { why: REUSED };
    return { why: typeof answer?.error === "string" && answer.error ? answer.error : COULD_NOT };
  } catch {
    return { why: COULD_NOT };
  }
}

// The service names why a file failed with a short code (never its tools' output); Studio says it.
const FAILED: Record<string, string> = {
  "too-large": "This file is too large.",
  aborted: "The upload was cut off. Try again.",
  heic: "HEIC photos cannot be used yet. Save it as JPEG and upload it again.",
  "not-a-picture": "This file is not a picture.",
  cancelled: "The upload was cancelled.",
  lost: "The file was lost while it was made ready. Upload it again.",
  unreadable: "This picture could not be read. Try another.",
  "too-many-pixels": "This picture has too many pixels. Try a smaller one.",
  stuck: "This file took too long to make ready. Upload it again.",
  "too-heavy": "This file is too much to make ready. Try a shorter or smaller one.",
};
/** The sentence for a failed file's code; any other code is the general one. */
export const failedBecause = (code: string | undefined) =>
  (code && Object.hasOwn(FAILED, code) ? FAILED[code] : undefined) ??
  "This file could not be used. Try another.";

/**
 * One stored file's state now; undefined when the service does not answer for it just now, null
 * when it says no for good (not there, not the owner's, signed out).
 */
export async function readFile(id: string, fetcher: Fetch = fetch) {
  if (!ASSET_ID.test(id)) return null;
  try {
    const response = await fetcher(`${LIBRARY_PATH}/${id}`, {
      headers: { accept: "application/json" },
    });
    if ([401, 403, 404].includes(response.status)) return null;
    return storedFile(await json(response));
  } catch {
    return;
  }
}

const REUSED = "This upload was mixed up with another file. Remove it and add the file again.";

/**
 * Several stored files' states at once (T1890), up to 50: a reopened panel finds its uploads
 * again. A file the service leaves out is not this project's to see any more: gone, not an error.
 * Undefined when the service does not answer just now.
 */
export async function readStates(
  ids: string[],
  fetcher: Fetch = fetch,
): Promise<Map<string, StoredFile> | undefined> {
  const asked = ids.filter((id) => ASSET_ID.test(id)).slice(0, 50);
  if (!asked.length) return new Map();
  try {
    const response = await fetcher(`${LIBRARY_PATH}/status?ids=${asked.join(",")}`, {
      headers: { accept: "application/json" },
    });
    const answer = await json(response);
    if (!response.ok || !answer || !Array.isArray(answer.files)) return;
    const files = new Map<string, StoredFile>();
    for (const value of answer.files) {
      const file = storedFile(value);
      if (file && asked.includes(file.id)) files.set(file.id, file);
    }
    return files;
  } catch {
    return;
  }
}

/**
 * Asks until the file is ready or failed, every `every` ms for at most `within` ms: the ready
 * file, or why not.
 */
export async function untilReady(
  id: string,
  { every = 2000, within = 120_000, fetcher = fetch as Fetch, wait = sleep } = {},
): Promise<StoredFile | { why: string }> {
  for (let waited = 0; waited <= within; waited += every) {
    const file = await readFile(id, fetcher);
    if (file?.state === "ready") return file;
    if (file === null) return { why: GONE };
    if (file?.state === "failed") return { why: failedBecause(file.error) };
    await wait(every);
  }
  return {
    why: `The file is still being made ready. It will be in the ${MEDIA_LIBRARY} when it is.`,
  };
}
const GONE = "The library no longer answers for this file. Reload Studio and try again.";
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/**
 * Grants one of the owner's files to this project, so that it may be placed here (the service's
 * /use; 204). False when it is not the owner's, not there, or not ready: the service says no more.
 */
export async function grantFile(id: string, fetcher: Fetch = fetch): Promise<boolean> {
  if (!ASSET_ID.test(id)) return false;
  try {
    return (await fetcher(`${LIBRARY_PATH}/${id}/use`, { method: "POST" })).status === 204;
  } catch {
    return false;
  }
}

/** Deletes a stored file from the library (no undo in phase A); true when it is gone. */
export async function deleteFile(id: string, fetcher: Fetch = fetch): Promise<boolean> {
  if (!ASSET_ID.test(id)) return false;
  try {
    return (await fetcher(`${LIBRARY_PATH}/${id}`, { method: "DELETE" })).status === 204;
  } catch {
    return false;
  }
}

/**
 * The small picture of a stored file, from the service (a video's poster, §7); of a project
 * picture, from Studio.
 */
export const thumbnail = (file: StoredFile | string) =>
  typeof file === "string"
    ? `/api/${file}`
    : `${LIBRARY_PATH}/${file.id}/${file.kind === "video" ? "poster.webp" : "w480.webp"}`;
