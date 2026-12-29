// The development database in an upgrade: its migration is tried on a copy of the records before the
// upgrade is kept, and one that only adds is then run on them with a snapshot, as an edit's is
// (op-apply.ts). One that may delete or change something is left to the app's next start, which says
// what goes and waits for a yes. Without a development database (a fresh clone, as the hosted service
// upgrades one) there is nothing to try, and the first start runs it.
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  copyForTrial,
  databasePath,
  dropTrials,
  keepForPerson,
  migratedSince,
  migrationsWait,
  restoreDatabase,
  snapshotDatabase,
} from "./database.js";
import { applyPending, migrationHashes } from "./generate.js";
import type { Io } from "./io.js";
import { beginOp, endOp, pruneToRecent } from "./op-recovery.js";
import { otherData, startApp } from "./pending-first.js";
import { projectMigrations } from "./taken-back.js";

export interface UpgradeRecords {
  /** The snapshot's name, and the marker's. */
  id: string;
  /** A development database from before the upgrade, copied under `id`. */
  snapshot: boolean;
  /** The marker is there, by which the next change puts a cut-off upgrade back. */
  began: boolean;
  /** How many migrations the project had, and those of them the database had yet to run (undefined: not known). */
  from: number;
  waited: string[] | undefined;
  /** The upgrade is in Git: nothing goes back from here. */
  committed: boolean;
}

/** Before the upgrade's first write: the copy it goes back to, and the marker only a kill leaves. */
export function beginRecords(dir: string): UpgradeRecords {
  const id = new Date().toISOString().replace(/[-:.]/g, "").replace("T", "-").slice(0, 17);
  // An app told of another data folder does not use this one: it is left alone.
  const snapshot =
    otherData(dir) === undefined && existsSync(databasePath(dir)) && snapshotDatabase(dir, id);
  const from = projectMigrations(dir).length;
  const waited = snapshot ? migrationsWait(dir) : [];
  const began = beginOp(dir, { id, snapshot, importing: false });
  return { id, snapshot, began, from, waited, committed: false };
}

/**
 * Tries the upgrade's migration on a copy of the records, and runs it on them when it only adds.
 * What to say of it; undefined when the upgrade cannot be kept, as said. The commit names the
 * snapshot either way, as an edit's does: the running app may take the migration in at any moment.
 */
export async function migrateRecords(
  dir: string,
  io: Io,
  { id, snapshot, began, from, waited }: UpgradeRecords,
  additive: boolean,
): Promise<string | undefined> {
  if (!snapshot) return "";
  if (!waited) {
    io.err(
      "The development database's list of migrations could not be read, so the upgrade's database change could not be tried. Try again when the database is available.\n",
    );
    return undefined;
  }
  let asks: string | undefined;
  try {
    const copy = copyForTrial(dir, id);
    let ran = startApp(dir, undefined, undefined, copy);
    // Its lock lies beside the database it opened: without one there it was not the copy, and no
    // yes meant for the copy may reach another.
    if (!existsSync(join(copy, "db", "migrating.lock")) && typeof ran !== "string") {
      io.err(
        "The app's start (src/db/index.ts) did not open the copy of your development database it was given, so the upgrade's database change could not be tried and the upgrade was not kept.\n",
      );
      return undefined;
    }
    if (typeof ran === "object") {
      asks = ran.says;
      ran = startApp(dir, ran.word, undefined, copy);
    }
    if (ran !== true) {
      io.err(
        `The upgrade's database change fails on the records in your development database. It was tried on a copy: they are as they were.\n${typeof ran === "string" ? `${ran}\n` : ""}`,
      );
      return undefined;
    }
  } finally {
    dropTrials(dir);
  }
  // Somebody else's migrations are not this command's to run, nor is a deletion its to agree to; and
  // without the marker nothing would put a cut-off one back.
  if (!additive || !began || asks || waited.length)
    return migratedSince(dir, id)
      ? "The running app has taken it into your development database.\n"
      : `It ran on a copy of your records. Your development database gets it when the app next starts${asks ? `, which asks first: it ${asks}` : ""}.\n`;
  const listed = { from, hashes: migrationHashes(dir).slice(from) };
  const plan = { name: "upgrade", renames: [], apply: true, listed };
  if (!(await applyPending(dir, io, undefined, plan))) {
    io.err("Migrating the development database failed.\n");
    return undefined;
  }
  return "It ran on a copy of your records first, and your development database has it now.\n";
}

/** After an upgrade that was not kept: the database as it was, when a migration ran on it. */
export function endRecords(dir: string, io: Io, records: UpgradeRecords): void {
  const { id, snapshot, began, committed } = records;
  try {
    if (!committed && snapshot && migratedSince(dir, id)) {
      // An upgrade takes minutes: what was entered in the running app meanwhile stays in a copy.
      const found = `failed-${id}`;
      const kept = snapshotDatabase(dir, found);
      const back = restoreDatabase(dir, id, undefined, (warning) => io.err(`${warning}\n`));
      io.err(
        back
          ? `The development database is as it was before the upgrade.${kept ? ` Its records as they were when the upgrade failed are kept in the copy ${found}.` : ""}\n`
          : `The copy of the development database from before the upgrade (${id}) is gone, so the database was left as it is, ahead of the files.\n`,
      );
    }
  } catch (error) {
    // The marker stays, so that the next change puts the database back before anything else.
    io.err(
      `The development database could not be put back (${error instanceof Error ? error.message : String(error)}), so it is ahead of the files. ${began ? "The next change tries again." : `From before the upgrade it is the snapshot ${keepForPerson(dir, id)}.`}\n`,
    );
    return;
  }
  endOp(dir);
  if (snapshot && committed) pruneToRecent(dir);
}
