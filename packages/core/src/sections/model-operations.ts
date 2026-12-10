import "../columns.js";
import "../condition.js";
import type { YamlValue } from "../edit.js";
import "../formula.js";
import { isUpload, USER_MODEL } from "../ir.js";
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

/**
 * Fields unique together (docs/design/uniqueness.md): no two records of the model hold the same
 * values in all of them, among one owner's records or in the whole app. One rule per set of fields;
 * naming the same set again changes where, --remove takes it away.
 */
const setUnique: Operation<{
  model: string;
  fields: string[];
  scope?: "owner" | "app";
  remove?: boolean;
}> = {
  name: "setUnique",
  sets: [
    "smithable.yml:models.*.unique",
    "smithable.yml:models.*.unique.*",
    "smithable.yml:models.*.unique.*.*",
    "smithable.yml:models.*.unique.*.fields",
    "smithable.yml:models.*.unique.*.fields.*",
    "smithable.yml:models.*.unique.*.scope",
  ],
  summary:
    "Make two or more fields of a model unique together: no two records hold the same values in all of them, among one owner's records (owner), in the whole app (app), or as the access says; --remove takes the rule away. One field alone is unique through setFieldRules.",
  schema: {
    type: "object",
    required: ["model", "fields"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      fields: {
        type: "array",
        items: { type: "string" },
        minItems: 2,
        description: "Two or more of the model's stored fields.",
      },
      scope: {
        enum: ["owner", "app"],
        description:
          "owner: among one owner's records; app: in the whole app. Left out: as the access says, like a field's unique: true.",
      },
      remove: { type: "boolean", description: "true removes the rule for these fields." },
    },
  },
  positional: ["model", "fields"],
  describe: ({ model, fields, scope, remove }) =>
    remove
      ? `Let ${model} records share the same ${fields.join(" and ")}`
      : `No two ${model} records with the same ${fields.join(" and ")}${scope === "owner" ? " for one owner" : scope === "app" ? " in the whole app" : ""}`,
  destructive: () => false,
  apply({ spec }, { model, fields, scope, remove }, ir) {
    const found = ir.models.find((m) => m.name === model);
    if (!found) throw new OperationError(`There is no model named "${model}".`);
    const names = [...new Set(fields)];
    if (names.length < 2) throw new OperationError("Name two or more different fields.");
    for (const name of names) {
      const f = found.fields.find((x) => x.name === name);
      if (!f) throw new OperationError(`${model} has no field "${name}".`);
      if (remove) continue;
      if (f.formula || isUpload(f) || (f.type.kind === "relation" && f.type.many))
        throw new OperationError(
          `${model}.${name} cannot be part of the rule: a computed field, a picture, a file or a list of records is not stored as one value.`,
        );
      if (f.unique)
        throw new OperationError(
          `${model}.${name} is unique by itself already; remove that first.`,
        );
    }
    const same = (a: string[]) => a.length === names.length && a.every((n) => names.includes(n));
    const path = ["models", model, "unique"];
    const current = spec.has(path) ? spec.get(path) : [];
    const entries: { fields: string[]; scope?: string }[] = (
      Array.isArray(current) ? current : []
    ).map((e) =>
      Array.isArray(e) ? { fields: e.map(String) } : (e as { fields: string[]; scope?: string }),
    );
    const at = entries.findIndex((e) => same(e.fields));
    if (remove) {
      if (at < 0) throw new OperationError(`${model} has no such rule for ${names.join(" and ")}.`);
      entries.splice(at, 1);
    } else if (at < 0) entries.push({ fields: names, scope });
    else entries[at] = { fields: names, scope };
    const value = entries.map((e) => (e.scope ? { fields: e.fields, scope: e.scope } : e.fields));
    if (value.length === 0) spec.remove(path);
    else spec.put(path, value as YamlValue);
    return [];
  },
};

/**
 * What a model's records are when a page shows them as a conversation (docs/design/conversation.md
 * §2): which field is the body, who wrote it, which side is ours. Each part given replaces what was
 * there; "none" takes the whole setting away, and the rule reads the fields again.
 */
const setThread: Operation<{
  model: string;
  body?: string;
  author?: string;
  side?: string;
  ours?: string;
  none?: boolean;
}> = {
  name: "setThread",
  sets: [
    "smithable.yml:models.*.thread",
    "smithable.yml:models.*.thread.body",
    "smithable.yml:models.*.thread.author",
    "smithable.yml:models.*.thread.side",
    "smithable.yml:models.*.thread.side.field",
    "smithable.yml:models.*.thread.side.ours",
  ],
  summary:
    "Say which fields a conversation reads from a model's records: the message's body (a text field), its author (a person or email field) and the side that is ours (a two-valued choice and its value); --none leaves it to the rule again.",
  schema: {
    type: "object",
    required: ["model"],
    additionalProperties: false,
    properties: {
      model: refTo({ ref: "model", label: "Kind of record" }),
      body: {
        type: "string",
        description: "The text, markdown or string field shown as the message.",
      },
      author: {
        type: "string",
        description: "The field that says who wrote it: a person, or an email.",
      },
      side: {
        type: "string",
        description: "The two-valued choice field that says which side a message is on.",
      },
      ours: {
        type: "string",
        description: "The side field's value that is our side; needed with --side.",
      },
      none: {
        type: "boolean",
        description: "true removes the setting: the rule reads the fields again.",
      },
    },
  },
  positional: ["model"],
  describe: ({ model, body, author, side, ours, none }) =>
    none
      ? `Let the rule say what a ${model} shows as a message`
      : `A ${model} as a message: ${[
          body && `its text is ${body}`,
          author && `written by ${author}`,
          side && `${side} says the side (${ours} is ours)`,
        ]
          .filter(Boolean)
          .join(", ")}`,
  destructive: () => false,
  apply({ spec }, { model, body, author, side, ours, none }, ir) {
    const found = ir.models.find((m) => m.name === model);
    if (!found) throw new OperationError(`There is no model named "${model}".`);
    const path = ["models", model, "thread"];
    if (none) {
      if (!spec.has(path)) throw new OperationError(`${model} has no thread setting.`);
      spec.remove(path);
      return [];
    }
    if (body === undefined && author === undefined && side === undefined)
      throw new OperationError(
        "Say what to set: --body, --author or --side with --ours (or --none).",
      );
    if ((side === undefined) !== (ours === undefined))
      throw new OperationError(
        "--side and --ours go together: the field, and the value that is our side.",
      );
    const field = (name: string) => {
      const f = found.fields.find((x) => x.name === name);
      if (!f) throw new OperationError(`${model} has no field "${name}".`);
      return f;
    };
    const current = (spec.has(path) ? spec.get(path) : {}) as Record<string, YamlValue>;
    const next: Record<string, YamlValue> = { ...current };
    if (body !== undefined) {
      const f = field(body);
      if (!(f.type.kind === "scalar" && ["text", "markdown", "string"].includes(f.type.name)))
        throw new OperationError(`${model}.${body} is not a text, markdown or string field.`);
      next.body = body;
    }
    if (author !== undefined) {
      const f = field(author);
      const person = f.type.kind === "relation" && f.type.model === USER_MODEL && !f.type.many;
      if (!person && !(f.type.kind === "scalar" && f.type.name === "email"))
        throw new OperationError(`${model}.${author} refers to no person and is no email field.`);
      next.author = author;
    }
    if (side !== undefined && ours !== undefined) {
      const f = field(side);
      if (!(f.type.kind === "choice" && f.type.values.length === 2))
        throw new OperationError(`${model}.${side} is not a choice with two values.`);
      if (!f.type.values.includes(ours))
        throw new OperationError(
          `"${ours}" is not one of ${model}.${side}'s values (${f.type.values.join(", ")}).`,
        );
      next.side = { field: side, ours };
    }
    spec.put(path, next);
    return [];
  },
};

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
