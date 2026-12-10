import { AI_BADGE_OFF_REFUSAL, badgedByDefault, type PictureKind } from "../content.js";
import "../diagnostics.js";
import "../look.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../operation.js";
import "../patterns.js";
import "../record-emphasis.js";
import "../theme.js";
import "../theme-look-edit.js";
import {
  ACTIVES,
  CHROMES,
  ICONS,
  NAVIGATIONS,
  PICTURE_STYLE,
  TONES,
  VOICES,
  type Voice,
} from "../ux.js";
import "../ux-capabilities.js";
import "./name-parts.js";

export type { ApplyThemeArgs } from "./ux-operations/theme.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import {
  setCalendarCapacity,
  setCalendarColor,
  setCalendarFilters,
  setCalendarView,
} from "./ux-operations/calendar.js";
import { setFilterPick, setFiltersLook, setFiltersShown } from "./ux-operations/filters.js";
import {
  setControl,
  setFieldOrder,
  setFormColumns,
  setFormSections,
  setResults,
} from "./ux-operations/form.js";
import { setFrame, setLandingWidth, setSectionLook } from "./ux-operations/landing.js";
import {
  setBelow,
  setColumns,
  setRowActions,
  setSort,
  setTableMark,
  setTotals,
  setView,
} from "./ux-operations/list.js";
import {
  setRecordEmphasis,
  setRecordFirst,
  setRecordLines,
  setRecordList,
  setRecordPictures,
  setRecordSummary,
} from "./ux-operations/record.js";
import { addTheme, applyTheme, resetThemeOverride, setTheme } from "./ux-operations/theme.js";

const setTone: Operation<{ model: string; field: string; value: string; tone: string }> = {
  name: "setTone",
  summary:
    "Give a choice value a color by meaning, e.g. paid: success, overdue: warning (neutral: the default).",
  sets: ["smithable.ux.yml:tones.*", "smithable.ux.yml:tones.*.*"],
  schema: {
    type: "object",
    required: ["model", "field", "value", "tone"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      field: refTo({ ref: "field", model: "model", label: "Field" }),
      value: refTo({ ref: "choiceValue", model: "model", field: "field", label: "Value" }),
      tone: { type: "string", enum: [...TONES] },
    },
  },
  positional: ["model", "field", "value", "tone"],
  describe: ({ model, field, value, tone }) => `Show ${model}.${field} ${value} as ${tone}`,
  destructive: () => false,
  apply(editors, { model, field, value, tone }, ir) {
    const type = ir.models
      .find((m) => m.name === model)
      ?.fields.find((f) => f.name === field)?.type;
    if (type?.kind !== "choice")
      throw new OperationError(`${model}.${field} is not a choice field.`);
    if (!type.values.includes(value))
      throw new OperationError(`${model}.${field} has no value "${value}".`);
    editors.ux.put(["tones", `${model}.${field}`, value], tone === "neutral" ? undefined : tone, {
      prune: 0,
    });
    return [];
  },
};

const setIcon: Operation<{ page: string; icon: string }> = {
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

/**
 * Whether the app marks the pictures an AI made (docs/design/picture-kinds.md §3): on for every
 * one, off for none, or default (the key removed: each by its kind, on where it looks real).
 * Switching it off while a realistic one is placed needs the owner's acknowledgement; core checks
 * the content file's pictures and the host the placed ones (the ai-badge-off effect).
 */
const setAiBadge: Operation<{ value?: "on" | "off" | "default"; acknowledged?: boolean }> = {
  name: "setAiBadge",
  sets: ["smithable.ux.yml:aiBadge"],
  summary:
    "Mark pictures an AI made with the EU’s common icon for AI-generated content: on for every one, off for none, or default (on for pictures that look real, off for drawn ones). Off with realistic AI pictures needs acknowledged: whether your audience must be told is your responsibility.",
  schema: {
    type: "object",
    required: ["value"],
    additionalProperties: false,
    properties: {
      value: {
        type: "string",
        enum: ["on", "off", "default"],
        description: "on, off, or default (each picture by its kind).",
      },
      acknowledged: {
        type: "boolean",
        description:
          "Needed to switch it off while a realistic AI picture is placed: you answer for whether your audience must be told.",
      },
    },
  },
  positional: ["value"],
  describe: ({ value }) =>
    value === "off"
      ? "Show no badge on pictures an AI made"
      : value === "on"
        ? "Mark every picture an AI made with a badge"
        : "Mark pictures an AI made by their kind",
  destructive: () => false,
  apply(editors, { value, acknowledged }) {
    if (value !== "on" && value !== "off" && value !== "default")
      throw new OperationError(`"${String(value)}" is not on, off or default.`);
    if (value === "off" && acknowledged !== true && realisticIn(editors.content.get(["pages"])))
      throw new OperationError(AI_BADGE_OFF_REFUSAL);
    editors.ux.put(["aiBadge"], value === "default" ? undefined : value === "on", { prune: 0 });
    return value === "off" && acknowledged !== true ? [{ kind: "ai-badge-off" }] : [];
  },
};

/** Whether a content file's pages hold a picture an AI made that looks real (a mark is never one). */
function realisticIn(node: unknown): boolean {
  if (Array.isArray(node)) return node.some(realisticIn);
  if (!node || typeof node !== "object") return false;
  const o = node as Record<string, unknown>;
  if (typeof o.src === "string" && o.generated === true)
    return badgedByDefault(o.kind as PictureKind | undefined);
  return Object.values(o).some(realisticIn);
}

/**
 * The image style of the app's library pictures (first-look.md §4.3). Core writes the key and
 * reports the pictures to place; the host fetches, checks and writes them before the one commit,
 * or refuses, so the key never names a style whose pictures are not there.
 */
const setPictureStyle: Operation<{ style: string; recolour?: boolean }> = {
  name: "setPictureStyle",
  sets: ["smithable.ux.yml:pictures.style"],
  summary:
    "Put the app's library pictures (the hero and the sample pictures) in an image style of the image library, e.g. pastel; pictures you changed or added yourself stay. Needs the network.",
  schema: {
    type: "object",
    required: ["style"],
    additionalProperties: false,
    properties: {
      style: {
        type: "string",
        pattern: PICTURE_STYLE.source,
        description: "A style of the image library, e.g. lifelike, pastel or ink-wash.",
      },
      recolour: {
        type: "boolean",
        description: "Tint the Ink wash drawings with the app's current theme colours.",
      },
    },
  },
  positional: ["style"],
  describe: ({ style }) => `Put the app's pictures in the ${style} style`,
  destructive: () => false,
  apply(editors, { style, recolour }) {
    if (!PICTURE_STYLE.test(style))
      throw new OperationError(
        `"${style}" is not a style id: lowercase words joined by "-", e.g. pastel or ink-wash.`,
      );
    editors.ux.put(["pictures", "style"], style, { prune: 0 });
    return [{ kind: "place-pictures", style, ...(recolour ? { recolour: true } : {}) }];
  },
};

/** Where the app's menu sits (look-gap.md §4); default removes the key, back to the sidebar. */
const setMenuLayout: Operation<{ navigation: string }> = {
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
const setMenuActive: Operation<{ active: string }> = {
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
const setChrome: Operation<{ chrome: string }> = {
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

/** Ask's manner (docs/design/ask-defaults.md §2): plain, the default, is written as nothing. */
const setAssistantVoice: Operation<{ voice: Voice }> = {
  name: "setAssistantVoice",
  sets: ["smithable.ux.yml:assistant.voice"],
  summary:
    "Set the manner of Ask, the assistant in the app: plain (the default: short, no pleasantries), friendly or formal.",
  schema: {
    type: "object",
    required: ["voice"],
    additionalProperties: false,
    properties: {
      voice: { type: "string", enum: [...VOICES], description: "plain, friendly or formal." },
    },
  },
  positional: ["voice"],
  describe: ({ voice }) => `Ask answers ${voice === "plain" ? "plainly" : `in a ${voice} voice`}`,
  destructive: () => false,
  apply(editors, { voice }) {
    editors.ux.put(["assistant", "voice"], voice === "plain" ? undefined : voice, { prune: 0 });
    return [];
  },
};

export const uxOperations: AnyOperation[] = [
  addTheme,
  applyTheme,
  setTheme,
  resetThemeOverride,
  setSectionLook,
  setFrame,
  setColumns,
  setTotals,
  setRecordList,
  setLandingWidth,
  setRecordSummary,
  setRecordEmphasis,
  setRecordFirst,
  setRecordPictures,
  setRecordLines,
  setFieldOrder,
  setTone,
  setIcon,
  setBelow,
  setControl,
  setFormSections,
  setFormColumns,
  setResults,
  setView,
  setAiBadge,
  setPictureStyle,
  setAssistantVoice,
  setSort,
  setFiltersShown,
  setFilterPick,
  setFiltersLook,
  setMenuLayout,
  setChrome,
  setMenuActive,
  setCalendarColor,
  setCalendarCapacity,
  setCalendarView,
  setCalendarFilters,
  setTableMark,
  setRowActions,
];
