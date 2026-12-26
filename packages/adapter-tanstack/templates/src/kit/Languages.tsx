// Smithable app kit: an app in several languages (docs/design/languages.md §3): each public
// page tells search engines of its other versions, and a switch goes to the same page in
// another language, its search and filters kept; on a signed-in page it keeps the choice, with
// the person when signed in, and shows the page again.
import { useRouterState } from "@tanstack/react-router";
import { OFFERED } from "#/generated/languages";
import { saveLanguage } from "#/generated/my-language";
import { isPublic, LANGUAGE_COOKIE } from "./language";
import { language, w } from "./words";

/** A path in a language: the app's own has no prefix. */
const inLanguage = (code: string, path: string) =>
  code === OFFERED.main ? path : `/${code}${path === "/" ? "" : path}`;

/** A language's name in itself: "Svenska", "English". */
const nameOf = (code: string) => {
  const name = new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
  return name.charAt(0).toLocaleUpperCase(code) + name.slice(1);
};

/** The page's other versions, for search engines: each language and the default. */
export function Alternates({ path }: { path: string }) {
  if (!isPublic(path, OFFERED)) return null;
  return (
    <>
      {[OFFERED.main, ...OFFERED.others].map((code) => (
        <link key={code} rel="alternate" hrefLang={code} href={inLanguage(code, path)} />
      ))}
      <link rel="alternate" hrefLang="x-default" href={path} />
    </>
  );
}

/** The other languages, each a link to this page in it. */
export function LanguageSwitch({ path }: { path: string }) {
  const now = language();
  const others = [OFFERED.main, ...OFFERED.others].filter((code) => code !== now);
  const open = isPublic(path, OFFERED);
  // The drawn page's search part ("?q=soup"): its search, filters and order go along.
  const search = useRouterState({
    select: ({ resolvedLocation, location }) => (resolvedLocation ?? location).searchStr,
  });
  return (
    <nav aria-label={w.language} data-kit="languages" className="px-5 py-3 text-right text-sm">
      {others.map((code) => (
        <a
          key={code}
          lang={code}
          hrefLang={code}
          href={(open ? inLanguage(code, path) : path) + search}
          onClick={(event) => {
            // A signed-in page keeps its address: the choice is the cookie's, and the person's
            // own (their other browsers and their mails), kept before the page is shown again.
            document.cookie = `${LANGUAGE_COOKIE}=${code}; path=/; max-age=31536000; samesite=lax`;
            if (open) return;
            event.preventDefault();
            void saveLanguage({ data: code })
              .catch(() => undefined)
              .then(() => location.assign(path + search));
          }}
          className="ml-4 underline-offset-4 hover:underline"
        >
          {nameOf(code)}
        </a>
      ))}
    </nav>
  );
}
