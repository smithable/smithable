// The ux file's menu operations (../ux-operations.ts): a page's icon, and where the menu sits, how
// it marks the open page and its surface.
import { type Operation, OperationError, refTo } from "../../operation.js";
import { ACTIVES, CHROMES, ICONS, NAVIGATIONS } from "../../ux.js";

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
