// The operations on what happens to a model's records (../model-operations.ts): how many each
// referenced record may have, importing them, a trash, a time to appear and go, and review.

import { conditionArgs } from "../../condition.js";
import type { YamlValue } from "../../edit.js";
import { isUpload, USER_MODEL } from "../../ir.js";
import { humanize, plural } from "../../naming.js";
import { type Editors, type Operation, OperationError, refTo } from "../../operation.js";
import { called, noSuch } from "../../plain.js";
import { WINDOW_KEY } from "../../show-window.js";
import { readDeadline } from "../models.js";
import { isCalculator, model, name } from "./shared.js";

export const setCapacity: Operation<{
  model: string;
  per: string;
  max?: string;
  where?: Record<string, string | boolean | string[]>;
  closes?: string;
  cancelUntil?: string;
  closesChanges?: boolean;
}> = {
  name: "setCapacity",
  sets: [
    "smithable.yml:models.*.capacity",
    "smithable.yml:models.*.capacity.per",
    "smithable.yml:models.*.capacity.max",
    "smithable.yml:models.*.capacity.where",
    "smithable.yml:models.*.capacity.closes",
    "smithable.yml:models.*.capacity.cancelUntil",
    "smithable.yml:models.*.capacity.closesChanges",
  ],
  summary:
    'Limit how many records of a model each referenced record may have, e.g. a session\'s bookings up to its capacity ("none" as per removes the limit). The capacity is set whole: a where or a deadline left out is lifted.',
  schema: {
    type: "object",
    required: ["model", "per"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      per: refTo(
        { ref: "field", model: "model", label: "Per" },
        {
          description:
            'A required reference of the model, e.g. session; "none" removes the capacity.',
        },
      ),
      max: {
        type: "string",
        description:
          'A whole number, or a whole-number field of the referenced record, e.g. "session.capacity".',
      },
      where: {
        type: "object",
        description:
          'Only records with these values count, e.g. { "status": "confirmed" } or { "status": "confirmed | paid" }.',
      },
      closes: {
        type: "string",
        description:
          'Until when a record may be added: a date-time of the referenced record ("session.startsAt"), as it is or a period before it ("2 hours before session.startsAt"); "none" lifts it.',
      },
      cancelUntil: {
        type: "string",
        description:
          'Until when a record\'s owner may delete it ("24 hours before session.startsAt"); roles that delete everyone\'s pass; "none" lifts it.',
      },
      closesChanges: {
        type: "boolean",
        description:
          "From cancelUntil on, its owner may not move it to another record either. Unsaid: on for a new capacity with cancelUntil (not where the reference is locked: nothing moves there), as it is for one already there.",
      },
    },
  },
  positional: ["model", "per", "max", "...where"],
  describe: ({ model, per, max, closes, cancelUntil }) =>
    per === "none"
      ? `Remove the capacity of ${model}`
      : `Limit ${model} to ${max} per ${per}${closes && closes !== "none" ? `, added until ${closes}` : ""}${cancelUntil && cancelUntil !== "none" ? `, deleted by its owner until ${cancelUntil}` : ""}`,
  destructive: () => false,
  apply({ spec }, { model, per, max, where, closes, cancelUntil, closesChanges }, ir) {
    const on = ir.models.find((m) => m.name === model);
    if (!on) throw noSuch("model", model, ir);
    const path = ["models", model, "capacity"];
    if (per === "none") {
      if (spec.has(path)) spec.removeAndPrune(path, 0);
      return [];
    }
    if (max === undefined)
      throw new OperationError('Say "max": a whole number, or a field like session.capacity.');
    const value: Record<string, YamlValue> = { per, max: /^\d+$/.test(max) ? Number(max) : max };
    const conditions = conditionArgs(where ?? {});
    if (Object.keys(conditions).length) value.where = conditions;
    for (const [key, given] of [
      ["closes", closes],
      ["cancelUntil", cancelUntil],
    ] as const) {
      if (given === undefined || given === "none") continue;
      if (!readDeadline(given))
        throw new OperationError(
          `"${key}" is a date-time of the ${per} record ("${per}.startsAt"), as it is or a period before it ("2 hours before ${per}.startsAt").`,
        );
      value[key] = given.trim();
    }
    if (closesChanges && !value.cancelUntil)
      throw new OperationError('"closesChanges" needs "cancelUntil": say until when.');
    // Written out on a new one, where the reference can change; one already there keeps what it
    // says (docs/design/booking.md §7).
    const movable = on.fields.find((f) => f.name === per)?.locked !== true;
    const keeps =
      closesChanges ??
      (spec.has(path) ? spec.get([...path, "closesChanges"]) : movable || undefined);
    if (value.cancelUntil && typeof keeps === "boolean") value.closesChanges = keeps;
    spec.put(path, value);
    return [];
  },
};

export const importRecords: Operation<{
  model: string;
  from?: string;
  text?: string;
  map?: Record<string, string>;
  dryRun?: boolean;
}> = {
  name: "importRecords",
  summary:
    "Add records from a CSV file (a header row; columns matched to fields by name or --map). --dry-run shows the first rows and every problem without adding anything.",
  schema: {
    type: "object",
    required: ["model"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }, name),
      from: { type: "string", description: "The CSV file, e.g. data/customers.csv." },
      text: { type: "string", description: "The CSV itself, instead of a file." },
      map: {
        type: "object",
        additionalProperties: { type: "string" },
        description: 'Columns for fields where the names differ, e.g. { "Company": "name" }.',
      },
      dryRun: { type: "boolean", description: "Show what would be added; add nothing." },
    },
  },
  positional: ["model"],
  describe: ({ model, from }) =>
    `Import ${humanize(plural(model)).toLowerCase()} from ${from ?? "a CSV text"}`,
  destructive: () => false,
  apply(_editors, { model: m, from, text, map = {}, dryRun = false }, ir) {
    const target = model(ir, m);
    if (isCalculator(ir, m))
      throw new OperationError(`${m} is a calculator: it keeps no records to import.`);
    if (text === undefined && !from)
      throw new OperationError("Give the CSV file with --from, or its text.");
    // An import adds data, not grammar: the spec stays as it is and the host does the rest.
    return [
      {
        kind: "import-records",
        model: target.name,
        source: text !== undefined ? { text } : { path: from as string },
        map,
        dryRun,
      },
    ];
  },
};

/**
 * Deleted records of a model go to a trash for thirty days (docs/design/trash.md). Turning the
 * trash off removes what is in it for good, so that asks first.
 */
export const setTrash: Operation<{ model: string; trash: boolean }> = {
  name: "setTrash",
  sets: ["smithable.yml:models.*.trash"],
  summary:
    "Keep a model's deleted records in a trash for thirty days, where whoever may delete them can restore them (true), or delete for good at once (false, the default).",
  schema: {
    type: "object",
    required: ["model", "trash"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      trash: { type: "boolean", description: "true: a trash with restore; false: none." },
    },
  },
  positional: ["model", "trash"],
  describe: ({ model, trash }) =>
    trash
      ? `Keep deleted ${model} records in a trash for thirty days`
      : `Delete ${model} records for good at once`,
  destructive: ({ model, trash }, ir) =>
    !trash && ir.models.find((m) => m.name === model)?.trash === true,
  apply({ spec }, { model, trash }, ir) {
    const found = ir.models.find((m) => m.name === model);
    if (!found) throw noSuch("model", model, ir);
    if (Boolean(found.trash) === trash)
      throw new OperationError(trash ? `${model} has a trash already.` : `${model} has no trash.`);
    const path = ["models", model, "trash"];
    if (trash) {
      spec.put(path, true);
      return [];
    }
    spec.remove(path);
    return [{ kind: "remove-trash", model }];
  },
};

/**
 * Each record of a model may have a time to appear and a time to go (docs/design/show-window.md).
 * Turning it off removes the times, so records outside theirs appear at once: that asks first.
 */
export const setWindow: Operation<{ model: string; window: boolean }> = {
  name: "setWindow",
  sets: [`smithable.yml:models.*.${WINDOW_KEY}`],
  summary:
    "Let each record of a model have a time to appear and a time to go, outside which only the people who may change it see it (true), or show every record always (false, the default).",
  schema: {
    type: "object",
    required: ["model", "window"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      window: {
        type: "boolean",
        description: "true: a time to appear and a time to go; false: always shown.",
      },
    },
  },
  positional: ["model", "window"],
  describe: ({ model, window }) =>
    window
      ? `Let each ${model} record have a time to appear and a time to go`
      : `Show every ${model} record always`,
  destructive: ({ model, window }, ir) =>
    !window && ir.models.find((m) => m.name === model)?.window === true,
  apply(editors, { model, window }, ir) {
    const { spec } = editors;
    if (model === USER_MODEL)
      throw new OperationError(
        `${USER_MODEL} is the people who sign in: they have no time to appear and go.`,
      );
    const found = ir.models.find((m) => m.name === model);
    if (!found) throw noSuch("model", model, ir);
    if (Boolean(found.window) === window)
      throw new OperationError(
        window
          ? `${model} records have a time to appear and go already.`
          : `${model} records have no time to appear and go.`,
      );
    if (window) spec.put(["models", model, WINDOW_KEY], true);
    else spec.remove(["models", model, WINDOW_KEY]);
    windowWords(editors, model, window);
    return [];
  },
};

/** A show window's own words in each language an app may be in (show-window.md §9), as the kit says them. */
const WINDOW_WORDS: Record<string, Record<string, string>> = {
  en: { title: "On show", from: "From", until: "Until" },
  sv: { title: "Visas", from: "Från", until: "Till" },
};

/**
 * The content files' words for a model's window: given in each of the app's languages when it is
 * turned on, for the maker to change; gone with it when it is turned off.
 */
function windowWords(editors: Editors, model: string, on: boolean): void {
  const main = (editors.content.get(["language"]) as string | undefined) ?? "en";
  const others = (editors.content.get(["languages"]) as string[] | undefined) ?? [];
  for (const language of [main, ...others]) {
    const file = language === main ? editors.content : editors.translations.get(language);
    const path = ["models", model, "window"];
    if (!file) continue;
    if (!on) {
      if (file.has(path)) file.removeAndPrune(path, 0);
      continue;
    }
    const words = WINDOW_WORDS[language];
    if (words && !file.has(path)) file.add(["models", model], "window", words);
  }
}

/**
 * Pictures and files that wait for a reviewer before others see them (docs/design/file-review.md):
 * a list of a model's picture and file fields, all of them, or none. A required one holds the
 * record until it is approved, an optional one only the file. Who reviews is the auth file's
 * `review` grant; the files wait on a review page (addReviewPage).
 */
export const setReview: Operation<{ model: string; fields: string[] }> = {
  name: "setReview",
  sets: ["smithable.yml:models.*.review"],
  summary:
    'Hold a model\'s pictures and files for review before others see them: the fields named, "all" (every picture and file field), or "none". A required one holds the whole record until approved, an optional one only the file; admins and the roles granted review approve them on a review page.',
  schema: {
    type: "object",
    required: ["model", "fields"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      fields: refTo(
        { ref: "field", model: "model", label: "Reviewed" },
        { description: 'Picture and file fields, ["all"] for every one, or ["none"].' },
        true,
      ),
    },
  },
  positional: ["model", "...fields"],
  describe: ({ model, fields }) =>
    fields[0] === "none" || fields.length === 0
      ? `Show ${model} pictures and files without review`
      : fields[0] === "all"
        ? `Review every picture and file of ${model} before others see it`
        : `Review ${fields.join(", ")} of ${model} before others see ${fields.length === 1 ? "it" : "them"}`,
  destructive: () => false,
  apply({ spec }, { model, fields }, ir) {
    const found = ir.models.find((m) => m.name === model);
    if (!found) throw noSuch("model", model, ir);
    const uploads = found.fields.filter(isUpload).map((f) => f.name);
    const path = ["models", model, "review"];
    if (fields.length === 0 || fields[0] === "none") {
      if (!found.review) throw new OperationError(`${model} has no review.`);
      spec.remove(path);
      return [];
    }
    if (!uploads.length)
      throw new OperationError(`${model} has no picture or file field to review.`);
    const value = fields[0] === "all" ? "all" : fields;
    if (value !== "all")
      for (const f of fields)
        if (!uploads.includes(f))
          throw new OperationError(
            `${f} is not a picture or file field of ${model}: ${uploads.join(", ")}.`,
            {
              plain: `${called(f)} is no picture or file of ${called(model)}. Choose ${uploads.map(called).join(" or ")}.`,
            },
          );
    spec.put(path, value);
    return [];
  },
};
