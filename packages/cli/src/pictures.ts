// Pictures for a drafted app from the Smithable image library (docs.smithable.ai/images): the
// index is fetched and cached for a day, the chosen files are written into the project, and the
// landing page's hero gets its picture. Offline or refused, the app starts without pictures.
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import {
  type DraftedSamples,
  type PictureCredit,
  type PictureEntry,
  pickPictures,
} from "@smithable/ai";
import { type ContentIR, kebab, type SpecIR, titleField, YamlEditor } from "@smithable/core";
import type { Io } from "./io.js";
import {
  creditLine,
  creditsText,
  type LibraryVersion,
  libraryVersion,
  type PictureRecord,
  type PictureRole,
  rebuildRecords,
  recordsText,
  type VersionEntry,
} from "./picture-style.js";
import { treeText } from "./secrets.js";

const LIBRARY = "https://docs.smithable.ai/images";
/** The styles a new app's pictures are in; drawn styles are chosen afterwards (first-look §4). */
const CREATION_STYLES = new Set(["photographs", "lifelike"]);
export const creationStyle = (entry: Pick<VersionEntry, "style">) =>
  !entry.style || CREATION_STYLES.has(entry.style);

/**
 * Where the library is: SMITHABLE_IMAGE_LIBRARY, else docs.smithable.ai/images. A hosted
 * workspace has no internet, so the service serves the library to it at its own address.
 */
export const libraryBase = () =>
  (process.env.SMITHABLE_IMAGE_LIBRARY || LIBRARY).replace(/\/$/, "");
/** A picture's address in the index, at the library's place (the index names docs.smithable.ai). */
export const atLibrary = (url: string) =>
  url.startsWith(`${LIBRARY}/`) ? `${libraryBase()}${url.slice(LIBRARY.length)}` : url;
const DAY = 24 * 60 * 60 * 1000;
const MAX_PICTURE = 2 * 1024 * 1024;
const TIMEOUT = 15_000;

export type Fetch = typeof fetch;

/** Where the index is cached: $XDG_CACHE_HOME/smithable/images, else ~/.cache/smithable/images. */
export const cacheDir = (): string =>
  join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "smithable", "images");

/** The library's index, from the day's cache or fetched; undefined when neither works. */
export async function libraryIndex(
  fetchFn: Fetch = fetch,
  dir = cacheDir(),
): Promise<PictureEntry[] | undefined> {
  const file = join(dir, "index.json");
  try {
    if (existsSync(file) && Date.now() - statSync(file).mtimeMs < DAY)
      return JSON.parse(readFileSync(file, "utf8")) as PictureEntry[];
  } catch {
    // A broken cache is fetched again.
  }
  try {
    const response = await fetchFn(`${libraryBase()}/index.json`, {
      signal: AbortSignal.timeout(TIMEOUT),
    });
    if (!response.ok) return undefined;
    const text = await response.text();
    const index = JSON.parse(text) as PictureEntry[];
    if (!Array.isArray(index)) return undefined;
    mkdirSync(dir, { recursive: true });
    writeFileSync(file, text);
    return index;
  } catch {
    return undefined;
  }
}

/** A library picture's bytes, fetched by the host and capped at 2 MB; undefined when not read. */
export async function libraryBytes(url: string, fetchFn: Fetch): Promise<Uint8Array | undefined> {
  try {
    const response = await fetchFn(atLibrary(url), { signal: AbortSignal.timeout(TIMEOUT) });
    if (!response.ok) return undefined;
    const length = Number(response.headers.get("content-length") ?? 0);
    if (length > MAX_PICTURE) return undefined;
    const bytes = new Uint8Array(await response.arrayBuffer());
    return bytes.byteLength > MAX_PICTURE ? undefined : bytes;
  } catch {
    return undefined;
  }
}

/** A library picture placed in the app: its file under public/images/, and what made it. */
export interface PlacedPicture {
  file: string;
  alt: string;
  bytes: Uint8Array;
  /** Made by an image model; a photograph is not, and has its credit. */
  generated?: boolean;
  credit?: PictureCredit;
  /** The model whose sample records name it (samples/<model>-<n>.webp). */
  model?: string;
  /** The records it is the picture of, by their place; absent: the model's records in turn. */
  rows?: number[];
  /** The library entry's tags that the app's words said: why it was picked (a content run shows it). */
  why?: string[];
  sourceUrl?: string;
  /** Which library entry of which version it is, for public/images/pictures.json (first-look §4.2). */
  record?: Omit<PictureRecord, "generated">;
  /** The version's own entry, to prove which words about the picture are the library's (T3692). */
  entry?: VersionEntry;
}

/** Each drafted record as its own words: its name, its choices, the other texts. */
function ownWords(ir: SpecIR, rows: DraftedSamples): Record<string, string[][]> {
  return Object.fromEntries(
    ir.models.flatMap((model) => {
      const drafted = rows[model.name];
      if (!drafted) return [];
      const title = titleField(model);
      const choices = new Set(
        model.fields.filter((f) => f.type.kind === "choice").map((f) => f.name),
      );
      const said = (row: Record<string, unknown>, keep: (key: string) => boolean) =>
        Object.entries(row)
          .flatMap(([key, value]) => (keep(key) && typeof value === "string" ? [value] : []))
          .join(" ");
      return [
        [
          model.name,
          drafted.map((row) => [
            said(row, (key) => key === title),
            said(row, (key) => choices.has(key)),
            said(row, (key) => key !== title && !choices.has(key)),
          ]),
        ],
      ];
    }),
  );
}

/** Whether an index entry was made by an image model: an index from before photographs says nothing. */
const madeByAi = (entry: PictureEntry) => entry.generated ?? true;

/**
 * For a bench that wants to know what the library lacks: with SMITHABLE_PICTURE_MISSES set to a
 * file, a line for each app something had no picture for. Nothing is written otherwise.
 */
function logMisses(
  description: string,
  ir: SpecIR,
  misses: ReturnType<typeof pickPictures>["misses"],
): void {
  const file = process.env.SMITHABLE_PICTURE_MISSES;
  if (!file || !(misses.hero || misses.logo || misses.models.length)) return;
  try {
    appendFileSync(file, `${JSON.stringify({ description, app: ir.app.name, ...misses })}\n`);
  } catch {
    /* A log of what is missing never stops a build. */
  }
}

/**
 * The pictures a drafted app gets, each marked as the library says (`generated`: true when an
 * image model made it, false for a photograph): the hero into public/images/hero.webp (and the content file's
 * hero image, when the landing page's hero has none), its mark into public/images/logo.webp (and
 * the content file's logo, when it has none). Sample pictures are chosen for each model: a model
 * with its own sample records (`drafted`) gets its pictures as samples/<model>-<n>.webp, marked
 * with the model, for its records to name; the numbered ones (samples/<n>.webp) that generated
 * rows take, whatever their model, are only those that fit every model with generated rows.
 * Returns what was written; says one line either way.
 */
export async function addLibraryPictures(options: {
  description: string;
  ir: SpecIR;
  content?: ContentIR;
  /** The models whose records come from a sample file rather than generated rows. */
  drafted?: ReadonlySet<string>;
  /** The drafted records themselves: each then gets the picture its own words name, or none. */
  rows?: DraftedSamples;
  files: Record<string, string>;
  io: Io;
  fetchFn?: Fetch;
  index?: PictureEntry[];
  cacheDir?: string;
  /**
   * A business import uses library illustrations without replacing its identity. Its hero is a
   * picture the library's own tags say shows the subject, or none (T3205), as for any app since
   * T3238.
   */
  website?: boolean;
  /** Only the records' pictures: a site's start, whose hero and mark are its own (T2340). */
  samplesOnly?: boolean;
  /** Told what was picked and what nothing fitted, before anything is fetched. */
  onPicked?: (picked: ReturnType<typeof pickPictures>) => void;
  heroSubject?: string;
  businessSubject?: string;
  /** A reload's number (pickPictures): the content view's next picture for a slot. */
  seed?: number;
  /** The library version already read (libraryVersion), so it is read once. */
  version?: LibraryVersion | string;
}): Promise<PlacedPicture[]> {
  const fetchFn = options.fetchFn ?? fetch;
  // A versioned library is the record's source; a new app gets what apps have always got (no
  // drawn style: those are chosen afterwards). Without versions, today's index.
  const version = options.index ? undefined : (options.version ?? (await libraryVersion(fetchFn)));
  const versioned = typeof version === "object" ? version : undefined;
  const index =
    options.index ??
    versioned?.entries.filter(creationStyle) ??
    (await libraryIndex(fetchFn, options.cacheDir));
  if (!index) {
    options.io.out("No pictures: the Smithable image library could not be reached.\n");
    return [];
  }
  const picked = pickPictures(index, {
    description: options.description,
    ir: options.ir,
    ...(options.content ? { content: options.content } : {}),
    ...(options.heroSubject === undefined ? {} : { heroSubject: options.heroSubject }),
    ...(options.businessSubject ? { businessSubject: options.businessSubject } : {}),
    ...(options.seed ? { seed: options.seed } : {}),
    ...(options.rows ? { records: ownWords(options.ir, options.rows) } : {}),
  });
  if (options.website) {
    picked.logo = undefined;
    picked.models = {};
    picked.misses = { ...picked.misses, logo: false, models: [] };
  }
  if (options.samplesOnly) {
    picked.hero = undefined;
    picked.logo = undefined;
    picked.misses = { ...picked.misses, hero: false, logo: false };
  }
  logMisses(options.description, options.ir, picked.misses);
  const written: PlacedPicture[] = [];
  const meta = (entry: PictureEntry, role: PictureRole) => {
    const hash = (entry as Partial<VersionEntry>).sha256;
    const style = (entry as Partial<VersionEntry>).style;
    return {
      generated: madeByAi(entry),
      sourceUrl: entry.url,
      ...(picked.why?.[entry.id] ? { why: picked.why[entry.id] } : {}),
      ...(entry.credit ? { credit: entry.credit } : {}),
      ...(versioned && hash
        ? {
            entry: entry as VersionEntry,
            record: {
              version: versioned.version,
              entry: entry.id,
              ...(style ? { style } : {}),
              sha256: hash,
              role,
            },
          }
        : {}),
    };
  };
  // Sample pictures are for records' picture fields; an app without any gets none (picked has
  // only the models with pictures).
  const drafted = options.drafted ?? new Set<string>();
  for (const [model, entries] of Object.entries(picked.models)) {
    if (!drafted.has(model)) continue;
    let n = 0;
    for (const sample of entries) {
      const bytes = await libraryBytes(sample.url, fetchFn);
      if (!bytes) continue;
      n += 1;
      const rows = picked.records?.[model]?.flatMap((e, i) => (e === sample ? [i] : []));
      written.push({
        ...(rows ? { rows } : {}),
        file: `samples/${kebab(model)}-${n}.webp`,
        alt: sample.alt,
        bytes,
        model,
        ...meta(sample, "sample"),
      });
    }
  }
  // Generated rows take samples/0.webp, 1.webp and 2.webp in turn, whatever their model: only
  // pictures that fit each of those models (usually one) are written there.
  const generated = Object.entries(picked.models).filter(([model]) => !drafted.has(model));
  const shared = (generated[0]?.[1] ?? []).filter((e) =>
    generated.every(([, entries]) => entries.some((o) => o.id === e.id)),
  );
  let n = 0;
  for (const sample of shared) {
    if (n === 3) break;
    const bytes = await libraryBytes(sample.url, fetchFn);
    if (!bytes) continue;
    written.push({ file: `samples/${n}.webp`, alt: sample.alt, bytes, ...meta(sample, "sample") });
    n += 1;
  }
  const pictured = Object.values(picked.models).some((entries) => entries.length > 0);
  const landing =
    (options.website
      ? options.ir.pages.find((p) => p.route === "/" && p.pattern.kind === "landing")
      : undefined) ?? options.ir.pages.find((p) => p.pattern.kind === "landing");
  const hero =
    landing?.pattern.kind === "landing"
      ? landing.pattern.sections.find((s) => s.kind === "hero")
      : undefined;
  if (picked.hero && landing && hero) {
    const bytes = await libraryBytes(picked.hero.url, fetchFn);
    if (bytes) {
      written.push({
        file: "hero.webp",
        alt: picked.hero.alt,
        bytes,
        ...meta(picked.hero, "hero"),
      });
      const editor = new YamlEditor(
        options.files["smithable.content.yml"] ?? "smithableContent: 0.1\n",
      );
      // A landing section's texts are under the page by the section's name (pages.home.hero).
      const at = ["pages", landing.id, hero.name];
      if (!editor.has([...at, "image"])) {
        const sizes = options.website ? undefined : await heroCopies(picked.hero, fetchFn, written);
        // Said either way, so a photograph's `generated: false` is in the file, never left out.
        const image = {
          src: "images/hero.webp",
          alt: picked.hero.alt,
          generated: madeByAi(picked.hero),
          ...sizes,
        };
        if (editor.has(at)) editor.add(at, "image", image);
        else if (editor.has(["pages", landing.id]))
          editor.add(["pages", landing.id], hero.name, { image });
        else if (editor.has(["pages"]))
          editor.add(["pages"], landing.id, { [hero.name]: { image } });
        else editor.add([], "pages", { [landing.id]: { [hero.name]: { image } } });
        options.files["smithable.content.yml"] = editor.text;
      }
    }
  }
  // The app's mark (docs/design/app-logo.md §4), unless its texts already name one.
  if (picked.logo) {
    const bytes = await libraryBytes(picked.logo.url, fetchFn);
    const editor = new YamlEditor(
      options.files["smithable.content.yml"] ?? "smithableContent: 0.1\n",
    );
    if (bytes && !editor.has(["logo"])) {
      written.push({
        file: "logo.webp",
        alt: picked.logo.alt,
        bytes,
        ...meta(picked.logo, "logo"),
      });
      editor.add([], "logo", {
        src: "images/logo.webp",
        alt: picked.logo.alt,
        generated: madeByAi(picked.logo),
      });
      options.files["smithable.content.yml"] = editor.text;
    }
  }
  // What was picked, with a slot whose file could not be fetched counted as missed too.
  const placed = new Set(written.map((w) => w.model ?? w.file));
  options.onPicked?.({
    ...picked,
    misses: {
      hero:
        picked.misses.hero || Boolean(picked.hero && landing && hero && !placed.has("hero.webp")),
      logo: picked.misses.logo || Boolean(picked.logo && !placed.has("logo.webp")),
      models: [
        ...picked.misses.models,
        ...Object.entries(picked.models)
          .filter(([m, e]) => drafted.has(m) && e.length && !placed.has(m))
          .map(([m]) => m),
      ],
    },
  });
  const wanted = pictured || (picked.hero && landing && hero) || picked.logo;
  options.io.out(
    written.length
      ? `Pictures from the Smithable image library: ${written.map((w) => w.file).join(", ")}.\n`
      : wanted
        ? "No pictures: none of the library's files could be fetched.\n"
        : picked.misses.hero && landing && hero
          ? `No pictures: the Smithable image library has none that shows this ${options.website ? "site" : "app"}'s subject.\n`
          : picked.misses.models.length
            ? `No pictures: the Smithable image library has none that fits this app's ${picked.misses.models.join(", ")} records.\n`
            : "No pictures: the app has no picture fields and no landing page with a hero.\n",
  );
  return written;
}

/**
 * The hero's copies at other widths (hero-2400.webp …) the library lists, fetched into `written`
 * beside it, so a wide screen loads a sharp picture and a phone a small one: the content file's
 * `width` and `widths`, or undefined when there are none or none could be fetched. A copy is the
 * same picture resized: it has no record or credit of its own.
 */
async function heroCopies(
  entry: PictureEntry,
  fetchFn: Fetch,
  written: PlacedPicture[],
): Promise<{ width: number; widths: number[] } | undefined> {
  const width = entry.width;
  // The content file takes widths from 100 to 4000 pixels.
  const fits = (w: number) => Number.isInteger(w) && w >= 100 && w <= 4000;
  if (!width || !fits(width)) return undefined;
  const widths: number[] = [];
  // At most six tried, so a library listing many that fail is not fetched on and on.
  const listed = (entry.widths ?? [])
    .filter((c) => fits(c.width) && c.width !== width)
    .sort((a, b) => a.width - b.width)
    .filter((c, n, all) => n === 0 || c.width !== all[n - 1]?.width)
    .slice(0, 6);
  for (const copy of listed) {
    const w = copy.width;
    const bytes = await libraryBytes(copy.url, fetchFn);
    if (!bytes) continue;
    widths.push(w);
    written.push({ file: `hero-${w}.webp`, alt: entry.alt, bytes });
  }
  return widths.length ? { width, widths } : undefined;
}

/**
 * A new project's pictures: the starter's own files first (base64, by path), then the pictures
 * picked for this app. The order matters: a starter's hero and the picked one share a file name
 * (public/images/hero.webp), and the one picked for this app has to win.
 */
export function placePictures(
  dir: string,
  starterAssets: Record<string, string>,
  pictures: Pick<PlacedPicture, "file" | "bytes" | "generated" | "credit" | "record">[],
  version?: LibraryVersion,
): void {
  for (const [file, data] of Object.entries(starterAssets)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), Buffer.from(data, "base64"));
  }
  writePictures(dir, pictures);
  // A starter's own pictures are library pictures too: the record names them, by their hashes.
  if (version) {
    const records = rebuildRecords(dir, version, true);
    if (Object.keys(records).length) {
      writeFileSync(join(dir, "public", "images", "pictures.json"), recordsText(records));
      const credits = creditsText(records);
      if (credits) writeFileSync(join(dir, "public", "images", "CREDITS.md"), credits);
    }
  }
}

export function writePictures(
  dir: string,
  pictures: Pick<PlacedPicture, "file" | "bytes" | "generated" | "credit" | "record">[],
): void {
  for (const picture of pictures) {
    const path = join(dir, "public", "images", picture.file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, picture.bytes);
  }
  writeCredits(dir, pictures);
}

/**
 * What the library said of each picture placed: public/images/pictures.json (the file, whether
 * an image model made it), which the app's sample records read for their badge, and
 * public/images/CREDITS.md, a line for each photograph with where it is from and its licence.
 * Both come from the index's entries, never by hand; CC0 asks for no credit, so no page shows it.
 */
function writeCredits(
  dir: string,
  pictures: Pick<PlacedPicture, "file" | "generated" | "credit" | "record">[],
): void {
  const said = pictures.filter((p) => p.generated !== undefined);
  if (!said.length) return;
  const images = join(dir, "public", "images");
  mkdirSync(images, { recursive: true });
  writeFileSync(
    join(images, "pictures.json"),
    recordsText(
      Object.fromEntries(
        said.map((p) => [
          p.file,
          {
            generated: p.generated ?? true,
            ...p.record,
            ...(p.credit ? { credit: p.credit } : {}),
          },
        ]),
      ),
    ),
  );
  const credited = said.filter((p) => p.credit);
  const credits = join(images, "CREDITS.md");
  if (!credited.length) {
    rmSync(credits, { force: true });
    return;
  }
  writeFileSync(
    credits,
    [
      "# Photographs",
      "",
      "The photographs in this folder, from the Smithable image library. Written by Smithable from the library's index.",
      "",
      ...credited.map(({ file, credit }) => creditLine(file, credit as PictureCredit)),
      "",
    ].join("\n"),
  );
}

/**
 * Pictures the content file names that the project does not have are taken out: a drafted
 * app's texts may name images/hero.webp (as its starter's do) when no picture was written,
 * and a reference to a missing file shows a broken picture.
 */
export function dropMissingPictures(dir: string, io: Io): void {
  const file = join(dir, "smithable.content.yml");
  if (!existsSync(file)) return;
  const editor = new YamlEditor(treeText(file));
  const missing: string[][] = [];
  const walk = (value: unknown, path: string[]) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return;
    for (const [key, v] of Object.entries(value)) {
      const src =
        key === "image" || (key === "logo" && path.length === 0)
          ? typeof v === "string"
            ? v
            : (v as { src?: unknown })?.src
          : undefined;
      if (typeof src === "string" && !/^https?:/.test(src) && !existsSync(join(dir, "public", src)))
        missing.push([...path, key]);
      else walk(v, [...path, key]);
    }
  };
  walk(editor.get([]), []);
  // A mapping left empty (a hero with only its picture) goes too: an empty key is not valid.
  for (const path of missing) editor.removeAndPrune(path, 0);
  if (!missing.length) return;
  writeFileSync(file, editor.text);
  io.out(
    `Left out ${missing.length === 1 ? "a picture" : `${missing.length} pictures`} the texts named but the app does not have.\n`,
  );
}
