// The public site's menu (docs/design/page-sections.md §4): the pages on the site, in the groups
// `siteNavigation` names, and the group to suggest when many links stand side by side. Read by
// the adapter, which draws it, and by the ux file's check, which has the frames.
import type { ParsedNode } from "yaml";
import type { AuthIR } from "./auth.js";
import type { ParseContext } from "./context.js";
import type { Fix } from "./diagnostics.js";
import type { MenuIR, PageIR, SpecIR } from "./ir.js";
import { humanize, plural } from "./naming.js";
import { pageModels } from "./patterns.js";
import type { UxIR } from "./ux.js";

/** More entries than this side by side, and a group is suggested. */
const MANY_SITE_LINKS = 6;

/** A link of the public site, "page" or "page.section", in its two parts. */
export function siteTarget(link: string): { page: string; section?: string } {
  const [page = "", section] = link.split(".");
  return section ? { page, section } : { page };
}

/** A link as the spec writes it: a page's name, or the page and its section. */
export function writtenLink(link: string): string | { page: string; section: string } {
  const { page, section } = siteTarget(link);
  return section ? { page, section } : page;
}

/** Whether someone can reach the page in the site's frame: public, or with `frame: site`. */
function onSite(page: PageIR, auth: AuthIR, ux?: UxIR): boolean {
  const frame = ux?.pages[page.id]?.frame;
  return (
    (auth.public.pages.includes(page.id) || frame === "site") &&
    frame !== "app" &&
    frame !== "none" &&
    !page.route.includes("$")
  );
}

/** The pages the menu has when the spec says nothing: not the ways in, nor the privacy page. */
export const byDefault = (page: PageIR) =>
  page.pattern.kind !== "landing" && page.pattern.kind !== "legal";

/**
 * The site's menus in order. `main` holds the links that stand alone; every other is a group.
 * Without a `main`, the site's pages no group names stand alone, before the groups.
 */
export function siteMenus(ir: SpecIR, auth: AuthIR, ux?: UxIR): MenuIR[] {
  const here = ir.pages.filter((p) => onSite(p, auth, ux));
  const said = ir.siteNavigation ?? [];
  const menus = said.map((m) => ({
    name: m.name,
    pages: m.pages.filter((link) => here.some((p) => p.id === siteTarget(link).page)),
  }));
  if (!said.some((m) => m.name === "main")) {
    const grouped = new Set(said.flatMap((m) => m.pages));
    const alone = here.filter((p) => byDefault(p) && !grouped.has(p.id)).map((p) => p.id);
    menus.unshift({ name: "main", pages: alone });
  }
  return menus.filter((m) => m.pages.length > 0);
}

/** Where the header's filled button leads, when that is on the site. */
export function siteButton(ir: SpecIR, auth: AuthIR, ux?: UxIR): string | undefined {
  const page = ir.siteButton && siteTarget(ir.siteButton).page;
  return ir.pages.some((p) => p.id === page && onSite(p, auth, ux)) ? ir.siteButton : undefined;
}

/** Pages `siteNavigation` names that the site does not show: not public, or in another frame. */
function offSite(ir: SpecIR, auth: AuthIR, ux: UxIR): { menu: string; page: PageIR }[] {
  const said = [
    ...(ir.siteNavigation ?? []),
    ...(ir.siteButton ? [{ name: "button", pages: [ir.siteButton] }] : []),
  ];
  return said.flatMap((m) =>
    ir.pages
      .filter((p) => m.pages.some((link) => siteTarget(link).page === p.id) && !onSite(p, auth, ux))
      .map((page) => ({ menu: m.name, page })),
  );
}

/**
 * The next group to suggest, when the menu has many entries side by side: the links about one
 * kind of record (its list, its calendar, the page that orders it), the largest such set first.
 * Read from the pages' kinds and models only, never from a name. Nothing is grouped by itself.
 */
function suggestSiteGroup(
  ir: SpecIR,
  auth: AuthIR,
  ux: UxIR,
): { entries: number; fix?: Fix } | undefined {
  const menus = siteMenus(ir, auth, ux);
  const alone = menus.find((m) => m.name === "main")?.pages ?? [];
  const entries = alone.length + menus.filter((m) => m.name !== "main").length;
  if (entries <= MANY_SITE_LINKS) return undefined;
  const sets = new Map<string, string[]>();
  for (const id of alone) {
    const page = ir.pages.find((p) => p.id === id);
    const models = page ? pageModels(page) : [];
    // An order page is about what it sells; a page of several kinds of record is about none.
    const model = page?.pattern.kind === "order" || models.length === 1 ? models[0] : undefined;
    if (model) sets.set(model, [...(sets.get(model) ?? []), id]);
  }
  const [model, pages] = [...sets].sort(([, a], [, b]) => b.length - a.length)[0] ?? ["", []];
  if (pages.length < 2) return { entries };
  const taken = new Set([...ir.navigation, ...(ir.siteNavigation ?? [])].map((m) => m.name));
  const base = plural(model.charAt(0).toLowerCase() + model.slice(1));
  let menu = base;
  for (let n = 2; taken.has(menu) || menu === "main"; n++) menu = `${base}${n}`;
  return { entries, fix: { op: "setSiteNavigation", args: { menu, pages } } };
}

/** What the ux file's check says of the site's menu: pages it cannot show, and a group to make. */
export function checkSiteMenu(
  ctx: ParseContext,
  at: ParsedNode | null,
  ir: SpecIR,
  auth: AuthIR,
  ux: UxIR,
): void {
  for (const { menu, page } of offSite(ir, auth, ux))
    ctx.warning(
      at,
      "site-menu-off-site",
      `The site's menu lists ${page.id} (${menu}), which is not a page of the public site, so it is not shown.`,
      page.route.includes("$")
        ? "It shows one record at a time, so no menu can open it: take it out of siteNavigation."
        : `List it under public.pages in smithable.auth.yml or give it "frame: site", or take it out of siteNavigation.`,
    );
  const many = suggestSiteGroup(ir, auth, ux);
  // A maker who has grouped the menu, and has nothing more alike in it, is not asked again.
  if (!many || (!many.fix && ir.siteNavigation)) return;
  const { menu, pages } = (many.fix?.args ?? {}) as { menu?: string; pages?: string[] };
  ctx.note(
    at,
    "site-menu-groups",
    `The site's menu has ${many.entries} entries side by side; a few named groups are quicker to look through.`,
    many.fix,
    menu && pages
      ? `Apply puts ${pages.join(" and ")} under one heading, "${humanize(menu)}"; rename it with the text menus.${menu}.label. The other links stay as they are.`
      : "Make one with smithable op setSiteNavigation <group> <pages…>; the other links stay as they are.",
  );
}
