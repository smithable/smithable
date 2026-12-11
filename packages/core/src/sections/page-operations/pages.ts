// The operations on pages of every pattern (../page-operations.ts): renaming and removing a page,
// and the menus' pages.
import { type AnyOperation, type Operation, OperationError, refTo } from "../../operation.js";
import { NAME_PATTERN, nameRule } from "../names.js";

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
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    if (ir.pages.length === 1) throw new OperationError("An app needs at least one page.");
    spec.removeAndPrune(["pages", page], 0);
    // Out of every menu: a list (the main menu) or named menus.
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
    if (!page) throw new OperationError(`There is no page named "${from}".`);
    if (!NAME_PATTERN.test(to)) throw new OperationError(nameRule("page", to));
    if (to === from) throw new OperationError(`The page is already called ${from}.`);
    if (ir.pages.some((p) => p.id === to)) throw new OperationError(`Page "${to}" already exists.`);
    const ownRoute = spec.has(["pages", from, "route"]);
    // The key, the menus and the landing links are rewritten by applyOperation from the effect,
    // and the companions follow it (companion.ts).
    return [
      { kind: "rename-page", from, to },
      ...(ownRoute ? [] : [{ note: `its address is now /${to}` }]),
    ];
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
    if (unknown.length)
      throw new OperationError(
        `Unknown page${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}.`,
      );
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

/** Operations on pages of every pattern. */
export const pageOperations: AnyOperation[] = [renamePage, removePage];

export const navigationOperations: AnyOperation[] = [setNavigation];
