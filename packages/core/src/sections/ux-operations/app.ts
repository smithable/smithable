// The ux file's app-wide operations (../ux-operations.ts): the tones of choice values, the AI
// badge on pictures, the pictures' style and the assistant's voice.

import { AI_BADGE_OFF_REFUSAL, badgedByDefault, type PictureKind } from "../../content.js";
import { type Operation, OperationError, refTo } from "../../operation.js";
import { called, noField, noSuch, plainMissingIn } from "../../plain.js";
import { didYouMean } from "../../suggest.js";
import { PICTURE_STYLE, TONES, VOICES, type Voice } from "../../ux.js";

export const setTone: Operation<{ model: string; field: string; value: string; tone: string }> = {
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
    const fields = ir.models.find((m) => m.name === model)?.fields;
    const type = fields?.find((f) => f.name === field)?.type;
    if (type?.kind !== "choice") {
      const message = `${model}.${field} is not a choice field.`;
      if (!fields) throw noSuch("model", model, ir, message);
      if (!type) throw noField(model, field, ir, message);
      throw new OperationError(message, {
        plain: `${called(field)} has no choices to give a colour. Choose a field that has.`,
      });
    }
    if (!type.values.includes(value))
      throw new OperationError(`${model}.${field} has no value "${value}".`, {
        hint: didYouMean(value, type.values),
        plain: plainMissingIn(field, "choice", value, type.values),
      });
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
export const setAiBadge: Operation<{ value?: "on" | "off" | "default"; acknowledged?: boolean }> = {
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
export const setPictureStyle: Operation<{ style: string; recolour?: boolean }> = {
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

/** Whether Ask offers press-to-dictate (docs/design/ask-defaults.md §2, T4065): off, the default, is written as nothing. */
export const setAssistantDictation: Operation<{ value: "on" | "off" }> = {
  name: "setAssistantDictation",
  sets: ["smithable.ux.yml:assistant.dictation"],
  summary:
    "Switch on or off press-to-dictate in Ask, the assistant in the app: a microphone in its panel for the people who may ask. Off unless switched on. A browser may send what is said to its maker; Ask says so before the first use.",
  schema: {
    type: "object",
    required: ["value"],
    additionalProperties: false,
    properties: {
      value: { type: "string", enum: ["on", "off"], description: "on or off." },
    },
  },
  positional: ["value"],
  describe: ({ value }) =>
    value === "on" ? "Ask takes dictation (a microphone in its panel)" : "Ask takes no dictation",
  destructive: () => false,
  apply(editors, { value }) {
    editors.ux.put(["assistant", "dictation"], value === "on" ? true : undefined, { prune: 0 });
    return [];
  },
};

/** Ask's manner (docs/design/ask-defaults.md §2): plain, the default, is written as nothing. */
export const setAssistantVoice: Operation<{ voice: Voice }> = {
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
