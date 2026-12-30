// A held fix opened on its branch (fixes-reach-apps §5) runs the held version's code, and its
// migrations, on the project's one dev database. So opening it keeps a snapshot of that database,
// and leaving the branch puts it back: the held version's migrations never stay on today's dev
// data (T240, Fable M433; the full copy, with edits brought back, is an open design question).
import { join } from "node:path";
import { restoreDatabase, snapshotDatabase } from "./database.js";
import { git, ownRepository } from "./git.js";
import { ProjectBusyError, withProjectMutationSync } from "./project-mutation.js";
import { treeText } from "./secrets.js";
import { changeTree, writeTreeFile } from "./tree-files.js";

const record = (dir: string) => join(dir, "data", ".smithable", "fix-open.json");

/** The fix whose dev data is kept, and the snapshot it is in, if any. */
function keptFor(dir: string): { branch: string; snapshot: string } | undefined {
  try {
    return JSON.parse(treeText(record(dir))) as { branch: string; snapshot: string };
  } catch {
    return undefined;
  }
}

/** Before the fix's branch is checked out: the dev database as it is, and which branch it is for. */
export function rememberBeforeFix(dir: string, branch: string): void {
  const kept = keptFor(dir);
  if (kept?.branch === branch) return; // Already kept, from the first time this fix was opened.
  // Another fix's: its data goes back first, so the one kept now is today's, not that fix's.
  if (kept) {
    restoreDatabase(dir, kept.snapshot);
    changeTree([{ path: record(dir), data: null }]);
  }
  const snapshot = `fix-open-${branch.replace(/[^\w-]/g, "-")}`;
  if (!snapshotDatabase(dir, snapshot)) return;
  writeTreeFile(record(dir), JSON.stringify({ branch, snapshot }));
}

/**
 * Once the project is on another branch than the fix's, the database kept before it goes back.
 * Returns whether it did.
 */
export function backFromFix(dir: string, warn?: (line: string) => void): boolean {
  if (!keptFor(dir)) return false;
  try {
    return withProjectMutationSync(dir, (root) => backFromFixLocked(root, warn));
  } catch (error) {
    // Keep serving project reads. The next one can restore once the writer has finished.
    if (error instanceof ProjectBusyError) return false;
    throw error;
  }
}

function backFromFixLocked(dir: string, warn?: (line: string) => void): boolean {
  const kept = keptFor(dir);
  if (!kept) return false;
  // A history that cannot be read says nothing of the branch: the copy and its record wait.
  if (!ownRepository(dir)) return false;
  const head = git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const now = head.out.trim();
  // On no branch, as in the middle of a rebase of the fix's own: it has not been left for another.
  if (!head.ok || !now || now === kept.branch || now === "HEAD") return false;
  let restored: boolean;
  try {
    restored = restoreDatabase(dir, kept.snapshot, undefined, warn);
  } catch {
    // Something held the database all along: the next read of the project tries again.
    return false;
  }
  changeTree([{ path: record(dir), data: null }]);
  return restored;
}
