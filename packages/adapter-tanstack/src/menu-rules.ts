// The menu's placement and background as the generated shell reads them (T4299): the app's and each
// workspace page's, by route. Nothing is emitted for an app whose ux file says neither, so it is
// generated as before; auto is kept, since it wins over what the app says.
import type { PageIR, SpecIR, UxIR } from "@smithable/core";

type Rule = { placement?: string; tone?: string };

/** The pages with a frame of their own (landing, onboarding, articles) take no workspace menu. */
const ownFrame = (p: PageIR): boolean =>
  p.pattern.kind === "landing" || p.pattern.kind === "onboarding" || p.pattern.kind === "articles";

/** The shell's `menuRules` prop as code, or "" when the ux file says nothing of the menu. */
export function menuRulesProp(ir: SpecIR, ux: UxIR): string {
  const pages = Object.fromEntries(
    ir.pages.flatMap((p) => {
      const menu = ux.pages[p.id]?.menu;
      const frame = ux.pages[p.id]?.frame;
      return menu && !ownFrame(p) && frame !== "site" && frame !== "none"
        ? [[p.route, menu satisfies Rule]]
        : [];
    }),
  );
  if (!ux.menu && !Object.keys(pages).length) return "";
  return ` menuRules={${JSON.stringify({
    ...(ux.menu ? { app: ux.menu } : {}),
    ...(Object.keys(pages).length ? { pages } : {}),
  })}}`;
}

/**
 * Whether a page of the public site draws no menu links: its own placement, else the app's, none.
 * Only a page's own `menu` is known for a landing page; the others take the app's.
 */
export function siteMenuNone(ux: UxIR, page?: string): boolean {
  return (ux.pages[page ?? ""]?.menu?.placement ?? ux.menu?.placement) === "none";
}
