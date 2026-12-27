// A request the hosting service offers for Smith's box, opened from a link as ?ask=<id>. The
// address carries only the id: the words come from the service, which keeps the list of what may
// be asked, so a link cannot put words in an owner's mouth. They are never sent by Studio.

export const ASKED_PATH = "/_smithable/ask/";

/** Far longer than any offered request; an answer past it is not one. */
const LONGEST = 600;

/** The address's id, when it can be one; anything else is not asked for. */
export function askedId(search: string): string | undefined {
  const id = new URLSearchParams(search).get("ask");
  return id && id.length <= 60 && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) ? id : undefined;
}

/**
 * The box takes offered words when it is empty, or holds exactly them already: React may run the
 * effect that puts them there twice, and the second run is no draft of the person's (T4876).
 */
export const boxTakesAsked = (box: string, offered: string): boolean =>
  box === "" || box === offered;

/**
 * The waiting request to take now, if any: the first one, and only into a box without words, so it
 * never replaces what the person is writing. One that could not be taken (`failed`) is not tried
 * again by itself.
 */
export const nextWaiting = (
  waiting: readonly string[],
  box: string,
  failed?: string,
): string | undefined => (box.trim() || waiting[0] === failed ? undefined : waiting[0]);

type Fetch = (input: string, init?: RequestInit) => Promise<Response>;

/** The service's words for the id, or nothing: no service here, an unknown id, a stale one. */
export async function readAsked(id: string, fetcher: Fetch = fetch): Promise<string | undefined> {
  try {
    // Studio's own host only: a redirect elsewhere must not supply the words.
    const response = await fetcher(ASKED_PATH + id, {
      headers: { accept: "application/json" },
      mode: "same-origin",
      redirect: "error",
    });
    if (!response.ok) return;
    if (!(response.headers.get("content-type") ?? "").includes("application/json")) return;
    const text = ((await response.json()) as { text?: unknown } | null)?.text;
    return typeof text === "string" && text.trim() && text.length <= LONGEST
      ? text.trim()
      : undefined;
  } catch {}
}
