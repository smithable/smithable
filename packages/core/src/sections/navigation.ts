import { isSeq, type ParsedNode } from "yaml";
import { mapEntries, type ParseContext, readNameList } from "../context.js";
import type { MenuIR } from "../ir.js";
import { patternInfo } from "../patterns.js";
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
      "The public site's menu: a list of pages, or named groups that each open a short list under their heading, with main for the links that stand alone. Without main, the site's pages no group names stand alone; defaults to every page of the site, side by side.",
    oneOf: menusSchema,
  },
  parse(ctx, node) {
    if (node === undefined) return undefined;
    const menus = readMenus(ctx, "siteNavigation", node);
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
};

function readMenus(ctx: ParseContext, key: string, node: ParsedNode | null): MenuIR[] {
  if (isSeq(node)) return [readMenu(ctx, "main", node)];
  const menus: MenuIR[] = [];
  for (const { key: name, keyNode, value } of mapEntries(ctx, node, `"${key}"`) ?? []) {
    if (!NAME_PATTERN.test(name)) {
      ctx.error(keyNode, "invalid-name", nameRule("menu", name));
      continue;
    }
    menus.push(readMenu(ctx, name, value));
  }
  return menus;
}

function readMenu(
  ctx: ParseContext,
  name: string,
  node: Parameters<typeof readNameList>[1],
): MenuIR {
  const pages: string[] = [];
  for (const { name: page, at } of readNameList(ctx, node, `menu "${name}"`)) {
    ctx.reference("page", page, at);
    if (pages.includes(page)) {
      ctx.warning(at, "duplicate-menu-item", `Page "${page}" appears twice in menu "${name}".`);
    } else {
      pages.push(page);
    }
  }
  return { name, pages };
}
