import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { columnOf } from "@smithable/adapter-tanstack";
import {
  type Consequence,
  type OperationResult,
  type ProjectFiles,
  type SpecIR,
  validateAuth,
} from "@smithable/core";
import { conversionRecords, misfits, saysMisfits } from "./convert-fields.js";
import { databasePath, heldRecords } from "./database.js";
import { heldColumns, heldDigest } from "./held-records.js";
import { choicesJoined, namesIn, requiredElsewhere, rolesTaken } from "./op-data.js";
import { trashRecords } from "./trash-off.js";

/** What one operation takes from the records and the people there are now. */
export interface TakenAway {
  /** What a form's question says of it besides the consequences core knows. */
  says: Consequence[];
  /** Reads each record that loses something, for the migration to compare in its own step. */
  queries: string[];
  /** What the queries find now (heldDigest). */
  held: string;
  /** Names what is lost, by whom or by which record; none while nobody and nothing loses. */
  takes?: string;
}

const AUTH = "smithable.auth.yml";

/** Throws when the records cannot be read: nothing may be taken away then. */
export function takenAway(
  dir: string,
  files: ProjectFiles,
  result: Extract<OperationResult, { ok: true }>,
  before: SpecIR,
  after: SpecIR,
): TakenAway {
  const { effects } = result;
  const names = namesIn(effects);
  // A kind or a field as the database has it, before the change's own renames.
  const model = (name: string) => names.models.find((m) => m.to === name)?.from ?? name;
  const queries = conversionRecords(before, after, names);
  const joined = choicesJoined(dir, before, effects, queries).map((says) => says());
  for (const e of effects)
    if (e.kind === "remove-field" && e.storage !== "none") {
      const { table, column } = columnOf(model(e.model), e.field, e.storage === "reference");
      queries.push(
        `SELECT ${heldColumns(column)} FROM "${table}" WHERE "${column}" IS NOT NULL AND "${column}" <> '' ORDER BY "id"`,
      );
    } else if (e.kind === "remove-model") {
      const { table } = columnOf(model(e.model), "id");
      queries.push(`SELECT ${heldColumns("id")} FROM "${table}" ORDER BY "id"`);
    }
  queries.push(...trashRecords(dir, effects));
  const auth = (text: string | undefined, spec: SpecIR) =>
    text ? validateAuth({ path: AUTH, text }, spec).auth : undefined;
  const roles =
    result.files.auth === files.auth
      ? []
      : rolesTaken(dir, auth(files.auth, before), auth(result.files.auth, after));
  const say = (about: Consequence["about"], undo: Consequence["undo"], all: string[]) =>
    all.map((s) => ({ about, says: `${s.charAt(0).toUpperCase()}${s.slice(1)}`, undo }));
  const held = heldRecords(dir, queries);
  const loses =
    queries.length > 0 && existsSync(databasePath(dir)) && held !== heldDigest(queries, () => []);
  return {
    says: [
      ...say("access", "full", roles),
      ...say("records", "data-snapshot", [
        ...misfits(dir, before, after, names)
          .filter((m) => m.lost > 0)
          .map(saysMisfits),
        ...joined,
      ]),
      ...say("records", "full", requiredElsewhere(before, after, effects)),
    ],
    queries,
    held,
    ...(roles.length || loses
      ? {
          takes: createHash("sha256")
            .update(JSON.stringify([roles, held]))
            .digest("hex"),
        }
      : {}),
  };
}
