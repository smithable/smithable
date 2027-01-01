// The operations on pages of every pattern (../page-operations.ts): renaming and removing a page,
// and the menus' pages.

import { LANGUAGES } from "../../content.js";
import type { PageIR, SpecIR } from "../../ir.js";
import { kebab, listed } from "../../naming.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../../operation.js";
import { linkedSections } from "../../patterns/sections.js";
import { called, noSection, noSuch, taken, unknownPages } from "../../plain.js";
import { byDefault, siteTarget, writtenLink } from "../../site-menu.js";
import { nearOrNames } from "../../suggest.js";
import { ASKED_SCHEMA } from "../asked.js";
import { NAME_PATTERN, nameRule } from "../names.js";
import { sectionsPath } from "./shared.js";

const removePage: Operation<{ page: string }> = {
  name: "removePage",
  sets: ["smithable.yml:pages.*"],
  summary: "Remove a page, from the menus too. Its records and their data stay.",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: { page: refTo({ ref: "page", label: "Page" }) },
  },
  positional: ["page"],
  describe: ({ page }) => `Remove page ${page}`,
  destructive: () => false,
  apply({ spec }, { page }, ir) {
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    if (ir.pages.length === 1) throw new OperationError("An app needs at least one page.");
    spec.removeAndPrune(["pages", page], 0);
    // Out of every menu of the app: a list (the main menu) or named menus. The site's follows by
    // itself (sections/navigation.ts), since a section taken away leaves it too.
    const navigation = spec.get(["navigation"]);
    if (Array.isArray(navigation))
      spec.set(
        ["navigation"],
        (navigation as string[]).filter((p) => p !== page),
      );
    else if (navigation && typeof navigation === "object")
      for (const [menu, pages] of Object.entries(navigation as Record<string, string[]>))
        if (pages.includes(page))
          spec.set(
            ["navigation", menu],
            pages.filter((p) => p !== page),
          );
    // Its texts and presentation go with it (the companions follow the effect).
    return [{ kind: "remove-page", page }];
  },
};

const renamePage: Operation<{ from: string; to: string }> = {
  name: "renamePage",
  summary:
    "Rename a page. Its menus, grants, texts and look follow; without a route of its own, its address becomes / plus the new name.",
  schema: {
    type: "object",
    required: ["from", "to"],
    additionalProperties: false,
    properties: {
      from: refTo({ ref: "page", label: "Page" }),
      to: { type: "string", description: "The new name, like invoices." },
    },
  },
  positional: ["from", "to"],
  describe: ({ from, to }) => `Rename page ${from} to ${to}`,
  destructive: () => false,
  apply({ spec }, { from, to }, ir) {
    const page = ir.pages.find((p) => p.id === from);
    if (!page) throw noSuch("page", from, ir);
    if (!NAME_PATTERN.test(to)) throw new OperationError(nameRule("page", to));
    if (to === from) throw new OperationError(`The page is already called ${from}.`);
    if (ir.pages.some((p) => p.id === to)) throw taken("page", to);
    const now = spec.has(["pages", from, "route"]) ? page.route : `/${kebab(to)}`;
    // The key, the menus and the landing links are rewritten by applyOperation from the effect,
    // and the companions follow it (companion.ts).
    return [
      { kind: "rename-page", from, to },
      ...(now === page.route ? [] : moved(page.route, now)),
    ];
  },
};

/** A page at another address: what is written of the old one follows, what is outside cannot. */
const moved = (was: string, now: string) => [
  { kind: "move-page" as const, was, now },
  { note: `its address is now ${now}, and links from elsewhere to ${was} no longer find it` },
];

const setRoute: Operation<{ page: string; route?: string }> = {
  name: "setRoute",
  sets: ["smithable.yml:pages.*.route"],
  summary:
    "Set a page's address, like /contact, or let it follow the page's name again (no address). Links to it in the app follow; the old address stops working.",
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      route: {
        type: "string",
        description: "Its address, e.g. /contact; left out, / plus the page name.",
      },
    },
  },
  positional: ["page", "route"],
  describe: ({ page, route }) => `Set page ${page}'s address to ${route ?? `/${kebab(page)}`}`,
  destructive: () => false,
  apply({ spec }, { page: id, route }, ir) {
    const page = ir.pages.find((p) => p.id === id);
    if (!page) throw noSuch("page", id, ir);
    const now = route ?? `/${kebab(id)}`;
    const own = ["pages", id, "route"];
    // The address its name gives may be said, so that a later rename keeps it.
    if (now === page.route && spec.has(own) === (route !== undefined))
      throw new OperationError(`The page is already at ${now}.`);
    const other = ir.pages.find((p) => p.route === now && p.id !== id);
    if (other)
      throw new OperationError(`The address ${now} is the page "${other.id}"'s.`, {
        hint: "Choose another address.",
        plain: `The address ${now} is taken by the page ${called(other.id)}. Choose another one.`,
      });
    // The app's own addresses and those a page's records take are refused by the spec's check.
    if (route === undefined) spec.removeAndPrune(own, 0);
    else spec.put(own, route);
    return now === page.route ? [] : moved(page.route, now);
  },
};

const setNavigation: Operation<{ menu: string; pages: string[] }> = {
  name: "setNavigation",
  summary:
    "Set which pages a menu shows, in order. The list replaces the menu: include every page that stays.",
  sets: ["smithable.yml:navigation", "smithable.yml:navigation.*"],
  schema: {
    type: "object",
    required: ["menu", "pages"],
    additionalProperties: false,
    properties: {
      menu: refTo({ ref: "menu", label: "Menu" }),
      pages: refTo({ ref: "page", label: "Pages" }, {}, true),
    },
  },
  positional: ["menu", "...pages"],
  describe: ({ menu, pages }, ir) => {
    // A page that leaves the menu is easy to miss in a list: name it.
    const before = ir.navigation.find((m) => m.name === menu)?.pages ?? [];
    const dropped = before.filter((p) => !pages.includes(p));
    return `Set the ${menu} menu to ${pages.join(", ")}${dropped.length ? ` (no longer in it: ${dropped.join(", ")})` : ""}`;
  },
  destructive: () => false,
  apply({ spec }, { menu, pages }, ir) {
    const unknown = pages.filter((p) => !ir.pages.some((page) => page.id === p));
    if (unknown.length) throw unknownPages(unknown, ir);
    const navigation = spec.get(["navigation"]);
    if (menu === "main" && (navigation === undefined || Array.isArray(navigation))) {
      if (navigation === undefined) spec.add([], "navigation", pages);
      else spec.set(["navigation"], pages);
    } else if (navigation === undefined) {
      // The implicit main menu (every page) becomes explicit next to the new menu.
      spec.add([], "navigation", { main: ir.pages.map((p) => p.id), [menu]: pages });
    } else if (Array.isArray(navigation)) {
      // Turn the single main menu into named menus.
      spec.set(["navigation"], { main: navigation as string[], [menu]: pages });
    } else spec.put(["navigation", menu], pages);
    return [];
  },
};

/** Refuses a link to a page the app has not, or to a section no link can lead to. */
function checkLinks(links: string[], ir: SpecIR): void {
  const unknown = links.map((l) => siteTarget(l).page).filter((p) => !pageOf(p, ir));
  if (unknown.length) throw unknownPages(unknown, ir);
  for (const link of links) {
    const { page, section } = siteTarget(link);
    const names = linkedSections(pageOf(page, ir) as PageIR);
    if (section && !names.includes(section))
      throw new OperationError(`Page "${page}" has no section "${section}" a link can lead to.`, {
        hint: nearOrNames(section, names, `sections of ${page}`),
      });
  }
}
const pageOf = (id: string, ir: SpecIR) => ir.pages.find((p) => p.id === id);

const setSiteNavigation: Operation<{ menu: string; pages?: string[] }> = {
  name: "setSiteNavigation",
  summary:
    "Group links of the public site's menu: the named group opens a list of these pages, in order; main is the links that stand alone. A page's name, or page.section for a part of one, like home.prices to take visitors straight to the prices on a long page. The list replaces the group; a page in another group moves; no pages takes the group away. Its heading is the text menus.<group>.label.",
  sets: ["smithable.yml:siteNavigation", "smithable.yml:siteNavigation.**"],
  schema: {
    type: "object",
    required: ["menu"],
    additionalProperties: false,
    properties: {
      menu: refTo({ ref: "siteMenu", label: "Group" }),
      pages: refTo({ ref: "page", label: "Pages" }, {}, true),
    },
  },
  positional: ["menu", "...pages"],
  describe: ({ menu, pages = [] }, ir) => {
    const now = ir.siteNavigation ?? [];
    // Without `main` every page no group names stands alone, so saying it, or no more, moves others.
    if (menu === "main" && !pages.length) {
      const gone = (now.find((m) => m.name === "main")?.pages ?? []).filter(
        (p) => !ir.pages.some((page) => page.id === p && byDefault(page)),
      );
      return `Take main out of the site menu: every page of the site that no group names stands on its own${gone.length ? ` (no longer in the menu: ${gone.join(", ")})` : ""}`;
    }
    if (menu === "main" && !now.some((m) => m.name === "main"))
      return `Set the site menu's main to ${pages.join(", ")}: no other page stands on its own`;
    const dropped = (now.find((m) => m.name === menu)?.pages ?? []).filter(
      (p) => !pages.includes(p),
    );
    // With `main` said the menu is exactly what is listed: a page that leaves its group is gone.
    // Without it the page stands alone, but for the kinds that come in only when listed.
    const listed = now.some((m) => m.name === "main");
    const alone = dropped.filter(
      (p) => !listed && ir.pages.some((page) => page.id === p && byDefault(page)),
    );
    const gone = dropped.filter((p) => !alone.includes(p));
    const left = [
      alone.length ? `on its own again: ${alone.join(", ")}` : "",
      gone.length
        ? `${menu === "main" ? "no longer on its own" : "no longer in the menu"}: ${gone.join(", ")}`
        : "",
    ].filter(Boolean);
    return `${pages.length ? `Set the site menu's ${menu} to ${pages.join(", ")}` : `Take ${menu} out of the site menu`}${left.length ? ` (${left.join("; ")})` : ""}`;
  },
  destructive: () => false,
  apply({ spec, content, translations }, { menu, pages = [] }, ir) {
    if (!NAME_PATTERN.test(menu)) throw new OperationError(nameRule("menu", menu));
    checkLinks(pages, ir);
    if (menu === "button" && ir.siteButton)
      throw new OperationError(
        "button is the header's filled button here: give the group another name, or take the button away first (setSiteButton none).",
      );
    const now = ir.siteNavigation ?? [];
    if (!pages.length && !now.some((m) => m.name === menu))
      throw new OperationError(`The site menu has no group named "${menu}".`, {
        hint: nearOrNames(
          menu,
          now.map((m) => m.name),
          "menu groups",
        ),
      });
    // A list is the links that stand alone: named, so that a group can stand beside it.
    const list = spec.get(["siteNavigation"]);
    if (Array.isArray(list)) {
      if (menu === "main" && pages.length) {
        spec.set(["siteNavigation"], pages.map(writtenLink));
        return [];
      }
      spec.set(["siteNavigation"], { main: list as string[] });
    }
    for (const other of now)
      if (other.name !== menu && other.pages.some((p) => pages.includes(p))) {
        const rest = other.pages.filter((p) => !pages.includes(p));
        // An emptied main stays said: without it every other page of the site would come in.
        if (other.name === "main") spec.put(["siteNavigation", "main"], rest.map(writtenLink));
        else setGroup(other.name, rest);
      }
    setGroup(menu, pages);
    return [];

    function setGroup(name: string, listed: string[]) {
      if (listed.length) return spec.put(["siteNavigation", name], listed.map(writtenLink));
      spec.removeAndPrune(["siteNavigation", name], 0);
      // Its heading goes with it, unless a menu of the app has the same name.
      if (ir.navigation.some((m) => m.name === name)) return;
      for (const texts of [content, ...LANGUAGES.map((l) => translations.get(l))])
        if (texts?.has(["menus", name])) texts.removeAndPrune(["menus", name], 0);
    }
  },
};

const setSiteButton: Operation<{ page: string; section?: string }> = {
  name: "setSiteButton",
  summary:
    "Give the public site's header one filled button, beside its menu: the page it opens, or a section of that page; none takes it away. Its label is the text menus.button.label. Use it when there is one main thing for visitors to do, such as book a class. Choose a destination already on the public site. Never widen access for a button.",
  sets: ["smithable.yml:siteNavigation.button", "smithable.yml:siteNavigation.button.**"],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }, { description: "The page it opens, or none." }),
      section: refTo(
        { ref: "section", page: "page", label: "Section" },
        { description: "The section of that page it leads to; its top when not said." },
      ),
    },
  },
  positional: ["page", "section"],
  describe: ({ page, section }) =>
    page === "none"
      ? "Take the filled button out of the site's header"
      : `Set the site header's filled button to ${section ? `the ${section} section of ${page}` : page}`,
  destructive: () => false,
  apply({ spec }, { page, section }, ir) {
    const at = ["siteNavigation", "button"];
    if (page === "none") {
      if (section)
        throw new OperationError(`"none" takes the button away: name no section with it.`);
      if (!ir.siteButton) throw new OperationError("The site's header has no filled button.");
      spec.removeAndPrune(at, 0);
      return [];
    }
    const link = section ? `${page}.${section}` : page;
    checkLinks([link], ir);
    if (ir.siteNavigation?.some((m) => m.name === "button"))
      throw new OperationError(
        "The site's menu has a group named button: move its pages to a group of another name first (setSiteNavigation).",
      );
    // A list is the links that stand alone: named, so that the button can stand beside it.
    const list = spec.get(["siteNavigation"]);
    if (Array.isArray(list)) spec.set(["siteNavigation"], { main: list });
    spec.put(at, writtenLink(link));
    return [];
  },
};

/** Operations on pages of every pattern. */
const setPageInput: Operation<{
  page: string;
  section?: string;
  input: Record<string, string | { type: string; address: false }>;
}> = {
  name: "setPageInput",
  sets: [
    "smithable.yml:pages.*.input",
    "smithable.yml:pages.*.input.*",
    "smithable.yml:pages.*.input.*.address",
    "smithable.yml:pages.*.input.*.type",
    "smithable.yml:pages.*.landing.*.input",
    "smithable.yml:pages.*.landing.*.input.*",
    "smithable.yml:pages.*.landing.*.input.*.address",
    "smithable.yml:pages.*.landing.*.input.*.type",
    "smithable.yml:pages.*.sections.*.input",
    "smithable.yml:pages.*.sections.*.input.*",
    "smithable.yml:pages.*.sections.*.input.*.address",
    "smithable.yml:pages.*.sections.*.input.*.type",
  ],
  summary:
    "Set what a page of your own, or a section of your own, can be asked in the page's address (a day, a search, a choice): its load is given the values. An empty input takes it away. A list with search and filters comes first: it needs no code.",
  schema: {
    type: "object",
    required: ["page", "input"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      section: refTo(
        { ref: "section", page: "page", label: "Section" },
        { description: "The section of your own that is asked; left out, the page itself." },
      ),
      input: {
        ...ASKED_SCHEMA,
        description:
          'Every input by its name, each optional: string, int, decimal, date, bool or a choice, e.g. { "day": "date", "status": "open | closed" }. A choice kept in the browser, which no link may make: { "adults": { "type": "bool", "address": false } }.',
      },
    },
  },
  positional: ["page", "...input"],
  describe: ({ page, section, input }) => {
    const of = section ? `the ${section} section of page ${page}` : `page ${page}`;
    const names = Object.keys(input);
    return names.length ? `Let ${of} be asked ${listed(names, "and")}` : `Ask ${of} nothing`;
  },
  destructive: () => false,
  apply({ spec }, { page: id, section: name, input }, ir) {
    const page = ir.pages.find((p) => p.id === id);
    if (!page) throw noSuch("page", id, ir);
    const section = name === undefined ? undefined : page.sections.find((s) => s.name === name);
    if (name !== undefined && !section) throw noSection(id, name, ir);
    if (section ? !section.component : page.pattern.kind !== "custom")
      throw new OperationError(
        `Only a page or section of your own ("custom") has an input; ${section ? `the "${name}" section` : `page "${id}"`} is not one.`,
        {
          hint: "A list is searched and filtered without code: search and filters on its page.",
          plain:
            "Only a page or section written in code can be asked something this way. A list has its own search and filters.",
        },
      );
    const at = name === undefined ? ["pages", id] : [...sectionsPath(page), name];
    spec.put([...at, "input"], Object.keys(input).length ? input : undefined);
    return [];
  },
};

export const pageOperations: AnyOperation[] = [renamePage, setRoute, setPageInput, removePage];

export const navigationOperations: AnyOperation[] = [setNavigation];

export const siteNavigationOperations: AnyOperation[] = [setSiteNavigation, setSiteButton];
