// The menu's placement and background as the generated app reads them (T4299): the app's and each
// workspace page's, by route. Nothing is emitted for an app whose ux file says neither, so it is
// generated as before; auto is kept, since it wins over what the app says.
import type { AuthIR, PageIR, SpecIR, UxIR } from "@smithable/core";
import { publicArticles } from "./pages/articles.js";

/** The pages with a frame of their own (landing, onboarding, a public blog) take no workspace menu. */
const ownFrame = (p: PageIR, auth: AuthIR): boolean =>
  p.pattern.kind === "landing" || p.pattern.kind === "onboarding" || publicArticles(p, { auth });

/** The shell's `menuRules` prop as code, or "" when the ux file says nothing of the menu. */
export function menuRulesProp(ir: SpecIR, ux: UxIR, auth: AuthIR): string {
  const pages = Object.fromEntries(
    ir.pages.flatMap((p) => {
      const menu = ux.pages[p.id]?.menu;
      const frame = ux.pages[p.id]?.frame;
      return menu && !ownFrame(p, auth) && frame !== "site" && frame !== "none"
        ? [[p.route, menu]]
        : [];
    }),
  );
  if (!ux.menu && !Object.keys(pages).length) return "";
  return ` menuRules={${JSON.stringify({
    ...(ux.menu ? { app: ux.menu } : {}),
    ...(Object.keys(pages).length ? { pages } : {}),
  })}}`;
}

/** A page's placement as it is here: its own choice, else the app's (an explicit auto wins). */
export const placementOf = (ux: UxIR, page: string): string | undefined =>
  ux.pages[page]?.menu?.placement ?? ux.menu?.placement;

/** The site frame's prop for a page: with its menu part hidden when its placement is none. */
export function siteValue(ux: UxIR, page: string): string {
  return placementOf(ux, page) === "none"
    ? '{ ...site, hidden: [...(site.hidden ?? []), "menu"] }'
    : "site";
}
