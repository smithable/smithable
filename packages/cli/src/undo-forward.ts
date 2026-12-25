// What an undo does to the database when the change it takes back wrote a migration. A migration
// may have run where this project cannot see (a published app keeps the list of those it applied,
// in order), so one that is written is never taken away: a new one takes the change back.
import { columnOf, emptyValue } from "@smithable/adapter-tanstack";
import {
  type Effect,
  type FieldIR,
  namesAfter,
  type SpecIR,
  storageOf,
  validateSpec,
} from "@smithable/core";
import { conversionFills, conversions } from "./convert-fields.js";
import type { MigrationPlan } from "./generate.js";
import { git } from "./git.js";
import { SPEC_FILES, showAt } from "./managed.js";
import { loadPlugins } from "./plugins.js";
import { type RecordedStep, renamesOf, stepsDone, undoneNames } from "./recorded-steps.js";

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
      const value = together ? undefined : emptyValue(field);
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
