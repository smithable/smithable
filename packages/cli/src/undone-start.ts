// The start an undone version is left on. An app that has run neither a change nor its undo leaves
// both out, and it is the app's own start (src/db/index.ts) that knows this rule. Where the undone
// version has a start from before the rule, Undo keeps the newer one, once it has shown that the two
// fit. Where they do not, Undo puts everything back and asks.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { copyForTrial, databaseText, dropTrial } from "./database.js";
import { hashFile, keepRecorded, readRecord } from "./generate.js";
import { git } from "./git.js";
import { startApp } from "./pending-first.js";
import { listed, publishLosses, sayDrops } from "./publish-drops.js";
import { childOptions, treeText } from "./secrets.js";
import { projectMigrations, takenBack } from "./taken-back.js";
import { specAt } from "./undo-forward.js";
import { START } from "./upgrade-records.js";

/** The start and what it imports; the tables are the version's own. */
const KEPT = START.filter((path) => path !== "src/db/schema.ts");

/** What Undo says of it, in its answer and in its commit. */
export const KEEPS =
  "The app keeps the newer start of its database, so an app that has not run this update loses nothing by it.";

/**
 * In the middle of a revert, before anything runs: takes the newer start from the last commit. False,
 * with nothing written, when one of its files is not as Smithable wrote it: an edit is not kept unseen.
 */
export function keepStart(dir: string, ours: Record<string, string>): boolean {
  const text = (path: string) => git(dir, ["rev-parse", "--verify", "-q", `HEAD:${path}`]).ok;
  if (!KEPT.every((path) => ours[path] && text(path))) return false;
  if (!git(dir, ["checkout", "HEAD", "--", ...KEPT]).ok) return false;
  if (!KEPT.every((path) => hashFile(join(dir, path)) === ours[path])) return false;
  keepRecorded(dir, Object.fromEntries(KEPT.map((path) => [path, ours[path] as string])));
  return true;
}

/**
 * Before the commit: whether the older version works with the newer start. Its type check passes, and
 * a database that stands where the app stood before the change (the copy `older` when that is where it
 * stands, else an empty one) takes in the change and its undo with nothing asked and nothing changed.
 */
export function startFits(dir: string, first: number, older?: string): boolean {
  const { scripts } = JSON.parse(treeText(join(dir, "package.json"))) as {
    scripts?: Record<string, string>;
  };
  if (
    scripts?.typecheck &&
    spawnSync("pnpm", ["typecheck"], { ...childOptions(), cwd: dir, stdio: "ignore" }).status !== 0
  )
    return false;
  const files = projectMigrations(dir);
  const all = takenBack(files, first).open.length === 0;
  const copy = copyForTrial(dir, START, { first, ...(older ? { older } : {}) });
  try {
    const data = join(copy, "data");
    const before = databaseText(copy);
    // An empty yes: one that this process was started with is not for this.
    const ran = startApp(copy, "", undefined, data);
    // Its lock lies beside the database it opened: without one it was another.
    if (!existsSync(join(data, "db", "migrating.lock"))) return false;
    // With somebody else's migration between them both are run, and the start asks: that is its work.
    if (!all) return typeof ran !== "string";
    const after = databaseText(copy);
    return ran === true && after.rows === before.rows && after.listed === files.length;
  } finally {
    dropTrial(copy);
  }
}

/** What an app that stands before the change loses on a start that runs both, in the app's words. */
export function olderStartSays(dir: string, sha: string, first: number): string {
  const lost = publishLosses(dir, first, false);
  const what = listed(sayDrops(dir, sha, specAt(dir, `${sha}^`), lost));
  return `The version from before this update does not work with the newer start of its database, and its own start does not ask before it deletes. ${what ? `A published app that has not run this update loses ${what} when it starts on that version, and they do not come back. ` : ""}Do not publish that version: the next change gives the app a start that asks first.`;
}

/** Inside the repository's own folder, as the marker of a change under way. */
const notePath = (dir: string) => {
  const { ok, out } = git(dir, ["rev-parse", "--absolute-git-dir"]);
  return ok ? join(out, "smithable-undo-start.json") : undefined;
};
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;

/** Written down when the two did not fit, for the question that follows: of this change, here. */
export function noteOlderStart(dir: string, change: string, says: string): void {
  const path = notePath(dir);
  if (path) writeFileSync(path, JSON.stringify({ change, head: head(dir), says }));
}
/** What was written down for this change, when nothing has come since. */
export function olderStartNoted(dir: string, change: string): string | undefined {
  const path = notePath(dir);
  if (!path || !existsSync(path)) return undefined;
  try {
    const note = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>;
    return note.change === change && note.head === head(dir) && typeof note.says === "string"
      ? note.says
      : undefined;
  } catch {
    return undefined;
  }
}
export function dropOlderStartNote(dir: string): void {
  const path = notePath(dir);
  if (path) rmSync(path, { force: true });
}

/** The hashes of the files as Smithable wrote them in the last commit. */
export const oursNow = (dir: string): Record<string, string> => readRecord(dir).files;
