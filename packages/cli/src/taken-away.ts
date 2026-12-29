import { createHash } from "node:crypto";
import { columnOf, plural } from "@smithable/adapter-tanstack";
import {
  type Consequence,
  type Effect,
  type OperationResult,
  type ProjectFiles,
  type SpecIR,
  storageOf,
  validateAuth,
} from "@smithable/core";
import { lossRecords, misfits, saysMisfits } from "./convert-fields.js";
import { countValue, countValues, heldRecords, roleHolders } from "./database.js";
import { heldColumns, heldDigest } from "./held-records.js";
import { choicesJoined, requiredElsewhere, rolesGone, rolesTaken } from "./op-data.js";
import { trashImpact, trashRecords, trashValues } from "./trash-off.js";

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
  /** The roles that go. */
  gone: string[];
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
 * Throws when the records or the people cannot be read: nothing may be taken away then. `records`:
 * the copy it is all read from (atOneMoment), so that what is said is what is compared. `earlier`:
 * what the steps before this one do, when they are not made yet and the database has the old names.
 */
export function takenAway(
  dir: string,
  records: string,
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

  // Each comparison by what it is of, in the names of the app before this step: those are the same
  // before and after an earlier step is made, where the database's own names are not.
  const named: { of: string; records: string }[] = [];
  const saidOf = new Map(
    was.models.flatMap((m, i) => {
      const said = before.models[i];
      const fields = m.fields.map((f, j) => [`${m.name}.${f.name}`, said?.fields[j]?.name]);
      return [
        [m.name, said?.name],
        ...fields.map(([key, field]) => [key, `${said?.name}.${field}`]),
      ] as [string, string][];
    }),
  );
  const compare = (what: string, records: string, model: string, field?: string) => {
    const key = field === undefined ? model : `${model}.${field}`;
    named.push({ of: `${what} ${saidOf.get(key) ?? key}`, records });
  };

  let uncounted = false;
  const joined = effects.flatMap((e) => {
    const held: string[] = [];
    const says = choicesJoined(records, was, [e], held, (...of) => {
      const n = countValue(...of);
      uncounted ||= n === undefined;
      return n;
    }).map((says) => says());
    if (e.kind === "change-field")
      held.forEach((q, i) => {
        compare(`choice ${i}`, q, e.model, e.field);
      });
    return says;
  });
  const trash = trashImpact(dir, was, effects, records);
  const converts = lossRecords(was, after, names);
  for (const c of converts) named.push({ of: `type ${c.model}.${c.field}`, records: c.records });
  // Worked out from the two apps, whatever effect says so: a column that is no longer there, or
  // that points to another kind, loses its values, and a kind that is gone its records too.
  const drops: Consequence["says"][] = [];
  for (const m of was.models) {
    const next = after.models.find((x) => now.model(x.name) === m.name);
    if (!next) {
      const { table } = columnOf(m.name, "id");
      compare("kind", `SELECT ${heldColumns("id")} FROM "${table}" ORDER BY "id"`, m.name);
    }
    for (const f of m.fields) {
      const storage = storageOf(f);
      const to = next?.fields.find((g) => now.field(next.name, g.name) === f.name);
      const other =
        f.type.kind === "relation" &&
        to?.type.kind === "relation" &&
        now.model(to.type.model) !== f.type.model;
      if (storage === "none" || (to && storageOf(to) === storage && !other)) continue;
      const { table, column } = columnOf(m.name, f.name, storage === "reference");
      compare(
        "column",
        `SELECT ${heldColumns(column)} FROM "${table}" WHERE "${column}" IS NOT NULL AND "${column}" <> '' ORDER BY "id"`,
        m.name,
        f.name,
      );
      // Of a field that is gone, core says it (countConsequences).
      if (!to) continue;
      const n = countValues(records, table, column);
      if (!n) uncounted = true;
      else if (n.filled)
        drops.push(
          `this changes what ${saidOf.get(`${m.name}.${f.name}`)} holds, and what it holds now goes: ${n.filled} of ${n.total} ${plural(m.name).toLowerCase()} have a value.`,
        );
    }
  }
  const [bin] = effects.flatMap((e) => (e.kind === "remove-trash" ? [e.model] : []));
  if (bin) for (const q of trashRecords(dir, effects)) compare("trash", q, bin);
  for (const v of trashValues(dir, was, effects)) compare("trash", v.records, v.model, v.field);

  const auth = (text: string | undefined, spec: SpecIR) =>
    text ? validateAuth({ path: AUTH, text }, spec).auth : undefined;
  const [authWas, authNow] =
    result.files.auth === files.auth
      ? []
      : [auth(files.auth, before), auth(result.files.auth, after)];
  const gone = rolesGone(authWas, authNow);
  const quoted = gone.map((name) => `'${name.replaceAll("'", "''")}'`);
  const roles = gone.length
    ? [
        `SELECT CAST("id" AS TEXT) AS "id", "role" FROM "user" WHERE "role" IN (${quoted.join(", ")}) ORDER BY "id"`,
      ]
    : [];
  for (const q of roles) named.push({ of: "roles", records: q });
  const queries = named.map((c) => c.records);
  const lose = rolesTaken(records, authWas, authNow, () => {
    const holders = roleHolders(records);
    if (!holders) throw new Error("who holds the roles could not be read");
    return holders;
  });
  const counted = misfits(records, was, after, names);

  const held = heldRecords(records, queries);
  const holders = heldRecords(records, roles);
  const of = named.map((c) => c.of);
  const found = heldRecords(records, queries, false, of);
  const loses =
    found !== heldDigest([], () => []) && found !== heldDigest(queries, () => [], false, of);
  // A count that failed says nothing, and is not "none".
  if (
    loses &&
    (uncounted ||
      converts.some((c) => !counted.some((m) => m.model === c.model && m.field.name === c.field)))
  )
    throw new Error("what loses a value could not be counted");
  const say = (about: Consequence["about"], undo: Consequence["undo"], all: string[]) =>
    all.map((s) => ({ about, says: `${s.charAt(0).toUpperCase()}${s.slice(1)}`, undo }));
  return {
    says: [
      ...say("access", "full", lose),
      ...say("records", "data-snapshot", [
        ...counted.filter((m) => m.lost > 0).map(saysMisfits),
        ...joined,
        ...drops,
        ...(trash ? [trash] : []),
      ]),
      ...say("records", "full", requiredElsewhere(before, after, result.effects)),
    ],
    queries,
    held,
    roles,
    holders,
    gone,
    ...(loses ? { takes: createHash("sha256").update(found).digest("hex") } : {}),
  };
}
