// An app's library pictures in an image style (docs/design/first-look.md §4.2–4.3): the host's
// side of setPictureStyle's place-pictures effect. One library version is resolved into the
// files to write, each fetched and checked against its hash, and only when every one is there
// are they written, with public/images/pictures.json (the record of what was placed), the
// credits and the hero's words. Files the owner changed, and files with no record, are theirs and
// stay. Core fetches nothing; generation never fetches.
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type PictureCredit, type PictureEntry, pickPictures } from "@smithable/ai";
import {
  badgedByDefault,
  imageAt,
  mediaPlaces,
  type PictureKind,
  YamlEditor,
} from "@smithable/core";
import { asProject, stopIfAlone } from "./as-project.js";
import { databasePath } from "./database.js";
import type { InkWashColours } from "./ink-wash-raster.js";
import { inkWashTreatment } from "./picture-recolour.js";
import { atLibrary, type Fetch, libraryBase } from "./pictures.js";
import { readTreeOrNone, treeBytes, treeText } from "./secrets.js";

const TIMEOUT = 20_000;
// The index is small: on a network that answers nothing, `smithable new` goes on without
// pictures after this long rather than the pictures' own wait (T947).
const INDEX_TIMEOUT = 8_000;
const MAX_PICTURE = 2_000_000;
/** A project's own picture is read up to what Studio serves and the ink-wash worker takes (T1123). */
export const OWN_PICTURE = 32 * 1024 * 1024;

/** A style in the library's index: its id, whether an image model makes it, its words. */
export interface LibraryStyle {
  kind?: PictureKind;
  id: string;
  generated: boolean;
  words: Record<string, { name: string; line: string }>;
  washHue?: number;
}

/** An entry of a library version: today's fields, its style and subject, and its file's hash. */
export interface VersionEntry extends PictureEntry {
  style?: string;
  subject?: string;
  photo?: boolean;
  sha256: string;
}

/** One published version of the library's index; it never changes once published. */
export interface LibraryVersion {
  version: string;
  styles: LibraryStyle[];
  entries: VersionEntry[];
}

export type PictureRole = "hero" | "sample" | "logo";

/** What public/images/pictures.json says of a placed file (keyed by its path under images/). */
export interface PictureRecord {
  /** Made by an image model; the kit's badge reads it. */
  generated: boolean;
  version?: string;
  entry?: string;
  style?: string;
  sha256?: string;
  role?: PictureRole;
  /** What the picture is (docs/design/picture-kinds.md §2); a generated one without it looks real. */
  kind?: PictureKind;
  credit?: PictureCredit;
  /** The library file's hash when the bytes placed may have been recoloured. */
  source?: string;
  colours?: InkWashColours;
  rule?: "ink-wash-b90" | "none";
  /** How many times Studio's content view reloaded this slot (T2344); none when it never did. */
  seed?: number;
  /** A reloaded picture's words and the tags it was picked for, for the content view. */
  alt?: string;
  why?: string[];
  fallback?: "theme" | "picture" | "codec";
}

export type PictureRecords = Record<string, PictureRecord>;

export const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

const imagesDir = (dir: string) => join(dir, "public", "images");

/** A placed file's role, from where it lies: the hero, the mark, or a sample picture. */
export const roleOf = (file: string): PictureRole | undefined =>
  file === "hero.webp"
    ? "hero"
    : file === "logo.webp"
      ? "logo"
      : /^samples\/[^/]+\.webp$/.test(file)
        ? "sample"
        : undefined;

export function readRecords(dir: string): PictureRecords {
  // Never through a link: the record is read only from a plain file in plain folders.
  if (linkedRecordPath(dir)) return {};
  try {
    const said = JSON.parse(treeText(join(imagesDir(dir), "pictures.json")));
    return said && typeof said === "object" && !Array.isArray(said) ? said : {};
  } catch {
    return {};
  }
}

export const recordsText = (records: PictureRecords) =>
  `${JSON.stringify(
    Object.fromEntries(Object.entries(records).sort(([a], [b]) => a.localeCompare(b))),
    null,
    2,
  )}\n`;

/** A plain file or folder, not a link: a link may lead out of the project, so it is never followed. */
const plain = (path: string, kind: "file" | "dir") => {
  try {
    const s = lstatSync(path);
    return kind === "file" ? s.isFile() : s.isDirectory();
  } catch {
    return false;
  }
};

/**
 * The first of public/, public/images/, pictures.json and CREDITS.md that is there but not a plain
 * folder or file (a link, above all); undefined when each is plain or absent. Placing refuses then:
 * writing the record would go through the link, outside the project.
 */
export function linkedRecordPath(dir: string): string | undefined {
  const there = (path: string) => lstatSync(path, { throwIfNoEntry: false });
  for (const [path, kind] of [
    ["public", "dir"],
    ["public/images", "dir"],
    ["public/images/pictures.json", "file"],
    ["public/images/CREDITS.md", "file"],
  ] as const) {
    const s = there(join(dir, path));
    if (s && !(kind === "dir" ? s.isDirectory() : s.isFile())) return path;
  }
  return undefined;
}

/**
 * The files under public/images/ a library picture may lie at: the hero, the mark, samples.
 * Only plain files in plain folders: a link is the owner's business and is never written through.
 */
function placedFiles(dir: string): string[] {
  const images = imagesDir(dir);
  if (!plain(join(dir, "public"), "dir") || !plain(images, "dir")) return [];
  const files = ["hero.webp", "logo.webp"].filter((f) => plain(join(images, f), "file"));
  const samples = join(images, "samples");
  if (plain(samples, "dir"))
    for (const name of readdirSync(samples).sort())
      if (/^[\w.-]+\.webp$/.test(name) && plain(join(samples, name), "file"))
        files.push(`samples/${name}`);
  return files;
}

/**
 * Whether public/images/pictures.json lists a placed picture an AI made that looks real, which
 * the badge marks by default (a logo is never badged; one recorded without its role is counted). A record from before photographs has no
 * `generated` and was the library's, so made by an AI.
 */
export function placedRealistic(dir: string): boolean {
  const records = readRecords(dir);
  return (
    Object.values(records).some(
      (r) => r.generated !== false && r.role !== "logo" && badgedByDefault(r.kind),
    ) ||
    // A starter's numbered sample picture without a record was the library's, so made by an AI.
    placedFiles(dir).some((f) => /^samples\/\d+\.webp$/.test(f) && !records[f]) ||
    samplesRealistic(dir)
  );
}

/** Whether a sample file (samples/<model>.yml) names a picture an AI made that looks real. */
function samplesRealistic(dir: string): boolean {
  const folder = join(dir, "samples");
  if (!plain(folder, "dir")) return false;
  const realistic = (node: unknown): boolean => {
    if (Array.isArray(node)) return node.some(realistic);
    if (!node || typeof node !== "object") return false;
    const o = node as { picture?: unknown; generated?: unknown; kind?: unknown };
    if (o.picture !== undefined && (o.generated === true || o.kind === "ai-realistic"))
      return badgedByDefault(o.kind as PictureKind | undefined);
    return Object.values(o).some(realistic);
  };
  return readdirSync(folder).some((name) => {
    if (!/\.ya?ml$/.test(name) || !plain(join(folder, name), "file")) return false;
    try {
      return realistic(new YamlEditor(treeText(join(folder, name))).get([]));
    } catch {
      return false;
    }
  });
}

/**
 * The AI badge in force, for `validate --explain` (picture-kinds.md §2): on, off, or by each
 * picture's kind, then with how many of the placed pictures an AI made it badges and leaves.
 */
export function badgeExplained(dir: string, aiBadge: boolean | undefined): string {
  if (aiBadge === true) return "aiBadge: on (every picture an AI made carries the badge)";
  if (aiBadge === false) return "aiBadge: off (no picture carries the badge; set by the owner)";
  const made = Object.values(readRecords(dir)).filter(
    (r) => r.generated !== false && r.role !== "logo",
  );
  const badged = made.filter((r) => badgedByDefault(r.kind)).length;
  return `aiBadge: by each picture's kind (default): ${badged} placed picture(s) badged, ${made.length - badged} drawn left unbadged`;
}

/** The hash of each placed file as it is now, to see that nothing changed before writing. */
export const currentHashes = (dir: string): Record<string, string> =>
  Object.fromEntries(
    placedFiles(dir).map((f) => [f, sha256(readFileSync(join(imagesDir(dir), f)))]),
  );

const recordOf = (
  version: LibraryVersion,
  entry: VersionEntry,
  role: PictureRole,
): PictureRecord => {
  const style = version.styles.find((s) => s.id === entry.style);
  // A photograph collection can include generated stand-ins.
  const kind =
    entry.generated === false
      ? "photograph"
      : style?.kind === "photograph"
        ? "ai-realistic"
        : style?.kind;
  return {
    ...(kind ? { kind } : {}),
    generated: entry.generated ?? true,
    version: version.version,
    entry: entry.id,
    ...(entry.style ? { style: entry.style } : {}),
    sha256: entry.sha256,
    role,
    ...(entry.credit ? { credit: entry.credit } : {}),
  };
};

/**
 * The record with every placed file the library knows, once, for apps made before it: a file
 * whose bytes match an entry's hash in this version gets that entry's record; a file that matches
 * none is the owner's and gets none. By hash only, never by name. An app whose record already
 * names hashes keeps it as it is, so a picture the owner adds later is never adopted.
 */
export function rebuildRecords(
  dir: string,
  version: LibraryVersion,
  /** At creation every file is Smithable's, so each the library knows is recorded. */
  creating = false,
): PictureRecords {
  const records = readRecords(dir);
  if (!creating && Object.values(records).some((r) => r?.sha256)) return records;
  // The first entry with a hash wins: the index lists what apps got first before later styles.
  const byHash = new Map<string, VersionEntry>();
  for (const e of version.entries) if (!byHash.has(e.sha256)) byHash.set(e.sha256, e);
  for (const file of placedFiles(dir)) {
    if (records[file]?.sha256) continue;
    const role = roleOf(file);
    const entry = byHash.get(sha256(readFileSync(join(imagesDir(dir), file))));
    if (role && entry && entry.kind === role) records[file] = recordOf(version, entry, role);
  }
  return records;
}

/** The pictures a style would write, and what stays. */
export interface StylePlan {
  /** Files to write, with their records; empty when the app already has the style. */
  writes: { file: string; entry: VersionEntry; record: PictureRecord }[];
  /** The owner's: changed since placed, or placed without the library. They stay. */
  kept: string[];
  /** Library pictures this style has no picture for, by file; a style with any is not offered. */
  missing: string[];
}

/**
 * Which file becomes which entry of the style: each placed library picture (hero, samples; never
 * the mark) whose bytes still match its record, by its entry's subject. A picture the owner
 * changed, and one with no record, stays.
 */
export function planStyle(
  dir: string,
  version: LibraryVersion,
  style: string,
  tint?: InkWashColours,
): StylePlan {
  const records = rebuildRecords(dir, version);
  const byId = new Map(version.entries.map((e) => [e.id, e]));
  const plan: StylePlan = { writes: [], kept: [], missing: [] };
  for (const file of placedFiles(dir)) {
    const role = roleOf(file);
    if (role === "logo") continue;
    const record = records[file];
    const bytes =
      record?.sha256 && record.entry
        ? readTreeOrNone(join(imagesDir(dir), file), OWN_PICTURE)
        : undefined;
    if (!bytes || !record?.entry || sha256(bytes) !== record.sha256) {
      plan.kept.push(file);
      continue;
    }
    const subject = byId.get(record.entry)?.subject;
    const entry =
      subject &&
      version.entries.find((e) => e.subject === subject && e.style === style && e.kind === role);
    if (!entry) {
      plan.missing.push(file);
      continue;
    }
    if (tint) {
      // The same theme or picture limitation is settled. A codec failure can be retried.
      if (
        record.version === version.version &&
        record.source === entry.sha256 &&
        record.colours?.primary === tint.primary &&
        record.colours.background === tint.background &&
        record.colours.foreground === tint.foreground &&
        (record.rule === "ink-wash-b90" ||
          record.fallback === "theme" ||
          record.fallback === "picture")
      )
        continue;
    } else if (entry.sha256 === record.sha256) continue;
    plan.writes.push({ file, entry, record: recordOf(version, entry, role ?? "sample") });
  }
  return plan;
}

/** A section picture the look wizard's licensed style would replace (picture-providers.md §5.1). */
export interface LibrarySlot {
  page: string;
  section: string;
  item?: number;
  /** The placed file the slot shows, or had before a licensed style: the way back puts it again. */
  file?: string;
  /** What that file shows, as the library says: the way back's alt. */
  alt?: string;
  subject: string;
  /** The licensed style the slot shows, when it shows one. */
  style?: string;
  /** What the slot shows now (its src or asset), for each step's `was`. */
  was: string;
}

/**
 * The section pictures a licensed style replaces: each showing a placed library file whose bytes
 * still match its record, and each stored photograph whose `library` names a subject. The sample
 * records' pictures are files of the repository and stay (§5.1); the mark is never one.
 */
export function librarySlots(dir: string, version: LibraryVersion, content: string): LibrarySlot[] {
  const records = rebuildRecords(dir, version);
  const byId = new Map(version.entries.map((e) => [e.id, e]));
  const subjects = new Map<string, string>();
  const alts = new Map<string, string>();
  for (const file of placedFiles(dir)) {
    const record = records[file];
    const subject = record?.entry ? byId.get(record.entry)?.subject : undefined;
    if (roleOf(file) === "logo" || !subject || !record?.sha256) continue;
    const bytes = readTreeOrNone(join(imagesDir(dir), file), OWN_PICTURE);
    if (bytes && sha256(bytes) === record.sha256) {
      subjects.set(file, subject);
      const alt = record.entry ? byId.get(record.entry)?.alt : undefined;
      if (alt) alts.set(file, alt);
    }
  }
  // The way back by subject, only when one file shows it: two would be a guess (T1877 review).
  const fileOfSubject = (subject: string) => {
    const found = [...subjects].filter(([, s]) => s.toLowerCase() === subject.toLowerCase());
    return found.length === 1 ? found[0]?.[0] : undefined;
  };
  const back = (file: string | undefined) =>
    file ? { file, ...(alts.has(file) ? { alt: alts.get(file) } : {}) } : {};
  const doc = new YamlEditor(content);
  const slots: LibrarySlot[] = [];
  for (const { at, file } of mediaPlaces({ content })) {
    // pages.<page>.<section>.image, or pages.<page>.<section>.items.<n>.image; never a film.
    const item = at.length === 6 && at[3] === "items" ? Number(at[4]) : undefined;
    const placed = at.length === 4 || (item !== undefined && Number.isInteger(item));
    if (at[0] !== "pages" || at[at.length - 1] !== "image" || !placed) continue;
    const where = {
      page: at[1] as string,
      section: at[2] as string,
      ...(item !== undefined ? { item } : {}),
    };
    const own = file.startsWith("images/") ? file.slice("images/".length) : undefined;
    const subject = own && subjects.get(own);
    if (subject) {
      slots.push({ ...where, ...back(own), subject, was: file });
      continue;
    }
    const from = doc.get([...at, "library", "subject"]);
    // A cut-out is a deliberate foreground, never a photo slot: a style leaves it as it is.
    if (doc.get([...at, "library", "cutout"]) === true) continue;
    if (typeof from === "string" && from.trim() && doc.get([...at, "asset"]) === file) {
      const before = fileOfSubject(from.trim());
      const style = doc.get([...at, "library", "style"]);
      slots.push({
        ...where,
        ...back(before),
        subject: from.trim(),
        ...(typeof style === "string" ? { style } : {}),
        was: file,
      });
    }
  }
  return slots;
}

/** The styles an app can have: those with a picture for every library picture it holds. */
export function offeredStyles(dir: string, version: LibraryVersion): LibraryStyle[] {
  return version.styles.filter((s) => planStyle(dir, version, s.id).missing.length === 0);
}

/** A body read up to the library's cap, and no further: undefined when it is larger (T947). */
async function capped(response: Response): Promise<Uint8Array | undefined> {
  if (Number(response.headers?.get("content-length")) > MAX_PICTURE) {
    await response.body?.cancel();
    return undefined;
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > MAX_PICTURE ? undefined : bytes;
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_PICTURE) {
      await reader.cancel();
      return undefined;
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}

async function fetchChecked(entry: VersionEntry, fetchFn: Fetch): Promise<Uint8Array | string> {
  try {
    const response = await fetchFn(atLibrary(entry.url), { signal: AbortSignal.timeout(TIMEOUT) });
    if (!response.ok) return `${entry.id} could not be fetched (${response.status})`;
    const bytes = await capped(response);
    if (!bytes) return `${entry.id} is larger than the library allows`;
    return sha256(bytes) === entry.sha256
      ? bytes
      : `${entry.id} does not match the library's hash for it`;
  } catch {
    return `${entry.id} could not be fetched`;
  }
}

/** A library version's name, as latest.json says it: no path, no "..". */
const VERSION_NAME = /^[\w-]+(\.[\w-]+)*$/;

/**
 * The library's current version: latest.json says it ({ version, index }), and
 * versions/<version>.json holds it. The index path is never followed as given, only checked.
 */
export async function libraryVersion(fetchFn: Fetch): Promise<LibraryVersion | string> {
  const get = async (path: string) => {
    const response = await fetchFn(`${libraryBase()}/${path}`, {
      signal: AbortSignal.timeout(INDEX_TIMEOUT),
    });
    if (!response.ok) throw new Error(String(response.status));
    return response.json();
  };
  try {
    const pointer = ((await get("latest.json")) ?? {}) as { version?: unknown; index?: unknown };
    const latest = pointer.version;
    if (typeof latest !== "string" || !VERSION_NAME.test(latest))
      return "the image library's index has no versions yet";
    if (pointer.index !== undefined && pointer.index !== `versions/${latest}.json`)
      return "the image library's latest.json names an index that is not its version's";
    const version = (await get(`versions/${latest}.json`)) as LibraryVersion;
    if (version?.version !== latest) return "the image library's index could not be read";
    if (!Array.isArray(version?.entries) || !Array.isArray(version.styles))
      return "the image library's index could not be read";
    return version;
  } catch {
    return "the image library could not be reached";
  }
}

/** Prepare one section picture and its records for the operation's own write and undo. */
export async function sectionLibraryPicture(dir: string, selector: string, fetchFn: Fetch) {
  const linked = linkedRecordPath(dir);
  if (linked) return `${linked} is a link or is not a plain file or folder.`;
  const version = await libraryVersion(fetchFn);
  if (typeof version === "string") return version;
  const concept = selector.trim().toLowerCase();
  const entries = version.entries.filter(
    (entry) => entry.kind === "hero" || entry.kind === "sample",
  );
  const named =
    entries.find((entry) => entry.id === selector) ??
    entries.find((entry) => entry.subject?.toLowerCase() === concept);
  const picked = named ? undefined : pickPictures(entries, { description: concept }).hero;
  const match = named ?? entries.find((entry) => entry.id === picked?.id);
  if (!match) return `The image library has no section picture for "${selector}".`;
  const url = atLibrary(match.url);
  const ext = /\.(webp|avif|jpe?g|png)$/i.exec(url)?.[1]?.toLowerCase();
  if (!ext || !url.startsWith(`${libraryBase()}/`))
    return `The library has no usable file for "${selector}".`;
  const bytes = await fetchChecked(match, fetchFn);
  if (typeof bytes === "string") return bytes;
  const hash = sha256(bytes);
  const file = `section-${hash}.${ext}`;
  const path = `public/images/${file}`;
  const local = join(dir, path);
  const there = lstatSync(local, { throwIfNoEntry: false });
  const old = there?.isFile() ? readTreeOrNone(local, MAX_PICTURE) : undefined;
  if (there && (!old || sha256(old) !== hash))
    return `The project already has a different file at ${path}.`;
  const generated = match.generated ?? true;
  const records = readRecords(dir);
  records[file] = {
    generated,
    entry: match.id,
    version: version.version,
    sha256: hash,
    ...(match.credit ? { credit: match.credit } : {}),
  };
  const files: { path: string; bytes: Uint8Array; fresh?: boolean }[] = [
    { path: "public/images/pictures.json", bytes: Buffer.from(recordsText(records)) },
  ];
  if (!there) files.push({ path, bytes, fresh: true });
  if (match.credit)
    files.push({ path: "public/images/CREDITS.md", bytes: Buffer.from(creditsText(records)) });
  // The same copies as a website's hero gets, so that a phone loads a small file (T3770).
  const size = webpSize(bytes);
  const widths: number[] = [];
  if (size) {
    const { narrowerCopies } = await import("./website-widths.js");
    for (const copy of await narrowerCopies(bytes, size.width)) {
      const path = `public/${imageAt(`images/${file}`, copy.width)}`;
      // One that is there is offered only as this very copy; any other file is left alone.
      if (!lstatSync(join(dir, path), { throwIfNoEntry: false }))
        files.push({ path, bytes: copy.bytes, fresh: true });
      else if (!readTreeOrNone(join(dir, path), MAX_PICTURE)?.equals(copy.bytes)) continue;
      widths.push(copy.width);
    }
  }
  return {
    src: `images/${file}`,
    alt: match.alt,
    generated,
    ...(size && widths.length ? { rendition: { width: size.width, widths } } : {}),
    files,
  };
}

/** What placing a style writes, every file fetched and checked; or why nothing is. */
export interface PlacedStyle {
  files: { path: string; bytes: Uint8Array }[];
  /** Each placed file's hash when it was planned; the host writes only if they are unchanged. */
  planned: Record<string, string>;
  /** public/images/pictures.json, CREDITS.md and smithable.content.yml, as text. */
  texts: { path: string; text: string }[];
  kept: string[];
  /** Each sample picture replaced: its old bytes and new, for the records seeded with it. */
  swaps: { from: Uint8Array; to: Uint8Array; generated: boolean }[];
  recolour?: { style: string; colours: InkWashColours };
  asDrawn?: string;
}

/**
 * The files for a style, each fetched and checked against its hash; a refusal (a message) when
 * the style is not in the library, misses a picture the app holds, or any file fails. Nothing is
 * written here: the operation writes them before its one commit.
 */
export async function placeStyle(
  dir: string,
  style: string,
  fetchFn: Fetch,
  given?: LibraryVersion,
  recolour?: InkWashColours,
): Promise<PlacedStyle | string> {
  const version = given ?? (await libraryVersion(fetchFn));
  if (typeof version === "string") return `No pictures were changed: ${version}.`;
  const libraryStyle = version.styles.find((s) => s.id === style);
  if (!libraryStyle)
    return `The image library has no style "${style}"; it has ${version.styles.map((s) => s.id).join(", ")}.`;
  const linked = linkedRecordPath(dir);
  if (linked)
    return `No pictures were changed: ${linked} is a link or not a plain ${/\.\w+$/.test(linked) ? "file" : "folder"}, so the record would be written outside the project.`;
  const washHue = libraryStyle.washHue;
  if (
    recolour &&
    (style !== "ink-wash" ||
      !libraryStyle.generated ||
      washHue === undefined ||
      !Number.isFinite(washHue) ||
      washHue < 0 ||
      washHue >= 360)
  )
    return `No pictures were changed: the ${style} style has no Ink wash tint rule in this library version.`;
  const tint =
    recolour && inkWashTreatment(recolour.primary).rule !== "none" ? recolour : undefined;
  const render = tint ? (await import("./ink-wash-webp.js")).renderInkWashWebp : undefined;
  const planned = currentHashes(dir);
  const plan = planStyle(dir, version, style, tint);
  if (plan.missing.length)
    return `The ${style} style has no picture for ${plan.missing.join(", ")}, so it is not offered for this app.`;
  if (tint && plan.writes.some(({ entry }) => entry.generated !== true || entry.photo === true))
    return "No pictures were changed: the tint requires model-made Ink wash drawings.";
  const files: PlacedStyle["files"] = [];
  const swaps: PlacedStyle["swaps"] = [];
  const failed: string[] = [];
  for (const write of plan.writes) {
    const old = join(dir, "public", "images", write.file);
    const original =
      tint && planned[write.file] === write.entry.sha256
        ? readTreeOrNone(old, OWN_PICTURE)
        : undefined;
    let bytes =
      original && sha256(original) === write.entry.sha256
        ? original
        : await fetchChecked(write.entry, fetchFn);
    if (typeof bytes === "string") failed.push(bytes);
    else {
      if (recolour) {
        write.record.source = write.entry.sha256;
        write.record.colours = recolour;
        write.record.rule = "none";
      }
      if (tint && render && washHue !== undefined) {
        const result = await render(Buffer.from(bytes), tint, washHue);
        if ("bytes" in result) {
          bytes = result.bytes;
          write.record.sha256 = sha256(bytes);
          write.record.rule = "ink-wash-b90";
        } else {
          write.record.fallback = result.reason;
        }
      }
      if (planned[write.file] !== write.record.sha256) {
        files.push({ path: `public/images/${write.file}`, bytes });
        if (roleOf(write.file) === "sample" && existsSync(old))
          swaps.push({
            from: treeBytes(old, OWN_PICTURE),
            to: bytes,
            generated: !!write.record.generated,
          });
      }
    }
  }
  if (failed.length) return `No pictures were changed: ${failed.join("; ")}.`;
  const records = rebuildRecords(dir, version);
  for (const write of plan.writes) records[write.file] = write.record;
  // A picture the owner changed or removed is no longer what its record says: the record goes,
  // so it gets no library credit or mark and is never taken for a library picture again.
  // A record from before hashes ({ generated } alone) stays as it is: the kit reads its mark.
  const present = new Set(placedFiles(dir));
  for (const [file, record] of Object.entries(records))
    if ((record?.sha256 && plan.kept.includes(file)) || (roleOf(file) && !present.has(file)))
      delete records[file];
  // An app with no library pictures and no record gets neither file, nor loses its own CREDITS.md.
  const texts: PlacedStyle["texts"] = [];
  if (plan.writes.length || Object.keys(readRecords(dir)).length) {
    texts.push({ path: "public/images/pictures.json", text: recordsText(records) });
    texts.push({ path: "public/images/CREDITS.md", text: creditsText(records) });
  }
  const hero = plan.writes.find((w) => w.file === "hero.webp");
  const content = hero && heroWords(dir, { alt: hero.entry.alt, ...hero.record });
  if (content) texts.push({ path: "smithable.content.yml", text: content });
  return {
    files,
    texts,
    kept: plan.kept,
    planned,
    swaps,
    ...(recolour ? { recolour: { style, colours: recolour } } : {}),
    ...(recolour && !tint
      ? { asDrawn: "The theme is greyscale, so it uses the original drawings." }
      : {}),
  };
}

/** The width and height of a WebP file, from its header (as the app kit's uploads.ts reads it). */
export function webpSize(bytes: Uint8Array): { width: number; height: number } | undefined {
  const text = (at: number, n: number) => String.fromCharCode(...bytes.subarray(at, at + n));
  if (bytes.length < 30 || text(0, 4) !== "RIFF" || text(8, 4) !== "WEBP") return undefined;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const chunk = text(12, 4);
  if (chunk === "VP8 ")
    return { width: view.getUint16(26, true) & 0x3fff, height: view.getUint16(28, true) & 0x3fff };
  if (chunk === "VP8L") {
    const bits = view.getUint32(21, true);
    return { width: (bits & 0x3fff) + 1, height: ((bits >>> 14) & 0x3fff) + 1 };
  }
  if (chunk === "VP8X")
    return {
      width: (view.getUint16(24, true) | ((bytes[26] as number) << 16)) + 1,
      height: (view.getUint16(27, true) | ((bytes[29] as number) << 16)) + 1,
    };
  return undefined;
}

const plainFile = (path: string) => {
  try {
    return lstatSync(path).isFile();
  } catch {
    return false;
  }
};

/**
 * The project's development data follows a style change (look-picker design §4.4): a record whose
 * stored picture is the seeded copy of a sample the change replaced (its name is the old sample's
 * hash and its bytes are the old sample's) gets the new sample, stored beside the old one so undo,
 * which restores the database, finds every file it names. Anything else stays: an uploaded
 * picture, one replaced by hand. Runs inside the operation's database snapshot; returns how many
 * records changed. A deployed app's data is never reached from here.
 */
function reseedPicturesHere(dir: string, swaps: PlacedStyle["swaps"]): number {
  const path = databasePath(dir);
  if (!swaps.length || !existsSync(path)) return 0;
  const short = (bytes: Uint8Array) => sha256(bytes).slice(0, 24);
  const byOld = new Map(swaps.map((s) => [short(s.from), s]));
  const uploads = join(dir, "data", "uploads");
  const q = (name: unknown) => `"${String(name).replaceAll('"', '""')}"`;
  /** One stored picture, swapped when it is a seeded copy; undefined when it stays. */
  const swapped = (picture: unknown): Record<string, unknown> | undefined => {
    if (!picture || typeof picture !== "object") return undefined;
    const p = picture as Record<string, unknown>;
    const m = typeof p.file === "string" && p.file.match(/^([a-z0-9-]+)\/([a-f0-9]{24})\.webp$/);
    const swap = m && byOld.get(m[2] as string);
    if (!m || !swap) return undefined;
    const folder = join(uploads, m[1] as string);
    const stored = join(folder, `${m[2]}.webp`);
    if (!lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() || !plainFile(stored))
      return undefined;
    if (!Buffer.from(swap.from).equals(readFileSync(stored))) return undefined;
    const file = `${m[1]}/${short(swap.to)}.webp`;
    if (!plainFile(join(uploads, file))) {
      stopIfAlone(dir);
      writeFileSync(join(uploads, file), swap.to);
    }
    const { generated: _, ...rest } = p;
    return { ...rest, file, ...webpSize(swap.to), ...(swap.generated ? { generated: true } : {}) };
  };
  stopIfAlone(dir);
  mkdirSync(uploads, { recursive: true });
  const db = new DatabaseSync(path, { timeout: 5000 });
  let changed = 0;
  try {
    db.exec("BEGIN IMMEDIATE");
    const tables = db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'")
      .all();
    for (const { name: table } of tables)
      for (const { name: column } of db.prepare(`PRAGMA table_info(${q(table)})`).all()) {
        const rows = db
          .prepare(
            `SELECT rowid AS id, ${q(column)} AS value FROM ${q(table)} WHERE typeof(${q(column)}) = 'text' AND ${q(column)} LIKE '%.webp%'`,
          )
          .all();
        for (const row of rows) {
          let value: unknown;
          try {
            value = JSON.parse(String(row.value));
          } catch {
            continue;
          }
          let next: unknown;
          if (Array.isArray(value)) {
            const items = value.map((v) => swapped(v) ?? v);
            if (items.some((v, i) => v !== value[i])) next = items;
          } else next = swapped(value);
          if (next === undefined) continue;
          db.prepare(`UPDATE ${q(table)} SET ${q(column)} = ? WHERE rowid = ?`).run(
            JSON.stringify(next),
            row.id as number,
          );
          changed++;
        }
      }
    stopIfAlone(dir);
    db.exec("COMMIT");
  } catch (error) {
    db.exec("ROLLBACK");
    throw error;
  } finally {
    db.close();
  }
  return changed;
}

/** A photograph's line in CREDITS.md. */
export function creditLine(file: string, credit: PictureCredit): string {
  const { author, licence, licenceUrl, page, fetched } = credit;
  return `- ${file}: ${author}, ${licenceUrl ? `[${licence}](${licenceUrl})` : licence}, from ${page} (fetched ${fetched})`;
}

/** CREDITS.md from the records: a line for each credited photograph; empty when none. */
export function creditsText(records: PictureRecords): string {
  const credited = Object.entries(records).filter(([, r]) => r.credit);
  if (!credited.length) return "";
  return [
    "# Photographs",
    "",
    "The photographs in this folder, from the Smithable image library. Written by Smithable from the library's index.",
    "",
    ...credited.map(([file, { credit }]) => creditLine(file, credit as PictureCredit)),
    "",
  ].join("\n");
}

/**
 * The content file with the new hero's words and `generated` (and no `width` or `widths`) wherever an image
 * names images/hero.webp; undefined when nothing names it. Other images are the owner's.
 */
export function heroWords(
  dir: string,
  entry: Pick<VersionEntry, "alt" | "generated"> & { kind?: PictureKind },
): string | undefined {
  return pictureWords(join(dir, "smithable.content.yml"), "src", "images/hero.webp", entry);
}

/**
 * A YAML file's words for a placed picture that is now another one: every object whose `key`
 * names it (the content's `src: images/logo.webp`, a sample record's `file: dish-1.webp`, in
 * any YAML form) takes the new one's alt and provenance, and loses the old one's width and copies
 * (picture-kinds.md §6: the release review asks again). None when nothing names it.
 */
export function pictureWords(
  path: string,
  key: "src" | "file",
  name: string,
  entry: Pick<VersionEntry, "alt" | "generated"> & { kind?: PictureKind },
  replacement?: string,
): string | undefined {
  if (!existsSync(path)) return undefined;
  const editor = new YamlEditor(treeText(path));
  // A list's item is named by its index as text, as the editor's paths are.
  const found: string[][] = [];
  const walk = (value: unknown, at: string[]) => {
    if (!value || typeof value !== "object") return;
    if (!Array.isArray(value) && (value as Record<string, unknown>)[key] === name) found.push(at);
    for (const [k, v] of Object.entries(value)) walk(v, [...at, k]);
  };
  walk(editor.get([]), []);
  if (!found.length) return undefined;
  for (const at of found) {
    const put = (k: string, v: string | boolean) =>
      editor.has([...at, k]) ? editor.set([...at, k], v) : editor.add(at, k, v);
    if (replacement) put(key, replacement);
    put("alt", entry.alt);
    put("generated", entry.generated ?? true);
    if (key === "src") {
      if (entry.kind) put("kind", entry.kind);
      else if (editor.has([...at, "kind"])) editor.remove([...at, "kind"]);
    }
    for (const k of ["width", "widths", "kept"])
      if (editor.has([...at, k])) editor.remove([...at, k]);
  }
  return editor.text;
}

/**
 * The content's pictures under public/images/ with their bytes' hash in their address
 * (images/hero.webp?v=…), so a new picture is a new address and the preview shows it without a
 * reload (first-look.md §4.3). By the file as it is, so it is the same on every machine.
 */
export function taggedContent<T>(dir: string, content: T): T {
  const tags = new Map<string, string>();
  const tag = (src: string) => {
    if (!tags.has(src)) {
      const file = join(dir, "public", src);
      tags.set(src, plain(file, "file") ? sha256(readFileSync(file)).slice(0, 16) : "");
    }
    return tags.get(src);
  };
  const walk = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(walk);
    if (!value || typeof value !== "object") return value;
    const out: Record<string, unknown> = {};
    for (const [key, v] of Object.entries(value)) out[key] = walk(v);
    const src = out.src;
    // Only a plain path under images/ (no "..", no link): generation reads nothing else.
    if (typeof src === "string" && /^images\/(?:[\w-]+\/)*[\w-]+\.[a-z0-9]+$/.test(src)) {
      const t = tag(src);
      if (t) out.src = `${src}?v=${t}`;
    }
    return out;
  };
  return walk(content) as T;
}

// Run as the project's user where one is configured (as-project.ts).
export const reseedPictures = asProject("reseedPictures", reseedPicturesHere);
