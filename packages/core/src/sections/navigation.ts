import { isMap, isSeq, type ParsedNode } from "yaml";
import {
  type At,
  checkKeys,
  mapEntries,
  type ParseContext,
  readNameList,
  readString,
} from "../context.js";
import type { MenuIR, PageIR } from "../ir.js";
import { linkedSections } from "../patterns/sections.js";
import { patternInfo } from "../patterns.js";
import { missingIn } from "../plain.js";
import type { SpecSection } from "../section.js";
import { NAME_PATTERN, nameRule } from "./names.js";
import { navigationOperations, siteNavigationOperations } from "./page-operations.js";

const pageList = { type: "array", items: { type: "string" }, uniqueItems: true };
const menusSchema = [
  pageList,
  {
    type: "object",
    propertyNames: { pattern: NAME_PATTERN.source },
    additionalProperties: pageList,
  },
];

/** Where a link of the public site leads: a page, or a section of one, as a section's button. */
const siteTarget = {
  oneOf: [
    { type: "string" },
    {
      type: "object",
      properties: {
        page: { type: "string", description: "The page the section is on." },
        section: { type: "string", description: "The section of that page the link leads to." },
      },
      required: ["page", "section"],
      additionalProperties: false,
    },
  ],
};
const siteLinks = { type: "array", items: siteTarget, uniqueItems: true };

export const navigationSection: SpecSection<"navigation"> = {
  key: "navigation",
  required: false,
  operations: navigationOperations,
  schema: {
    description:
      "Menus: a list of pages (the main menu), or named menus. Defaults to all pages but landing, onboarding, legal and order pages, in order.",
    oneOf: menusSchema,
  },
  parse(ctx, node, parsed) {
    // By default every page is in the main menu, except the kinds that are not menu entries (inMenu).
    if (node === undefined)
      return [
        {
          name: "main",
          pages: (parsed.pages ?? []).filter((p) => patternInfo(p).inMenu).map((p) => p.id),
        },
      ];
    return readMenus(ctx, "navigation", node);
  },
};

/** The public site's menu, in `navigation`'s own form (docs/design/page-sections.md §4). */
export const siteNavigationSection: SpecSection<"siteNavigation"> = {
  key: "siteNavigation",
  required: false,
  operations: siteNavigationOperations,
  schema: {
    description:
      "The public site's menu: a list of pages, or named groups that each open a short list under their heading, with main for the links that stand alone. Without main, the site's pages no group names stand alone; defaults to every page of the site, side by side. A link is a page or a section of one ({ page: home, section: prices }).",
    oneOf: [
      siteLinks,
      {
        type: "object",
        propertyNames: { pattern: NAME_PATTERN.source },
        properties: {
          button: {
            description:
              "The header's one filled button: the page it opens, or a section of one. A list is a group named button.",
            oneOf: [...siteTarget.oneOf, siteLinks],
          },
        },
        additionalProperties: siteLinks,
      },
    ],
  },
  parse(ctx, node, parsed) {
    if (node === undefined) return undefined;
    const link = (item: At) => readLink(ctx, item, parsed.pages ?? []);
    const menus = readMenus(ctx, "siteNavigation", node, link, (at) => {
      parsed.siteButton = link(at);
    });
    // A button alone says nothing of the menu, which stays as it is unsaid.
    if (parsed.siteButton && !menus.length) return undefined;
    const seen = new Map<string, string>();
    for (const menu of menus)
      for (const page of menu.pages) {
        const first = seen.get(page);
        if (first)
          ctx.warning(
            node,
            "duplicate-menu-item",
            `Page "${page}" is in the site menu's "${first}" and in its "${menu.name}".`,
          );
        else seen.set(page, menu.name);
      }
    return menus;
  },
  // A page or a section taken away leaves the menu, and the button that led there.
  follow(spec, effect) {
    if (effect.kind !== "remove-page" && effect.kind !== "remove-section") return undefined;
    const gone = (link: unknown) => {
      const { page, section } =
        typeof link === "string" ? { page: link, section: undefined } : (link as Target);
      return page === effect.page && (effect.kind === "remove-page" || section === effect.section);
    };
    const said = spec.get(["siteNavigation"]);
    if (Array.isArray(said)) {
      if (said.some(gone))
        spec.set(
          ["siteNavigation"],
          said.filter((link) => !gone(link)),
        );
    } else if (said && typeof said === "object")
      for (const [name, links] of Object.entries(said))
        if (!Array.isArray(links)) {
          if (links && gone(links)) spec.removeAndPrune(["siteNavigation", name], 0);
        } else if (links.some(gone))
          spec.set(
            ["siteNavigation", name],
            links.filter((link) => !gone(link)),
          );
    return undefined;
  },
};

interface Target {
  page?: string;
  section?: string;
}

/** A link of the public site: a page's id, or "page.section". */
function readLink(ctx: ParseContext, node: At, pages: PageIR[]): string | undefined {
  if (!isMap(node)) {
    const page = readString(ctx, node, "A link of the site's menu");
    if (page !== undefined) ctx.reference("page", page, node);
    return page;
  }
  const entries = mapEntries(ctx, node, "a link") ?? [];
  checkKeys(ctx, entries, "a link of the site's menu", { allowed: ["page", "section"] });
  const said = new Map(entries.map((e) => [e.key, e.value]));
  if (!said.has("page") || !said.has("section")) {
    ctx.error(
      node,
      "invalid-value",
      "A link to a part of a page names both: { page: home, section: contact }.",
    );
    return undefined;
  }
  const page = readString(ctx, said.get("page") as At, `"page" of a link`);
  const section = readString(ctx, said.get("section") as At, `"section" of a link`);
  if (page === undefined || section === undefined) return undefined;
  ctx.reference("page", page, said.get("page") as At);
  const target = pages.find((p) => p.id === page);
  const names = target ? linkedSections(target) : [];
  if (target && !names.includes(section)) {
    ctx.error(
      said.get("section") as At,
      "unknown-section",
      `Page "${page}" has no section "${section}" a link can lead to.`,
      ...missingIn(page, "section", section, names),
    );
    return undefined;
  }
  return `${page}.${section}`;
}

function readMenus(
  ctx: ParseContext,
  key: string,
  node: ParsedNode | null,
  link?: (item: At) => string | undefined,
  button?: (at: At) => void,
): MenuIR[] {
  if (isSeq(node)) return [readMenu(ctx, "main", node, link)];
  const menus: MenuIR[] = [];
  for (const { key: name, keyNode, value } of mapEntries(ctx, node, `"${key}"`) ?? []) {
    if (!NAME_PATTERN.test(name)) {
      ctx.error(keyNode, "invalid-name", nameRule("menu", name));
      continue;
    }
    // One target, never a list: an app may have a group of this name.
    if (button && name === "button" && !isSeq(value)) button(value);
    else menus.push(readMenu(ctx, name, value, link));
  }
  return menus;
}

function readMenu(
  ctx: ParseContext,
  name: string,
  node: Parameters<typeof readNameList>[1],
  link?: (item: At) => string | undefined,
): MenuIR {
  const pages: string[] = [];
  const listed =
    link && isSeq(node)
      ? (node.items as ParsedNode[]).flatMap((at) => {
          const page = link(at);
          return page === undefined ? [] : [{ name: page, at }];
        })
      : readNameList(ctx, node, `menu "${name}"`);
  for (const { name: page, at } of listed) {
    if (!link) ctx.reference("page", page, at);
    if (pages.includes(page)) {
      ctx.warning(at, "duplicate-menu-item", `Page "${page}" appears twice in menu "${name}".`);
    } else {
      pages.push(page);
    }
  }
  return { name, pages };
}
