// What turning a kind's trash off removes, before it does (docs/design/trash.md §2): counted with
// the query its migration uses, and refused while a record that stays requires one in the trash.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { columnOf, plural, trashQuery } from "@smithable/adapter-tanstack";
import { type Effect, looseReferrers, type SpecIR, storageOf, trashGroup } from "@smithable/core";
import { countFailed, countTrash, countValues, databasePath } from "./database.js";
import { heldColumns } from "./held-records.js";

/** The schema's snapshot as the newest migration left it. */
function newestSnapshot(dir: string): string | undefined {
  const meta = join(dir, "drizzle", "meta");
  try {
    const { entries } = JSON.parse(readFileSync(join(meta, "_journal.json"), "utf8")) as {
      entries: { idx: number }[];
    };
    const path = join(meta, `${String(entries.at(-1)?.idx).padStart(4, "0")}_snapshot.json`);
    return existsSync(path) ? readFileSync(path, "utf8") : undefined;
  } catch {
    return undefined;
  }
}

/** The kinds, as they are named before the change, whose trash it turns off. */
const losing = (effects: Effect[]) =>
  effects.flatMap((e) => {
    if (e.kind !== "remove-trash") return [];
    const was = effects.find((r) => r.kind === "rename-model" && r.to === e.model);
    return [was?.kind === "rename-model" ? was.from : e.model];
  });

const some = (n: number, model: string) =>
  `${n} ${n === 1 ? model.toLowerCase() : plural(model).toLowerCase()}`;

/** How many records of each kind go for good, and how many cannot; none without a database. */
function counted(dir: string, ir: SpecIR, models: string[], records?: string) {
  const snapshot = newestSnapshot(dir);
  const tableOf = (model: string) => columnOf(model, "id").table;
  const rows = snapshot
    ? countTrash(records ?? dir, trashQuery(snapshot, models.map(tableOf)))
    : undefined;
  if (records && snapshot && !rows && existsSync(databasePath(dir)))
    throw new Error("what is in the trash could not be counted");
  // Without a migration to read, each kind's own trash is counted alone.
  const alone = () =>
    models.map((m) => {
      const n = countValues(records ?? dir, tableOf(m), "deleted_at");
      if (!n && records && existsSync(databasePath(dir)))
        countFailed(records, tableOf(m), "deleted_at");
      return { t: tableOf(m), held: 0, n: n?.filled ?? 0 };
    });
  return (rows ?? alone()).flatMap(({ t, held, n }) => {
    const model = ir.models.find((m) => tableOf(m.name) === t);
    return model ? [{ model: model.name, held: held === 1, n }] : [];
  });
}

/** How many records of each kind go for good with a trash, those of other kinds that go along too. */
export const trashGoes = (dir: string, before: SpecIR, effects: Effect[], records?: string) => {
  const models = losing(effects);
  return models.length ? counted(dir, before, models, records).filter((c) => !c.held) : [];
};

/** The records that go for good with a trash, as a query for heldDigest. */
export function trashRecords(dir: string, effects: Effect[]): string[] {
  const tables = losing(effects).map((m) => columnOf(m, "id").table);
  if (!tables.length) return [];
  const snapshot = newestSnapshot(dir);
  return snapshot
    ? [
        `${trashQuery(snapshot, tables)} SELECT \`t\`, CAST(\`id\` AS TEXT) AS \`id\` FROM \`gone\` ORDER BY 1, 2`,
      ]
    : tables.map(
        (t) =>
          `SELECT CAST("id" AS TEXT) AS "id" FROM "${t}" WHERE "deleted_at" IS NOT NULL ORDER BY 1`,
      );
}

/** The values that go for good with a trash, and the links to its records that are emptied, by field. */
export function trashValues(
  dir: string,
  before: SpecIR,
  effects: Effect[],
): { model: string; field: string; records: string }[] {
  const models = losing(effects);
  if (!models.length) return [];
  const snapshot = newestSnapshot(dir);
  const tableOf = (model: string) => columnOf(model, "id").table;
  const gone = snapshot ? `${trashQuery(snapshot, models.map(tableOf))} ` : "";
  const ids = (model: string) =>
    snapshot
      ? `SELECT "id" FROM "gone" WHERE "t" = '${tableOf(model)}'`
      : `SELECT "id" FROM "${tableOf(model)}" WHERE "deleted_at" IS NOT NULL`;
  const kinds = [
    ...new Set(models.flatMap((m) => [m, ...trashGroup(before, m).map((e) => e.model)])),
  ];
  return kinds.flatMap((kind) => [
    ...(before.models.find((m) => m.name === kind)?.fields ?? [])
      .filter((f) => storageOf(f) !== "none")
      .map((f) => {
        const { table, column } = columnOf(kind, f.name, storageOf(f) === "reference");
        const records = `${gone}SELECT ${heldColumns(column)} FROM "${table}" WHERE "id" IN (${ids(kind)}) ORDER BY "id"`;
        return { model: kind, field: f.name, records };
      }),
    ...looseReferrers(before, kind).map(({ model, via }) => {
      const { table, column } = columnOf(model, via, true);
      const records = `${gone}SELECT ${heldColumns(column)} FROM "${table}" WHERE "${column}" IN (${ids(kind)}) ORDER BY "id"`;
      return { model, field: via, records };
    }),
  ]);
}

/**
 * The question before a trash goes: how many records, and those of other kinds that go along.
 * `records`: the copy to count in (atOneMoment); it throws where they cannot be counted.
 */
export function trashImpact(
  dir: string,
  before: SpecIR,
  effects: Effect[],
  records?: string,
): string | undefined {
  const models = losing(effects);
  if (!models.length) return undefined;
  const gone = trashGoes(dir, before, effects, records);
  const own = models.map((m) => some(gone.find((c) => c.model === m)?.n ?? 0, m));
  const along = gone.filter((c) => !models.includes(c.model)).map((c) => some(c.n, c.model));
  return `this removes the ${own.join(" and ")} in the trash for good${along.length ? `, with the ${along.join(" and ")} in the trash that cannot be without them` : ""}. A published app does the same when it is updated, and keeps a record in its trash that another one there requires.`;
}

/**
 * Why a trash cannot be turned off yet: a record outside it requires one that is in it, always or
 * while it fits a condition (which is not worked out here). Emptying the trash in the app keeps
 * such a record too.
 */
export function trashStillNeeded(
  dir: string,
  before: SpecIR,
  effects: Effect[],
): string | undefined {
  const models = losing(effects);
  if (!models.length) return undefined;
  const held = counted(dir, before, models).filter((c) => c.held && models.includes(c.model));
  const ways = "Restore it in the app, or have them point to another one, first.";
  for (const { model, n } of held) {
    const by = before.models.flatMap((m) =>
      m.fields
        .filter((f) => f.type.kind === "relation" && !f.type.many && f.type.model === model)
        .filter((f) => f.required)
        .map((f) => `${m.name}.${f.name}`),
    );
    return `${some(n, model)} in the trash ${n === 1 ? "is" : "are"} still required by other records (${by.join(", ")}). ${ways}`;
  }
  const snapshot = newestSnapshot(dir);
  for (const m of before.models)
    for (const f of m.fields) {
      if (!f.requiredWhen || f.type.kind !== "relation" || f.type.many) continue;
      const target = f.type.model;
      const gone = [...models, ...models.flatMap((x) => trashGroup(before, x).map((e) => e.model))];
      if (!snapshot || !gone.includes(target)) continue;
      const [to, from] = [columnOf(target, "id").table, columnOf(m.name, f.name, true)];
      const live = m.trash ? "`deleted_at` IS NULL AND " : "";
      const query = trashQuery(
        snapshot,
        models.map((x) => columnOf(x, "id").table),
      );
      const n = countTrash(
        dir,
        `${query}, \`gone_by\` AS (SELECT 1 FROM \`${from.table}\` WHERE ${live}\`${from.column}\` IN (SELECT \`id\` FROM \`gone\` WHERE \`t\` = '${to}'))`,
        "SELECT '' AS `t`, 1 AS `held`, count(*) AS `n` FROM `gone_by`",
      )?.[0]?.n;
      if (n)
        return `${some(n, m.name)} ${n === 1 ? "points" : "point"} to ${plural(target).toLowerCase()} in the trash and may require them (${m.name}.${f.name}). ${ways}`;
    }
  return undefined;
}

/** What the data check may find fewer of once a trash went: those kinds, and links to them. */
export function trashMayLose(before: SpecIR, effects: Effect[]): string[] {
  const kinds = losing(effects).flatMap((m) => [m, ...trashGroup(before, m).map((e) => e.model)]);
  return kinds.flatMap((m) => [m, ...looseReferrers(before, m).map((r) => `${r.model}.${r.via}`)]);
}
