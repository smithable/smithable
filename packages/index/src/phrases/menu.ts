import { kebab, USER_MODEL } from "@smithable/core";
import { modelFor, pageFor } from "./concepts.js";
import type { Rule, Scope } from "./rule.js";
import { key, list, plural } from "./words.js";

const menuFor = (scope: Scope, name?: string) => {
  const menus = scope.ir.navigation;
  if (name) return menus.find((m) => m.name === key(name).replace(/ /g, ""));
  return menus.length === 1 ? menus[0] : menus.find((m) => m.name === "main");
};

export const MENU_RULES: Rule[] = [
  {
    // "add a page for orders, and show it in the menu"
    name: "add page",
    match(text, scope) {
      const m =
        /^add (?:a |an )?(?:page|list|screen|view) (?:for|of|listing|showing) (?<model>.+?)(?:,? (?:and )?(?:show|put|add|list) it (?:in|to|on) the (?:main )?menu)?$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      const model = modelFor(scope.ir, m.groups.model ?? "");
      if (!model || model.name === USER_MODEL) return null;
      if (scope.ir.pages.some((p) => p.pattern.kind === "crud" && p.pattern.model === model.name))
        return null;
      const words = kebab(model.name).split("-");
      const page = [...words.slice(0, -1), plural(words.at(-1) ?? "")].join("-");
      if (scope.ir.pages.some((p) => p.id === page)) return null;
      return [{ op: "addPage", args: { page, model: model.name } }];
    },
  },
  {
    // "show orders first in the menu", "move customers before orders", "put orders last"
    name: "menu order",
    match(text, scope) {
      const m =
        /^(?:show|put|move|place|list) (?:the )?(?<page>.+?)(?: page)? (?<where>first|at the top|to the top|on top|last|at the bottom|to the bottom)(?: (?:in|of) the (?<menu>[a-z]+ )?menu)?$/.exec(
          text,
        ) ??
        /^(?:show|put|move|place|list) (?:the )?(?<page>.+?)(?: page)? (?<where>before|above|after|below) (?:the )?(?<other>.+?)(?: page)?(?: (?:in|of) the (?<menu>[a-z]+ )?menu)?$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      const menu = menuFor(scope, m.groups.menu?.trim());
      const page = pageFor(scope.ir, m.groups.page ?? "");
      if (!menu || !page || !menu.pages.includes(page.id)) return null;
      const rest = menu.pages.filter((p) => p !== page.id);
      const where = m.groups.where ?? "";
      let pages: string[];
      if (["first", "at the top", "to the top", "on top"].includes(where))
        pages = [page.id, ...rest];
      else if (["last", "at the bottom", "to the bottom"].includes(where))
        pages = [...rest, page.id];
      else {
        const other = pageFor(scope.ir, m.groups.other ?? "");
        if (!other || other.id === page.id) return null;
        const at = rest.indexOf(other.id);
        if (at < 0) return null;
        const offset = where === "before" || where === "above" ? 0 : 1;
        pages = [...rest.slice(0, at + offset), page.id, ...rest.slice(at + offset)];
      }
      if (pages.join() === menu.pages.join()) return null;
      return [{ op: "setNavigation", args: { menu: menu.name, pages } }];
    },
  },
  {
    // "the menu should be: orders, customers, dashboard"
    name: "menu list",
    match(text, scope) {
      const m =
        /^(?:the )?(?<menu>[a-z]+ )?menu (?:order )?(?:should be|is|becomes|should show|shows):? (?<pages>.+)$/.exec(
          text,
        );
      if (!m?.groups) return undefined;
      const menu = menuFor(scope, m.groups.menu?.trim());
      if (!menu) return null;
      const pages: string[] = [];
      for (const phrase of list((m.groups.pages ?? "").replace(/ then /g, ", "))) {
        const page = pageFor(scope.ir, phrase);
        if (!page || pages.includes(page.id)) return null;
        pages.push(page.id);
      }
      if (pages.length === 0 || pages.join() === menu.pages.join()) return null;
      return [{ op: "setNavigation", args: { menu: menu.name, pages } }];
    },
  },
];
