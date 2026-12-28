// Migrations the development database has yet to run when a change begins (somebody else's, pulled)
// run before it, through the app's own start, which deletes nothing it was not told was agreed to. So
// a change applies no migration but its own, the one it asked about.
import { migrationsWait } from "./database.js";
import { execSaid, tool } from "./io.js";

/** What a start deletes: in words with counts, and the setting that agrees to it. */
interface Loss {
  says: string;
  word: string;
}

const ASKS =
  /This version deletes ([\s\S]+?), and they do not come back\.[\s\S]*MIGRATION_DELETES=(\S+)/;

/** The app's own start: what it deletes when that is not agreed to, or what it said when it failed. */
export function startApp(dir: string, agreed?: string): Loss | true | string {
  const [command, args] = tool(dir, "tsx", ["src/db/index.ts"]);
  const { code, said } = execSaid(
    command,
    args,
    dir,
    agreed ? { MIGRATION_DELETES: agreed } : undefined,
  );
  if (code === 0) return true;
  const [, says, word] = ASKS.exec(said) ?? [];
  return says && word ? { says, word } : said.trimEnd();
}

/** Runs them, if any; why the change stops here, before it writes anything, when they delete or fail. */
export function pendingStops(dir: string): string | undefined {
  if (!migrationsWait(dir)) return undefined;
  const ran = startApp(dir);
  if (ran === true) return undefined;
  return typeof ran === "string"
    ? `${ran}\nThe development database has yet to run migrations of this project, and they failed. Nothing was changed.`
    : `This project has changes from somebody else that your development database has yet to take in, and they delete ${ran.says}, which does not come back. Nothing was changed. To delete them, start the app once with MIGRATION_DELETES=${ran.word}, then make this change again.`;
}
