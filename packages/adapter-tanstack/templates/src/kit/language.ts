// Smithable app kit: which language a page is in (docs/design/languages.md §3). A public page's
// language is in its address (/sv/menu; the app's own has no prefix), a signed-in page's is the
// person's choice, kept in a cookie the switch sets. Nothing is guessed from the browser.

/** The cookie the language switch sets. */
export const LANGUAGE_COOKIE = "lang";

/** The app's languages and its public pages' addresses, as the generator writes them. */
export interface Offered {
  main: string;
  others: readonly string[];
  /** The public pages’ addresses, without a prefix: "/" or a route like "/menu" and below. */
  public: readonly string[];
  /** Where the public page at "/" has addresses under it (an article's, a record's): the app's others, a folder of them ending in "/". */
  own?: readonly string[];
}

/** The language a path names by its first segment, and the path without it. */
export function fromPath(pathname: string, offered: Offered): { language?: string; path: string } {
  const [, first = "", ...rest] = pathname.split("/");
  return offered.others.includes(first)
    ? { language: first, path: `/${rest.join("/")}` }
    : { path: pathname };
}

/** Whether an address is `at`, or under it ("/menu" and "/menu/3"; "/api/" has nothing at itself). */
const within = (path: string, at: string) =>
  path === at || path.startsWith(at.endsWith("/") ? at : `${at}/`);

/** Whether a page is public: its address is one of the public pages’, or under one. */
export function isPublic(path: string, { public: pages, own }: Offered): boolean {
  if (pages.some((p) => (p === "/" ? path === "/" : within(path, p)))) return true;
  // The router takes an address in capital letters for the same one.
  return own !== undefined && !own.some((p) => within(path.toLowerCase(), p.toLowerCase()));
}

/** The language a Cookie header (or document.cookie) chose, if it is one the app has (its own too). */
export function cookieLanguage(cookies: string, offered: Offered): string | undefined {
  const value = new RegExp(`(?:^|;\\s*)${LANGUAGE_COOKIE}=([^;]*)`).exec(cookies)?.[1];
  return value && (value === offered.main || offered.others.includes(value)) ? value : undefined;
}

/** A page's language: a public page's by its address, another's by the cookie, else the app's own. */
export function languageOf(pathname: string, cookies: string, offered: Offered): string {
  const { language, path } = fromPath(pathname, offered);
  if (language) return language;
  if (isPublic(path, offered)) return offered.main;
  return cookieLanguage(cookies, offered) ?? offered.main;
}
