import {
  ASSET_ID,
  FILM_HEIGHTS,
  FILM_SECONDS,
  FILM_SRC,
  IMAGE_SRC,
  sectionTakesPicture,
} from "../content.js";
import { cutoutLayout } from "../cutout.js";
import type { YamlEditor, YamlValue } from "../edit.js";
import type { SpecIR } from "../ir.js";
import { mediaSlots } from "../media.js";
import { type Operation, OperationError, refTo } from "../operation.js";
import { put } from "./content-edit.js";

/**
 * A landing section's own picture (a hero's, a media-and-text section's): another file under
 * public/images/, or none. A new file is not known to be made by an AI nor to have smaller copies,
 * so the mark, kind and widths go; the alt stays unless given, and so does a caption. No src removes the picture, in
 * every language file too; the section is then shown without one. With item, a gallery's picture
 * by its place: no src removes that item, its caption with it (the release review's Remove,
 * picture-kinds.md §6). With asset, a file the hosted service keeps (media-storage.md §2): a
 * person's choice, never a model's, whose sizes the host gives from the service's record.
 */
export const setSectionPicture: Operation<{
  page: string;
  section: string;
  src?: string;
  asset?: string;
  generated?: boolean;
  rendition?: { width: number; widths?: number[] };
  library?: { provider: string; style: string; subject: string; cutout?: true };
  alt?: string;
  caption?: string;
  item?: number;
  was?: string;
}> = {
  name: "setSectionPicture",
  sets: [
    "smithable.content.yml:pages.*.*.image",
    "smithable.content.yml:pages.*.*.items",
    "smithable.content.yml:pages.*.*.caption",
  ],
  summary:
    "Set a landing section's picture, or a gallery, features or media-and-text item picture by its place, to a file under public/images/ with what it shows. No src removes it. Media-and-text items can be added in order, up to three.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page, e.g. home." }),
      section: refTo(
        { ref: "section", page: "page", label: "Section" },
        { description: "The section, e.g. hero." },
      ),
      src: {
        type: "string",
        description:
          "The file, e.g. images/team.webp (webp, avif, jpg or png); in the CLI library:<id or concept> selects a library picture. No src removes it.",
      },
      generated: {
        type: "boolean",
        description:
          "Whether the local library picture was made by an image model, from its record.",
        "x-host": true,
      },
      asset: {
        type: "string",
        description: "A stored file's id from the photo library, in place of src.",
        "x-not-for-models": true,
      },
      rendition: {
        type: "object",
        description:
          "The stored file's renditions, from the service's record, or a library picture's copies: never a caller's.",
        required: ["width"],
        additionalProperties: false,
        properties: {
          width: { type: "integer", minimum: 100, maximum: 4000 },
          widths: { type: "array", items: { type: "integer", minimum: 1 } },
        },
        "x-host": true,
      },
      library: {
        type: "object",
        description:
          "Where a stored photograph from the hosted service's picture library came from (picture-providers.md §4), from the service's answer: never a caller's.",
        required: ["provider", "style", "subject"],
        additionalProperties: false,
        properties: {
          provider: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,31}$" },
          style: { type: "string", pattern: "^[a-z0-9][a-z0-9-]{0,31}$" },
          subject: { type: "string", minLength: 1 },
          cutout: {
            enum: [true],
            description:
              "A licensed cut-out, the foreground of a split hero (picture-providers.md §4): the service's record says so, and the operation takes it only for a hero's own picture in a split layout.",
          },
        },
        "x-host": true,
      },
      alt: {
        type: "string",
        description: "What the picture shows; without it, the one it has.",
      },
      caption: {
        type: "string",
        description:
          "The caption under it, for a gallery's picture or a media-and-text section's own; empty for none. Without it, the one there stays.",
      },
      item: {
        type: "integer",
        minimum: 0,
        description:
          "A picture by its place, from 0. A media-and-text section takes up to three extra pictures in order.",
      },
      was: {
        type: "string",
        description:
          "The file the caller saw there (a review's row), empty for none; refused when another is there now.",
      },
    },
  },
  positional: ["page", "section", "src"],
  describe: ({ page, section, src, asset, alt, item }) => {
    const which = `${item === undefined ? "the picture" : `picture ${item + 1}`} of the ${section} section of ${page}`;
    // A stored file's id is no name a person knows (T1697): its description, when it has one,
    // else only that the picture changed (T1699).
    return src
      ? `Use ${src} as ${which}`
      : asset
        ? alt?.trim()
          ? `Use the picture “${alt.trim()}” as ${which}`
          : `Changed ${which}`
        : `Remove ${which}`;
  },
  destructive: () => false,
  apply(
    { content, translations, ux },
    { page, section, src: file, asset, generated, rendition, library, alt, caption, item, was },
    ir,
  ) {
    if (file !== undefined && asset !== undefined)
      throw new OperationError("Give the picture's file or a stored file, not both.");
    if (library && asset === undefined)
      throw new OperationError("Only a stored file comes from the picture library.");
    if (generated !== undefined && file === undefined)
      throw new OperationError("Only a local library picture has this origin.");
    // Either names the new picture; the checks below that ask whether one is given ask of both.
    const src = file ?? asset;
    const found = ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section);
    if (!found) throw new OperationError(`The ${page} page has no section named "${section}".`);
    const picturePath =
      item === undefined
        ? ["pages", page, section, "image"]
        : ["pages", page, section, "items", String(item), "image"];
    const there = content.get([...picturePath, "src"]) ?? content.get([...picturePath, "asset"]);
    // A cut-out replaces only the picture the owner saw there, "" for none (picture-providers.md §4).
    if (library?.cutout === true && was === undefined)
      throw new OperationError(
        "A cut-out replaces the picture the owner saw there: say which (was; empty for none).",
      );
    if (was !== undefined && there !== (was === "" ? undefined : was))
      throw new OperationError(
        `The picture there is no longer ${was}: another change came between. Look again.`,
      );
    if (caption !== undefined && src === undefined)
      throw new OperationError("Give the caption with its picture.");
    const languages = (content.get(["languages"]) as string[] | undefined) ?? [];
    const items = ["pages", page, section, "items"];
    let append = false;
    if (item !== undefined) {
      if (!["gallery", "features", "mediaText"].includes(found.kind))
        throw new OperationError(`A ${found.kind} section's pictures cannot be set by place.`);
      const list = content.get(items);
      const length = Array.isArray(list) ? list.length : 0;
      append = found.kind === "mediaText" && src !== undefined && item === length && item < 3;
      if (item >= length && !append)
        throw new OperationError(`The ${section} section has no picture ${item + 1}.`);
      if (src === undefined && found.kind !== "features") {
        // The item goes, its caption with it, in every language file that has it.
        content.removeItem(items, item);
        if (length === 1) content.removeAndPrune(items, 0);
        for (const language of languages) {
          const other = translations.get(language);
          const theirs = other?.get(items);
          if (other && Array.isArray(theirs) && item < theirs.length) {
            other.removeItem(items, item);
            if (theirs.length === 1) other.removeAndPrune(items, 0);
          }
        }
        return [];
      }
    } else if (!sectionTakesPicture(found.kind))
      throw new OperationError(`A ${found.kind} section has no picture of its own.`);
    const path =
      item === undefined ? ["pages", page, section, "image"] : [...items, String(item), "image"];
    // A gallery's caption is its item's, a media-and-text section's its own picture's.
    const captionAt =
      found.kind === "gallery" && item !== undefined
        ? [...items, String(item), "caption"]
        : found.kind === "mediaText" && item === undefined
          ? ["pages", page, section, "caption"]
          : undefined;
    if (caption !== undefined && !captionAt)
      throw new OperationError(`This picture of the ${section} section has no caption.`);
    if (src === undefined) {
      if (!content.has(path)) throw new OperationError(`The ${section} section has no picture.`);
      emptyPlace(content, path);
      for (const language of languages) {
        const other = translations.get(language);
        if (other?.has(path)) emptyPlace(other, path);
      }
      return [];
    }
    if (asset !== undefined && !ASSET_ID.test(asset))
      throw new OperationError(
        `"${asset}" is not a stored file's id: m_ and 26 letters and digits.`,
      );
    // A local library picture comes with the copies the host made beside it (T3770).
    if (file !== undefined && rendition && generated === undefined)
      throw new OperationError("A file under public/images/ has no stored renditions.");
    const made = rendition && renditionOf(rendition);
    if (file !== undefined && !IMAGE_SRC.test(file))
      throw new OperationError(
        `"${file}" is not a file under public/images/: give it as images/<file> (webp, avif, jpg or png).`,
      );
    const had = content.get([...path, "alt"]);
    const text = alt?.trim() || (typeof had === "string" ? had : "");
    if (!text)
      throw new OperationError("Say what the picture shows (alt), for people who cannot see it.");
    const before = content.get(path);
    const same =
      !!before &&
      typeof before === "object" &&
      (asset !== undefined
        ? (before as { asset?: unknown }).asset === asset
        : (before as { src?: unknown }).src === file);
    // A new stored file comes with the sizes the host read; the one already there keeps its own
    // when only its words change (Studio's Save).
    if (asset !== undefined && !rendition && !same)
      throw new OperationError(
        "A stored file is placed by the hosted service, which knows its sizes: choose it in Photos and videos.",
      );
    // A stored file's sizes are the record's at each setting: one the service added since reaches it.
    const image: Record<string, YamlValue> = same
      ? { ...(before as Record<string, YamlValue>), alt: text, ...made }
      : asset !== undefined
        ? { asset, alt: text, ...made }
        : { src: file as string, alt: text, ...made };
    if (generated !== undefined) image.generated = generated;
    // A library photograph says so beside its kind, as the image library's pictures do; a later
    // change of style replaces only these (picture-providers.md §4, §5).
    // Its origin is the service's record: a photograph, so no AI mark or kept answer stays from before.
    if (library && asset !== undefined) {
      delete image.generated;
      delete image.kept;
    }
    if (library && asset !== undefined)
      Object.assign(image, {
        kind: "photograph",
        library: {
          provider: library.provider,
          style: library.style,
          subject: library.subject.trim(),
          ...(library.cutout === true ? { cutout: true } : {}),
        },
      });
    // A cut-out fills a split hero's foreground, whole (picture-providers.md §4): nowhere else, and no
    // film over it. A new picture or a removal clears the marker with the rest of the image, and an
    // undo restores both together, so the owner's copy needs no second Keep.
    if (library?.cutout === true) {
      const layout = ux.get(["pages", page, "sections", section, "layout"]);
      if (found.kind !== "hero" || item !== undefined)
        throw new OperationError("A cut-out is the picture of a hero, not of another place.");
      if (!cutoutLayout(layout))
        throw new OperationError(
          `A cut-out fills a split hero's foreground; the ${section} section is ${String(layout)}. Choose the split layout first.`,
        );
      if (image.film !== undefined)
        throw new OperationError(
          "A cut-out has no film over it: remove the film first, or choose the picture again.",
        );
    }
    if (same && made && !made.widths) delete image.widths;
    if (append) {
      if (content.has(items)) content.appendItem(items, { image });
      else put(content, items, [{ image }]);
    } else if (content.has(path)) content.set(path, image);
    else put(content, path, image);
    // Another language's words for the old picture say nothing of a new one: the main alt stands in.
    if (!same)
      for (const language of languages) {
        const other = translations.get(language);
        if (other?.has(path)) other.removeAndPrune(path, 0);
      }
    const under = caption?.trim();
    if (captionAt && under !== undefined && under !== (content.get(captionAt) ?? "")) {
      // As with the alt: another language's caption was written for the one that goes.
      for (const editor of [content, ...languages.map((language) => translations.get(language))])
        if (editor?.has(captionAt)) editor.removeAndPrune(captionAt, 0);
      if (under) put(content, captionAt, under);
    }
    return [];
  },
};

/**
 * A stored file's renditions as a slot names them (media-storage.md §1): the largest made as
 * `width`, the others narrowest first as `widths`.
 */
function renditionOf({ width, widths = [] }: { width: number; widths?: number[] }) {
  // The largest copy names the file the page shows, so it is never swapped for a smaller one.
  if (!Number.isInteger(width) || width < 100 || width > 4000)
    throw new OperationError("The stored file's largest copy must be 100 to 4000 pixels wide.");
  // A smaller copy outside the content file's range is left out; at most six, the widest, are kept
  // (readWidths).
  const copies = [...new Set(widths)]
    .filter((w) => Number.isInteger(w) && w >= 100 && w < width)
    .sort((a, b) => a - b)
    .slice(-6);
  return { width, ...(copies.length ? { widths: copies } : {}) };
}

/**
 * Takes stored files out of every place that names them, in one change and so one undo step: the
 * hosted service's take-off after the owner deleted them (media-storage.md §2). A section's own
 * picture goes; a gallery's or media-and-text section's item goes with its caption, the highest
 * place first, so the places before it stay as they are; a features card keeps its words and a
 * tile its label; any other place holding one (a hero's film) goes whole. The same places go in
 * every language file. A person's choice, never a model's (forModels); each emptied place is its
 * lostMedia, confirmed like any other.
 */
export const removeMedia: Operation<{ asset: string[] }> = {
  name: "removeMedia",
  summary:
    "Take stored files out of every place that shows them, in one change: a section's picture, a gallery or media-and-text item with its caption, a features card's or tile's picture, a hero's film.",
  schema: {
    type: "object",
    required: ["asset"],
    additionalProperties: false,
    properties: {
      asset: {
        type: "array",
        minItems: 1,
        items: { type: "string" },
        description:
          "The stored files' ids, e.g. m_01hz8k3q4r5s6t7v8w9x0y1z2a; repeat --asset for more.",
        "x-not-for-models": true,
      },
    },
  },
  positional: ["...asset"],
  describe: ({ asset }) =>
    `Take stored file${asset.length === 1 ? "" : "s"} ${asset.join(", ")} out of every place`,
  destructive: () => false,
  apply({ content, translations }, { asset }, ir) {
    for (const id of asset)
      if (!ASSET_ID.test(id))
        throw new OperationError(
          `"${id}" is not a stored file's id: m_ and 26 letters and digits.`,
        );
    const slots = mediaSlots(content.get([])).filter((s) => asset.includes(s.asset));
    const languages = (content.get(["languages"]) as string[] | undefined) ?? [];
    const editors = [content, ...languages.flatMap((language) => translations.get(language) ?? [])];
    // Last first: an item taken out moves only the places after it, which are done by then.
    for (const { at } of slots.reverse()) {
      const [top, page, section, list, place, last] = at;
      const kind = top === "pages" ? sectionKind(ir, page, section) : undefined;
      if (
        at.length === 6 &&
        list === "items" &&
        last === "image" &&
        (kind === "gallery" || kind === "mediaText")
      ) {
        const items = at.slice(0, 4);
        const i = Number(place);
        for (const editor of editors) {
          const theirs = editor.get(items);
          if (!Array.isArray(theirs) || i >= theirs.length) continue;
          if (theirs.length === 1) editor.removeAndPrune(items, 0);
          else editor.removeItem(items, i);
        }
      } else for (const editor of editors) if (editor.has(at)) emptyPlace(editor, at);
    }
    const nowhere = asset.filter((id) => !slots.some((s) => s.asset === id));
    return nowhere.length
      ? [
          {
            note: `${nowhere.join(", ")} ${nowhere.length === 1 ? "is" : "are"} in no place, so nothing of ${nowhere.length === 1 ? "it" : "them"} changed`,
          },
        ]
      : [];
  },
};

/**
 * Takes a picture out of its place. A list item stays, as {} when the picture was all it held, so
 * a language file's later items keep matching the content file's by place.
 */
function emptyPlace(editor: YamlEditor, at: string[]) {
  const item = editor.get(at.slice(0, 5));
  if (
    at[3] === "items" &&
    at.length === 6 &&
    item &&
    typeof item === "object" &&
    Object.keys(item).length === 1
  )
    editor.setItem(at.slice(0, 4), Number(at[4]), {});
  else editor.removeAndPrune(at, at[3] === "items" ? 5 : 0);
}
const sectionKind = (ir: SpecIR, page?: string, section?: string) =>
  ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section)?.kind;

/** A stored film's record as the host read it from the service (media-storage.md §7, T1472). */
interface FilmRecord {
  width: number;
  height: number;
  heights: number[];
  duration: number;
  sound: boolean;
}

/**
 * A hero's film (section-film.md): a short silent loop over its picture. Only a file's name is
 * checked here; the host reads its bytes. A stored film (media-storage.md §7) is a person's choice,
 * never a model's, checked against the record the host gives. A new picture drops the film
 * (setSectionPicture), since it was made to play over the old one.
 */
export const setSectionFilm: Operation<{
  page: string;
  section: string;
  src?: string;
  asset?: string;
  record?: FilmRecord;
}> = {
  name: "setSectionFilm",
  sets: ["smithable.content.yml:pages.*.*.image.film"],
  summary:
    "Set a hero's film, a short silent loop over its picture (an MP4 under public/images/); no src removes it. The picture stays and shows first.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page, e.g. home." }),
      section: refTo(
        { ref: "section", page: "page", label: "Section" },
        { description: "The hero, e.g. hero." },
      ),
      src: {
        type: "string",
        description: "The file, e.g. images/hero.mp4; none removes the film.",
      },
      asset: {
        type: "string",
        description: "A stored film's id from the photo library, in place of src.",
        "x-not-for-models": true,
      },
      record: {
        type: "object",
        description: "The stored film's record from the service: never a caller's.",
        required: ["width", "height", "heights", "duration", "sound"],
        additionalProperties: false,
        properties: {
          width: { type: "number" },
          height: { type: "number" },
          heights: { type: "array", items: { type: "integer" } },
          duration: { type: "number" },
          sound: { type: "boolean" },
        },
        "x-host": true,
      },
    },
  },
  positional: ["page", "section", "src"],
  // A stored video's id is no name a person knows (T1699): only that the video changed.
  describe: ({ page, section, src, asset }) =>
    src
      ? `Play ${src} over the picture of the ${section} section of ${page}`
      : asset
        ? `Changed the video of the ${section} section of ${page}`
        : `Remove the film of the ${section} section of ${page}`,
  destructive: () => false,
  apply({ content }, { page, section, src, asset, record }, ir) {
    const found = ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section);
    if (!found) throw new OperationError(`The ${page} page has no section named "${section}".`);
    if (found.kind !== "hero")
      throw new OperationError(`Only a hero takes a film; ${section} is a ${found.kind} section.`);
    if (src !== undefined && asset !== undefined)
      throw new OperationError("Give the film's file or a stored film, not both.");
    const film = ["pages", page, section, "image", "film"];
    if (src === undefined && asset === undefined) {
      if (!content.has(film)) throw new OperationError(`The ${section} section has no film.`);
      content.removeAndPrune(film, 0);
      return [];
    }
    const image = ["pages", page, section, "image"];
    if (
      typeof content.get([...image, "src"]) !== "string" &&
      typeof content.get([...image, "asset"]) !== "string"
    )
      throw new OperationError(
        `The ${section} section has no picture: a film plays over one, so set the picture first.`,
      );
    if (content.get([...image, "library", "cutout"]) === true)
      throw new OperationError(
        "A cut-out fills the hero whole and has no film over it: replace the picture first.",
      );
    if (src !== undefined && record)
      throw new OperationError("A file under public/images/ has no stored record.");
    if (src !== undefined && !FILM_SRC.test(src))
      throw new OperationError(
        `"${src}" is not an MP4 file under public/images/: give it as images/<file>.mp4.`,
      );
    if (asset !== undefined && !ASSET_ID.test(asset))
      throw new OperationError(
        `"${asset}" is not a stored file's id: m_ and 26 letters and digits.`,
      );
    const before = content.get(film) as Record<string, YamlValue> | undefined;
    const same = asset !== undefined && before?.asset === asset;
    // A new stored film comes with the record the host read; the one already there keeps its own.
    if (asset !== undefined && !record && !same)
      throw new OperationError(
        "A stored film is placed by the hosted service, which knows its record: choose it in Photos and videos.",
      );
    // The owner's file: the origin of the film there before says nothing of it. The same stored
    // film keeps its origin, with its renditions as the record has them now.
    const value: Record<string, YamlValue> =
      src !== undefined
        ? { src }
        : same
          ? { ...before, ...(record ? { heights: filmHeights(record) } : {}) }
          : { asset: asset as string, heights: filmHeights(record as FilmRecord) };
    if (content.has(film)) content.set(film, value);
    else put(content, film, value);
    return [];
  },
};

/**
 * A stored film's renditions from its record, or why it may not play over a hero
 * (section-film.md §2, media-storage.md §7). The renditions are the playing rules' size and
 * silence: the service makes them at most 1080 high and strips their sound, so a larger source, or
 * one with sound (the record's `sound`, said by the panel), is fine. Only the length is the
 * source's own. The record says what the service found and made, so no file is read here.
 */
function filmHeights({ width, height, heights, duration }: FilmRecord): number[] {
  if (!(duration >= FILM_SECONDS[0] && duration <= FILM_SECONDS[1]))
    throw new OperationError(
      `This video runs ${Number(duration).toFixed(1)} seconds; a hero's film runs ${FILM_SECONDS[0]} to ${FILM_SECONDS[1]}.`,
    );
  if (!(width > 0 && height > 0))
    throw new OperationError(
      "The service's record of this video has no size. Try again in a moment.",
    );
  const made = FILM_HEIGHTS.filter((h) => heights.includes(h));
  if (!made.length)
    throw new OperationError(
      "The service has not made this video's renditions yet. Try again in a moment.",
    );
  return made;
}

/**
 * The release review's Keep (picture-kinds.md §6): the owner keeps a picture an AI made where it
 * presents their work, a hero's or a section's (a gallery's by its place), and is not asked again
 * until another picture takes its place. Written on the picture in the content file, so undo takes
 * it back; not kept takes it off.
 */
export const keepPicture: Operation<{
  page: string;
  section: string;
  item?: number;
  kept?: boolean;
  was?: string;
}> = {
  name: "keepPicture",
  sets: ["smithable.content.yml:pages.*.*.image.kept", "smithable.content.yml:pages.*.*.items"],
  summary:
    "Keep a picture an AI made in a hero, or in a section whose pictures are the owner's work (a gallery's by its place), so the release review does not ask again; kept false asks again.",
  schema: {
    type: "object",
    required: ["page", "section"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page, e.g. home." }),
      section: refTo(
        { ref: "section", page: "page", label: "Section" },
        { description: "The section, e.g. hero." },
      ),
      item: {
        type: "integer",
        minimum: 0,
        description: "A gallery's picture by its place, from 0.",
      },
      kept: { type: "boolean", description: "false asks again; kept when not given." },
      was: {
        type: "string",
        description:
          "The file the caller saw there (a review's row), empty for none; refused when another is there now.",
      },
    },
  },
  positional: ["page", "section", "item"],
  describe: ({ page, section, item, kept }) =>
    `${kept === false ? "Ask again about" : "Keep"} ${item === undefined ? "the picture" : `picture ${item + 1}`} of the ${section} section of ${page}`,
  destructive: () => false,
  apply({ content }, { page, section, item, kept = true, was }, ir) {
    const found = ir.pages.find((p) => p.id === page)?.sections.find((s) => s.name === section);
    if (!found) throw new OperationError(`The ${page} page has no section named "${section}".`);
    // Only a picture the release review asks about: kept ahead elsewhere, it would go unasked
    // once its section is said to be the owner's work.
    if (found.kind !== "hero" && found.pictures !== "work")
      throw new OperationError(
        `Only the hero's pictures and those of a section with "pictures: work" are kept; ${section} has none the review asks about.`,
      );
    const picturePath =
      item === undefined
        ? ["pages", page, section, "image"]
        : ["pages", page, section, "items", String(item), "image"];
    if (was !== undefined && content.get([...picturePath, "src"]) !== was)
      throw new OperationError(
        `The picture there is no longer ${was}: another change came between. Look again.`,
      );
    if (item !== undefined && found.kind !== "gallery" && found.kind !== "mediaText")
      throw new OperationError(`A ${found.kind} section's pictures cannot be kept by place.`);
    const path =
      item === undefined
        ? ["pages", page, section, "image"]
        : ["pages", page, section, "items", String(item), "image"];
    const image = content.get(path) as { generated?: unknown } | undefined;
    if (!image || typeof image !== "object")
      throw new OperationError(`The ${section} section has no such picture.`);
    if (image.generated !== true)
      throw new OperationError("Only a picture an AI made is kept: this one is the owner's own.");
    if (kept) put(content, [...path, "kept"], true);
    else if (content.has([...path, "kept"])) content.remove([...path, "kept"]);
    else throw new OperationError("This picture is not kept.");
    return [];
  },
};
