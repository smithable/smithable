import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { columnOf } from "@smithable/adapter-tanstack";
import {
  type Consequence,
  type Effect,
  type OperationResult,
  type ProjectFiles,
  type SpecIR,
  validateAuth,
} from "@smithable/core";
import { lossRecords, misfits, saysMisfits } from "./convert-fields.js";
import { databasePath, heldRecords, roleHolders } from "./database.js";
import { heldColumns, heldDigest } from "./held-records.js";
import { choicesJoined, requiredElsewhere, rolesGone, rolesTaken } from "./op-data.js";
import { trashRecords, trashValues } from "./trash-off.js";

/** What one operation takes from the records and the people there are now. */
export interface TakenAway {
  /** What a form's question says of it besides the consequences core knows. */
  says: Consequence[];
  /** Reads each record that loses something, for the migration to compare in its own step. */
  queries: string[];
  /** What the queries find (heldDigest). */
  held: string;
  /** Those of the queries that read who holds a role that goes, and what they find. */
  roles: string[];
  holders: string;
  /** Names what is lost, by whom or by which record; none while nobody and nothing loses. */
  takes?: string;
}

const AUTH = "smithable.auth.yml";

/** The names the database has for the kinds and fields that these effects have renamed. */
function storedNames(effects: Effect[]) {
  const models = new Map<string, string>();
  const fields = new Map<string, string>();
  const model = (name: string) => models.get(name) ?? name;
  const field = (of: string, name: string) => fields.get(`${model(of)}.${name}`) ?? name;
  for (const e of effects)
    if (e.kind === "rename-model") {
      models.set(e.to, model(e.from));
      models.delete(e.from);
    } else if (e.kind === "rename-field") {
      const was = field(e.model, e.from);
      fields.delete(`${model(e.model)}.${e.from}`);
      fields.set(`${model(e.model)}.${e.to}`, was);
    }
  return { model, field };
}

/** The app with the names its database has. */
const asStored = (ir: SpecIR, { model, field }: ReturnType<typeof storedNames>): SpecIR => ({
  ...ir,
  models: ir.models.map((m) => ({
    ...m,
    name: model(m.name),
    fields: m.fields.map((f) => ({
      ...f,
      name: field(m.name, f.name),
      type: f.type.kind === "relation" ? { ...f.type, model: model(f.type.model) } : f.type,
    })),
  })),
});

/**
 * Throws when the records or the people cannot be read: nothing may be taken away then. `earlier`:
 * what the steps before this one do, when they are not made yet and the database has the old names.
 */
export function takenAway(
  dir: string,
  files: ProjectFiles,
  result: Extract<OperationResult, { ok: true }>,
  before: SpecIR,
  after: SpecIR,
  earlier: Effect[] = [],
): TakenAway {
  const was = asStored(before, storedNames(earlier));
  const now = storedNames([...earlier, ...result.effects]);
  const names = {
    models: after.models
      .map((m) => ({ from: now.model(m.name), to: m.name }))
      .filter(({ from, to }) => from !== to),
    renames: after.models.flatMap((m) =>
      m.fields
        .map((f) => ({ model: m.name, from: now.field(m.name, f.name), to: f.name }))
        .filter(({ from, to }) => from !== to),
    ),
  };
  const effects = result.effects.flatMap((e): Effect[] => {
    if (e.kind === "remove-field" || e.kind === "change-field")
      return [{ ...e, model: now.model(e.model), field: now.field(e.model, e.field) }];
    if (e.kind === "remove-model" || e.kind === "remove-trash")
      return [{ ...e, model: now.model(e.model) }];
    return [];
  });

  const queries: string[] = [];
  const joined = choicesJoined(dir, was, effects, queries).map((says) => says());
  const converts = lossRecords(was, after, names);
  queries.push(...converts.map((c) => c.records));
  for (const e of effects)
    if (e.kind === "remove-field" && e.storage !== "none") {
      const { table, column } = columnOf(e.model, e.field, e.storage === "reference");
      queries.push(
        `SELECT ${heldColumns(column)} FROM "${table}" WHERE "${column}" IS NOT NULL AND "${column}" <> '' ORDER BY "id"`,
      );
    } else if (e.kind === "remove-model") {
      const { table } = columnOf(e.model, "id");
      queries.push(`SELECT ${heldColumns("id")} FROM "${table}" ORDER BY "id"`);
    }
  queries.push(...trashRecords(dir, effects), ...trashValues(dir, was, effects));

  const auth = (text: string | undefined, spec: SpecIR) =>
    text ? validateAuth({ path: AUTH, text }, spec).auth : undefined;
  const [authWas, authNow] =
    result.files.auth === files.auth
      ? []
      : [auth(files.auth, before), auth(result.files.auth, after)];
  const gone = rolesGone(authWas, authNow).map((name) => `'${name.replaceAll("'", "''")}'`);
  const roles = gone.length
    ? [
        `SELECT CAST("id" AS TEXT) AS "id", "role" FROM "user" WHERE "role" IN (${gone.join(", ")}) ORDER BY "id"`,
      ]
    : [];
  queries.push(...roles);
  const lose = rolesTaken(dir, authWas, authNow, () => {
    const holders = roleHolders(dir);
    if (!holders) throw new Error("who holds the roles could not be read");
    return holders;
  });
  const counted = misfits(dir, was, after, names);

  // What is compared later is read first: what comes in between makes `takes` another one.
  const held = heldRecords(dir, queries);
  const holders = heldRecords(dir, roles);
  // By their place and not by their names: a kind has another one once an earlier step is made.
  const places = queries.map((_, i) => String(i));
  const found = heldRecords(dir, queries, false, places);
  const loses =
    queries.length > 0 &&
    existsSync(databasePath(dir)) &&
    found !== heldDigest(queries, () => [], false, places);
  // A count that failed says nothing, and is not "none".
  if (
    loses &&
    converts.some((c) => !counted.some((m) => m.model === c.model && m.field.name === c.field))
  )
    throw new Error("the values that do not fit could not be counted");
  const say = (about: Consequence["about"], undo: Consequence["undo"], all: string[]) =>
    all.map((s) => ({ about, says: `${s.charAt(0).toUpperCase()}${s.slice(1)}`, undo }));
  return {
    says: [
      ...say("access", "full", lose),
      ...say("records", "data-snapshot", [
        ...counted.filter((m) => m.lost > 0).map(saysMisfits),
        ...joined,
      ]),
      ...say("records", "full", requiredElsewhere(before, after, result.effects)),
    ],
    queries,
    held,
    roles,
    holders,
    ...(loses ? { takes: createHash("sha256").update(found).digest("hex") } : {}),
  };
}
