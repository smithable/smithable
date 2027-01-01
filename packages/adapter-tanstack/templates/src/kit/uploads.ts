// Smithable app kit: pictures on records are files under DATA_DIR/uploads (data, not code:
// backed up with the database). Saving, reading and deleting them lives here and nowhere
// else, so a shared file store later replaces this one module. Nothing from the browser is
// trusted: a picture is WebP by its header, its size is read from the file, and it is at most
// PICTURE_MAX_BYTES; the file name is made here from the content.
import { createHash, randomUUID } from "node:crypto";
import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  readSync,
  renameSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { Worker } from "node:worker_threads";
import { log } from "./log.server";
import { dataDir, ownDataDir } from "./visitor";
import { w } from "./words";

/** What a picture field stores: the file under uploads/, its description, and its size. */
export interface Picture {
  file: string;
  alt: string;
  width: number;
  height: number;
  /** Made by an AI: the image library's sample pictures; a person's own only when they say so. */
  generated?: true;
  /** What it is, as the image library said (picture-kinds.md §2): the AI badge's default follows it. */
  kind?: "ai-realistic" | "ai-drawn" | "photograph";
  /** The same picture at PICTURE_WIDTHS narrower than it, each a file named by its own content. */
  smaller?: SmallerPicture[];
}

/** A smaller copy of a stored picture, for small screens and cards (?w= on its address). */
export interface SmallerPicture {
  file: string;
  width: number;
  height: number;
}

/** The widths a wider picture is also kept at; the file routes serve no other. */
export const PICTURE_WIDTHS = [480, 960] as const;

export const PICTURE_MAX_BYTES = 1_000_000;
/** The longest side a browser scales a picture to before sending it. */
export const PICTURE_MAX_SIDE = 1600;

/** Where files are written: the app's uploads, or in a demo the visitor's own (src/kit/visitor.ts). */
export const uploadsDir = () => join(ownDataDir(), "uploads");
/** Where a stored file is: the visitor's own in a demo, else the app's (the seed's pictures). */
const storedPath = (file: string) => {
  const own = join(uploadsDir(), file);
  return existsSync(own) ? own : join(dataDir, "uploads", file);
};

/** A stored picture's and document's name under uploads/: nothing that leads out of it. */
const PICTURE_FILE = /^[a-z0-9-]+\/[a-f0-9]{24}\.webp$/;
const STORED_FILE = /^[a-z0-9-]+\/[a-f0-9]{24}\.[a-z0-9]{2,4}$/;

/** Whether bytes still exist before issuing an attachable receipt. */
export const hasUpload = (file: string): boolean =>
  STORED_FILE.test(file) && existsSync(join(uploadsDir(), file));

/** Refused pictures say why in words the form shows. */
export class BadPicture extends Error {}

/** The width and height of a WebP file, from its header; undefined when it is not one. */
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

/**
 * Stores a picture sent by a browser under `model/`, and returns what the record keeps of it. The
 * browser scales a picture to PICTURE_MAX_SIDE before sending; the server holds what is sent to the
 * same on either side (a small file can still decode to a huge image). The app's own
 * sample pictures (`ours`) are not sent by anyone.
 */
export function savePicture(
  model: string,
  bytes: Uint8Array,
  alt: string,
  ours = false,
  held?: UploadReservation,
): Picture {
  if (bytes.length > PICTURE_MAX_BYTES) throw new BadPicture(w.pictureTooLarge);
  const size = webpSize(bytes);
  if (!size || size.width < 1 || size.height < 1) throw new BadPicture(w.pictureKinds);
  if (!ours && (size.width > PICTURE_MAX_SIDE || size.height > PICTURE_MAX_SIDE))
    throw new BadPicture(w.pictureTooWide(PICTURE_MAX_SIDE));
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 24);
  const file = `${model}/${hash}.webp`;
  mkdirSync(join(uploadsDir(), model), { recursive: true });
  const path = join(uploadsDir(), file);
  store(path, bytes, held);
  return { file, alt, ...size };
}

/**
 * Stores a smaller copy of the picture `main` (the stored picture's width, height and size) and
 * returns it. Its header must say WebP, one of PICTURE_WIDTHS narrower than the picture, its height
 * the picture's shape to a pixel, and it no larger than the picture. That it shows the same
 * picture is not checked (the server decodes nothing): it is shown only where its uploader's
 * picture is.
 */
export function saveSmaller(
  model: string,
  bytes: Uint8Array,
  main: { width: number; height: number; bytes: number },
  held?: UploadReservation,
): SmallerPicture {
  const size = webpSize(bytes);
  if (
    !size ||
    !(PICTURE_WIDTHS as readonly number[]).includes(size.width) ||
    size.width >= main.width ||
    Math.abs(size.height - Math.round((main.height * size.width) / main.width)) > 1 ||
    bytes.length >= main.bytes
  )
    throw new BadPicture(w.pictureKinds);
  const { file, width, height } = savePicture(model, bytes, "", false, held);
  return { file, width, height };
}

/** The file of a stored picture, or undefined when it is gone. */
export function readPicture(picture: Picture): Buffer | undefined {
  if (!PICTURE_FILE.test(picture.file)) return undefined;
  const path = storedPath(picture.file);
  return existsSync(path) ? readFileSync(path) : undefined;
}

/**
 * Removes a picture's file, unless `stillUsed` says another record keeps it, and each of its
 * smaller copies that `used` says no record has (a copy is named by its own content, so the same
 * picture sent twice shares them).
 */
export function deletePicture(
  picture: Picture | null | undefined,
  stillUsed: boolean,
  used?: (file: string) => boolean,
): void {
  if (!picture) return;
  if (used)
    for (const copy of picture.smaller ?? [])
      if (PICTURE_FILE.test(copy.file) && !used(copy.file))
        removeStored(join(uploadsDir(), copy.file));
  if (stillUsed || !PICTURE_FILE.test(picture.file)) return;
  removeStored(join(uploadsDir(), picture.file));
}

/**
 * The smaller copies an edit took off a picture it kept: each one's file goes unless a record
 * still lists it. Nothing when the picture itself was replaced or removed (deletePicture's case).
 */
export function dropCopies(
  before: Picture | null | undefined,
  after: Picture | null | undefined,
  used: (file: string) => boolean,
): void {
  if (!before || !after || before.file !== after.file) return;
  const kept = new Set((after.smaller ?? []).map((copy) => copy.file));
  const dropped = (before.smaller ?? []).filter((copy) => !kept.has(copy.file));
  if (dropped.length) deletePicture({ ...before, smaller: dropped }, true, used);
}

/** The ETag of a stored picture: its file name carries the content's hash. */
export const pictureTag = (picture: Picture) => `"${picture.file.slice(-29, -5)}"`;

/**
 * What the image library said of each picture the app came with (public/images/pictures.json):
 * whether an image model made it, and its kind. Absent in an app from before photographs.
 */
type Placed = Record<string, { generated?: boolean; kind?: Picture["kind"] }>;
let placed: Placed | undefined;
function placedPictures(): Placed {
  // Read once a seed: every sample picture asks.
  if (!placed)
    try {
      placed = JSON.parse(readFileSync(join("public", "images", "pictures.json"), "utf8"));
    } catch {
      placed = {};
    }
  return placed ?? {};
}

/**
 * For `pnpm db:seed`: the n-th sample picture (public/images/samples/<n>.webp) as a record's
 * picture, copied into uploads/; null when the app has no sample pictures. A numbered one is
 * badged as public/images/pictures.json says (a photograph is not), and without that list as the
 * image library's were (an AI made them); a sample file says so of its own with `generated: true`.
 * Its kind comes the same way: the sample file's own, else pictures.json's.
 */
export function samplePicture(
  model: string,
  n: number | string,
  alt: string,
  generated?: boolean,
  kind?: Picture["kind"],
): Picture | null {
  // A starter's numbered pictures (0.webp, 1.webp, …), or a sample file's own by name.
  const name = typeof n === "number" ? `${n}.webp` : n;
  const said = placedPictures()[`samples/${name}`];
  kind ??= said?.kind;
  // A kind says whether an AI made it; without one, the library's word or a starter's numbering.
  generated ??= kind ? kind !== "photograph" : (said?.generated ?? typeof n === "number");
  const source = join("public", "images", "samples", name);
  if (!existsSync(source)) return null;
  const bytes = readFileSync(source);
  const picture: Picture = savePicture(model, bytes, alt, true);
  // The image library's smaller copies beside it (<name>-480.webp, -960.webp), where it has them.
  const smaller = PICTURE_WIDTHS.flatMap((width) => {
    const copy = join("public", "images", "samples", name.replace(/\.webp$/, `-${width}.webp`));
    if (width >= picture.width || !existsSync(copy)) return [];
    const saved = savePicture(model, readFileSync(copy), "", true);
    return saved.width === width ? [{ file: saved.file, width, height: saved.height }] : [];
  });
  if (smaller.length) picture.smaller = smaller;
  return { ...picture, ...(generated ? { generated: true } : {}), ...(kind ? { kind } : {}) };
}

/** What a document field stores: the file under uploads/, the name it was sent with, its kind and size. */
export interface StoredFile {
  file: string;
  name: string;
  type: string;
  size: number;
  /** A sound a person said an AI made. */
  generated?: true;
}

export const FILE_MAX_BYTES = 10_000_000;

/** Refused documents say why in words the form shows. */
export class BadFile extends Error {}

const OOXML = "application/vnd.openxmlformats-officedocument.";
const ODF = "application/vnd.oasis.opendocument.";
/** The kinds a document may be, by extension: what the file must start with, and its type. */
const KINDS: Record<string, { type: string; is: (bytes: Uint8Array, text: string) => boolean }> = {
  pdf: { type: "application/pdf", is: (_, t) => t.startsWith("%PDF-") },
  docx: { type: `${OOXML}wordprocessingml.document`, is: (b, t) => office(b, t) },
  xlsx: { type: `${OOXML}spreadsheetml.sheet`, is: (b, t) => office(b, t) },
  pptx: { type: `${OOXML}presentationml.presentation`, is: (b, t) => office(b, t) },
  odt: { type: `${ODF}text`, is: (b, t) => openDocument(b, t, `${ODF}text`) },
  ods: { type: `${ODF}spreadsheet`, is: (b, t) => openDocument(b, t, `${ODF}spreadsheet`) },
  odp: { type: `${ODF}presentation`, is: (b, t) => openDocument(b, t, `${ODF}presentation`) },
  txt: { type: "text/plain; charset=utf-8", is: (b) => plainText(b) },
  csv: { type: "text/csv; charset=utf-8", is: (b) => plainText(b) },
  png: { type: "image/png", is: (_, t) => t.startsWith("\x89PNG\r\n\x1a\n") },
  jpg: { type: "image/jpeg", is: (_, t) => t.startsWith("\xff\xd8\xff") },
  gif: { type: "image/gif", is: (_, t) => t.startsWith("GIF8") },
  webp: { type: "image/webp", is: (b) => webpSize(b) !== undefined },
};

/** The kinds a sound may be (a `sound` field takes these alone, and a document's field none). */
const SOUNDS: typeof KINDS = {
  mp3: { type: "audio/mpeg", is: mp3 },
  m4a: { type: "audio/mp4", is: m4a },
  ogg: { type: "audio/ogg", is: ogg },
};
/** Other names a kind goes by. */
const SAME: Record<string, string> = { jpeg: "jpg", oga: "ogg", opus: "ogg" };

/** MP3: after any ID3 tags, a frame of Layer III whose version, bit rate and sample rate exist. */
function mp3(b: Uint8Array, text: string): boolean {
  let at = 0;
  while (text.startsWith("ID3", at)) {
    const size = [6, 7, 8, 9].map((i) => b[at + i] ?? 0x80);
    if (size.some((n) => n > 0x7f)) return false;
    // The tag's own head, and its foot when it says it has one.
    at += 10 + size.reduce((sum, n) => sum * 128 + n, 0) + ((b[at + 5] ?? 0) & 0x10 ? 10 : 0);
  }
  const [first = 0, second = 0, third = 0] = b.subarray(at, at + 3);
  const version = (second >> 3) & 3;
  const rate = third >> 4;
  return (
    first === 0xff &&
    second >> 5 === 7 &&
    version !== 1 &&
    ((second >> 1) & 3) === 1 &&
    rate > 0 &&
    rate < 15 &&
    ((third >> 2) & 3) !== 3
  );
}

/** M4A: an MP4 file whose first box names "M4A " among its brands. */
function m4a(b: Uint8Array, text: string): boolean {
  const size = Buffer.from(b.subarray(0, 4)).reduce((sum, n) => sum * 256 + n, 0);
  if (!text.startsWith("ftyp", 4) || size < 16 || size > Math.min(b.length, 1024)) return false;
  // The main brand, its version (4 bytes, no brand), and the others it goes with.
  if (text.startsWith("M4A ", 8)) return true;
  for (let at = 16; at + 4 <= size; at += 4) if (text.startsWith("M4A ", at)) return true;
  return false;
}

/** Ogg: a first page that starts a Vorbis or an Opus stream. */
function ogg(b: Uint8Array, text: string): boolean {
  if (!text.startsWith("OggS\0") || ((b[5] ?? 0) & 2) === 0) return false;
  const start = 27 + (b[26] ?? 0);
  return text.startsWith("\x01vorbis", start) || text.startsWith("OpusHead", start);
}

const u16 = (b: Uint8Array, at: number) => (b[at] ?? 0) | ((b[at + 1] ?? 0) << 8);
const u32 = (b: Uint8Array, at: number) => (u16(b, at) | (u16(b, at + 2) << 16)) >>> 0;

/**
 * A ZIP archive's entry names, from its central directory at the end (which every entry is in,
 * whatever its local header says); none when it is no archive.
 */
function zipEntries(bytes: Uint8Array, text: string): string[] {
  if (!text.startsWith("PK\x03\x04")) return [];
  // The end record: 22 bytes, after it at most a 64 KB comment.
  const end = text.lastIndexOf("PK\x05\x06", bytes.length - 22);
  if (end < 0 || end < bytes.length - 22 - 65_535) return [];
  const names: string[] = [];
  let at = u32(bytes, end + 16);
  for (let i = u16(bytes, end + 10); i > 0 && at < end && text.startsWith("PK\x01\x02", at); i--) {
    const name = u16(bytes, at + 28);
    names.push(text.slice(at + 46, at + 46 + name));
    at += 46 + name + u16(bytes, at + 30) + u16(bytes, at + 32);
  }
  return names;
}

/** An Office file: an archive with the [Content_Types].xml entry the format requires. */
const office = (bytes: Uint8Array, text: string) =>
  zipEntries(bytes, text).includes("[Content_Types].xml");

/** An OpenDocument file: its first entry is "mimetype", stored, holding the document's type. */
function openDocument(bytes: Uint8Array, text: string, type: string): boolean {
  if (!text.startsWith("PK\x03\x04") || text.slice(30, 38) !== "mimetype") return false;
  if (u16(bytes, 26) !== 8 || u16(bytes, 8) !== 0) return false;
  const start = 30 + 8 + u16(bytes, 28);
  return text.slice(start, start + type.length) === type && zipEntries(bytes, text).length > 0;
}

/** Text a person can read: UTF-8 without the NUL bytes of a binary file. */
function plainText(bytes: Uint8Array): boolean {
  if (bytes.includes(0)) return false;
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    return false;
  }
}

/** A document's kind, or a sound's: its name's extension, if its own first bytes are that kind. */
export function fileKind(
  bytes: Uint8Array,
  name: string,
  sound = false,
): { ext: string; type: string } | undefined {
  const raw = name.toLowerCase().match(/\.([a-z0-9]+)$/)?.[1];
  const ext = raw && Object.hasOwn(SAME, raw) ? SAME[raw] : raw;
  const kinds = sound ? SOUNDS : KINDS;
  const kind = ext && Object.hasOwn(kinds, ext) ? kinds[ext] : undefined;
  const text = Buffer.from(bytes).toString("latin1");
  return ext && kind?.is(bytes, text) ? { ext, type: kind.type } : undefined;
}

/**
 * The most all stored pictures and documents may take (UPLOADS_MAX_BYTES), in bytes; 0 when it is
 * not set. Written as anything but a number of bytes ("500MB", or one too large to be one) it lets
 * nothing in, said once in the log, rather than no limit at all.
 */
let badMaxSaid = false;
export function uploadsMax(): number {
  const text = process.env.UPLOADS_MAX_BYTES?.trim() ?? "";
  if (!text) return 0;
  const bytes = Number(text);
  if (Number.isFinite(bytes) && bytes >= 0) return Math.floor(bytes);
  if (!badMaxSaid) {
    badMaxSaid = true;
    log.error(
      "UPLOADS_MAX_BYTES is not a number of bytes; no file is stored until it is",
      { value: text },
      "file.settings",
    );
  }
  return -1;
}

/** All stored pictures and documents together, in bytes: counted at most once a minute. */
const counted = new Map<string, { bytes: number; at: number }>();
function storedBytes(cachedOnly = false): number {
  const kept = counted.get(uploadsDir());
  if (kept && (cachedOnly || Date.now() - kept.at < 60_000)) return kept.bytes;
  if (cachedOnly) throw new BadFile(w.storageFull);
  let bytes = 0;
  const walk = (dir: string) => {
    if (!existsSync(dir)) return;
    for (const entry of readdirSync(dir, { withFileTypes: true }))
      if (entry.isDirectory()) walk(join(dir, entry.name));
      else bytes += statSync(join(dir, entry.name)).size;
  };
  walk(uploadsDir());
  counted.set(uploadsDir(), { bytes, at: Date.now() });
  return bytes;
}

// Filesystem scans run outside the event loop; quota admission waits, other requests can run.
const revisions = new Map<string, number>();
const scanning = new Map<string, Promise<void>>();
function changed(dir: string): void {
  revisions.set(dir, (revisions.get(dir) ?? 0) + 1);
}
// One bounded scanner per process, shared by all visitor directories.
let scanTail: Promise<unknown> = Promise.resolve();
let scanDisturbedSaid = false;
function scanBytes(dir: string): Promise<number> {
  const pending = scanTail.then(
    () =>
      new Promise<number>((resolve, reject) => {
        const worker = new Worker(
          `
      const { parentPort, workerData } = require("node:worker_threads");
      const { readdirSync, statSync } = require("node:fs");
      const { join } = require("node:path");
      function walk(dir) {
        let entries;
        try { entries = readdirSync(dir, { withFileTypes: true }); }
        catch (error) { if (error.code === "ENOENT") return 0; throw error; }
        let bytes = 0;
        for (const entry of entries) {
          const path = join(dir, entry.name);
          try { bytes += entry.isDirectory() ? walk(path) : statSync(path).size; }
          catch (error) { if (error.code !== "ENOENT") throw error; }
        }
        return bytes;
      }
      parentPort.postMessage(walk(workerData));
    `,
          {
            eval: true,
            workerData: dir,
            resourceLimits: { maxOldGenerationSizeMb: 64, stackSizeMb: 4 },
          },
        );
        let result: unknown;
        let failure: unknown;
        let timedOut = false;
        const timer = setTimeout(() => {
          timedOut = true;
          void worker.terminate();
        }, 30000);
        worker.once("message", (bytes: unknown) => {
          result = bytes;
        });
        worker.once("error", (error) => {
          failure = error;
        });
        worker.once("exit", (code) => {
          clearTimeout(timer);
          if (
            failure ||
            timedOut ||
            code !== 0 ||
            typeof result !== "number" ||
            !Number.isSafeInteger(result) ||
            result < 0
          ) {
            reject(new Error("Upload quota scan did not finish safely."));
          } else resolve(result);
        });
      }),
  );
  scanTail = pending.catch(() => undefined);
  return pending;
}
/** Request admission: share asynchronous refreshes, retry if a writer changed the tree. */
export async function reserveUpload(bytes: number): Promise<UploadReservation | undefined> {
  if (!Number.isFinite(bytes) || bytes < 0) return undefined;
  const dir = uploadsDir();
  const kept = counted.get(dir);
  if (uploadsMax() && (!kept || Date.now() - kept.at >= 60_000)) {
    let pending = scanning.get(dir);
    if (!pending) {
      pending = (async () => {
        let last: number | undefined;
        for (let attempt = 0; attempt < 3; attempt++) {
          const revision = revisions.get(dir);
          last = await scanBytes(dir);
          if (revisions.get(dir) !== revision) continue;
          counted.set(dir, { bytes: last, at: Date.now() });
          return;
        }
        // Three scans in a row disturbed by writes: the estimate is the last total, or what is
        // accounted already when that is more (the writes committed during the scans counted
        // themselves on it, and must not vanish); the reservations held are added by roomFor.
        // Said once; not a minute of refusing every upload.
        if (!scanDisturbedSaid) {
          scanDisturbedSaid = true;
          log.warn(
            "The upload quota scan was disturbed by writes three times; counting on its last total",
            { bytes: last },
          );
        }
        counted.set(dir, {
          bytes: Math.max(last ?? 0, counted.get(dir)?.bytes ?? kept?.bytes ?? 0),
          at: Date.now(),
        });
      })().finally(() => {
        scanning.delete(dir);
      });
      scanning.set(dir, pending);
    }
    try {
      await pending;
    } catch {
      throw new BadFile(w.fileNotAdded);
    }
  }
  try {
    return roomFor(bytes, true);
  } catch (error) {
    if (error instanceof BadFile) return undefined;
    throw error;
  }
}

/** A request's in-flight bytes, separate from files already committed to disk. */
export interface UploadReservation {
  readonly dir: string;
  readonly bytes: number;
  active: boolean;
}
const heldBytes = new Map<string, number>();

/** Holds capacity until the upload is stored or released. */
export function roomFor(bytes: number, cachedOnly = false): UploadReservation | undefined {
  if (!Number.isFinite(bytes) || bytes < 0) return undefined;
  const dir = uploadsDir();
  const max = uploadsMax();
  const held = heldBytes.get(dir) ?? 0;
  if (max && storedBytes(cachedOnly) + held + bytes > max) return undefined;
  heldBytes.set(dir, held + bytes);
  return { dir, bytes, active: true };
}

/** Settles exactly once, including when called again by a caller's finally block. */
export function release(held: UploadReservation | undefined): void {
  if (!held?.active) return;
  held.active = false;
  heldBytes.set(held.dir, Math.max(0, (heldBytes.get(held.dir) ?? 0) - held.bytes));
}

function removeStaging(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

/** Recheck actual new bytes synchronously with writing; duplicates commit zero bytes. */
function store(path: string, bytes: Uint8Array, reservation?: UploadReservation): void {
  const held = reservation ?? roomFor(0);
  if (!held?.active || held.dir !== uploadsDir()) throw new BadFile(w.storageFull);
  try {
    const added = existsSync(path) ? 0 : bytes.length;
    const max = uploadsMax();
    if (
      max &&
      storedBytes(Boolean(reservation)) + (heldBytes.get(held.dir) ?? 0) - held.bytes + added > max
    )
      throw new BadFile(w.storageFull);
    if (!added && !readFileSync(path).equals(Buffer.from(bytes))) throw new BadFile(w.fileNotAdded);
    if (added) {
      // The staging file is outside uploads/: neither readers nor quota scans see partial bytes.
      const stagingDir = join(ownDataDir(), "upload-staging");
      mkdirSync(stagingDir, { recursive: true });
      const staging = join(stagingDir, randomUUID());
      try {
        writeFileSync(staging, bytes, { flag: "wx", mode: 0o600 });
        renameSync(staging, path);
        changed(held.dir);
        const kept = counted.get(held.dir);
        if (kept) kept.bytes += added;
      } finally {
        removeStaging(staging);
      }
    }
  } finally {
    release(held);
  }
}

/** Stores a document (or a sound, for its field) sent by a browser under `model/`, and returns what the record keeps of it. */
export function saveFile(
  model: string,
  bytes: Uint8Array,
  name: string,
  held?: UploadReservation,
  sound = false,
): StoredFile {
  if (bytes.length > FILE_MAX_BYTES) throw new BadFile(w.fileTooLarge);
  const kind = fileKind(bytes, name, sound);
  if (!kind || bytes.length === 0) throw new BadFile(sound ? w.soundKinds : w.fileKinds);
  const hash = createHash("sha256").update(bytes).digest("hex").slice(0, 24);
  const file = `${model}/${hash}.${kind.ext}`;
  mkdirSync(join(uploadsDir(), model), { recursive: true });
  const path = join(uploadsDir(), file);
  store(path, bytes, held);
  // The name as the person knew it, without a path, at most 200 characters.
  const shown =
    (name.split(/[\\/]/).at(-1) ?? "").slice(-200) || `${sound ? "sound" : "document"}.${kind.ext}`;
  return { file, name: shown, type: kind.type, size: bytes.length };
}

/**
 * The virus check (docs/design/file-review.md §5): with SCAN_URL set, a file's bytes are sent
 * there before anything is stored, and any answer but OK refuses it, as does no answer at all
 * (a check that cannot run lets nothing through). Without SCAN_URL nothing is scanned.
 */
export async function scanned(bytes: Uint8Array): Promise<void> {
  const url = process.env.SCAN_URL;
  if (!url) return;
  const answer = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/octet-stream" },
    body: new Uint8Array(bytes),
    // A check that never answers refuses the file after half a minute, not never.
    signal: AbortSignal.timeout(30_000),
  }).catch(() => undefined);
  if (!answer?.ok) throw new BadFile(w.virusRefused);
}

/** The bytes of a stored document, or undefined when it is gone. */
export function readFile(stored: StoredFile): Buffer | undefined {
  if (!STORED_FILE.test(stored.file)) return undefined;
  const path = storedPath(stored.file);
  return existsSync(path) ? readFileSync(path) : undefined;
}

/** Removes a document's file, unless `stillUsed` says another record keeps it. */
export function deleteFile(stored: StoredFile | null | undefined, stillUsed: boolean): void {
  if (!stored || stillUsed || !STORED_FILE.test(stored.file)) return;
  removeStored(join(uploadsDir(), stored.file));
}

function removeStored(path: string): void {
  let bytes: number;
  try {
    bytes = statSync(path).size;
    unlinkSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
    throw error;
  }
  changed(uploadsDir());
  const kept = counted.get(uploadsDir());
  if (kept) kept.bytes = Math.max(0, kept.bytes - bytes);
}

/** The ETag of a stored document: its file name carries the content's hash. */
export const fileTag = (stored: StoredFile) => `"${stored.file.split("/")[1]?.split(".")[0]}"`;

/**
 * The type a stored document is sent with: its extension's, which saveFile checked against its
 * first bytes. The type a record keeps is only shown: it came with the record from a browser.
 */
export function fileType(stored: StoredFile): string {
  const ext = stored.file.split(".").at(-1) ?? "";
  return (KINDS[ext] ?? SOUNDS[ext])?.type ?? "application/octet-stream";
}

/**
 * The headers a document is sent with: its own type, never sniffed, and as a download, except a
 * PDF or a picture, which the browser shows itself; sandboxed, so nothing in it can run here.
 */
export function fileHeaders(stored: StoredFile): Record<string, string> {
  const type = fileType(stored);
  const shown = type === "application/pdf" || type.startsWith("image/");
  return {
    "Content-Type": type,
    "Content-Disposition": `${shown ? "inline" : "attachment"}; filename*=UTF-8''${encodeURIComponent(stored.name)}`,
    "X-Content-Type-Options": "nosniff",
    "Content-Security-Policy": "sandbox",
  };
}

/**
 * How long a file may be kept: a day, by anyone, only where that is safe by the address: a file
 * anyone may read, not a demo visitor's own (`shared`), asked for by its content's tag
 * (src/kit/file-address.ts), so a replaced file has a new address. Otherwise asked again each
 * time; the ETag makes that cheap.
 */
export function cacheControl(
  request: Request,
  tag: string,
  everyone: boolean,
  shared: boolean,
  windowed = false,
): string {
  // A record on show only between two times: kept by nobody, so after "until" it is asked for
  // again and refused (docs/design/show-window.md §4).
  if (windowed) return "private, no-store";
  return everyone && shared && `"${new URL(request.url).searchParams.get("v")}"` === tag
    ? "public, max-age=86400, immutable"
    : "private, no-cache";
}

/** How many bytes a stored picture or document has; undefined when it is gone or is no such name. */
function sizeOf(kind: "picture" | "file", file: string): number | undefined {
  if (!(kind === "picture" ? PICTURE_FILE : STORED_FILE).test(file)) return undefined;
  return statSync(storedPath(file), { throwIfNoEntry: false })?.size;
}

/** The bytes of a file from `from` up to `to` (not with it), or undefined when it is gone. */
function readPart(path: string, from: number, to: number): Uint8Array<ArrayBuffer> | undefined {
  let file: number;
  try {
    file = openSync(path, "r");
  } catch {
    return undefined;
  }
  try {
    const part = new Uint8Array(to - from);
    for (let at = 0; at < part.length; ) {
      const read = readSync(file, part, at, part.length - at, from + at);
      if (!read) return undefined;
      at += read;
    }
    return part;
  } finally {
    closeSync(file);
  }
}

/**
 * The part of a file of `size` bytes a request asks for: from where up to where. The whole file
 * (undefined) for no range, several, one that cannot be read, or one of another version
 * (If-Range); "none" when the file has no such bytes.
 */
export function askedPart(
  request: Request,
  size: number,
  tag: string,
): { from: number; to: number } | "none" | undefined {
  const asked = /^bytes=(\d*)-(\d*)$/i.exec(request.headers.get("range")?.trim() ?? "");
  const known = request.headers.get("if-range");
  if (request.method !== "GET" || !asked || (known !== null && known !== tag)) return undefined;
  const [, first, last] = asked as unknown as [string, string, string];
  if (!first && !last) return undefined;
  // "-500" is the last 500 bytes.
  if (!first)
    return Number(last) && size ? { from: Math.max(0, size - Number(last)), to: size } : "none";
  if (last && Number(last) < Number(first)) return undefined;
  if (Number(first) >= size) return "none";
  return { from: Number(first), to: last ? Math.min(size, Number(last) + 1) : size };
}

/**
 * A record's stored picture or document as the file routes send it, or "Not found": kept for a
 * day when anyone may read the model and the address carries the content's tag; otherwise asked
 * again each time (no-cache, with its ETag: a short 304 when it has not changed), so a replaced or
 * removed file, or one after a sign-out or access taken away, is no longer shown. A part of it
 * (Range) is sent alone, so a sound can be jumped in and a broken download taken up again: the
 * route has looked the record up for this viewer first, for a part as for the whole.
 */
export function uploadResponse(
  request: Request,
  kind: "picture" | "file",
  stored: unknown,
  everyone: boolean,
  windowed = false,
): Response {
  let found = stored as (Picture & StoredFile) | null | undefined;
  // ?w= asks for a smaller copy: only one of PICTURE_WIDTHS, and only one the picture lists; the
  // picture itself where it has none (an older picture, a copy gone missing).
  const width = new URL(request.url).searchParams.get("w");
  if (width !== null) {
    if (kind !== "picture" || !PICTURE_WIDTHS.some((n) => String(n) === width))
      return new Response("No such width", { status: 400 });
    const copy = found?.smaller?.find((s) => String(s.width) === width);
    if (found && typeof copy?.file === "string" && sizeOf(kind, copy.file) !== undefined)
      found = { ...found, file: copy.file };
  }
  const size = found ? sizeOf(kind, found.file) : undefined;
  // A windowed record out of its window reads as no record: that answer is kept by nobody either, so
  // the file shows as soon as its window opens.
  const missing = () =>
    new Response("Not found", {
      status: 404,
      ...(windowed ? { headers: { "Cache-Control": "private, no-store" } } : {}),
    });
  if (!found || size === undefined) return missing();
  const tag = kind === "picture" ? pictureTag(found) : fileTag(found);
  const headers = {
    ...(kind === "picture"
      ? { "Content-Type": "image/webp", "X-Content-Type-Options": "nosniff" }
      : fileHeaders(found)),
    "Cache-Control": cacheControl(request, tag, everyone, ownDataDir() === dataDir, windowed),
    ETag: tag,
    "Accept-Ranges": "bytes",
  };
  if (request.headers.get("if-none-match") === tag)
    return new Response(null, { status: 304, headers });
  const part = askedPart(request, size, tag);
  if (part === "none")
    return new Response("No such part", {
      status: 416,
      headers: { "Content-Range": `bytes */${size}`, "Cache-Control": "private, no-store" },
    });
  const { from, to } = part ?? { from: 0, to: size };
  const sent = {
    ...headers,
    "Content-Length": String(to - from),
    ...(part ? { "Content-Range": `bytes ${from}-${to - 1}/${size}` } : {}),
  };
  if (request.method === "HEAD") return new Response(null, { headers: sent });
  const bytes = readPart(storedPath(found.file), from, to);
  return bytes ? new Response(bytes, { status: part ? 206 : 200, headers: sent }) : missing();
}
