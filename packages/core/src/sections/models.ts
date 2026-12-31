import { isMap, type ParsedNode } from "yaml";
import { conditionText, followRenamed, lostValues } from "../condition.js";
import {
  checkKeys,
  type Entry,
  mapEntries,
  type ParseContext,
  readBoolean,
  readString,
  TAKEN_NAME,
} from "../context.js";
import "../formula.js";
import { type ModelIR, SCALAR_TYPES, USER_MODEL } from "../ir.js";
import "../naming.js";
import type { JsonSchema, SpecSection } from "../section.js";
import { sensitiveKind, sensitiveMessage } from "../sensitive.js";
import { WINDOW_KEY } from "../show-window.js";
import "../suggest.js";
import "./field-type.js";
import { modelOperations, renameInFormulas, renameValuesInFormulas } from "./model-operations.js";
import { nameCircle } from "./name-parts.js";
import {
  FIELD_NAME_PATTERN,
  MODEL_NAME_PATTERN,
  nameRule,
  OBJECT_NAMES,
  ownFieldProblem,
  ownModelProblem,
} from "./names.js";
import { NUMBER_FORMAT_SCHEMA } from "./number-format.js";
import {
  checkSchedules,
  followSchedules,
  occupiesSchema,
  readOccupies,
  readSchedule,
  scheduleSchema,
} from "./schedule.js";
import { readSemanticText, TEXT_KEYS } from "./text.js";
import { textSchema } from "./text-schema.js";

export { deadlineText, readDeadline } from "./models/capacity.js";
export { readField } from "./models/fields.js";
export { checkExampleValue, checkModelFormulas } from "./models/formulas.js";

// The parts load after the modules above, which load in the order they always have: core's
// modules import one another, and a part loaded first would reach them in another order.
import { deadlineText, readCapacity } from "./models/capacity.js";
import { RESERVED_FIELDS, readField, ruleConditions } from "./models/fields.js";
import { checkFormulas } from "./models/formulas.js";
import { followNameParts, readNamedBy } from "./models/named-by.js";
import { checkOwners, checkRelations, type RelationNodes } from "./models/relations.js";
import { followReview, readReview } from "./models/review.js";
import { followThread, readThread } from "./models/thread.js";
import { followUnique, readUniqueTogether } from "./models/unique.js";

const types = SCALAR_TYPES.join("|");
const choice = "[a-z][A-Za-z0-9]*";
const model = "[A-Z][A-Za-z0-9]*";
const shorthandPattern = `^\\s*(?:(?:${types})!?(?:\\s+unique)?(?:\\s*=\\s*\\S.*)?|${model}!?(?:\\s+unique)?|${model}\\[\\]|${choice}(?:\\s*\\|\\s*${choice})+)\\s*$`;
const typePattern = `^\\s*(?:(?:${types})!?(?:\\s+unique)?|${model}!?(?:\\s+unique)?|${model}\\[\\]|${choice}(?:\\s*\\|\\s*${choice})+)\\s*$`;

/** A condition's value, as an action's `when` writes it: a choice's value, a list of them, or true/false. */
const conditionValueSchema: JsonSchema = {
  oneOf: [{ type: ["string", "boolean"] }, { type: "array", items: { type: "string" } }],
};

const fieldSchema: JsonSchema = {
  oneOf: [
    {
      type: "string",
      pattern: shorthandPattern,
      description: `A type with optional "!" (required), "unique" and "= default", e.g. "string!" or "int! = 60". Or choices: "draft | sent | paid" (the first is the default).`,
    },
    {
      type: "object",
      required: ["type"],
      additionalProperties: false,
      properties: {
        type: {
          type: "string",
          pattern: typePattern,
          description:
            'What the field holds: a type (string, money, date, …), another model (Customer, or Order[] for all that refer here), or choices ("draft | sent | paid").',
        },
        required: {
          type: ["boolean", "object"],
          description:
            "A record cannot be saved without it; or a condition, e.g. { status: [inProgress, closed] }: required while the record fits it.",
          additionalProperties: conditionValueSchema,
        },
        by: {
          enum: ["app", "person"],
          description:
            "app: the form never shows it; its default (a value, or ME()), an action, an incoming entry or code fills it. person: the one who adds the record picks it.",
        },
        sequence: {
          type: "boolean",
          description:
            "On an int!: the app gives each new record the next number after the highest (an order or invoice number); the form never shows it.",
        },
        locked: {
          type: ["boolean", "object"],
          description:
            "true: set when the record is made, never changed after; or a condition, e.g. { status: closed }: read-only while the record fits it. An action's set may still change it. On a list, a condition only: while the record fits it, no record is added to the list, changed, moved or deleted.",
          additionalProperties: conditionValueSchema,
        },
        unique: {
          oneOf: [{ type: "boolean" }, { type: "string", enum: ["owner", "app"] }],
          description:
            "No two records may hold the same value: true (among one owner's records when records are read by their owners only, else in the whole app), owner or app to say which outright.",
        },
        default: {
          type: ["string", "number", "boolean"],
          description: `For choices, "none" means no default. ME() on a field that refers to User: who makes the record.`,
        },
        min: {
          type: "number",
          description: "The smallest number allowed; for a text, its shortest length.",
        },
        max: {
          type: "number",
          description: "The largest number allowed; for a text, its longest length.",
        },
        numberFormat: NUMBER_FORMAT_SCHEMA,
        formula: {
          type: "string",
          description:
            'Computes the value, spreadsheet-style, e.g. "quantity * unitPrice" or "SUM(lines.amount)".',
        },
        examples: {
          type: "array",
          description: "Inputs and the expected result of the formula; each becomes a test.",
          items: {
            type: "object",
            required: ["input", "expected"],
            additionalProperties: false,
            properties: {
              input: { type: "object", description: "The values of the fields the formula reads." },
              expected: { description: "What the formula must give for them." },
            },
          },
        },
        ...textSchema,
      },
    },
  ],
};

export const modelsSection: SpecSection<"models"> = {
  key: "models",
  required: false,
  operations: modelOperations,
  // Every model by name and type, a plugin's without what only the plugin can change.
  follow(spec, effect, _, ir) {
    const scheduled = followSchedules(spec, effect, ir.models);
    if (scheduled) return scheduled;
    // Formulas (and their examples) and an owner field follow a renamed field.
    // A field a capacity counts on cannot go while it does.
    if (effect.kind === "remove-field") {
      // Nor one a sibling's lock or requirement names (record-rules.md §2–3).
      const named = ruleConditions(ir, effect.model).find(
        (r) => r.field !== effect.field && effect.field in r.condition,
      );
      if (named)
        return {
          refusal: `${effect.model}.${named.field} is ${named.rule} when ${conditionText(named.condition)}; change its rules first.`,
        };
      followReview(spec, effect.model, effect.field);
      followUnique(spec, effect.model, effect.field);
      followThread(spec, effect.model, effect.field);
      followNameParts(spec, ir, effect.model, effect.field);
      for (const m of ir.models) {
        const c = m.capacity;
        if (!c) continue;
        const perField = m.fields.find((f) => f.name === c.per);
        const target = perField?.type.kind === "relation" ? perField.type.model : undefined;
        const uses =
          (m.name === effect.model &&
            (c.per === effect.field || (c.where && effect.field in c.where))) ||
          (target === effect.model &&
            (c.max === `${c.per}.${effect.field}` ||
              [c.closes, c.cancelUntil].some((d) => d?.field === `${c.per}.${effect.field}`)));
        if (uses)
          return {
            refusal: `${m.name}'s capacity counts on ${effect.model}.${effect.field}; change the capacity first.`,
          };
      }
      return undefined;
    }
    // Nor can a capacity count on a choice value that goes; one that was renamed is followed,
    // there and in the formulas that compare with it.
    if (effect.kind === "change-field") {
      if (effect.renamed)
        renameValuesInFormulas(spec, ir, effect.model, effect.field, effect.renamed);
      // A lock's or a requirement's condition follows a renamed value; one that goes is refused.
      for (const r of ruleConditions(ir, effect.model)) {
        const named = r.condition[effect.field];
        if (named === undefined) continue;
        const path = ["models", effect.model, "fields", r.field, r.key, effect.field];
        const lost = lostValues(followRenamed(spec, path, named, effect.renamed), effect.choices);
        if (lost.length)
          return {
            refusal: `${effect.model}.${r.field} is ${r.rule} when ${effect.field} is ${lost.join(" or ")}; change its rules first.`,
          };
      }
      for (const m of ir.models) {
        const named = m.name === effect.model ? m.capacity?.where?.[effect.field] : undefined;
        const wanted =
          named === undefined
            ? undefined
            : followRenamed(
                spec,
                ["models", m.name, "capacity", "where", effect.field],
                named,
                effect.renamed,
              );
        const lost = wanted === undefined ? [] : lostValues(wanted, effect.choices);
        if (lost.length)
          return {
            refusal: `${m.name}'s capacity counts ${effect.model} records where ${effect.field} is ${lost.join(" or ")}; change the capacity first.`,
          };
      }
      return undefined;
    }
    if (effect.kind !== "rename-field") return undefined;
    // A lock's or a requirement's condition names the field by its new name.
    for (const r of ruleConditions(ir, effect.model))
      if (effect.from in r.condition)
        spec.renameKey(
          [
            "models",
            effect.model,
            "fields",
            r.field === effect.from ? effect.to : r.field,
            r.key,
            effect.from,
          ],
          effect.to,
        );
    followReview(spec, effect.model, effect.from, effect.to);
    followUnique(spec, effect.model, effect.from, effect.to);
    followThread(spec, effect.model, effect.from, effect.to);
    followNameParts(spec, ir, effect.model, effect.from, effect.to);
    renameInFormulas(spec, ir, effect.model, effect.from, effect.to);
    if (ir.models.find((m) => m.name === effect.model)?.ownedBy === effect.from)
      spec.set(["models", effect.model, "ownedBy"], effect.to);
    for (const m of ir.models) {
      const c = m.capacity;
      if (!c) continue;
      const path = ["models", m.name, "capacity"];
      if (m.name === effect.model && c.per === effect.from) {
        spec.set([...path, "per"], effect.to);
        if (typeof c.max === "string")
          spec.set([...path, "max"], `${effect.to}.${c.max.split(".")[1]}`);
      }
      if (m.name === effect.model && c.where && effect.from in c.where)
        spec.renameKey([...path, "where", effect.from], effect.to);
      const perField = m.fields.find((f) => f.name === c.per);
      const target = perField?.type.kind === "relation" ? perField.type.model : undefined;
      if (
        target === effect.model &&
        typeof c.max === "string" &&
        c.max === `${c.per}.${effect.from}`
      )
        spec.set([...path, "max"], `${c.per}.${effect.to}`);
      // A deadline follows the reference renamed on this model, or its date-time renamed on the referenced model.
      for (const key of ["closes", "cancelUntil"] as const) {
        const deadline = c[key];
        if (!deadline) continue;
        const [ref, field] = deadline.field.split(".");
        const next =
          m.name === effect.model && ref === effect.from
            ? `${effect.to}.${field}`
            : target === effect.model && ref === c.per && field === effect.from
              ? `${c.per}.${effect.to}`
              : undefined;
        if (next) spec.set([...path, key], deadlineText({ ...deadline, field: next }));
      }
    }
    return undefined;
  },
  schema: {
    type: "object",
    description: "The data the application stores. Model names are PascalCase.",
    propertyNames: { pattern: MODEL_NAME_PATTERN.source },
    additionalProperties: {
      type: "object",
      required: ["fields"],
      additionalProperties: false,
      properties: {
        fields: {
          type: "object",
          description: "What a record holds: each field's name and its type.",
          minProperties: 1,
          propertyNames: {
            pattern: FIELD_NAME_PATTERN.source,
            not: { enum: [...RESERVED_FIELDS, ...OBJECT_NAMES] },
          },
          additionalProperties: fieldSchema,
        },
        ownedBy: {
          type: "string",
          description:
            "The field that owns the record instead of its creator: a User field, an email field (whoever signed in with that address), or a reference to a record with an owner of its own (one step, never two).",
        },
        review: {
          oneOf: [
            { type: "string", enum: ["all"] },
            { type: "array", items: { type: "string" }, minItems: 1 },
          ],
          description:
            "Pictures and files that wait for a reviewer before others see them: all (every picture and file field) or a list of them. A required one holds the whole record until it is approved; an optional one only the file.",
        },
        [WINDOW_KEY]: {
          type: "boolean",
          description:
            "Each record may have a time to appear and a time to go; outside them only the people who may change it see it.",
        },
        trash: {
          type: "boolean",
          description:
            "Deleted records stay in a trash for thirty days, where whoever may delete them can restore them; then they are removed for good.",
        },
        namedBy: {
          oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
          description:
            "What names a record, its title wherever one record is shown or referred to: a field (a text, a choice, a date, a number, an amount), a reference (that record's own name) or a field one reference away (classType.name), or a list of such parts joined with \" · \" ([classType, startsAt]). Left out, the first short text field is the title, else the first long text, else the record's number.",
        },
        thread: {
          type: "object",
          additionalProperties: false,
          description:
            "The records as messages of a conversation (a page shows a list of them as a thread): which field is the body, who wrote it, which side is ours; what is left out is read from the fields.",
          properties: {
            body: {
              type: "string",
              description: "The message's text: a text or markdown field (or a string).",
            },
            author: {
              type: "string",
              description: "Who wrote it: a field that refers to User, or an email field.",
            },
            side: {
              type: "object",
              required: ["field", "ours"],
              additionalProperties: false,
              description:
                "Which side a message is on: a two-valued choice field, and the value that is our side.",
              properties: {
                field: { type: "string", description: "A choice field with two values." },
                ours: {
                  type: "string",
                  description: "The value that means our side (shown on the right).",
                },
              },
            },
          },
        },
        unique: {
          type: "array",
          minItems: 1,
          items: {
            oneOf: [
              { type: "array", items: { type: "string" }, minItems: 2 },
              {
                type: "object",
                required: ["fields"],
                additionalProperties: false,
                properties: {
                  fields: {
                    type: "array",
                    items: { type: "string" },
                    minItems: 2,
                    description: "Two or more of the model's stored fields, unique together.",
                  },
                  scope: {
                    type: "string",
                    enum: ["owner", "app"],
                    description:
                      "owner: among one owner's records; app: in the whole app. Left out, as the access says, like a field's unique: true.",
                  },
                },
              },
            ],
          },
          description:
            "Fields unique together, e.g. [[customer, number]]: no two records hold the same values in all of them; { fields: [customer, number], scope: app } says where (owner: among one owner's records; app: in the whole app).",
        },
        capacity: {
          type: "object",
          description:
            "At most max records per record that per refers to, e.g. { per: session, max: session.capacity }: a booking's places.",
          required: ["per", "max"],
          additionalProperties: false,
          properties: {
            per: { type: "string", description: "A required reference of this model." },
            max: {
              oneOf: [{ type: "integer", minimum: 1 }, { type: "string" }],
              description:
                'A whole number, or a whole-number field of the referenced record, "reference.field".',
            },
            closes: {
              type: "string",
              description:
                'Until when a record may be added: a date-time of the referenced record ("session.startsAt"), as it is or a period before it ("2 hours before session.startsAt").',
            },
            cancelUntil: {
              type: "string",
              description:
                "Until when a record's owner may delete it (\"24 hours before session.startsAt\"); roles that delete everyone's pass.",
            },
            closesChanges: {
              type: "boolean",
              description:
                "true: from cancelUntil on, the owner may not move it to another record either, nor take it out of where (needs cancelUntil); its other fields stay open, and so do the roles with write. Written on every new capacity with cancelUntil whose reference is not locked; without it a move stays open.",
            },
            where: {
              type: "object",
              description: "Only records with these choice or yes/no values count.",
            },
          },
        },
        schedule: scheduleSchema,
        occupies: occupiesSchema,
        ...textSchema,
      },
    },
  },
  parse(ctx, node) {
    if (node === undefined) return [];
    const models: ModelIR[] = [];
    ctx.define("model", USER_MODEL);
    const entries = mapEntries(ctx, node, `"models"`) ?? [];
    const shared: Shared = {
      names: new Set([USER_MODEL, ...entries.map((e) => e.key)]),
      relationNodes: new Map(),
      namedBy: [],
      unread: new Set(),
    };
    for (const { key, keyNode, value } of entries) {
      if (key === USER_MODEL) {
        ctx.error(
          keyNode,
          "reserved-name",
          `"${USER_MODEL}" is built in: it is the people who sign in, described in smithable.auth.yml.`,
          `Every record already has an owner, the user who created it. To point at a user, add a field of type User (e.g. "seller: User"), or make that field the owner with "ownedBy".`,
        );
        continue;
      }
      if (!MODEL_NAME_PATTERN.test(key)) {
        ctx.error(keyNode, "invalid-name", nameRule("model", key));
        continue;
      }
      const problem = ownModelProblem(
        key,
        "every",
        entries.map((e) => e.key),
      );
      if (problem) ctx.error(keyNode, TAKEN_NAME, problem);
      ctx.define("model", key);
      models.push(readModel(ctx, key, keyNode, value, shared));
    }
    checkRelations(ctx, models, shared.relationNodes, shared.unread);
    // From here to the end of the spec a check may look at any model's fields.
    ctx.unreadField = shared.unread.size > 0;
    checkOwners(ctx, models);
    for (const [model, entry] of shared.namedBy) readNamedBy(ctx, model, models, entry);
    for (const [model, entry] of shared.namedBy) {
      const circle = nameCircle(model, models);
      if (circle)
        ctx.error(
          entry.keyNode,
          "invalid-value",
          `${model.name}'s name comes back to itself: ${circle.join(" → ")}. One of them must be named by its own fields.`,
        );
    }
    checkFormulas(ctx, models);
    checkSchedules(ctx, models);
    return models;
  },
};

/** What the models, read one by one, leave for the checks that need them all. */
interface Shared {
  /** Every model's name, for a type that names one. */
  names: ReadonlySet<string>;
  relationNodes: RelationNodes;
  /** Each model's `namedBy`: a part may be one reference away. */
  namedBy: [ModelIR, Entry][];
  /** The models with a field that could not be read, or whose type names no model. */
  unread: Set<string>;
}

function readModel(
  ctx: ParseContext,
  name: string,
  keyNode: ParsedNode,
  node: ParsedNode | null,
  shared: Shared,
): ModelIR {
  const model: ModelIR = { name, fields: [] };
  ctx.mark(`model:${name}`, keyNode);
  const entries = mapEntries(ctx, node, `model "${name}"`);
  if (!entries) return model;
  const known = checkKeys(ctx, entries, `model "${name}"`, {
    allowed: [
      "fields",
      "ownedBy",
      "namedBy",
      "capacity",
      "schedule",
      "occupies",
      "trash",
      WINDOW_KEY,
      "review",
      "unique",
      "thread",
      ...TEXT_KEYS,
    ],
    later: ["examples"],
    content: ["label", "title"],
    moved: {
      access: `who may read, add, change and delete ${name} records is said by the roles in smithable.auth.yml (roles.<role>.write: [${name}], and so on).`,
    },
  });
  Object.assign(model, readSemanticText(ctx, known));
  const trash = known.find((e) => e.key === "trash");
  if (trash) {
    const on = readBoolean(ctx, trash.value, `"trash" of "${name}"`);
    if (on) model.trash = true;
  }
  const window = known.find((e) => e.key === WINDOW_KEY);
  if (window) {
    const on = readBoolean(ctx, window.value, `"${WINDOW_KEY}" of "${name}"`);
    if (on) model.window = true;
  }
  const ownedBy = known.find((e) => e.key === "ownedBy");
  if (ownedBy) {
    const field = readString(ctx, ownedBy.value, `"ownedBy" of "${name}"`);
    if (field !== undefined) {
      model.ownedBy = field;
      ctx.mark(`ownedBy:${name}`, ownedBy.value);
    }
  }
  const capacity = known.find((e) => e.key === "capacity");
  if (capacity) {
    const read = readCapacity(ctx, capacity.value, name);
    if (read) {
      model.capacity = read;
      ctx.mark(`capacity:${name}`, capacity.value);
    }
  }
  const schedule = known.find((e) => e.key === "schedule");
  const readSched = schedule && readSchedule(ctx, schedule.value, name);
  if (readSched) model.schedule = readSched;
  const occupies = known.find((e) => e.key === "occupies");
  const readOcc = occupies && readOccupies(ctx, occupies.value, name);
  if (readOcc) {
    model.occupies = readOcc;
    ctx.mark(`occupies:${name}`, occupies?.value);
  }
  const fields = known.find((e) => e.key === "fields");
  if (!fields) {
    ctx.error(keyNode, "missing-key", `Model "${name}" needs "fields".`);
    return model;
  }
  const fieldEntries = mapEntries(ctx, fields.value, `the fields of "${name}"`) ?? [];
  if (fieldEntries.length === 0 && isMap(fields.value)) {
    ctx.error(fields.keyNode, "missing-key", `Model "${name}" needs at least one field.`);
  }
  // A field's conditions (locked, required) name the model's other fields: read once all are in.
  const pending: ((model: ModelIR) => void)[] = [];
  for (const entry of fieldEntries) {
    const field = readField(ctx, name, entry, pending);
    if (!field) {
      shared.unread.add(name);
      continue;
    }
    // Kept even when refused, so what refers to it finds it: the error alone stops the build.
    model.fields.push(field);
    ctx.mark(`field:${name}.${field.name}`, entry.keyNode);
    const problem = ownFieldProblem(
      field.name,
      model,
      fieldEntries.map((e) => e.key),
    );
    if (problem) ctx.error(entry.keyNode, TAKEN_NAME, problem);
    // A name that looks like data an app should not hold, or hold with great care.
    const sensitive = sensitiveKind(field);
    if (sensitive)
      ctx.warning(entry.keyNode, sensitive, sensitiveMessage(sensitive, name, field.name));
    if (field.type.kind === "relation") {
      shared.relationNodes.set(`${name}.${field.name}`, entry.value ?? entry.keyNode);
      if (!shared.names.has(field.type.model)) shared.unread.add(name);
    }
  }
  ctx.unreadField = shared.unread.has(name);
  for (const read of pending) read(model);
  const review = known.find((e) => e.key === "review");
  if (review) readReview(ctx, model, review);
  const unique = known.find((e) => e.key === "unique");
  if (unique) readUniqueTogether(ctx, model, unique);
  const thread = known.find((e) => e.key === "thread");
  if (thread) readThread(ctx, model, thread);
  ctx.unreadField = false;
  const namedBy = known.find((e) => e.key === "namedBy");
  if (namedBy) shared.namedBy.push([model, namedBy]);
  return model;
}
