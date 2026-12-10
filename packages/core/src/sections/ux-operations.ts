import { AI_BADGE_OFF_REFUSAL, badgedByDefault, type PictureKind } from "../content.js";
import "../diagnostics.js";
import "../look.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../operation.js";
import "../patterns.js";
import "../record-emphasis.js";
import "../theme.js";
import "../theme-look-edit.js";
import { PICTURE_STYLE, TONES, VOICES, type Voice } from "../ux.js";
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
import { setChrome, setIcon, setMenuActive, setMenuLayout } from "./ux-operations/menu.js";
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
