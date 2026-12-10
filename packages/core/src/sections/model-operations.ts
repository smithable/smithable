import "../columns.js";
import "../condition.js";
import "../formula.js";
import "../ir.js";
import "../naming.js";
import { type AnyOperation, type Operation, OperationError, refTo } from "../operation.js";
import "../patterns.js";
import "../show-window.js";
import "./field-type.js";
import "./models.js";
import { nameCircle, partText, readNamePart } from "./name-parts.js";
import "./names.js";
import { scheduleOperations } from "./schedule-operations.js";

export { longForm } from "./model-operations/field-rules.js";
export {
  checkFieldArg,
  FIELD_ARG,
  FIELD_BOUNDS,
  type FieldArg,
} from "./model-operations/fields.js";
export { renameInFormulas, renameValuesInFormulas } from "./model-operations/formulas.js";
export { fieldPath } from "./model-operations/shared.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import { setFieldDefault, setFieldRange, setFieldRules } from "./model-operations/field-rules.js";
import {
  addField,
  addModel,
  changeField,
  removeField,
  renameField,
  renameModel,
} from "./model-operations/fields.js";
import { setMeaning } from "./model-operations/meaning.js";
import {
  importRecords,
  setCapacity,
  setReview,
  setTrash,
  setWindow,
} from "./model-operations/records.js";
import { setThread } from "./model-operations/thread.js";
import { setUnique } from "./model-operations/unique.js";

const setNamedBy: Operation<{ model: string; parts?: string[]; field?: string; none?: boolean }> = {
  name: "setNamedBy",
  sets: ["smithable.yml:models.*.namedBy"],
  summary:
    'Say what names a record of a model, its title wherever one record is shown or referred to: one part or several (a field, a reference for that record\'s own name, or a field one reference away like classType.name), joined with " · "; --none leaves it to the rule again (the first short text, else the first long text).',
  schema: {
    type: "object",
    required: ["model"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      parts: {
        type: "array",
        items: { type: "string" },
        description: "The parts in order, e.g. classType startsAt, or one: company, or session.",
      },
      field: refTo(
        { ref: "field", model: "model", label: "Field" },
        { description: "One part: the same as parts with one item." },
      ),
      none: {
        type: "boolean",
        description: "true removes the setting: the rule picks the title again.",
      },
    },
  },
  positional: ["model", "parts"],
  describe: ({ model, parts, field, none }) =>
    none
      ? `Let the rule say what names a ${model}`
      : `A ${model} is named by its ${(parts ?? (field ? [field] : [])).join(" · ")}`,
  destructive: () => false,
  apply({ spec }, { model, parts, field, none }, ir) {
    const found = ir.models.find((m) => m.name === model);
    if (!found) throw new OperationError(`There is no model named "${model}".`);
    const path = ["models", model, "namedBy"];
    if (none) {
      if (!spec.has(path)) throw new OperationError(`${model} has no namedBy setting.`);
      spec.remove(path);
      return [];
    }
    const written = [...(parts ?? []), ...(field ? [field] : [])];
    if (!written.length)
      throw new OperationError("Say what names the record: one part or several (or --none).");
    const parts_ = written.map((text) => {
      const r = readNamePart(text, found, ir.models);
      if ("problem" in r) throw new OperationError(`${r.problem}${r.hint ? ` ${r.hint}` : ""}`);
      return r.part;
    });
    const read = parts_.map(partText);
    const twice = read.find((t, i) => read.indexOf(t) !== i);
    if (twice) throw new OperationError(`${model} would be named by ${twice} twice.`);
    // Named by a reference whose record is named by this one, round and round: refused as when read.
    const next = { ...found, nameParts: parts_ };
    const circle = nameCircle(
      next,
      ir.models.map((m) => (m.name === model ? next : m)),
    );
    if (circle)
      throw new OperationError(
        `${model}'s name would come back to itself: ${circle.join(" → ")}. One of them must be named by its own fields.`,
      );
    const value = read.length === 1 ? (read[0] as string) : read;
    spec.put(path, value);
    return [];
  },
};

export const modelOperations: AnyOperation[] = [
  setMeaning,
  setNamedBy,
  setThread,
  setUnique,
  addModel,
  addField,
  changeField,
  setFieldRules,
  setFieldDefault,
  setFieldRange,
  renameField,
  removeField,
  renameModel,
  setCapacity,
  ...scheduleOperations,
  setTrash,
  setWindow,
  setReview,
  importRecords,
];
