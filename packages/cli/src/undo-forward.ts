// What an undo does to the database when the change it takes back wrote a migration. A migration
// may have run where this project cannot see (a published app keeps the list of those it applied,
// in order), so one that is written is never taken away: a new one takes the change back.
import { columnOf, emptyValue, plural } from "@smithable/adapter-tanstack";
import {
  type Effect,
  type FieldIR,
  humanize,
  isOwnColumn,
  namesAfter,
  type SpecIR,
  storageOf,
  typeKey,
  validateContent,
  YamlEditor,
} from "@smithable/core";
import {
  conversionFills,
  conversions,
  keepsAll,
  misfits,
  retypedFields,
  saysMisfits,
} from "./convert-fields.js";
import { countInSnapshot, countValue, countValues } from "./database.js";
import type { MigrationPlan } from "./generate.js";
import { git, history } from "./git.js";
import { heldColumns } from "./held-records.js";
import { SPEC_FILES, showAt } from "./managed.js";
import { namesIn, saysKept } from "./op-data.js";
import { loadPlugins } from "./plugins.js";
import { type Dropped, dropsBetween, listed, sayDrops } from "./publish-drops.js";
import { type RecordedStep, renamesOf, stepsDone, undoneNames } from "./recorded-steps.js";
import { publishedMigrations } from "./release-review.js";
import { specOf } from "./spec-of.js";
import { migrationsOf, named, projectMigrations, tablesAt } from "./taken-back.js";
import { trashGoes, trashImpact, trashRecords } from "./trash-off.js";

/** Whether a commit wrote a migration. */
export function carriesMigration(dir: string, sha: string): boolean {
  return migrationsOf(dir, sha).length > 0;
}

/** The app a commit's spec describes; undefined when it has none that can be read. */
export function specAt(dir: string, rev: string): SpecIR | undefined {
  const text = showAt(dir, rev, SPEC_FILES.spec);
  return text === null
    ? undefined
    : specOf({ spec: text, auth: showAt(dir, rev, SPEC_FILES.auth), plugins: loadPlugins(dir) });
}

const fieldOf = (ir: SpecIR, model: string, field: string): FieldIR | undefined =>
  ir.models.find((m) => m.name === model)?.fields.find((f) => f.name === field);
const stored = (field?: FieldIR) => (field && storageOf(field) !== "none" ? field : undefined);

/** The steps of the changes made after a commit, oldest first; undefined when one is not known. */
function stepsSince(dir: string, sha: string): RecordedStep[] | undefined {
  const all: RecordedStep[] = [];
  for (const message of history(dir, [
    "--first-parent",
    "--reverse",
    "--format=%B%x1e",
    `${sha}..HEAD`,
  ])) {
    const steps = stepsDone(dir, message.trim());
    if (!steps) return undefined;
    all.push(...steps);
  }
  return all;
}

/**
 * What taking a change back does to the records, from the app as it is (`today`) to the app
 * without the change (`after`): the names it gave go back as renames, so the values stay; the
 * choice values it replaced come back; `lost` are the stored fields that go with their values, and
 * `stay` the choice values that do not come back by themselves: the records that held one were left
 * empty, or got a value that others hold too, so which they were is not known.
 * A rename is only ever one the change recorded, never guessed from the two shapes.
 */
export function takenBack(
  dir: string,
  sha: string,
  today: SpecIR,
  after: SpecIR,
): { effects: Effect[]; lost: string[]; stay: ChoiceValue[] } {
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
  const stay: ChoiceValue[] = [];
  // A choice value the change replaced comes back, where the new one is not a value of its own.
  for (const { op, args, back } of own) {
    if (op !== "changeField" || back || !Array.isArray(args.renames)) continue;
    const [model, field] = [String(args.model), String(args.field)];
    const type = fieldOf(after, model, field)?.type;
    if (type?.kind !== "choice") continue;
    const renamed: Record<string, string> = {};
    for (const pair of args.renames as string[]) {
      const [from = "", to = ""] = pair.split("=").map((s) => s.trim());
      if (!type.values.includes(from)) continue;
      if (to && !type.values.includes(to)) renamed[to] ??= from;
      if (renamed[to] !== from) stay.push({ model, field, value: from, now: to });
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
  return { effects, lost, stay };
}

/** A choice value a change took out, and what its records got ("" for nothing). */
interface ChoiceValue {
  model: string;
  field: string;
  value: string;
  now: string;
}

/** The values that stay as the change left them, in words; undefined when there are none. */
export function saysStay(
  stay: ChoiceValue[],
  name = (model: string, field: string) => `${model}.${field}`,
): string | undefined {
  if (!stay.length) return undefined;
  const each = stay.map(
    ({ model, field, value, now }) =>
      `${name(model, field)} "${value}" (now ${now ? `"${now}"` : "empty"})`,
  );
  return `Records that held these values before the change keep what it gave them: ${each.join(", ")}.`;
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
 * not be empty. `taken` is what the names and the change's own values do (takenBack). An app that is
 * or may be `published` runs the same migration on records that are not here, so a type that goes
 * back is asked about there too. `keeps` are the choices that go while no record here holds them.
 * `records` finds each record that loses a value, with that value: what a yes is given for.
 */
export function heldBeyond(
  dir: string,
  today: SpecIR,
  after: SpecIR,
  taken: Effect[],
  published: boolean,
): {
  effects: Effect[];
  asks: { key: string; says: string }[];
  keeps: string[];
  records: string[];
} {
  const effects: Effect[] = [];
  const asks: { key: string; says: string }[] = [];
  const keeps: string[] = [];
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
  const records = trashRecords(dir, going);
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
      const { table, column } = columnOf(model.name, field.name, storageOf(field) === "reference");
      const holding = (which: string) =>
        `SELECT ${heldColumns(column)} FROM "${table}" WHERE ${which} ORDER BY "id"`;
      if (!then) {
        records.push(holding(`"${column}" IS NOT NULL`));
        continue;
      }
      const key = `${model.name}.${field.name}`;
      const was = storedAs(typeKey(field.type)).replace(/^\w+/, (t) => modelNow.get(t) ?? t);
      if (was !== storedAs(typeKey(then.type))) {
        if (storageOf(field) === "value" && storageOf(then) === "value") {
          const fit = converted.find((c) => c.model === back && c.field.name === name);
          if (fit) records.push(fit.records);
          if (fit?.lost || (published && !keepsAll(field, then)))
            asks.push({
              key,
              says: fit
                ? saysMisfits({
                    ...fit,
                    model: model.name,
                    field: { ...fit.field, name: field.name },
                  })
                : `this converts ${key} to a different type; values that do not fit are cleared or replaced.`,
            });
          continue;
        }
        records.push(holding(`"${column}" IS NOT NULL`));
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
      if (gone.length)
        records.push(
          holding(`"${column}" IN (${gone.map((v) => `'${v.replaceAll("'", "''")}'`).join(", ")})`),
        );
      const inUse = gone.flatMap((value) => {
        const n = countValue(dir, table, column, value);
        return n ? [{ value, n }] : [];
      });
      for (const { value, n } of inUse)
        asks.push({
          key,
          says: `this takes the choice "${value}" out of ${key}; ${n === 1 ? "1 record holds it and" : `${n} records hold it and`} ${instead ? `${n === 1 ? "gets" : "get"} "${instead}"` : `${n === 1 ? "is" : "are"} left empty`}.${published ? " The same happens in an app that is already published." : ""}`,
        });
      const unused = gone.filter((value) => !inUse.some((u) => u.value === value));
      if (unused.length) keeps.push(saysKept(key, unused));
      // Only those: a value no record here holds stays stored where a published app has it.
      if (inUse.length)
        effects.push({
          kind: "change-field",
          model: back,
          field: name,
          choices: values,
          renamed: Object.fromEntries(inUse.map(({ value }) => [value, instead])),
          picture: false,
        });
    }
  }
  return { effects, asks, keeps, records };
}

export interface StudioUndoLoss {
  label(table: string): string;
  warning: string;
}

interface RemovedValues {
  table: string;
  column?: string;
  count: number;
}

function studioUndoLoss(
  dir: string,
  before: string,
  ir: SpecIR | undefined,
  removed: RemovedValues[],
  staying: ChoiceValue[],
): StudioUndoLoss {
  const text = showAt(dir, before, SPEC_FILES.content);
  const content =
    text && ir ? validateContent({ path: SPEC_FILES.content, text }, ir).content : undefined;
  const models = new Map(ir?.models.map((m) => [columnOf(m.name, "id").table, m]));
  const label = (table: string, count = 2) => {
    const model = models.get(table);
    if (!model) return humanize(table).toLowerCase() || (count === 1 ? "record" : "records");
    const words = content?.models[model.name];
    const one = words?.label ?? humanize(model.name);
    return (count === 1 ? one : (words?.pluralLabel ?? plural(one))).toLowerCase();
  };
  const fieldLabel = (model: string, field: string) =>
    (content?.models[model]?.fields[field]?.label ?? humanize(field)).toLowerCase();
  const names = removed.map(({ table, column, count }) => {
    if (!column) return `${count} ${label(table, count)}`;
    if (column === "deleted_at") return `${count} ${label(table, count)} in the trash`;
    const model = models.get(table);
    const field = model?.fields.find(
      (f) =>
        stored(f) && columnOf(model.name, f.name, storageOf(f) === "reference").column === column,
    );
    const one = model && field ? fieldLabel(model.name, field.name) : "value";
    return `${count} ${count === 1 ? one : plural(one)} on ${label(table)}`;
  });
  const stays = saysStay(
    staying,
    (model, field) => `${fieldLabel(model, field)} on ${label(columnOf(model, "id").table)}`,
  );
  return {
    label,
    warning: [
      "This change is still in place.",
      names.length ? `If you continue, these will come back empty (${names.join(", ")}).` : "",
      stays,
      "Continue only if you can leave those values as described.",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

/**
 * What the records do not get back when the newest change is undone and other migrations were
 * written after its own: the database then runs them all, in order, the change's too. In words, with
 * the number of records in the copy from before the change; undefined when nothing goes.
 */
export function goesBetween(
  dir: string,
  sha: string,
  copy: string,
  showInStudio?: (words: StudioUndoLoss) => void,
): string | undefined {
  const tags = migrationsOf(dir, sha);
  const files = projectMigrations(dir);
  const first = files.findIndex((f) => f.tag === tags[0]);
  if (!tags.length || first < 1 || named(files, tags)) return undefined;
  const [before, after] = [tablesAt(dir, first - 1), tablesAt(dir, first + tags.length - 1)];
  if (!before || !after) return undefined;
  // What the change only gave another name goes back as a rename.
  const plan = undoMigration(dir, sha, "", false);
  const tableOf = (model: string) => columnOf(model, "id").table;
  const renamed = new Set([
    ...(plan.models ?? []).map((m) => tableOf(m.to)),
    ...plan.renames.map((r) => {
      const { table, column } = columnOf(r.model, r.to, r.reference);
      return `${table}.${column}`;
    }),
  ]);
  const gone = Object.values(before).flatMap(({ name: table, columns }) => {
    const now = Object.values(after).find((t) => t.name === table);
    if (!now) return renamed.has(table) ? [] : [{ table }];
    const kept = new Set(Object.values(now.columns).map((c) => c.name));
    return Object.values(columns)
      .filter((c) => !kept.has(c.name) && !renamed.has(`${table}.${c.name}`))
      .map((c) => ({ table, column: c.name }));
  });
  const counts = countInSnapshot(dir, copy, gone);
  const losses: RemovedValues[] = gone.flatMap((missing, i) => {
    const count = counts[i] ?? 0;
    return count ? [{ ...missing, count }] : [];
  });
  const says = losses.map(({ table, column, count }) => {
    const records = count === 1 ? "1 record" : `${count} records`;
    if (column === "deleted_at") return `the trash of ${table} (${records})`;
    return column ? `the values of ${table}.${column} (${records})` : `${table} (${records})`;
  });
  // The choice values it took out, of those the copy has records with.
  const [today, then] = [specAt(dir, sha), specAt(dir, `${sha}^`)];
  const { stay } = today && then ? takenBack(dir, sha, today, then) : { stay: [] };
  const holding = countInSnapshot(
    dir,
    copy,
    stay.map(({ model, field, value }) => ({ ...columnOf(model, field), value })),
  );
  const staying = stay.filter((_, i) => holding[i]);
  const stays = saysStay(staying);
  const removed = says.length
    ? `what the change removed comes back empty: ${says.join(", ")}.`
    : undefined;
  if (!removed && !stays) return undefined;
  if (showInStudio) {
    let words: StudioUndoLoss;
    try {
      words = studioUndoLoss(dir, `${sha}^`, then, losses, staying);
    } catch {
      words = {
        label: () => "records",
        warning:
          "This change is still in place. Some earlier values won’t come back if you continue. Report the problem before undoing this change.",
      };
    }
    showInStudio(words);
  }
  const why = "Another migration was written after this change";
  return [removed ? `${why}, so ${removed}` : `${why}.`, stays].filter(Boolean).join(" ");
}

/**
 * What the undo of a change that is or may be published does at the next publish: it deletes the
 * tables and columns the change added, with what the published app's records hold in them, and it
 * converts back what the change gave another type. The project's own copy says nothing of those.
 * Undefined when there is neither, or the change is known not to be published.
 */
export function deletesPublished(dir: string, sha: string): string | undefined {
  const tags = migrationsOf(dir, sha);
  const first = projectMigrations(dir).findIndex((f) => f.tag === tags[0]);
  if (!tags.length || first < 1) return undefined;
  const published = publishedMigrations(dir);
  if (published !== undefined && published <= first) return undefined;
  const [before, after] = [tablesAt(dir, first - 1), tablesAt(dir, first + tags.length - 1)];
  if (!before || !after) return undefined;
  const plan = undoMigration(dir, sha, "", false);
  const tableOf = (model: string) => columnOf(model, "id").table;
  const lost = dropsBetween(after, before, {
    tables: new Map((plan.models ?? []).map((m) => [tableOf(m.from), tableOf(m.to)])),
    columns: new Set(
      plan.renames.map((r) => {
        const { table, column } = columnOf(r.model, r.from, r.reference);
        return `${table}.${column}`;
      }),
    ),
  });
  const [now, then] = [specAt(dir, sha), specAt(dir, `${sha}^`)];
  const back = now && then ? retypedFields(now, then, plan) : [];
  const says = (what: Dropped[]) => listed(sayDrops(dir, sha, now, what));
  const parts = [
    lost.length ? `deletes ${says(lost)} in the published app, and they do not come back` : "",
    back.length
      ? `gives ${says(back.map(({ was }) => columnOf(was.model, was.field.name)))} their type from before in the published app, and clears or changes those that do not fit it`
      : "",
  ].filter(Boolean);
  if (!parts.length) return undefined;
  return `${published === undefined ? "Only if you published this change: the" : "The"} next publish ${parts.join(". It also ")}.`;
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
  const plan: MigrationPlan = { name, renames: [], apply, takesBack: migrationsOf(dir, sha) };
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
