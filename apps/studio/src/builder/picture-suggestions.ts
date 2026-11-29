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
  if (!NAME.test(picked.style) || !PICTURE.test(picked.id)) return { why: COULD_NOT };
  try {
    const response = await fetcher(`${PICTURE_LIBRARY_PATH}/${picked.style}/keep`, {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json" },
      body: JSON.stringify({ pictures: [picked.id] }),
    });
    const body = (await response.json().catch(() => undefined)) as
      | Record<string, unknown>
      | undefined;
    if (!response.ok) {
      const reason = typeof body?.reason === "string" ? body.reason : undefined;
      return { why: (reason && REFUSED[reason]) || COULD_NOT };
    }
    const pictures = Array.isArray(body?.pictures) ? body.pictures : [];
    const kept = pictures.find((p) => (p as Record<string, unknown>)?.id === picked.id) as
      | Record<string, unknown>
      | undefined;
    return typeof kept?.asset === "string" && ASSET_ID.test(kept.asset)
      ? { asset: kept.asset }
      : { why: COULD_NOT };
  } catch {
    return { why: COULD_NOT };
  }
}
