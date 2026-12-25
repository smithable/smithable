import "yaml";
import type { ParsedNode } from "yaml";
import { followRenamed, lostValues } from "../condition.js";
import { checkKeys, mapEntries, type ParseContext, readBoolean, TAKEN_NAME } from "../context.js";
import { fieldsUsed, renameInFormula, renameTextInFormula } from "../formula.js";
import "../ir.js";
import type { ActionIR, ModelIR, SpecIR, StandardActionIR } from "../ir.js";
import { capitalize } from "../naming.js";
import { pageModel } from "../patterns.js";
import type { JsonSchema, SpecSection } from "../section.js";
import "../suggest.js";
import { actionOperations } from "./action-operations.js";
import "./field-type.js";
import { FIELD_NAME_PATTERN, nameRule, ownActionName, RESERVED_WORDS } from "./names.js";
import { readSemanticText, TEXT_KEYS } from "./text.js";
import { textSchema } from "./text-schema.js";

export { readValues } from "./actions/standard.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import { readContract, readFields } from "./actions/custom.js";
import { readExamples } from "./actions/examples.js";
import { readMergeAction } from "./actions/merge.js";
import { readSplitAction } from "./actions/split.js";
import { readStandardAction } from "./actions/standard.js";

const fieldsSchema: JsonSchema = {
  type: "object",
  propertyNames: { pattern: FIELD_NAME_PATTERN.source },
  additionalProperties: {
    type: "string",
    description: 'Field shorthand, e.g. "Customer!" or "int".',
  },
};
/** The input's fields: as the output's, and one of them may be a list of records. */
const inputSchema: JsonSchema = {
  ...fieldsSchema,
  additionalProperties: {
    type: "string",
    description:
      'Field shorthand, e.g. "Customer!" or "int"; one input may be a list of records, "Customer[]", the rows the action runs on.',
  },
};

/**
 * Actions: operations of the application beyond create, edit and delete. A custom action
 * declares its input and output here and its behavior is code in src/custom/actions/; a
 * standard action sets fields of one record (on, when, set) and needs no code.
 */
export const actionsSection: SpecSection<"actions"> = {
  key: "actions",
  required: false,
  operations: actionOperations,
  schema: {
    type: "object",
    description: "Operations of the application beyond create, edit and delete.",
    propertyNames: { pattern: FIELD_NAME_PATTERN.source },
    additionalProperties: {
      type: "object",
      description:
        "Custom (custom: true, with input and output), standard (on, when, set), a merge (merge) or a split (split, move).",
      oneOf: [
        { required: ["custom"] },
        {
          required: ["on"],
          anyOf: [{ required: ["set"] }, { required: ["add"] }, { required: ["copy"] }],
        },
        { required: ["merge"] },
        // A split's copy is a list, a copy's a map of values: the reader tells them apart.
        { required: ["split", "move"] },
      ],
      additionalProperties: false,
      properties: {
        custom: { const: true, description: "Implemented in src/custom/actions/." },
        on: {
          type: "string",
          description: "A standard action: the model whose record it changes.",
        },
        when: {
          type: "object",
          description:
            "Offered and allowed only for records with these choice values (or lists of them) or yes/no values, e.g. { status: [investigating, identified] }.",
        },
        set: {
          type: "object",
          minProperties: 1,
          propertyNames: { pattern: FIELD_NAME_PATTERN.source },
          additionalProperties: { type: ["string", "number", "boolean", "null"] },
          description:
            "The new values: a literal the field accepts, a formula on the record as it was, or nothing to ask the person for it, e.g. { status: canceled, cancelReason: }.",
        },
        add: {
          type: "object",
          minProperties: 1,
          additionalProperties: {
            type: "object",
            propertyNames: { pattern: FIELD_NAME_PATTERN.source },
            additionalProperties: { type: ["string", "number", "boolean", "null"] },
          },
          description:
            "Related records to create with the change, one per model that refers to this one, e.g. { IncidentUpdate: { status: resolved, at: NOW() } }.",
        },
        copy: {
          type: ["object", "null", "array"],
          propertyNames: { pattern: FIELD_NAME_PATTERN.source },
          additionalProperties: { type: ["string", "number", "boolean", "null"] },
          items: { type: "string" },
          description:
            "A new record from this one instead of a change: what differs, as in set (a value, a formula, ME() or nothing to ask); {} copies as is. For a split: the fields the new record takes, e.g. [customer, deliverTo].",
        },
        confirm: {
          type: "boolean",
          description:
            "Asks before it runs: its question is the content file's actions.<name>.confirm, else its label and the record's title. An action whose mail would reach nobody says so instead.",
        },
        with: {
          type: "array",
          items: { type: "string" },
          description: "Lists of the model whose records a copy takes along, e.g. [lines].",
        },
        merge: {
          type: "string",
          description:
            "A merge: two or more records of this model become one; every reference to the others moves to the kept record, which keeps its values, and the others go to the trash.",
        },
        into: {
          enum: ["chosen", "new"],
          description:
            "For a merge: chosen (the default), the person picks the record that stays; or new, a new record made from the picked ones, which stay as they are.",
        },
        fields: {
          type: "object",
          propertyNames: { pattern: FIELD_NAME_PATTERN.source },
          additionalProperties: { enum: ["keep", "other", "ask", "add", "append"] },
          description:
            "For a merge: what each field does (keep: the kept record's value, other, ask: the person picks when they differ, add: numbers summed, append: texts joined); a field not named is asked.",
        },
        touches: {
          type: "object",
          additionalProperties: false,
          properties: {
            reads: {
              type: "array",
              items: { type: "string" },
              description: "The models the code reads, e.g. [Invoice, Payment].",
            },
            writes: {
              type: "array",
              items: { type: "string" },
              description:
                "The models, or fields of them, the code writes, e.g. [Payment, Invoice.status].",
            },
          },
          description:
            "A custom action's contract: what the code reads and writes; it gets data functions for those alone.",
        },
        triggers: {
          type: "array",
          items: { type: "string" },
          description: "A custom action's contract: the outgoing entries the code may fire.",
        },
        examples: {
          type: "array",
          items: {
            type: "object",
            additionalProperties: false,
            required: ["given"],
            properties: {
              as: {
                type: "string",
                description: "The role the action runs as; the first admin when left out.",
              },
              now: {
                type: "string",
                description: "The clock, a date or a date and time; today when left out.",
              },
              given: {
                type: "object",
                description:
                  "The records before, by model, with the example's own ids, e.g. { Invoice: [{ id: 1, total: 120 }] }; an empty map when none.",
              },
              input: {
                type: "object",
                description: "The input values; a file names one under samples/.",
              },
              after: {
                type: "object",
                description: "The records after, by model; fields not named are not checked.",
              },
              nothingElse: {
                type: "boolean",
                description: "Fail on any other record created, changed or deleted.",
              },
              output: {
                type: ["object", "string"],
                description: 'The values returned, or "refused" when the action must refuse.',
              },
            },
          },
          description:
            "A custom action's examples: tests the app runs (the records given, the input, the records and output after).",
        },
        split: {
          type: "string",
          description:
            "A split: one record of this model becomes two; the picked records of the list in move go to a new record, which takes the fields in copy.",
        },
        move: {
          type: "string",
          description:
            "For a split: the list whose picked records go to the new record, e.g. lines.",
        },
        input: { ...inputSchema, description: "The values the action needs." },
        output: { ...fieldsSchema, description: "The values the action returns, if any." },
        ...textSchema,
      },
    },
  },
  follow(spec, effect, ir, written) {
    const { actions } = written;
    // An example's records are by model: they follow the model's rename.
    if (effect.kind === "rename-model")
      for (const action of actions) {
        if (!action.custom) continue;
        (action.examples ?? []).forEach((example, i) => {
          for (const part of ["given", "after"] as const)
            if (example[part]?.[effect.from])
              spec.renameKey(
                ["actions", action.name, "examples", String(i), part, effect.from],
                effect.to,
              );
        });
      }
    // A custom action's contract: a written field follows its rename; its removal is refused. Its
    // examples' records follow the rename too, and one naming the removed field is refused.
    if (effect.kind === "rename-field" || effect.kind === "remove-field") {
      const field = effect.kind === "rename-field" ? effect.from : effect.field;
      for (const action of actions) {
        if (!action.custom) continue;
        const examples = action.examples ?? [];
        for (let i = 0; i < examples.length; i++)
          for (const part of ["given", "after"] as const) {
            const records = examples[i]?.[part]?.[effect.model] ?? [];
            for (let j = 0; j < records.length; j++) {
              if (!(field in (records[j] ?? {}))) continue;
              if (effect.kind === "remove-field")
                return {
                  refusal: `Example ${i + 1} of the action "${action.name}" names ${effect.model}.${field}; change the example first.`,
                };
              const at = ["actions", action.name, "examples", String(i), part, effect.model];
              spec.renameKey([...at, String(j), field], effect.to);
            }
          }
      }
      for (const action of actions) {
        if (!action.custom || !action.touches) continue;
        const written = action.touches.writes.some(
          (w) => w.model === effect.model && w.fields?.includes(field),
        );
        if (!written) continue;
        if (effect.kind === "remove-field")
          return {
            refusal: `The action "${action.name}" writes ${effect.model}.${field} (its touches); change the action first.`,
          };
        const at = ["actions", action.name, "touches", "writes"];
        spec.set(
          at,
          (Array.isArray(spec.get(at)) ? (spec.get(at) as string[]) : []).map((w) =>
            w === `${effect.model}.${effect.from}` ? `${effect.model}.${effect.to}` : w,
          ),
        );
      }
    }
    const standard = actions.filter((a): a is StandardActionIR => !a.custom);
    // The values an action writes to records of a model: its own `set`, or what it adds.
    const writes = (action: StandardActionIR, model: string) => [
      ...(action.on === model ? [{ path: ["set"], values: action.set }] : []),
      ...(action.on === model && action.copy ? [{ path: ["copy"], values: action.copy }] : []),
      ...(action.add ?? [])
        .filter((a) => a.model === model)
        .map((a) => ({ path: ["add", a.model], values: a.values })),
    ];
    // Formulas are worked out on the action's record, in `set` and in `add` alike.
    const formulas = (action: StandardActionIR) => [
      ...action.set.map((v) => ({ path: ["set", v.field], v })),
      ...(action.copy ?? []).map((v) => ({ path: ["copy", v.field], v })),
      ...(action.add ?? []).flatMap((a) =>
        a.values.map((v) => ({ path: ["add", a.model, v.field], v })),
      ),
    ];
    if (effect.kind === "remove-field" || effect.kind === "change-field") {
      for (const action of standard) {
        const named = action.on === effect.model ? action.when?.[effect.field] : undefined;
        const renamed = effect.kind === "change-field" ? (effect.renamed ?? {}) : {};
        const at = ["actions", action.name];
        // A renamed choice value is followed: in "when", in what the action writes, and in its
        // formulas that compare with it.
        const wanted =
          named === undefined
            ? undefined
            : followRenamed(spec, [...at, "when", effect.field], named, renamed);
        const stillNamed: string[] = [];
        for (const w of writes(action, effect.model))
          for (const v of w.values) {
            if (v.field !== effect.field || !("value" in v) || typeof v.value !== "string")
              continue;
            const to = renamed[v.value];
            if (to) spec.set([...at, ...w.path, v.field], to);
            stillNamed.push(to || v.value);
          }
        if (action.on === effect.model)
          for (const { path, v } of formulas(action)) {
            if (!("formula" in v)) continue;
            const next = renameTextInFormula(v.text, (name, list, value) =>
              name === effect.field && list === undefined ? renamed[value] || undefined : undefined,
            );
            if (next !== v.text) spec.set([...at, ...path], next);
          }
        const written = writes(action, effect.model).flatMap((w) =>
          w.values.filter((v) => v.field === effect.field),
        );
        const lost =
          effect.kind === "change-field" &&
          ((wanted !== undefined && lostValues(wanted, effect.choices).length > 0) ||
            stillNamed.some((v) => !effect.choices.includes(v)));
        const uses =
          effect.kind === "remove-field" &&
          (wanted !== undefined ||
            (action.on === effect.model && (action.with ?? []).includes(effect.field)) ||
            (action.on === effect.model && action.merge?.fields[effect.field] !== undefined) ||
            (action.on === effect.model &&
              action.split !== undefined &&
              (action.split.move === effect.field ||
                (spec.has([...at, "copy"]) && action.split.copy.includes(effect.field)))) ||
            written.length > 0 ||
            (action.add ?? []).some(
              (a) => a.model === effect.model && a.reference === effect.field,
            ) ||
            (action.on === effect.model &&
              formulas(action).some(
                ({ v }) => "formula" in v && fieldsUsed(v.formula).includes(effect.field),
              )));
        if (lost || uses)
          return {
            refusal: `The action "${action.name}" uses ${effect.model}.${effect.field}${lost ? " and a value it would no longer have" : ""}; change or remove the action first.`,
          };
      }
      return undefined;
    }
    if (effect.kind !== "rename-field") return undefined;
    for (const action of standard) {
      const path = ["actions", action.name];
      const model = ir.models.find((m) => m.name === action.on);
      // A list of the renamed field's model, followed in an aggregate (`SUM(lines.amount)`).
      const listOf = (list: string) => {
        const type = model?.fields.find((f) => f.name === list)?.type;
        return type?.kind === "relation" && type.many && type.model === effect.model;
      };
      for (const { path: at, v } of formulas(action))
        if ("formula" in v) {
          const next = renameInFormula(v.text, (name, list) =>
            name !== effect.from
              ? undefined
              : (list === undefined ? action.on === effect.model : listOf(list))
                ? effect.to
                : undefined,
          );
          if (next !== v.text) spec.set([...path, ...at], next);
        }
      // A merge's rule per field; a split's list and the fields its new record takes.
      if (action.on === effect.model && action.merge && effect.from in action.merge.fields)
        spec.renameKey([...path, "fields", effect.from], effect.to);
      if (action.on === effect.model && action.split) {
        if (action.split.move === effect.from) spec.set([...path, "move"], effect.to);
        if (spec.has([...path, "copy"]) && action.split.copy.includes(effect.from))
          spec.set(
            [...path, "copy"],
            action.split.copy.map((f) => (f === effect.from ? effect.to : f)),
          );
      }
      // A renamed list a copy takes along.
      if (action.on === effect.model && action.with?.includes(effect.from))
        spec.set(
          [...path, "with"],
          action.with.map((l) => (l === effect.from ? effect.to : l)),
        );
      if (action.on === effect.model && action.when && effect.from in action.when)
        spec.renameKey([...path, "when", effect.from], effect.to);
      for (const w of writes(action, effect.model))
        if (w.values.some((v) => v.field === effect.from))
          spec.renameKey([...path, ...w.path, effect.from], effect.to);
    }
    return undefined;
  },
  parse(ctx, node, parsed) {
    if (node === undefined) return [];
    const actions: ActionIR[] = [];
    const entries = mapEntries(ctx, node, `"actions"`) ?? [];
    for (const { key, keyNode, value } of entries) {
      if (!FIELD_NAME_PATTERN.test(key)) {
        ctx.error(keyNode, "invalid-name", nameRule("action", key));
        continue;
      }
      ctx.define("action", key);
      const action = readAction(ctx, key, keyNode, value, parsed.models ?? []);
      if (!action) continue;
      ctx.mark(`action:${key}`, keyNode);
      // Kept even when refused, so what refers to it finds it: the error alone stops the build.
      actions.push(action);
    }
    return actions;
  },
};

/**
 * Refuses the action names the app's code cannot take as its own (A 159), each with one that fits:
 * read after the pages, since most names the app uses itself are in a page that lists the action.
 */
export function checkActionNames(ctx: ParseContext, parsed: Partial<SpecIR>): void {
  const models = parsed.models ?? [];
  const actions = parsed.actions ?? [];
  const lower = (name: string) => name.charAt(0).toLowerCase() + name.slice(1);
  for (const action of actions) {
    const on = "on" in action ? action.on : undefined;
    const pages = (parsed.pages ?? []).filter((p) => p.actions?.includes(action.name));
    const modelOf = (name: string | undefined) => models.find((m) => m.name === name);
    const own = (name: string) =>
      ownActionName(name, modelOf(on), false) ||
      pages.some((p) => ownActionName(name, modelOf(pageModel(p)), true));
    const modelNamed = (name: string) => models.find((m) => lower(m.name) === name)?.name;
    const clash = modelNamed(action.name);
    const why = clash
      ? `is also the name of the model ${clash}`
      : RESERVED_WORDS.has(action.name)
        ? "is a word the code reserves"
        : own(action.name)
          ? "is one the app uses itself"
          : undefined;
    if (!why) continue;
    const better = `${action.name}${on || "Action"}`;
    const fits =
      !RESERVED_WORDS.has(better) &&
      !own(better) &&
      !modelNamed(better) &&
      !actions.some((a) => a.name === better);
    ctx.error(
      ctx.at(`action:${action.name}`),
      TAKEN_NAME,
      `Action name "${action.name}" ${why}: ${fits ? `name the action "${better}"` : "choose another name"}.`,
    );
  }
}

function readAction(
  ctx: ParseContext,
  name: string,
  keyNode: ParsedNode,
  node: ParsedNode | null,
  models: ModelIR[],
): ActionIR | undefined {
  const where = `action "${name}"`;
  const entries = mapEntries(ctx, node, where);
  if (!entries) return undefined;
  const known = checkKeys(ctx, entries, where, {
    allowed: [
      "custom",
      "input",
      "output",
      "on",
      "when",
      "set",
      "add",
      "copy",
      "with",
      "merge",
      "into",
      "keep",
      "fields",
      "touches",
      "triggers",
      "examples",
      "split",
      "move",
      "confirm",
      ...TEXT_KEYS,
    ],
    content: ["label", "title"],
    moved: {
      allow: `who may run ${name} is said by the roles in smithable.auth.yml: a custom action under roles.<role>.actions, a standard one by "write" on its model.`,
    },
  });
  const byKey = new Map(known.map((e) => [e.key, e]));
  const common = {
    name,
    ...readSemanticText(ctx, known),
  };
  const custom = byKey.get("custom");
  // Asks before it runs (record-documents.md §6): a change or a copy of one record, whose button
  // runs at once otherwise; a merge, a split and custom code have their own dialog or none.
  const confirmEntry = byKey.get("confirm");
  const confirm =
    confirmEntry && readBoolean(ctx, confirmEntry.value, `"confirm" of ${where}`) === true;
  const notStandard = ["custom", "merge", "split"].find((k) => byKey.has(k));
  if (confirmEntry && notStandard)
    ctx.error(
      confirmEntry.keyNode,
      "invalid-action",
      `"confirm" of ${where} goes with a standard action that changes or copies a record, not with "${notStandard}".`,
    );
  const standard = ["on", "when", "set", "add", "copy", "with"]
    .map((k) => byKey.get(k))
    .filter((e) => e !== undefined);
  // The first design's key (2026-10-29): oldest and newest went, the person picks.
  const keep = byKey.get("keep");
  if (keep)
    ctx.error(
      keep.keyNode,
      "invalid-action",
      `"keep" of ${where} was replaced by "into" (chosen or new): the person picks the record that stays, or a new one is made; oldest and newest are gone.`,
    );
  // A merge names its model and nothing else (docs/design/intents.md §3).
  const merge = byKey.get("merge");
  if (merge) {
    const other = [
      custom,
      ...standard,
      ...["input", "output", "split", "move", "touches", "triggers", "examples"].map((k) =>
        byKey.get(k),
      ),
    ].find((e) => e !== undefined);
    if (other) {
      ctx.error(
        other.keyNode,
        "invalid-action",
        `${capitalize(where)} merges records: "merge" takes into and fields and nothing else, no ${other.key}.`,
      );
      return undefined;
    }
    return readMergeAction(ctx, where, byKey, models, common);
  }
  // A split names its model, its list and the fields the new record takes (intents.md §4).
  const split = byKey.get("split");
  if (split) {
    const other = [
      custom,
      ...standard.filter((e) => e.key !== "copy"),
      ...["input", "output", "into", "fields", "touches", "triggers", "examples"].map((k) =>
        byKey.get(k),
      ),
    ].find((e) => e !== undefined);
    if (other) {
      ctx.error(
        other.keyNode,
        "invalid-action",
        `${capitalize(where)} splits a record: "split" takes move and copy and nothing else, no ${other.key}.`,
      );
      return undefined;
    }
    return readSplitAction(ctx, where, byKey, models, common);
  }
  const move = byKey.get("move");
  if (move)
    ctx.error(move.keyNode, "invalid-action", `"move" of ${where} goes with "split: <Model>".`);
  for (const key of ["into", "fields"]) {
    const entry = byKey.get(key);
    if (entry)
      ctx.error(
        entry.keyNode,
        "invalid-action",
        `"${key}" of ${where} goes with "merge: <Model>".`,
      );
  }
  if (custom && standard.length) {
    ctx.error(
      standard[0]?.keyNode ?? keyNode,
      "invalid-action",
      `${capitalize(where)} is either custom (custom: true, with input and output) or standard (on, when and set), not both.`,
    );
    return undefined;
  }
  for (const key of ["touches", "triggers", "examples"]) {
    const entry = byKey.get(key);
    if (entry && !custom)
      ctx.error(
        entry.keyNode,
        "invalid-action",
        `"${key}" of ${where} is a custom action's contract: it goes with "custom: true".`,
      );
  }
  if (standard.length) {
    const action = readStandardAction(ctx, where, keyNode, byKey, models, common);
    return action && confirm && !notStandard ? { ...action, confirm: true } : action;
  }
  if (!custom || readBoolean(ctx, custom.value, `"custom"`) !== true) {
    ctx.error(
      custom?.value ?? keyNode,
      "missing-key",
      `${capitalize(where)} needs "custom: true" (its behavior is code), or "on" and "set" (it sets fields of a record).`,
    );
    return undefined;
  }
  const input = byKey.get("input");
  const output = byKey.get("output");
  const inputs = input ? readFields(ctx, input, `the input of ${where}`, "one") : [];
  const outputs = output ? readFields(ctx, output, `the output of ${where}`, "none") : undefined;
  // The one list of records among the inputs: the action runs on the rows picked (A 171).
  const list = inputs.find((f) => f.type.kind === "relation" && f.type.many);
  return {
    ...common,
    custom: true,
    input: inputs,
    ...(outputs ? { output: outputs } : {}),
    ...(list && list.type.kind === "relation"
      ? { rows: { field: list.name, model: list.type.model } }
      : {}),
    ...readContract(ctx, where, name, byKey, models),
    ...readExamples(ctx, where, byKey, models, inputs, outputs ?? []),
  };
}
