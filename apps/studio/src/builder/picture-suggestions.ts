// The Suggested row of the media library (picture-providers.md §5; T1850): at most twelve licensed
// photographs of the slot's subject, from the styles the hosted service offers this user, with each
// provider's credit. Keep copies the chosen one into the owner's account; the section then places it
// as an asset, and the host reads its sizes and its library origin from the service's record.
// Locally, or on any failure, there are no suggestions. Every answer is checked here.
import { ASSET_ID } from "@smithable/core";

export const PICTURE_LIBRARY_PATH = "/_smithable/picture-library";
export const MOST_SUGGESTED = 12;

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

export interface Credit {
  text: string;
  url?: string;
  perPicture: boolean;
}

export interface Suggestion {
  style: string;
  id: string;
  alt: string;
  /** The photographer, shown when the provider credits each picture. */
  author?: string;
  sourceUrl?: string;
  preview: string;
  credit: Credit;
}

const NAME = /^[a-z0-9][a-z0-9-]{0,31}$/;
const PICTURE = /^[A-Za-z0-9][\w-]{0,79}$/;

const text = (value: unknown) =>
  typeof value === "string" && value.trim() ? value.trim() : undefined;
const link = (value: unknown) => {
  const url = text(value);
  return url && /^https:\/\/[^\s]+$/.test(url) ? url : undefined;
};

async function json(fetcher: Fetch, path: string): Promise<Record<string, unknown> | undefined> {
  const response = await fetcher(path, { headers: { accept: "application/json" } });
  if (!response.ok) return undefined;
  const body = await response.json().catch(() => undefined);
  return body && typeof body === "object" ? (body as Record<string, unknown>) : undefined;
}

/** The licensed photographs of `subject`, at most twelve; none locally or when anything fails. */
export async function readSuggestions(subject: string, fetcher: Fetch = fetch) {
  const wanted = subject.trim().toLowerCase();
  if (!wanted) return [];
  try {
    const list = await json(fetcher, PICTURE_LIBRARY_PATH);
    const styles = Array.isArray(list?.styles) ? list.styles : [];
    const found: Suggestion[] = [];
    for (const value of styles) {
      if (found.length >= MOST_SUGGESTED) break;
      const style = value as Record<string, unknown>;
      const credit = style.credit as Record<string, unknown> | undefined;
      const creditText = text(credit?.text);
      if (style.kind !== "photograph" || typeof style.id !== "string" || !NAME.test(style.id))
        continue;
      if (!creditText) continue;
      const own: Credit = {
        text: creditText,
        ...(link(credit?.url) ? { url: link(credit?.url) } : {}),
        perPicture: credit?.perPicture === true,
      };
      const listing = await json(fetcher, `${PICTURE_LIBRARY_PATH}/${style.id}`);
      const pictures = Array.isArray(listing?.pictures) ? listing.pictures : [];
      for (const item of pictures) {
        if (found.length >= MOST_SUGGESTED) break;
        const p = item as Record<string, unknown>;
        if (typeof p.id !== "string" || !PICTURE.test(p.id)) continue;
        if (text(p.subject)?.toLowerCase() !== wanted) continue;
        const author = own.perPicture ? text(p.author) : undefined;
        const sourceUrl = own.perPicture ? link(p.sourceUrl) : undefined;
        found.push({
          style: style.id,
          id: p.id,
          alt: text(p.alt) ?? wanted,
          ...(author ? { author } : {}),
          ...(sourceUrl ? { sourceUrl } : {}),
          preview: `${PICTURE_LIBRARY_PATH}/${style.id}/${p.id}/w480.webp`,
          credit: own,
        });
      }
    }
    return found;
  } catch {
    return [];
  }
}

/** Why a Keep was refused, in the owner's words. */
const REFUSED: Record<string, string> = {
  "not-offered": "That picture is no longer offered.",
  "account-full": "Your library is full: delete a file first.",
  busy: "The library is busy: try again in a moment.",
};
const COULD_NOT = "The picture could not be kept: try again.";

/** Copies one suggestion into the owner's library: its asset id, or why not. */
export async function keepSuggestion(
  picked: Pick<Suggestion, "style" | "id">,
  fetcher: Fetch = fetch,
): Promise<{ asset: string } | { why: string }> {
  const kept = await keepPictures(picked.style, [picked.id], fetcher);
  return "why" in kept ? kept : { asset: kept.assets[picked.id] as string };
}

/** Copies pictures of one style into the owner's library in one Keep: an asset for each, or why not. */
export async function keepPictures(
  style: string,
  ids: string[],
  fetcher: Fetch = fetch,
): Promise<{ assets: Record<string, string> } | { why: string }> {
  if (!NAME.test(style) || !ids.length || !ids.every((id) => PICTURE.test(id)))
    return { why: COULD_NOT };
  try {
    const response = await fetcher(`${PICTURE_LIBRARY_PATH}/${style}/keep`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ pictures: ids }),
    });
    const body = (await response.json().catch(() => undefined)) as
      | Record<string, unknown>
      | undefined;
    if (!response.ok) {
      const reason = typeof body?.reason === "string" ? body.reason : undefined;
      return { why: (reason && Object.hasOwn(REFUSED, reason) && REFUSED[reason]) || COULD_NOT };
    }
    const pictures = Array.isArray(body?.pictures) ? body.pictures : [];
    const assets: Record<string, string> = Object.create(null);
    for (const p of pictures as Record<string, unknown>[]) {
      if (typeof p?.id === "string" && typeof p.asset === "string" && ASSET_ID.test(p.asset))
        assets[p.id] = p.asset;
    }
    // Every picture asked for, or none placed.
    return ids.every((id) => Object.hasOwn(assets, id)) ? { assets } : { why: COULD_NOT };
  } catch {
    return { why: COULD_NOT };
  }
}

/** A section picture the look wizard swaps (the host's `slots`, picture-providers.md §5.1). */
export interface LibrarySlot {
  page: string;
  section: string;
  item?: number;
  file?: string;
  alt?: string;
  subject: string;
  style?: string;
  was: string;
}

/** A licensed style with a picture for every slot's subject: the one it would place for each. */
export interface LicensedStyle {
  id: string;
  name: string;
  credit: Credit;
  picks: Map<string, { id: string; alt: string; author?: string }>;
}

const subjectOf = (slot: LibrarySlot) => slot.subject.trim().toLowerCase();

/** Whether the style has a picture for every slot, as they are now. */
export const covers = (style: LicensedStyle, slots: LibrarySlot[]) =>
  slots.length > 0 && slots.every((s) => style.picks.has(subjectOf(s)));

/** The licensed styles that can dress every slot; none locally, with no slot, or on any failure. */
export async function licensedStyles(
  slots: LibrarySlot[],
  fetcher: Fetch = fetch,
): Promise<LicensedStyle[]> {
  const subjects = [...new Set(slots.map(subjectOf))];
  if (!subjects.length) return [];
  try {
    const list = await json(fetcher, PICTURE_LIBRARY_PATH);
    const styles = Array.isArray(list?.styles) ? list.styles : [];
    const found: LicensedStyle[] = [];
    for (const value of styles) {
      const style = value as Record<string, unknown>;
      const credit = style.credit as Record<string, unknown> | undefined;
      const creditText = text(credit?.text);
      if (style.kind !== "photograph" || typeof style.id !== "string" || !NAME.test(style.id))
        continue;
      if (!creditText) continue;
      const listing = await json(fetcher, `${PICTURE_LIBRARY_PATH}/${style.id}`);
      const picks: LicensedStyle["picks"] = new Map();
      const perPicture = credit?.perPicture === true;
      for (const item of Array.isArray(listing?.pictures) ? listing.pictures : []) {
        const p = item as Record<string, unknown>;
        const subject = text(p.subject)?.toLowerCase();
        if (typeof p.id !== "string" || !PICTURE.test(p.id) || !subject) continue;
        const author = perPicture ? text(p.author) : undefined;
        // A provider that credits each picture: one without its photographer is not offered.
        if (perPicture && !author) continue;
        if (subjects.includes(subject) && !picks.has(subject))
          picks.set(subject, {
            id: p.id,
            alt: text(p.alt) ?? subject,
            ...(author ? { author } : {}),
          });
      }
      // A style is offered only when it has every subject: no app is left half dressed.
      if (!subjects.every((s) => picks.has(s))) continue;
      found.push({
        id: style.id,
        name: text(style.name) ?? style.id,
        credit: {
          text: creditText,
          ...(link(credit?.url) ? { url: link(credit?.url) } : {}),
          perPicture,
        },
        picks,
      });
    }
    return found;
  } catch {
    return [];
  }
}

/** The style every slot shows, if they all show one. */
export const slotsStyle = (slots: LibrarySlot[]) => {
  const style = slots[0]?.style;
  return style && slots.every((s) => s.style === style) ? style : undefined;
};

const place = (slot: LibrarySlot) => ({
  page: slot.page,
  section: slot.section,
  ...(slot.item !== undefined ? { item: slot.item } : {}),
  was: slot.was,
});

/** The pictures the style places in these slots, each once: what one Keep asks for. */
export const pickedIds = (style: LicensedStyle, slots: LibrarySlot[]) => [
  ...new Set(slots.map((s) => style.picks.get(subjectOf(s))?.id).filter((id) => id !== undefined)),
];

/** One batch step per slot, placing the kept pictures (`assets` by picture id). */
export function swapSteps(
  slots: LibrarySlot[],
  style: LicensedStyle,
  assets: Record<string, string>,
) {
  return slots.map((slot) => {
    const pick = style.picks.get(subjectOf(slot)) as { id: string; alt: string };
    return {
      op: "setSectionPicture",
      args: { ...place(slot), asset: assets[pick.id], alt: pick.alt },
    };
  });
}

/** The way back: each licensed slot shows its placed file again; one without a file stays. */
export function backSteps(slots: LibrarySlot[]) {
  return slots
    .filter((slot) => slot.style && slot.file)
    .map((slot) => ({
      op: "setSectionPicture",
      args: { ...place(slot), src: `images/${slot.file}`, ...(slot.alt ? { alt: slot.alt } : {}) },
    }));
}
