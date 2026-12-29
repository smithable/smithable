import { existsSync } from "node:fs";
import { join } from "node:path";
import { columnOf, plural } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  convertsField,
  type Effect,
  type FieldIR,
  isUpload,
  type SpecIR,
  storageOf,
  storesFiles,
  USER_MODEL,
  validateSamples,
  YamlEditor,
} from "@smithable/core";
import { fieldBefore, misfits, saysMisfits } from "./convert-fields.js";
import { countOutside, countValue, countValues, roleHolders } from "./database.js";
import { heldColumns } from "./held-records.js";
import { followedSamples, lacks, sampleRows, sampleText } from "./op-samples.js";
import { treeText } from "./secrets.js";
import { trashImpact } from "./trash-off.js";

/** The stored fields `before` has and `after` has not: columns a change from files drops. */
export function lostFields(before: SpecIR, after: SpecIR): string[] {
  return before.models.flatMap((model) =>
    model.fields
      .filter((f) => storageOf(f) !== "none")
      .filter(
        (f) =>
          !after.models.find((m) => m.name === model.name)?.fields.some((g) => g.name === f.name),
      )
      .map((f) => `${model.name}.${f.name}`),
  );
}

/**
 * The records a narrowed bound leaves outside, for each field whose min or max now lets less in
 * (T758): a number by its value (an amount in its stored cents), a text by its length.
 */
export function outsideBounds(dir: string, before: SpecIR, after: SpecIR): string[] {
  const told: string[] = [];
  for (const model of after.models)
    for (const field of model.fields) {
      if (field.min === undefined && field.max === undefined) continue;
      const old = before.models
        .find((m) => m.name === model.name)
        ?.fields.find((f) => f.name === field.name);
      if (!old) continue;
      // Only the bounds that now let less in: a record already outside an unchanged one is not
      // this change's doing.
      const min =
        field.min !== undefined && (old.min === undefined || field.min > old.min)
          ? field.min
          : undefined;
      const max =
        field.max !== undefined && (old.max === undefined || field.max < old.max)
          ? field.max
          : undefined;
      if ((min === undefined && max === undefined) || field.type.kind !== "scalar") continue;
      const name = field.type.name;
      const text = ["string", "text", "markdown"].includes(name);
      const scale = name === "money" ? 100 : 1;
      if (!text && !["int", "decimal", "money"].includes(name)) continue;
      const { table, column } = columnOf(model.name, field.name);
      const n = countOutside(dir, table, column, {
        // An amount in its stored cents, rounded (0.14 * 100 is 14.000000000000002).
        ...(min !== undefined ? { min: Math.round(min * scale) } : {}),
        ...(max !== undefined ? { max: Math.round(max * scale) } : {}),
        length: text,
      });
      if (!n) continue;
      const bounds = [
        min !== undefined ? `${text ? "shorter than" : "below"} ${min}` : "",
        max !== undefined ? `${text ? "longer than" : "above"} ${max}` : "",
      ]
        .filter(Boolean)
        .join(" or ");
      told.push(
        `${n} ${n === 1 ? model.name.toLowerCase() : plural(model.name).toLowerCase()} already ${n === 1 ? "has" : "have"} ${field.name} ${bounds}${text ? " characters" : ""}; ${n === 1 ? "it keeps" : "they keep"} it until edited, when the new bounds apply.`,
      );
    }
  return told;
}

/**
 * Stops a choice field losing a value that records or samples still hold, unless the change
 * says what they get instead: it names the value, how many hold it, and how to say it.
 */
export function choicesInUse(
  dir: string,
  before: SpecIR,
  after: SpecIR,
  effects: Effect[],
): string | undefined {
  for (const effect of effects) {
    if (effect.kind !== "change-field" || !effect.choices.length) continue;
    const old = before.models
      .find((m) => m.name === effect.model)
      ?.fields.find((f) => f.name === effect.field);
    if (old?.type.kind !== "choice") continue;
    const gone = old.type.values.filter(
      (v) => !effect.choices.includes(v) && !(v in (effect.renamed ?? {})),
    );
    const { table, column } = columnOf(effect.model, effect.field);
    const file = join(dir, "samples", `${effect.model}.yml`);
    const rows = existsSync(file) ? new YamlEditor(treeText(file)).get([]) : [];
    const samples = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    for (const value of gone) {
      const records = countValue(dir, table, column, value) ?? 0;
      const inSamples = samples.filter((row) => row?.[effect.field] === value).length;
      if (!records && !inSamples) continue;
      const held = [
        records ? `${records} ${records === 1 ? "record" : "records"}` : "",
        inSamples ? `${inSamples} ${inSamples === 1 ? "sample" : "samples"}` : "",
      ]
        .filter(Boolean)
        .join(" and ");
      // Left empty only where the field may be empty.
      const field = after.models
        .find((m) => m.name === effect.model)
        ?.fields.find((f) => f.name === effect.field);
      const empty = field && !field.required ? ` (or ${value}= to leave them empty)` : "";
      return `${held} of ${effect.model} still hold "${value}" in ${effect.field}. Say what they get instead: --renames ${value}=${effect.choices[0]}${empty}.`;
    }
  }
  return undefined;
}

/**
 * Stops changes the migration could not apply to existing rows: a field becoming required
 * while some rows have no value, or a new required column without a default on a table that
 * already has rows (including a field whose storage changes).
 */
export function requiredButEmpty(
  dir: string,
  before: SpecIR,
  after: SpecIR,
  effects: Effect[],
): string | undefined {
  // A renamed field is not new: look it up under its old name. One that leaves its column behind
  // (the app's own, core's names.ts) has no values yet, and is.
  const oldName = new Map(
    effects.flatMap((e) =>
      e.kind === "rename-field" && e.storage !== "none"
        ? [[`${e.model}.${e.to}`, e.from] as const]
        : [],
    ),
  );
  for (const model of after.models) {
    for (const field of model.fields) {
      const storage = storageOf(field);
      if (!field.required || field.default !== undefined || storage === "none") continue;
      const name = oldName.get(`${model.name}.${field.name}`) ?? field.name;
      const old = before.models
        .find((m) => m.name === model.name)
        ?.fields.find((f) => f.name === name);
      const reference = storage === "reference";
      const noun = (n: number) =>
        n === 1 ? model.name.toLowerCase() : plural(model.name).toLowerCase();
      if (!old || storageOf(old) !== storage) {
        const rows = countValues(dir, columnOf(model.name, "id").table, "id")?.total ?? 0;
        if (rows > 0) {
          const change = old
            ? `Change ${field.name} to optional first`
            : `Add ${field.name} as optional first`;
          return `There ${rows === 1 ? "is" : "are"} already ${rows} ${noun(rows)}, and a new required column needs a value for each. ${change} (without "!"), fill it in, then make it required${reference ? "" : ", or give it a default"}.`;
        }
        continue;
      }
      if (old.required) continue;
      const { table, column } = columnOf(model.name, name, reference);
      const counts = countValues(dir, table, column);
      const empty = counts ? counts.total - counts.filled : 0;
      if (empty > 0) {
        return `${empty} ${noun(empty)} ${empty === 1 ? "has" : "have"} no ${field.name}. Fill ${empty === 1 ? "it" : "them"} in${reference ? "" : ", or give the field a default,"} before making it required.`;
      }
    }
  }
  return undefined;
}

/**
 * What a kind of record and a field of it were called before a change: nothing for a kind that was
 * not there, and no `field` for a field that was not.
 */
type NamesBefore = (
  model: string,
  field: string,
) => { model: string; field: string | undefined } | undefined;

/**
 * Back through a change's steps, each in the names of its time. A name that a step took away from
 * something was free after it, so what has that name in the end is new, and so is a field that was
 * removed and added again. A kind of record made again has no records: its fields are not told of.
 */
export const stepsBack =
  (effects: Effect[]): NamesBefore =>
  (model, field) => {
    const was: { model: string; field: string | undefined } = { model, field };
    for (const e of effects.toReversed()) {
      if (e.kind === "rename-model") {
        if (e.to === was.model) was.model = e.from;
        else if (e.from === was.model) return undefined;
      } else if (e.kind === "rename-field" && e.model === was.model) {
        // One that leaves its column behind (the app's own, core's names.ts) has no values yet.
        if (e.to === was.field) was.field = e.storage === "none" ? undefined : e.from;
        else if (e.from === was.field) was.field = undefined;
      } else if (e.kind === "remove-model" && e.model === was.model) {
        return undefined;
      } else if (e.kind === "remove-field" && e.model === was.model && e.field === was.field) {
        was.field = undefined;
      }
    }
    return was;
  };

/** The same for the renames between two versions of an app (restore.ts), which hold all at once. */
export const versionBack =
  (effects: Effect[]): NamesBefore =>
  (model, field) => {
    const { models, renames } = namesIn(effects);
    const before = (list: { from: string; to: string }[], name: string) =>
      list.find((r) => r.to === name)?.from ??
      (list.some((r) => r.from === name) ? undefined : name);
    const was = before(models, model);
    if (was === undefined) return undefined;
    const fields = renames.filter((r) => r.model === model);
    return { model: was, field: before(fields, field) };
  };

/**
 * The required fields a change adds, without a default, to a kind of record that is there: this
 * project has none of them (requiredButEmpty), but a published app may, and it would not start.
 */
export function requiredElsewhere(before: SpecIR, after: SpecIR, was: NamesBefore): string[] {
  return after.models.flatMap((model) =>
    model.fields
      .filter((field) => {
        if (!field.required || field.default !== undefined || storageOf(field) === "none")
          return false;
        const names = was(model.name, field.name);
        const old = names && before.models.find((m) => m.name === names.model);
        const same = old?.fields.find((f) => f.name === names?.field);
        return old !== undefined && (!same || storageOf(same) !== storageOf(field));
      })
      .map(({ name, defaultFormula, defaultMe }) => {
        const late = defaultFormula || defaultMe;
        const why = late
          ? "and its default, worked out as a record is made, does not reach the records already there"
          : "and has no default";
        return `${model.name}.${name} is required ${why}. If a published app already has ${plural(model.name).toLowerCase()}, they have no value for it, and the new version does not start: give it a ${late ? "fixed " : ""}default or make it optional (without "!") then.`;
      }),
  );
}

/**
 * Stops a field that comes to need a value (made required, new and required, or without its default)
 * while the sample records would be without one, as the app could then not be generated. It asks
 * the samples as the change leaves them, and names their file and how to say what they get.
 */
export function samplesWithout(
  dir: string,
  before: SpecIR,
  after: SpecIR,
  effects: Effect[],
): string | undefined {
  const files = followedSamples(dir, effects);
  const textOf = (model: string) =>
    files.get(model) ?? (files.has(model) ? null : sampleText(dir, model));
  const names = namesIn(effects);
  for (const model of after.models) {
    const given = (field: FieldIR) =>
      effects.some(
        (e) =>
          e.kind === "change-field" &&
          e.samples !== undefined &&
          e.model === model.name &&
          e.field === field.name,
      );
    const asked = model.fields.filter((field) => {
      if (given(field)) return true;
      if (!field.required || field.default !== undefined || storageOf(field) === "none")
        return false;
      const { was } = fieldBefore(before, names, model.name, field.name);
      return !was?.required || was.default !== undefined;
    });
    const file = `samples/${model.name}.yml`;
    const rows = asked.length ? sampleRows(textOf(model.name)) : [];
    for (const field of asked) {
      const empty = rows.filter(
        // `owner: Maja` names the record's sample user, whose the owner's field then is.
        (row) => lacks(row, field.name) && !(model.ownedBy === field.name && !lacks(row, "owner")),
      ).length;
      if (empty) {
        const start = `${empty} ${empty === 1 ? "record" : "records"} in ${file} ${empty === 1 ? "has" : "have"} no ${field.name}.`;
        const person = field.type.kind === "relation" && field.type.model === USER_MODEL;
        if (person || storesFiles(field))
          return `${start} Sample records cannot have ${person ? "a person who signs in" : "a document or a sound"}, so leave ${field.name} optional (without "!").`;
        if (isUpload(field) || (field.unique && empty > 1))
          return `${start} Write ${empty === 1 ? "it" : "one for each"} in that file before making it required.`;
        return `${start} Say what ${empty === 1 ? "it gets" : "they get"} when making it required: changeField ${model.name} ${field.name} ... --samples <value>.`;
      }
      if (!given(field)) continue;
      if (field.unique) {
        const values = rows.map((row) => String((row as Record<string, unknown>)[field.name]));
        if (new Set(values).size < values.length)
          return `No two records may have the same ${field.name}, and the samples in ${file} would. Write one for each in that file before making it required.`;
      }
      if (field.type.kind !== "relation") continue;
      // Another record is named by its title or its number, which only the samples can tell.
      const all = after.models.flatMap(({ name }) => {
        const text = textOf(name);
        return text === null ? [] : [{ path: `samples/${name}.yml`, text }];
      });
      const wrong = validateSamples(all, after).diagnostics.find(
        (d) => d.file === file && d.code === "unknown-record",
      );
      if (wrong) return `The sample records cannot get that ${field.name}: ${wrong.message}`;
    }
  }
  return undefined;
}

/** The roles a change takes away. */
export const rolesGone = (before?: AuthIR, after?: AuthIR): string[] =>
  (before?.roles ?? [])
    .map((role) => role.name)
    .filter((name) => !after?.roles.some((role) => role.name === name));

/** Every record of the app, and who has which role, as queries for heldDigest: no sessions and no logs. */
export const everyRecord = (ir: SpecIR): string[] => [
  ...ir.models.map((m) => `SELECT * FROM "${columnOf(m.name, "id").table}" ORDER BY "id"`),
  'SELECT "id", "role" FROM "user" ORDER BY "id"',
];

/**
 * The roles a change takes away while people hold them, each in a sentence with how many: they keep
 * signing in, without what the role let them do. When the people cannot be read, it says that.
 */
export function rolesTaken(dir: string, before?: AuthIR, after?: AuthIR): string[] {
  const gone = rolesGone(before, after);
  if (!gone.length) return [];
  const holders = roleHolders(dir);
  if (!holders)
    return [
      `this takes away the ${gone.length === 1 ? "role" : "roles"} ${gone.join(", ")}, and who has ${gone.length === 1 ? "it" : "them"} could not be read just now.`,
    ];
  return gone.flatMap((name) => {
    const people = holders.get(name);
    if (!people) return [];
    const [have, they] =
      people === 1 ? ["person has", "that person keeps"] : ["people have", "they keep"];
    return `${people} ${have} the role ${name}, which goes: ${they} signing in, without what it let them do, until given another role.`;
  });
}

/**
 * The choices a change empties, or makes one with another, each in a sentence with how many records
 * of this project hold them. Asked first: afterwards nothing tells which record had which, and an
 * undo reaches this project's records only. Read the counts when the question is made. A choice
 * that only gets another name loses nothing.
 */
export function choicesJoined(
  dir: string,
  before: SpecIR,
  effects: Effect[],
  records: string[],
): (() => string)[] {
  return effects.flatMap((e) => {
    if (e.kind !== "change-field" || !e.renamed) return [];
    const type = before.models
      .find((m) => m.name === e.model)
      ?.fields.find((f) => f.name === e.field)?.type;
    if (type?.kind !== "choice") return [];
    const { renamed } = e;
    const becomes = (value: string) =>
      (Object.hasOwn(renamed, value) ? renamed[value] : undefined) ?? value;
    const { table, column } = columnOf(e.model, e.field);
    const held = (value: string) => {
      const n = countValue(dir, table, column, value) ?? 0;
      return `${n || "no"} ${n === 1 ? "record holds" : "records hold"} "${value}"`;
    };
    const after =
      "Undo brings them back here, but not in an app that is already published, whose records are not counted here.";
    return [...new Set(type.values.filter((v) => becomes(v) !== v).map(becomes))].flatMap((to) => {
      const from = type.values.filter((v) => becomes(v) === to);
      if (!to || from.length > 1) {
        const values = from.map((value) => `'${value.replaceAll("'", "''")}'`).join(", ");
        records.push(
          `SELECT ${heldColumns(column)} FROM "${table}" AS source WHERE source."${column}" IN (${values}) ORDER BY source."id"`,
        );
      }
      if (!to)
        return [
          () =>
            `this leaves ${e.model}.${e.field} empty where it is ${from.map((v) => `"${v}"`).join(" or ")}; here ${from.map(held).join(", ")}. ${after}`,
        ];
      return from.length > 1
        ? [
            () =>
              `this makes ${from.map((v) => `"${v}"`).join(" and ")} one choice of ${e.model}.${e.field}, "${to}", and which record had which is not known afterwards; here ${from.map(held).join(", ")}. ${after}`,
          ]
        : [];
    });
  });
}

/** The choices a change takes out while no record here holds them: a published app's may, and keep them. */
export function choicesKept(before: SpecIR, effects: Effect[]): string[] {
  return effects.flatMap((e) => {
    if (e.kind !== "change-field" || !e.choices.length) return [];
    const type = before.models
      .find((m) => m.name === e.model)
      ?.fields.find((f) => f.name === e.field)?.type;
    if (type?.kind !== "choice") return [];
    const gone = type.values.filter(
      (v) => !e.choices.includes(v) && !Object.hasOwn(e.renamed ?? {}, v),
    );
    return gone.length ? [saysKept(`${e.model}.${e.field}`, gone)] : [];
  });
}
export const saysKept = (field: string, gone: string[]) =>
  `${gone.map((v) => `"${v}"`).join(" and ")} can no longer be chosen in ${field}; no record here holds ${gone.length === 1 ? "it" : "them"}, and one in an app that is already published keeps it until it is edited.`;

/** The names a change gives, for the fields that change type under them. */
export const namesIn = (effects: Effect[]) => ({
  models: effects.flatMap((e) => (e.kind === "rename-model" ? [{ from: e.from, to: e.to }] : [])),
  renames: effects.flatMap((e) =>
    e.kind === "rename-field" ? [{ model: e.model, from: e.from, to: e.to }] : [],
  ),
});

/** What a destructive change does to existing data, in plain words: each loss, in one text. */
export function dataImpact(
  dir: string,
  before: SpecIR,
  after: SpecIR,
  effects: Effect[],
  args: Record<string, unknown>,
): string {
  const values = (model: string, field: string, reference = false) => {
    const { table, column } = columnOf(model, field, reference);
    const counts = countValues(dir, table, column);
    return counts
      ? `${counts.filled} of ${counts.total} ${plural(model).toLowerCase()} have a value for it`
      : "";
  };
  const counted = misfits(dir, before, after, namesIn(effects));
  const converts = (model: string, field: string) => {
    const own = counted.find((m) => m.model === model && m.field.name === field);
    if (own) return saysMisfits(own);
    // A reference, or no database to count in.
    const held = values(model, field);
    return `this converts ${model}.${field} to a different type; values that do not fit are cleared or replaced${held ? ` (${held})` : ""}.`;
  };
  const says = effects.flatMap((e) => {
    if (e.kind === "remove-field") {
      if (e.storage === "none") return [];
      const held = values(e.model, e.field, e.storage === "reference");
      return [`this deletes the ${e.field} column${held ? `; ${held}` : ""}.`];
    }
    if (e.kind === "change-field")
      return convertsField(e, before, after) ? [converts(e.model, e.field)] : [];
    return [];
  });
  const trash = trashImpact(dir, before, effects);
  if (trash) says.push(trash);
  const code = effects.flatMap((e) =>
    e.kind === "remove-action" || e.kind === "remove-query" ? (e.code ?? []) : [],
  );
  if (code.length)
    says.push(`this deletes the code written for it, ${code.join(" and ")}; undo brings it back.`);
  if (says.length) return says.join(" Also ");
  // An operation that loses something other than a field's values (a section's kind, a language,
  // a timer) names it in its own description; no field is invented for it.
  return typeof args.model === "string" && typeof args.field === "string"
    ? converts(args.model, args.field)
    : "what it takes away is lost; undo brings it back.";
}
