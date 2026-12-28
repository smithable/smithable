// Pictures and films in the content file (../content.ts): their files and kinds, how they are
// read, and the names of their files and copies.
import { isScalar, isSeq, type ParsedNode } from "yaml";
import type { ContentFilm, ContentImage, ContentLibrary } from "../content.js";
import { checkKeys, mapEntries, type ParseContext, readBoolean } from "../context.js";
import { capitalize } from "../naming.js";
import { readTexts } from "./shared.js";

/** A picture's file, relative to the app's public/ folder. */
export const IMAGE_SRC = /^images\/([\w-][\w.-]*\/)*[\w-][\w.-]*\.(webp|avif|jpe?g|png)$/;
/** A mark's file: a picture's, or an SVG (a maker's own logo usually is one). */
export const LOGO_SRC = /^images\/([\w-][\w.-]*\/)*[\w-][\w.-]*\.(webp|avif|jpe?g|png|svg)$/;
/** A stored file's id (media-storage.md §1): `m_` and 26 Crockford base32 characters. */
export const ASSET_ID = /^m_[0-9a-hjkmnp-tv-z]{26}$/;
/** A film's file: an MP4 under public/images/; its bytes are the host's to check (section-film.md §2). */
export const FILM_SRC = /^images\/([\w-][\w.-]*\/)*[\w-][\w.-]*\.mp4$/;
/** The heights a stored film's renditions may have (media-storage.md §7). */
export const FILM_HEIGHTS = [720, 1080] as const;
/** A hero film's rules (section-film.md §2): its length in seconds, and its largest shown size. */
export const FILM_SECONDS = [3, 12] as const;
export const FILM_LONG_SIDE = 1920;
export const FILM_SHORT_SIDE = 1080;

/**
 * What a placed picture is (docs/design/picture-kinds.md §2): made by an image model and looking
 * real, made by one and drawn, or a photograph. A picture marked generated without a kind counts
 * as the first.
 */
export const PICTURE_KINDS = ["ai-realistic", "ai-drawn", "photograph"] as const;
export type PictureKind = (typeof PICTURE_KINDS)[number];

/** Whether a generated picture of this kind carries the badge while aiBadge is unsaid. */
export const badgedByDefault = (kind: PictureKind | undefined) =>
  kind !== "ai-drawn" && kind !== "photograph";

/** Why switching the AI badge off waits for the owner's word while a realistic AI picture is placed. */
export const AI_BADGE_OFF_REFUSAL =
  "The app has AI pictures that look real: whether its audience must be told an AI made them is your responsibility. Switch the badge off again with acknowledged (--acknowledged) to say so.";

/** A picture's texts, whether an AI made it (`generated: true`) and what it is (`kind`). */
export function readPicture(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  sized = true,
  film = false,
): {
  film?: ParsedNode | null;
  src?: string;
  asset?: string;
  alt?: string;
  generated?: true;
  kept?: true;
  kind?: PictureKind;
  library?: ContentLibrary;
  width?: number;
  widths?: number[];
} {
  // A mark is shown small: one file.
  const entries = checkKeys(ctx, mapEntries(ctx, node, where) ?? [], where, {
    allowed: [
      "src",
      "alt",
      "generated",
      ...(sized ? ["asset", "kind", "library", "kept", "width", "widths"] : []),
      ...(film ? ["film"] : []),
    ],
  });
  const reel = entries.find((e) => e.key === "film");
  const flag = entries.find((e) => e.key === "generated");
  const keep = entries.find((e) => e.key === "kept");
  const sort = entries.find((e) => e.key === "kind");
  const kind = sort && readPictureKind(ctx, sort.value, where);
  const from = entries.find((e) => e.key === "library");
  const library = from && readLibrary(ctx, from.value, where);
  const own = entries.find((e) => e.key === "width");
  const copies = entries.find((e) => e.key === "widths");
  const texts = readTexts(
    ctx,
    node,
    where,
    ["src", "alt", "asset"],
    entries.filter(
      (e) =>
        e !== flag &&
        e !== keep &&
        e !== sort &&
        e !== from &&
        e !== own &&
        e !== copies &&
        e !== reel,
    ),
  );
  const width = own && readWidths(ctx, own.value, where, false)?.[0];
  const widths = copies && readWidths(ctx, copies.value, where, true);
  // The file itself is always offered, or a phone would load the smallest enlargement.
  const misfit =
    widths &&
    (!width
      ? `"widths" of ${where} needs "width", the file's own width, beside it.`
      : widths.includes(width)
        ? `"widths" of ${where} lists its copies' widths: the file's own (${width}) is not one of them.`
        : texts.src && imageAt(texts.src, width) === texts.src
          ? `"widths" of ${where} needs a file whose name ends in a lower-case extension (images/hero.webp): its copies are named after it.`
          : undefined);
  if (misfit) ctx.error(copies?.value ?? null, "invalid-value", misfit);
  const generated = flag && readBoolean(ctx, flag.value, `"generated" of ${where}`) === true;
  // The two say the same thing twice, so they must agree, or the badge would follow the wrong one.
  if (kind && (kind === "photograph") === Boolean(generated))
    ctx.error(
      sort?.value ?? null,
      "invalid-value",
      kind === "photograph"
        ? `"kind" of ${where} is photograph, but it says "generated: true": an AI picture is ai-realistic or ai-drawn.`
        : `"kind" of ${where} is ${kind}, a picture an AI made: say "generated: true" beside it.`,
    );
  const kept = keep && readBoolean(ctx, keep.value, `"kept" of ${where}`) === true;
  // Kept answers the release review's question about a picture an AI made; on another it is noise.
  if (kept && !generated)
    ctx.error(
      keep?.value ?? null,
      "invalid-value",
      `"kept" of ${where} says the owner kept a picture an AI made: it needs "generated: true" beside it.`,
    );
  // The library's pictures are photographs it stores: a file of the project's own has no library.
  if (library && (kind !== "photograph" || texts.asset === undefined))
    ctx.error(
      from?.value ?? null,
      "invalid-value",
      `"library" of ${where} says which library photograph it is: it needs "asset" and "kind: photograph" beside it.`,
    );
  return {
    ...texts,
    ...(reel ? { film: reel.value } : {}),
    ...(generated ? { generated: true as const } : {}),
    ...(kept && generated ? { kept: true as const } : {}),
    ...(kind ? { kind } : {}),
    ...(library && kind === "photograph" && texts.asset !== undefined ? { library } : {}),
    ...(width ? { width } : {}),
    ...(widths && !misfit ? { widths } : {}),
  };
}

const LIBRARY_NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;

/** A picture's `library`: `{ provider, style, subject }`, two lower-case names and a text. */
function readLibrary(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
): ContentLibrary | undefined {
  const at = `"library" of ${where}`;
  const entries = checkKeys(ctx, mapEntries(ctx, node, at) ?? [], at, {
    allowed: ["provider", "style", "subject", "cutout"],
  });
  const value = (key: string) => {
    const n = entries.find((e) => e.key === key)?.value;
    return isScalar(n) && typeof n.value === "string" ? n.value.trim() : "";
  };
  const provider = value("provider");
  const style = value("style");
  const subject = value("subject");
  const flag = entries.find((e) => e.key === "cutout");
  const cutout = flag && readBoolean(ctx, flag.value, `"cutout" of ${at}`);
  if (flag && cutout !== true) {
    if (cutout === false)
      ctx.error(flag.value, "invalid-value", `"cutout" of ${at} is true, or left out.`);
    return undefined;
  }
  if (LIBRARY_NAME.test(provider) && LIBRARY_NAME.test(style) && subject)
    return { provider, style, subject, ...(cutout ? { cutout: true as const } : {}) };
  ctx.error(
    node,
    "invalid-value",
    `${capitalize(at)} needs "provider" and "style" (lower-case names, e.g. a-provider) and "subject" (what it shows).`,
  );
  return undefined;
}

/** A picture's `kind`: one of PICTURE_KINDS. */
function readPictureKind(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
): PictureKind | undefined {
  const value = isScalar(node) ? node.value : undefined;
  if ((PICTURE_KINDS as readonly unknown[]).includes(value)) return value as PictureKind;
  ctx.error(
    node,
    "invalid-value",
    `"kind" of ${where} must be ${PICTURE_KINDS.join(", ")}: what the picture is.`,
  );
  return undefined;
}

const PIXELS = (w: unknown): w is number =>
  typeof w === "number" && Number.isInteger(w) && w >= 100 && w <= 4000;

/**
 * A picture's `width` (one number) or `widths` (one to six, each wider than the last), in whole
 * pixels from 100 to 4000.
 */
function readWidths(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  list: boolean,
): number[] | undefined {
  const values = list
    ? (isSeq(node) ? node.items : []).map((i) => (isScalar(i) ? i.value : undefined))
    : [isScalar(node) ? node.value : undefined];
  if (
    values.length >= 1 &&
    values.length <= 6 &&
    values.every((w, n): w is number => PIXELS(w) && (n === 0 || w > (values[n - 1] as number)))
  )
    return values as number[];
  ctx.error(
    node,
    "invalid-value",
    list
      ? `"widths" of ${where} must list one to six widths in pixels (100 to 4000), narrowest first, e.g. [800, 2400]: its copies'.`
      : `"width" of ${where} must be its width in pixels, a whole number from 100 to 4000.`,
  );
  return undefined;
}

/** A picture: `{ src: images/<file>, alt: <what it shows>, generated?: true }`. */
export function readImage(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  filmed = false,
): ContentImage | undefined {
  const { src, asset, alt, generated, kept, kind, library, width, widths, film } = readPicture(
    ctx,
    node,
    where,
    true,
    // A language file's picture says what it shows only, and a film has no words.
    filmed && !ctx.emptyTexts,
  );
  // A cut-out fills a split hero's foreground: its own picture, with no film over it. The layout is
  // the ux file's, so it is checked where both are read (cutoutFindings).
  if (library?.cutout && !filmed)
    ctx.error(
      node,
      "invalid-value",
      `${capitalize(where)} is a cut-out, which only a hero's own picture can be: remove "cutout", or put the picture there.`,
    );
  if (library?.cutout && film !== undefined)
    ctx.error(
      node,
      "invalid-value",
      `${capitalize(where)} is a cut-out, which has no film over it: remove the film or "cutout".`,
    );
  // In a language file a picture says what it shows only: its file is the content file's.
  if (ctx.emptyTexts) {
    if (asset !== undefined)
      ctx.error(
        node,
        "invalid-value",
        `${capitalize(where)} in a language file says what it shows ("alt") only: its "asset" is the content file's.`,
      );
    return { alt: alt ?? "" } as ContentImage;
  }
  if (asset !== undefined) {
    if (!storedChecks(ctx, node, where, { src, asset, alt, width, widths })) return undefined;
  } else if (!src || !IMAGE_SRC.test(src)) {
    ctx.error(
      node,
      "invalid-value",
      `"src" of ${where} must be a file in the app's public/images/ folder, e.g. images/hero.webp (webp, avif, jpg or png).`,
    );
    return undefined;
  } else if (!alt) {
    ctx.error(
      node,
      "invalid-value",
      `${capitalize(where)} needs "alt": what it shows, for people who cannot see it.`,
    );
    return undefined;
  }
  return {
    ...(asset !== undefined ? { asset } : { src }),
    alt: alt as string,
    ...(generated ? { generated } : {}),
    ...(kept ? { kept } : {}),
    ...(kind ? { kind } : {}),
    ...(library ? { library } : {}),
    ...(width ? { width } : {}),
    ...(widths ? { widths } : {}),
    ...(film !== undefined ? optional("film", readFilm(ctx, film, `the film of ${where}`)) : {}),
  };
}

/**
 * A stored picture's checks (media-storage.md §1): a valid id, no `src` beside it, and the width of
 * its largest rendition, which names its file. The rest (widths, generated, kind, film) is read as
 * a file's picture's is.
 */
function storedChecks(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  {
    src,
    asset,
    alt,
    width,
    widths,
  }: { src?: string; asset: string; alt?: string; width?: number; widths?: number[] },
): boolean {
  const fault =
    src !== undefined
      ? `${capitalize(where)} names its file twice: "asset" (a stored file) or "src" (a file in public/images/), not both.`
      : !ASSET_ID.test(asset)
        ? `"asset" of ${where} must be a stored file's id: m_ and 26 letters and digits, as the photo library gives it.`
        : !width
          ? `${capitalize(where)} needs "width" beside "asset": the width of its largest copy, which names its file.`
          : widths?.some((w) => w >= width)
            ? `"widths" of ${where} must all be narrower than its "width", the largest copy's.`
            : !alt
              ? `${capitalize(where)} needs "alt": what it shows, for people who cannot see it.`
              : undefined;
  if (fault) ctx.error(node, "invalid-value", fault);
  return !fault;
}

const optional = <K extends string, V>(key: K, value: V | undefined) =>
  (value === undefined ? {} : { [key]: value }) as Partial<Record<K, V>>;

/**
 * A film over a picture: `{ src: images/<file>.mp4, generated?, kind? }`, or a stored film's
 * `{ asset, heights }` (media-storage.md §7). Only its name is checked here; the host reads a
 * file's bytes (section-film.md §2), and the operation checks a stored film's record.
 */
function readFilm(ctx: ParseContext, node: ParsedNode | null, where: string) {
  const entries = checkKeys(ctx, mapEntries(ctx, node, where) ?? [], where, {
    allowed: ["src", "asset", "heights", "generated", "kind"],
  });
  const stored = entries.find((e) => e.key === "asset");
  const rungs = entries.find((e) => e.key === "heights");
  const flag = entries.find((e) => e.key === "generated");
  const sort = entries.find((e) => e.key === "kind");
  const kind = sort && readPictureKind(ctx, sort.value, where);
  const generated = flag && readBoolean(ctx, flag.value, `"generated" of ${where}`) === true;
  const { src, asset } = readTexts(
    ctx,
    node,
    where,
    ["src", "asset"],
    entries.filter((e) => e !== flag && e !== sort && e !== rungs),
  );
  if (kind && (kind === "photograph") === Boolean(generated))
    ctx.error(
      sort?.value ?? null,
      "invalid-value",
      `"kind" of ${where} must agree with "generated": a photograph is not made by an AI, and an AI's film says "generated: true".`,
    );
  if (stored) {
    const node = rungs?.value ?? null;
    const heights = (isSeq(node) ? node.items : []).map((i) => (isScalar(i) ? i.value : undefined));
    const fault =
      src !== undefined
        ? `${capitalize(where)} names its file twice: "asset" (a stored file) or "src" (a file in public/images/), not both.`
        : !asset || !ASSET_ID.test(asset)
          ? `"asset" of ${where} must be a stored file's id: m_ and 26 letters and digits, as the photo library gives it.`
          : !heights.length ||
              heights.some(
                (h, i) =>
                  !(FILM_HEIGHTS as readonly unknown[]).includes(h) ||
                  (i > 0 && (h as number) <= (heights[i - 1] as number)),
              )
            ? `"heights" of ${where} must list its renditions' heights, lowest first, from ${FILM_HEIGHTS.join(" and ")}, e.g. [720, 1080].`
            : undefined;
    if (fault) {
      ctx.error(node, "invalid-value", fault);
      return undefined;
    }
    const film: ContentFilm = { asset, heights: heights as number[] };
    if (generated) film.generated = true;
    if (kind) film.kind = kind;
    return film;
  }
  if (rungs)
    ctx.error(
      rungs.value,
      "invalid-value",
      `"heights" of ${where} belong to a stored film only, beside its "asset".`,
    );
  if (!src || !FILM_SRC.test(src)) {
    ctx.error(
      node,
      "invalid-value",
      `"src" of ${where} must be an MP4 file in the app's public/images/ folder, e.g. images/hero.mp4.`,
    );
    return undefined;
  }
  const film: ContentFilm = { src };
  if (generated) film.generated = true;
  if (kind) film.kind = kind;
  return film;
}

/**
 * The file of a picture's copy at a width: `images/hero.webp` at 2400 is `images/hero-2400.webp`.
 * A preview's address tag (`?v=…`, which changes with the file) stays on it.
 */
export const imageAt = (src: string, width: number) => {
  const at = src.indexOf("?");
  const file = at < 0 ? src : src.slice(0, at);
  return `${file.replace(/(\.[a-z0-9]+)$/, `-${width}$1`)}${at < 0 ? "" : src.slice(at)}`;
};

/**
 * A picture's file under the app's public/ folder: its own, or a stored file's largest rendition
 * (media-storage.md §3: `media/<asset>/w<width>.webp`).
 */
export const pictureFile = (image: Pick<ContentImage, "src" | "asset" | "width">) =>
  image.asset !== undefined ? `media/${image.asset}/w${image.width}.webp` : (image.src ?? "");

/** The file of a picture's copy at a width: a stored file's rendition, or imageAt's copy. */
export const pictureAt = (image: Pick<ContentImage, "src" | "asset">, width: number) =>
  image.asset !== undefined
    ? `media/${image.asset}/w${width}.webp`
    : imageAt(image.src ?? "", width);

/**
 * A film's files under the app's public/ folder: its own, or a stored film's tallest rendition,
 * with its lowest beside it for a small screen when there are two (media-storage.md §7).
 */
export function filmFiles(film: ContentFilm): { src: string; smaller?: string } {
  if (film.asset === undefined) return { src: film.src ?? "" };
  const [low, high] = film.heights ?? [];
  const at = (h: number | undefined) => `media/${film.asset}/${h}.mp4`;
  return high === undefined ? { src: at(low) } : { src: at(high), smaller: at(low) };
}
