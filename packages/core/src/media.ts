// A business's stored pictures in a content file (docs/design/media-storage.md): which files a
// revision uses, and which places lose one. Pure: the host fetches and writes (rule 8).
import { ASSET_ID } from "./content.js";
import { YamlEditor } from "./edit.js";

const whole = (n: unknown): n is number => Number.isInteger(n) && (n as number) > 0;

/** A place in the content file that holds a stored file: its path and the file's id. */
export interface MediaSlot {
  at: string[];
  asset: string;
}

/** A stored file a revision uses, with the names of the renditions its values need (§4). */
export interface MediaUse {
  asset: string;
  variants: string[];
}

/**
 * Every stored file in a parsed content file, where it is: a picture's map with an asset, and a
 * film inside it as a place of its own (media-storage.md §7), so either can go without the other.
 */
export function mediaSlots(
  value: unknown,
  at: string[] = [],
  found: MediaSlot[] = [],
): MediaSlot[] {
  if (Array.isArray(value)) {
    for (const [i, v] of value.entries()) mediaSlots(v, [...at, String(i)], found);
  } else if (value && typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (typeof o.asset === "string") {
      found.push({ at, asset: o.asset });
      if (o.film && typeof o.film === "object") mediaSlots(o.film, [...at, "film"], found);
    } else for (const [key, v] of Object.entries(o)) mediaSlots(v, [...at, key], found);
  }
  return found;
}

/** A place in the content file that shows a file: a stored one by its id, or a local path. */
export interface MediaPlace {
  at: string[];
  file: string;
}

/**
 * Every place a revision's content file shows a file (media-library.md, step 2): a stored file by
 * its asset, a picture kept in the project by its src, and a film inside a picture as a place of
 * its own. Each use counts, so a file shown twice has two places. In the file's own order.
 */
export function mediaPlaces(files: { content?: string }): MediaPlace[] {
  const found: MediaPlace[] = [];
  const walk = (value: unknown, at: string[]) => {
    if (Array.isArray(value)) for (const [i, v] of value.entries()) walk(v, [...at, String(i)]);
    else if (value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      const file = typeof o.asset === "string" ? o.asset : typeof o.src === "string" ? o.src : "";
      if (!file) for (const [key, v] of Object.entries(o)) walk(v, [...at, key]);
      else {
        found.push({ at, file });
        if (o.film && typeof o.film === "object") walk(o.film, [...at, "film"]);
      }
    }
  };
  if (files.content) walk(new YamlEditor(files.content).get([]), []);
  return found;
}

/**
 * The places that held a stored file before a change and hold another file or none after it
 * (§2), so the person confirms every slot an operation would empty. A file counts by its places:
 * one that only moved (a gallery item before it taken out, items reordered, a page renamed) keeps
 * as many places as it had, and loses none; one in fewer places loses the difference, whether or
 * not the same file is still used elsewhere.
 */
export function lostMedia(before: unknown, after: unknown): MediaSlot[] {
  const key = (s: MediaSlot) => s.at.join("\u0000");
  const now = mediaSlots(after);
  const there = new Map(now.map((s) => [key(s), s.asset]));
  const stays = (s: MediaSlot) => there.get(key(s)) === s.asset;
  const had = mediaSlots(before);
  // Places left for a moved file: its places after, less those it kept where it was.
  const free = new Map<string, number>();
  for (const s of now) free.set(s.asset, (free.get(s.asset) ?? 0) + 1);
  for (const s of had) if (stays(s)) free.set(s.asset, (free.get(s.asset) ?? 0) - 1);
  return had.filter((s) => {
    if (stays(s)) return false;
    const left = free.get(s.asset) ?? 0;
    free.set(s.asset, left - 1);
    return left <= 0;
  });
}

/**
 * A stored file the change puts in a place more than the files had it (media-storage.md §2), a
 * new one or one already used elsewhere: what a model's change may never do, by whichever
 * operation, since only a person picks where one goes.
 */
export function broughtMedia(before: { content?: string }, after: { content?: string }) {
  const uses = (files: { content?: string }) => {
    const n = new Map<string, number>();
    const slots = files.content ? mediaSlots(new YamlEditor(files.content).get([])) : [];
    for (const s of slots) n.set(s.asset, (n.get(s.asset) ?? 0) + 1);
    return n;
  };
  const had = uses(before);
  return [...uses(after)].find(([asset, n]) => n > (had.get(asset) ?? 0))?.[0];
}

/**
 * What the content file says of each stored picture, by id: whether it is a licensed cut-out
 * (`library.cutout: true`) or not (any other picture, with or without a `library`). A file named
 * both ways is in both. A film is no picture and is left out. The service's record is the
 * authority; this is only the claim to compare with it (picture-providers.md §4), so a hand edit
 * adds or removes no marker, and leaving the whole `library` out claims "not a cut-out".
 */
export function cutoutClaims(files: { content?: string }): Map<string, Set<boolean>> {
  const claims = new Map<string, Set<boolean>>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) for (const v of value) walk(v);
    else if (value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      if (typeof o.asset !== "string") {
        for (const v of Object.values(o)) walk(v);
        return;
      }
      if (Array.isArray(o.heights)) return;
      const library = o.library && typeof o.library === "object" ? o.library : undefined;
      const said = (library as Record<string, unknown> | undefined)?.cutout === true;
      claims.set(o.asset, (claims.get(o.asset) ?? new Set<boolean>()).add(said));
    }
  };
  if (files.content) walk(new YamlEditor(files.content).get([]));
  return claims;
}

/**
 * A slot in words: "the picture of hero on home", "picture 2 of gallery on home", "the film of
 * hero on home".
 */
export function slotName({ at }: MediaSlot): string {
  const [top, page, section, ...rest] = at;
  if (top !== "pages" || !page || !section) return `the picture at ${at.join(".")}`;
  const where = `${section} on ${page}`;
  if (rest.at(-1) === "film") return `the film of ${where}`;
  if (rest[0] === "items" && rest[1] !== undefined)
    return `picture ${Number(rest[1]) + 1} of ${where}`;
  if (rest[0] === "tiles" && rest[1] !== undefined)
    return `the ${rest[1]} tile's picture of ${where}`;
  return `the picture of ${where}`;
}

/**
 * Each stored file a revision's content file names, by id, with the renditions its values need:
 * `w<n>.webp` for `width` and each of `widths`; a film's `<h>.mp4` for each of `heights`, and
 * `poster.webp`, which the service always makes (§7). The same function serves the workspace's fetch and
 * the service's publish, so the two never disagree on what is in use. Sorted, so the list is the
 * same for the same file.
 */
export function mediaInUse(files: { content?: string }): MediaUse[] {
  if (!files.content) return [];
  const variants = new Map<string, Set<string>>();
  const walk = (value: unknown) => {
    if (Array.isArray(value)) for (const v of value) walk(v);
    else if (value && typeof value === "object") {
      const o = value as Record<string, unknown>;
      if (typeof o.asset !== "string") {
        for (const v of Object.values(o)) walk(v);
        return;
      }
      if (o.film && typeof o.film === "object") walk(o.film);
      if (!ASSET_ID.test(o.asset)) return;
      const names = variants.get(o.asset) ?? new Set<string>();
      const sizes = (v: unknown) => (Array.isArray(v) ? v : []).filter(whole);
      if (Array.isArray(o.heights)) {
        for (const h of sizes(o.heights)) names.add(`${h}.mp4`);
        names.add("poster.webp");
      } else for (const w of sizes([o.width, ...sizes(o.widths)])) names.add(`w${w}.webp`);
      variants.set(o.asset, names);
    }
  };
  walk(new YamlEditor(files.content).get([]));
  // Pictures' copies by width, then films' by height, then the poster.
  const rank = (name: string): [number, number] => [
    name.startsWith("w") ? 0 : name.endsWith(".mp4") ? 1 : 2,
    Number.parseInt(name.replace(/^w/, ""), 10) || 0,
  ];
  const order = (a: string, b: string) => {
    const [x, y] = [rank(a), rank(b)];
    return x[0] - y[0] || x[1] - y[1];
  };
  return [...variants.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([asset, names]) => ({ asset, variants: [...names].sort(order) }));
}
