// The ux file's menu operations (../ux-operations.ts): a page's icon, and where the menu sits, how
// it marks the open page and its surface.
import { type Operation, OperationError, refTo } from "../../operation.js";
import { ACTIVES, CHROMES, ICONS, NAVIGATIONS } from "../../ux.js";
import { MENU_PLACEMENTS, MENU_TONES } from "../../ux-capabilities.js";

export const setIcon: Operation<{ page: string; icon: string }> = {
  name: "setIcon",
  sets: ["smithable.ux.yml:pages.*.icon"],
  summary: 'Choose the icon a page has in navigation ("auto": chosen from its model\'s name).',
  schema: {
    type: "object",
    required: ["page", "icon"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      icon: { type: "string", enum: [...ICONS, "auto"] },
    },
  },
  positional: ["page", "icon"],
  describe: ({ page, icon }) => `Show the ${page} page with the ${icon} icon`,
  destructive: () => false,
  apply(editors, { page, icon }, ir) {
    if (!ir.pages.some((p) => p.id === page))
      throw new OperationError(`There is no page named "${page}".`);
    editors.ux.put(["pages", page, "icon"], icon === "auto" ? undefined : icon, { prune: 0 });
    return [];
  },
};

/** Where the app's menu sits (look-gap.md §4); default removes the key, back to the sidebar. */
export const setMenuLayout: Operation<{ navigation: string }> = {
  name: "setMenuLayout",
  sets: ["smithable.ux.yml:navigation"],
  summary:
    "Put the app's menu in a sidebar (the default), a bar across the top (topbar) or a bar with the name centred between the links (topbar-centered).",
  schema: {
    type: "object",
    required: ["navigation"],
    additionalProperties: false,
    properties: {
      navigation: {
        type: "string",
        enum: [...NAVIGATIONS, "default", "inherit"],
        description: "sidebar, topbar, topbar-centered, inherit, or the legacy default reset.",
      },
    },
  },
  positional: ["navigation"],
  describe: ({ navigation }) =>
    navigation === "inherit" || navigation === "default"
      ? "Inherit the menu layout from the theme"
      : navigation === "sidebar"
        ? "Put the menu in a sidebar"
        : navigation === "topbar"
          ? "Put the menu in a bar across the top"
          : "Put the menu in a bar across the top, the name centred",
  destructive: () => false,
  apply(editors, { navigation }) {
    // Literal platform choices remain authored; only inheritance removes the key.
    editors.ux.put(
      ["navigation"],
      navigation === "default" || navigation === "inherit" ? undefined : navigation,
      { prune: 0 },
    );
    return [];
  },
};

/** How the menu marks the open page (A 215); default removes the key, back to the menu's own. */
export const setMenuActive: Operation<{ active: string }> = {
  name: "setMenuActive",
  sets: ["smithable.ux.yml:menuActive"],
  summary:
    "Mark the menu's open page filled (the primary behind it), subtle (a tint behind it) or underline; default returns to the menu's own (filled in the sidebar, underlined in a bar).",
  schema: {
    type: "object",
    required: ["active"],
    additionalProperties: false,
    properties: {
      active: {
        type: "string",
        enum: [...ACTIVES, "default", "inherit"],
        description: "filled, subtle, underline, inherit, or the legacy default reset.",
      },
    },
  },
  positional: ["active"],
  describe: ({ active }) =>
    active === "default" || active === "inherit"
      ? "Mark the menu's open page as the menu does"
      : `Mark the menu's open page ${active}`,
  destructive: () => false,
  apply(editors, { active }) {
    editors.ux.put(
      ["menuActive"],
      active === "default" || active === "inherit" ? undefined : active,
      { prune: 0 },
    );
    return [];
  },
};

/** The menu's surface (look-gap.md §4); default removes the key, back to the theme's colours. */
export const setChrome: Operation<{ chrome: string }> = {
  name: "setChrome",
  sets: ["smithable.ux.yml:chrome"],
  summary:
    "Give the menu a light surface (the page's colours) or a dark one (the text colour as its surface); default returns to the theme's own menu colours.",
  schema: {
    type: "object",
    required: ["chrome"],
    additionalProperties: false,
    properties: {
      chrome: {
        type: "string",
        enum: [...CHROMES, "default", "inherit"],
        description: "light, dark, inherit, or the legacy default reset.",
      },
    },
  },
  positional: ["chrome"],
  describe: ({ chrome }) =>
    chrome === "default" || chrome === "inherit"
      ? "Give the menu the theme's own colours"
      : `Give the menu a ${chrome} surface`,
  destructive: () => false,
  apply(editors, { chrome }) {
    editors.ux.put(["chrome"], chrome === "default" || chrome === "inherit" ? undefined : chrome, {
      prune: 0,
    });
    return [];
  },
};

/**
 * The menu's placement or background for the whole app or one page (T4299). Inherit removes the
 * key, so the page falls back to the app and the app to its theme; auto is a choice of its own.
 */
function menuKey<K extends "placement" | "tone">(
  key: K,
  words: readonly string[],
  summary: string,
): Operation<{ page?: string } & Record<K, string>> {
  const name = key === "placement" ? "setMenuPlacement" : "setMenuTone";
  const label = key === "placement" ? "placement" : "background";
  return {
    name,
    sets: [`smithable.ux.yml:menu.${key}`, `smithable.ux.yml:pages.*.menu.${key}`],
    summary,
    schema: {
      type: "object",
      required: [key],
      additionalProperties: false,
      properties: {
        page: refTo({ ref: "page", label: "Page (none: the whole app)" }),
        [key]: { type: "string", enum: [...words, "inherit", "default"] },
      },
    },
    positional: [key, "page"],
    describe: (args) => {
      const value = (args as Record<string, string>)[key];
      const where = args.page ? `of ${args.page}` : "of the app";
      return value === "inherit" || value === "default"
        ? `Leave the menu ${label} ${where} to what it inherits`
        : `Give the menu ${label} ${where} the choice "${value}"`;
    },
    destructive: () => false,
    apply(editors, args, ir) {
      const value = (args as Record<string, string>)[key] as string;
      const page = args.page;
      if (page && !ir.pages.some((p) => p.id === page))
        throw new OperationError(`There is no page named "${page}".`);
      const reset = value === "inherit" || value === "default";
      if (!reset && !words.includes(value))
        throw new OperationError(`The menu ${label} is one of ${words.join(", ")}.`);
      editors.ux.put(
        page ? ["pages", page, "menu", key] : ["menu", key],
        reset ? undefined : value,
        {
          prune: 0,
        },
      );
      return [];
    },
  };
}

export const setMenuPlacement = menuKey(
  "placement",
  MENU_PLACEMENTS,
  "Place the menu's links for the whole app or one page: auto (the context's own), top (a bar across the top), side (a sidebar) or none (the links are not drawn; the bar or sidebar and the account stay). inherit leaves it to the app and its theme. Side is refused for a page in the public site's frame.",
);
export const setMenuTone = menuKey(
  "tone",
  MENU_TONES,
  "Give the menu a background for the whole app or one page: match (as the header), plain (the page's surface), soft (a tint of it) or contrast (inverse). inherit leaves it to the app and its theme.",
);
