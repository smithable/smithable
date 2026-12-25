// What an undo does to the database when the change it takes back wrote a migration. A migration
// may have run where this project cannot see (a published app keeps the list of those it applied,
// in order), so one that is written is never taken away: a new one takes the change back.
import { columnOf, emptyValue, plural } from "@smithable/adapter-tanstack";
import {
  type Effect,
  type FieldIR,
  isOwnColumn,
  namesAfter,
  type SpecIR,
  storageOf,
  typeKey,
  validateSpec,
  YamlEditor,
} from "@smithable/core";
import { conversionFills, conversions, misfits, saysMisfits } from "./convert-fields.js";
import { countValue, countValues } from "./database.js";
import type { MigrationPlan } from "./generate.js";
import { git } from "./git.js";
import { SPEC_FILES, showAt } from "./managed.js";
import { namesIn } from "./op-data.js";
import { loadPlugins } from "./plugins.js";
import { type RecordedStep, renamesOf, stepsDone, undoneNames } from "./recorded-steps.js";
import { trashGoes, trashImpact } from "./trash-off.js";

/** Whether a commit wrote a migration. */
export function carriesMigration(dir: string, sha: string): boolean {
  return git(dir, [
    "diff-tree",
    "--no-commit-id",
    "-r",
    "--root",
    "--name-only",
    "--diff-filter=A",
    sha,
  ])
    .out.split("\n")
    .some((path) => /^drizzle\/[^/]+\.sql$/.test(path));
}

/** The app a commit's spec describes; undefined when it has none that can be read. */
export function specAt(dir: string, rev: string): SpecIR | undefined {
  const text = showAt(dir, rev, SPEC_FILES.spec);
  return text === null
    ? undefined
    : validateSpec({ path: SPEC_FILES.spec, text }, { plugins: loadPlugins(dir) }).ir;
}

const fieldOf = (ir: SpecIR, model: string, field: string): FieldIR | undefined =>
  ir.models.find((m) => m.name === model)?.fields.find((f) => f.name === field);
const stored = (field?: FieldIR) => (field && storageOf(field) !== "none" ? field : undefined);

/** The steps of the changes made after a commit, oldest first; undefined when one is not known. */
function stepsSince(dir: string, sha: string): RecordedStep[] | undefined {
  const log = git(dir, ["log", "--first-parent", "--reverse", "--format=%B%x1e", `${sha}..HEAD`]);
  if (!log.ok) return undefined;
  const all: RecordedStep[] = [];
  for (const message of log.out.split("\x1e").filter((m) => m.trim())) {
    const steps = stepsDone(dir, message.trim());
    if (!steps) return undefined;
    all.push(...steps);
  }
  return all;
}

/**
 * What taking a change back does to the records, from the app as it is (`today`) to the app
 * without the change (`after`): the names it gave go back as renames, so the values stay; the
 * choice values it replaced come back; `lost` are the stored fields that go with their values.
 * A rename is only ever one the change recorded, never guessed from the two shapes.
 */
export function takenBack(
  dir: string,
  sha: string,
  today: SpecIR,
  after: SpecIR,
): { effects: Effect[]; lost: string[] } {
  const since = stepsSince(dir, sha);
  const own = stepsDone(dir, git(dir, ["log", "-1", "--format=%B", sha]).out) ?? [];
  const { names } = undoneNames(dir, sha);
  const later = namesAfter(renamesOf(since ?? []));
  // A field a later change removed is gone: one on its name now is another.
  const removed = new Set(
    (since ?? []).flatMap(({ op, args, back }) =>
      (op === "removeField" && !back) || (op === "addField" && back)
        ? [`${args.model}.${args.field}`]
        : [],
    ),
  );
  // A field that goes back to the name of one of the app's own columns (refused today, core's
  // names.ts) never had the column: that one stayed, and its own is dropped with what it holds.
  const ownThen = ownColumnsAt(dir, `${sha}^`);
  const effects: Effect[] = [];
  // Each model and field as the change left it: by its name now, and the one it goes back to.
  const models = new Map<string, string>();
  const fields = new Map<string, string>();
  const left = since && specAt(dir, sha);
  for (const model of left ? left.models : []) {
    const now = later.model(model.name);
    const was = names.model(model.name);
    if (now === undefined || !today.models.some((m) => m.name === now)) continue;
    const back = was !== undefined && after.models.some((m) => m.name === was) ? was : now;
    if (back !== now) {
      models.set(now, back);
      effects.push({ kind: "rename-model", from: now, to: back });
    }
    for (const field of model.fields) {
      const nowField = later.field(model.name, field.name);
      const wasField = names.field(model.name, field.name);
      if (nowField === undefined || wasField === undefined || wasField === field.name) continue;
      if (removed.has(`${now}.${nowField}`)) continue;
      const [is, then] = [stored(fieldOf(today, now, nowField)), fieldOf(after, back, wasField)];
      if (!is || !then || storageOf(is) !== storageOf(then)) continue;
      if (storageOf(then) === "value" && ownThen(after, back, wasField)) continue;
      fields.set(`${now}.${nowField}`, wasField);
      effects.push({
        kind: "rename-field",
        model: back,
        from: nowField,
        to: wasField,
        storage: storageOf(is),
      });
    }
  }
  const lost = today.models.flatMap((model) =>
    model.fields
      .filter(stored)
      .filter(
        (f) =>
          !stored(
            fieldOf(
              after,
              models.get(model.name) ?? model.name,
              fields.get(`${model.name}.${f.name}`) ?? f.name,
            ),
          ),
      )
      .map((f) => `${model.name}.${f.name}`),
  );
  // A choice value the change replaced comes back, where the new one is not a value of its own.
  for (const { op, args, back } of own) {
    if (op !== "changeField" || back || !Array.isArray(args.renames)) continue;
    const [model, field] = [String(args.model), String(args.field)];
    const type = fieldOf(after, model, field)?.type;
    if (type?.kind !== "choice") continue;
    const renamed: Record<string, string> = {};
    for (const pair of args.renames as string[]) {
      const [from = "", to = ""] = pair.split("=").map((s) => s.trim());
      if (to && type.values.includes(from) && !type.values.includes(to)) renamed[to] ??= from;
    }
    if (Object.keys(renamed).length)
      effects.push({
        kind: "change-field",
        model,
        field,
        choices: type.values,
        renamed,
        picture: false,
      });
  }
  return { effects, lost };
}

/** Whether a model's column of a name was the app's own, by the app a commit left. */
function ownColumnsAt(dir: string, rev: string) {
  const text = showAt(dir, rev, SPEC_FILES.auth);
  const signIn = text !== null && new YamlEditor(text).get(["signIn"]) !== "none";
  return (ir: SpecIR, model: string, field: string): boolean => {
    const on = ir.models.find((m) => m.name === model);
    return on !== undefined && isOwnColumn(field, on, signIn);
  };
}

/** Stored alike, so a change between them loses nothing: a document and a sound (changeField). */
const storedAs = (key: string) => (key === "sound" ? "file" : key);

/**
 * What the records hold that the app without the change cannot: values that do not fit a type that
 * goes back, and choice values that go. Each is asked for with its count, in words; the records of a
 * choice that goes are left empty, or get the field's default (else its first choice) where it may
 * not be empty. `taken` is what the names and the change's own values do (takenBack).
 */
export function heldBeyond(
  dir: string,
  today: SpecIR,
  after: SpecIR,
  taken: Effect[],
): { effects: Effect[]; asks: { key: string; says: string }[] } {
  const effects: Effect[] = [];
  const asks: { key: string; says: string }[] = [];
  const modelNow = new Map(
    taken.flatMap((e) => (e.kind === "rename-model" ? [[e.from, e.to] as const] : [])),
  );
  const converted = misfits(dir, today, after, namesIn(taken));
  // A trash the app without the change does not have.
  const off = today.models.flatMap((m): Effect[] => {
    const back = modelNow.get(m.name) ?? m.name;
    const then = after.models.find((x) => x.name === back);
    return m.trash && then && !then.trash ? [{ kind: "remove-trash", model: back }] : [];
  });
  effects.push(...off);
  const going = [...taken, ...off];
  // One question for all of them; trashMayLose names what the data check may find fewer of.
  if (trashGoes(dir, today, going).some((c) => c.n > 0))
    asks.push({ key: "", says: trashImpact(dir, today, going) ?? "" });
  for (const model of today.models) {
    const back = modelNow.get(model.name) ?? model.name;
    for (const field of model.fields.filter(stored)) {
      const name =
        taken.flatMap((e) =>
          e.kind === "rename-field" && e.model === back && e.from === field.name ? [e.to] : [],
        )[0] ?? field.name;
      const then = stored(fieldOf(after, back, name));
      if (!then) continue;
      const key = `${model.name}.${field.name}`;
      const { table, column } = columnOf(model.name, field.name, storageOf(field) === "reference");
      const was = storedAs(typeKey(field.type)).replace(/^\w+/, (t) => modelNow.get(t) ?? t);
      if (was !== storedAs(typeKey(then.type))) {
        if (storageOf(field) === "value" && storageOf(then) === "value") {
          const fit = converted.find((c) => c.model === back && c.field.name === name);
          if (fit?.lost)
            asks.push({
              key,
              says: saysMisfits({
                ...fit,
                model: model.name,
                field: { ...fit.field, name: field.name },
              }),
            });
          continue;
        }
        const held = countValues(dir, table, column);
        if (held?.filled)
          asks.push({
            key,
            says: `this converts ${key} to a different type; the values in it are cleared (${held.filled} of ${held.total} ${plural(model.name).toLowerCase()} have a value for it).`,
          });
        continue;
      }
      if (field.type.kind !== "choice" || then.type.kind !== "choice") continue;
      const { values } = then.type;
      const replaced = taken.flatMap((e) =>
        e.kind === "change-field" && e.model === back && e.field === name
          ? Object.keys(e.renamed ?? {})
          : [],
      );
      const instead = then.required ? String(then.default ?? values[0]) : "";
      const gone = field.type.values.filter((v) => !values.includes(v) && !replaced.includes(v));
      const inUse = gone.flatMap((value) => {
        const n = countValue(dir, table, column, value);
        return n ? [{ value, n }] : [];
      });
      for (const { value, n } of inUse)
        asks.push({
          key,
          says: `this takes the choice "${value}" out of ${key}; ${n === 1 ? "1 record holds it and" : `${n} records hold it and`} ${instead ? `${n === 1 ? "gets" : "get"} "${instead}"` : `${n === 1 ? "is" : "are"} left empty`}.`,
        });
      if (inUse.length)
        effects.push({
          kind: "change-field",
          model: back,
          field: name,
          choices: values,
          renamed: Object.fromEntries(gone.map((value) => [value, instead])),
          picture: false,
        });
    }
  }
  return { effects, asks };
}

/**
 * The migration that takes the newest change back. A required field that comes back has no value
 * in a published app's records (it went when the change was published), and the database refuses
 * a required column without one: `fill` says what they hold, or that they may hold nothing.
 */
export function undoMigration(
  dir: string,
  sha: string,
  name: string,
  apply: boolean,
): MigrationPlan {
  const [today, after] = [specAt(dir, sha), specAt(dir, `${sha}^`)];
  const plan: MigrationPlan = { name, renames: [], apply };
  if (!today || !after) return plan;
  const { effects } = takenBack(dir, sha, today, after);
  plan.models = effects.flatMap((e) =>
    e.kind === "rename-model" ? [{ from: e.from, to: e.to }] : [],
  );
  plan.renames = effects.flatMap((e) =>
    e.kind === "rename-field"
      ? [{ model: e.model, from: e.from, to: e.to, reference: e.storage === "reference" }]
      : [],
  );
  plan.values = effects.flatMap((e) =>
    e.kind === "change-field"
      ? Object.entries(e.renamed ?? {}).map(([from, to]) => ({
          model: e.model,
          field: e.field,
          from,
          to,
        }))
      : [],
  );
  plan.fill = after.models.flatMap((model) => {
    const now = plan.models?.find((m) => m.to === model.name)?.from ?? model.name;
    return model.fields.flatMap((field) => {
      if (!field.required || !stored(field)) return [];
      const was = plan.renames.find((r) => r.model === model.name && r.to === field.name)?.from;
      if (stored(fieldOf(today, now, was ?? field.name))?.required) return [];
      const together = model.unique?.some((u) => u.fields.includes(field.name));
      const value = together ? undefined : emptyValue(field, after.app.timezone);
      return [
        {
          ...columnOf(model.name, field.name, storageOf(field) === "reference"),
          ...(value === undefined ? {} : { value }),
        },
      ];
    });
  });
  // A field that goes back to its old type, required or not, by the rules of any change of type.
  plan.converts = conversions(today, after, plan);
  const filled = new Set(plan.fill.map((f) => `${f.table}.${f.column}`));
  plan.fill.push(
    ...conversionFills(today, after, plan, true).filter(
      (f) => !filled.has(`${f.table}.${f.column}`),
    ),
  );
  return plan;
}
