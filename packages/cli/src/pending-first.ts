// Migrations the development database has yet to run when a change begins (somebody else's, pulled)
// run before it, through the app's own start, which deletes nothing it was not told was agreed to. So
// a change applies no migration but its own, the one it asked about.
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { addedByHand, migrationsWait } from "./database.js";
import type { MigrationPlan } from "./generate.js";
import { git } from "./git.js";
import { execSaid, tool } from "./io.js";
import { statements } from "./publish-drops.js";

/** What a start deletes or changes: in words with counts, and the setting that agrees to it. */
export interface Loss {
  says: string;
  word: string;
}

const ASKS =
  /This version ((?:deletes|clears) [^\n]+?)\. Nothing has changed yet\.[^\n]*MIGRATION_DELETES=(\S+)/;

/**
 * The app's own start: what it deletes when that is not agreed to, or what it said when it failed.
 * On the database in `data`, when given, in place of the project's own.
 */
export function startApp(
  dir: string,
  agreed?: string,
  listed?: MigrationPlan["listed"],
  data?: string,
): Loss | true | string {
  if (
    listed &&
    !readFileSync(join(dir, "src/db/index.ts"), "utf8").includes("APP_CHANGE_MIGRATIONS")
  )
    return "The app's start cannot check the change's migration baseline. Regenerate the app before trying again.";
  const [command, args] = tool(dir, "tsx", ["src/db/index.ts"]);
  const { code, said } = execSaid(command, args, dir, {
    ...(agreed !== undefined || listed ? { MIGRATION_DELETES: agreed ?? "" } : {}),
    ...(listed ? { APP_CHANGE_MIGRATIONS: JSON.stringify(listed) } : {}),
    ...(data ? { DATA_DIR: data } : {}),
  });
  if (code === 0) return true;
  const [, says, word] = ASKS.exec(said) ?? [];
  return says && word ? { says, word } : said.trimEnd();
}

/** Changes are made on the database in the project's data folder: why one stops when the app is told of another. */
export function otherData(dir: string): string | undefined {
  const told = process.env.DATA_DIR;
  // The app reads an empty one too, as its own folder.
  return told !== undefined && resolve(dir, told) !== resolve(dir, "data")
    ? `DATA_DIR says the app's data is in ${told || "the project's own folder"}, and a change works on the project's own data folder. Nothing was changed. Take DATA_DIR away and make the change again.`
    : undefined;
}

/** Whether the app's own start says what a migration deletes and waits for a yes: an older one does not. */
const asks = (dir: string) =>
  readFileSync(join(dir, "src/db/index.ts"), "utf8").includes("MIGRATION_DELETES");
/** Whether a migration makes tables, columns and indexes and nothing else. */
const onlyAdds = (dir: string, tag: string) =>
  statements(readFileSync(join(dir, "drizzle", `${tag}.sql`), "utf8")).every((s) =>
    /^(?:create table |create (?:unique )?index |alter table \S+ add )/.test(s),
  );

/** The changes that brought these migrations, as the history names them. */
function broughtBy(dir: string, tags: string[]): string {
  const from = tags.map((tag) => {
    const args = ["log", "-1", "--diff-filter=A", "--format=%s", "--", `drizzle/${tag}.sql`];
    const { ok, out } = git(dir, args);
    return ok && out ? `"${out.replace(/^smithable: /, "")}"` : `${tag} in drizzle/`;
  });
  return [...new Set(from)].join(", ");
}

/**
 * Runs them, if any; why the change stops here, before it writes anything, when they delete or fail.
 * `undoing`: the change is an undo, which is no reason to agree to what somebody wants to be rid of.
 */
export function pendingStops(dir: string, undoing = false): string | undefined {
  const other = otherData(dir);
  if (other) return other;
  const waiting = migrationsWait(dir);
  if (!waiting)
    return "The development database's migration ledger could not be read. Nothing was changed. Try again when the database is available.";
  if (waiting.length === 0) return undefined;
  if (!asks(dir) && !(waiting.every((tag) => onlyAdds(dir, tag)) && !addedByHand(dir)))
    return `This project has changes that your development database has yet to take in (${waiting.join(", ")} in drizzle/, from ${broughtBy(dir, waiting)}), and they may delete something: this app was made by an earlier version of Smithable, and its start does not say what they delete. Nothing was changed. Look at those files and keep a copy of the data folder; then start the app once, which runs them, and make this change again.`;
  const ran = startApp(dir);
  if (ran === true) return undefined;
  if (typeof ran === "string")
    return `${ran}\nThe development database has yet to run migrations of this project, and they failed. Nothing was changed.`;
  const says = `This project has changes that your development database has yet to take in, from ${broughtBy(dir, waiting)}. Running them ${ran.says}. Nothing was changed.`;
  return undoing
    ? `${says} Undo leaves out what waits only when all of it is from the change it takes back, and here it is not. Your records are as they were as long as the app is not started with a yes to that.`
    : `${says} To agree to that, start the app once with MIGRATION_DELETES=${ran.word}, then make this change again.`;
}
