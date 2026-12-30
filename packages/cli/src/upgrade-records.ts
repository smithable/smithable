// The development database in an upgrade. Its migration is tried on a copy of the records before the
// upgrade is committed, and one that only adds is run on them right after. One that may delete or
// change something is left to the app's next start, which says what goes and waits for a yes. The
// upgrade itself never puts the database back: what fails takes itself back (a migration is one
// transaction) or never ran, and undo has the snapshot. Without a development database (a fresh
// clone, as the hosted service upgrades one) there is nothing to try, and the first start runs it.
import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  addedByHand,
  copyForTrial,
  databasePath,
  dropTrial,
  keepForPerson,
  migratedSince,
  migrationsWait,
  reopenDatabase,
  settleSnapshot,
  snapshotDatabase,
} from "./database.js";
import { hash, hashFile, migrationHashes } from "./generate.js";
import type { Io } from "./io.js";
import { type Loss, otherData, startApp } from "./pending-first.js";
import { stepsFor } from "./project-worker.js";
import { projectMigrations } from "./taken-back.js";

export interface UpgradeRecords {
  /** The snapshot's name. */
  id: string;
  /** A development database from before the upgrade, copied under `id`. */
  snapshot: boolean;
  /** A commit that names it was tried, whether or not Git made it. */
  named?: boolean;
  /** How many migrations the project had, and those of them the database had yet to run (undefined: not known). */
  from: number;
  waited: string[] | undefined;
}

/** Before the upgrade's first write: the snapshot its commit names, for undo. */
export function beginRecords(dir: string): UpgradeRecords {
  const id = new Date().toISOString().replace(/[-:.]/g, "").replace("T", "-").slice(0, 17);
  // An app told of another data folder does not use this one: it is left alone.
  const snapshot =
    otherData(dir) === undefined && existsSync(databasePath(dir)) && snapshotDatabase(dir, id);
  return {
    id,
    snapshot,
    from: projectMigrations(dir).length,
    waited: snapshot ? migrationsWait(dir) : [],
  };
}

/** Whether the migration ran on the copy, and what the app's start asks a yes for, if anything. */
export interface Tried {
  ran: boolean;
  asks?: Loss;
}

/** All the app's own code that its start runs (src/db/index.ts and what it imports). */
export const START = [
  "src/db/index.ts",
  "src/db/changed-values.ts",
  "src/db/schema.ts",
  "src/kit/people-match.ts",
  "src/kit/visitor.ts",
];
/** Whether all of it, as copied for the trial, is as Smithable wrote it: the hashes of `ours`. */
const startIsOurs = (copy: string, ours: Record<string, string>) =>
  START.every((path) => {
    const file = join(copy, path);
    return existsSync(file) && ours[path] === hashFile(file);
  });

/**
 * Before the commit: tries the upgrade's migration on a copy of the records. Whether it ran there,
 * and what the app's start asks a yes for, if anything; undefined when the upgrade cannot be kept,
 * as said. A start that someone edited may open any database: it is not run here. `ours` and
 * `written` (the migration's SQL) are as they were before the app's own tests ran.
 */
export function tryOnCopy(
  dir: string,
  io: Io,
  { snapshot, from, waited }: UpgradeRecords,
  ours: Record<string, string>,
  written: string[],
): Tried | undefined {
  if (!snapshot) return { ran: false };
  if (!waited) {
    io.err(
      "The development database's list of migrations could not be read, so the upgrade's database change could not be tried. Try again when the database is available.\n",
    );
    return undefined;
  }
  const copy = copyForTrial(dir, START);
  try {
    if (!startIsOurs(copy, ours)) return { ran: false };
    if (migrationHashes(copy).slice(from).join() !== written.map(hash).join()) {
      io.err(
        "The upgrade's migration was changed while the upgrade was being made, so the upgrade was not kept. Run it again.\n",
      );
      return undefined;
    }
    const data = join(copy, "data");
    const first = startApp(copy, undefined, undefined, data);
    // Its lock lies beside the database it opened: without one there it was not the copy, and no
    // yes meant for the copy may reach another.
    if (!existsSync(join(data, "db", "migrating.lock")) && typeof first !== "string") {
      io.err(
        "The app's start (src/db/index.ts) did not open the copy of your development database it was given, so the upgrade's database change could not be tried and the upgrade was not kept.\n",
      );
      return undefined;
    }
    const asks = typeof first === "object" ? first : undefined;
    const ran = asks ? startApp(copy, asks.word, undefined, data) : first;
    if (ran === true) return { ran: true, ...(asks ? { asks } : {}) };
    io.err(
      `The upgrade's database change fails on the records in your development database. It was tried on a copy, not on the records themselves.\n${typeof ran === "string" ? `${ran}\n` : ""}`,
    );
    return undefined;
  } finally {
    dropTrial(copy);
  }
}

/**
 * After the commit: runs a migration that only adds on the records. `adds` is its SQL as it was read
 * to be that: with anything else in the files by now, nothing is run. What to say of it.
 */
export async function applyToRecords(
  dir: string,
  io: Io,
  { id, snapshot, from, waited }: UpgradeRecords,
  adds: string[] | undefined,
  { ran, asks }: Tried,
): Promise<string> {
  if (!snapshot) return "";
  const next = `Your development database gets it when the app next starts${asks ? `, which asks first: it ${asks.says}` : ""}.\n`;
  // Somebody else's migrations are not this command's to run, nor is a deletion its to agree to.
  if (!adds || !ran || asks || waited?.length)
    return migratedSince(dir, id)
      ? "The running app has taken it into your development database.\n"
      : `${ran ? "It ran on a copy of your records. " : "It was not tried on your records, since the app's start was edited (src/db/index.ts or a file it uses). "}${next}`;
  // That start also looks at what was added by hand, which this SQL knows nothing of.
  const hand = addedByHand(dir);
  if (hand)
    return `It ran on a copy of your records. Something was added to your development database by hand (${hand.what}), so it is left to the app's next start.\n`;
  const listed = { from, hashes: adds.map(hash) };
  const plan = { name: "upgrade", renames: [], apply: true, listed };
  // In this process only: the app's own start, which an edit falls back on, runs what the project's
  // files say, and that is for the person to start.
  if (await stepsFor(dir, io).applyMigrations(plan)) {
    reopenDatabase(dir);
    return "It ran on a copy of your records first, and your development database has it now.\n";
  }
  return `It ran on a copy of your records, but could not be run on your development database now. ${next}`;
}

/**
 * The question to somebody who cannot start the app with a yes themselves (Studio), by a name of
 * exactly what goes: the tables and columns with a mark of the records in them, and the migration's
 * SQL. Not the start's own word, which holds a migration's file name, another on each run.
 */
export function lossDigest({ word }: Loss, written: string[]): string {
  const goes = word.slice(word.indexOf(":") + 1);
  return hash(JSON.stringify([goes, ...written.map(hash)])).slice(0, 32);
}

/**
 * Before the commit, for the same: runs the migration on the records through the app's own start,
 * which deletes only what the yes names and is one transaction. After the commit a refusal would
 * leave the app without a start, and undo with it, which runs what waits first. Why not, if not.
 */
export function runOnRecords(
  dir: string,
  { id, from }: UpgradeRecords,
  asks: Loss | undefined,
  written: string[],
): string | undefined {
  if (migratedSince(dir, id)) return undefined;
  const ran = startApp(dir, asks?.word, { from, hashes: written.map(hash) });
  if (ran === true) return undefined;
  return typeof ran === "string"
    ? ran
    : `What it would delete has changed since you were asked: now it ${ran.says}.`;
}

/**
 * After the upgrade: `kept`, or `undone` with every file it wrote as it was. Its snapshot goes when
 * nothing can lead to it: no commit was to name it, no file was left behind, and the database is as
 * it was. When one of these cannot be told, it stays.
 *
 * When the upgrade was not kept, the running app may have started on its files and taken its
 * migration in. The database then stays as it is, since what people enter meanwhile is in no copy,
 * and the one from before the upgrade is named; also where a file left behind may yet bring that on.
 */
export function endRecords(
  dir: string,
  io: Io,
  { id, snapshot, named }: UpgradeRecords,
  { kept, undone }: { kept: boolean; undone: boolean },
): void {
  if (!snapshot || (kept && named)) return;
  const migrated = settleSnapshot(dir, id, !named && (kept || undone));
  if (kept || (undone && migrated === false)) return;
  io.err(
    `${
      migrated
        ? "The running app took the upgrade's database change into your development database before the upgrade stopped, so the database is ahead of the files."
        : migrated === false
          ? "Not every file of the upgrade could be put back, so the running app may still take its database change into your development database."
          : "It could not be told whether the running app took the upgrade's database change into your development database before the upgrade stopped. If it did, the database is ahead of the files."
    } Nothing in it was put back. As it was before the upgrade it is in the snapshot ${keepForPerson(dir, id)} (data/.smithable/snapshots).\n`,
  );
}
