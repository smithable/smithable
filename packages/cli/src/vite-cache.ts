// Vite's dependency pre-bundle (node_modules/.vite) is kept between starts, keyed by the lockfile
// it can see. Under a shared package store it sees none, so after an install that changed the
// lock it would keep serving the old bundle until the app's Vite config changes (T742). Every
// install the engine runs drops it when the lock changed, so the next start bundles afresh.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { removeTree } from "./tree-files.js";

const LOCK = "pnpm-lock.yaml";
/** The files that decide what is installed. */
export const PACKAGE_INPUTS = ["package.json", LOCK, "pnpm-workspace.yaml"];
const lockOf = (dir: string) => {
  const path = join(dir, LOCK);
  return existsSync(path) ? readFileSync(path, "utf8") : undefined;
};

/** Runs an install (synchronous); when it changed the lockfile, the old pre-bundle goes. */
export function installing<T>(dir: string, install: () => T): T {
  const before = lockOf(dir);
  try {
    return install();
  } finally {
    // Also after a failed install that already rewrote the lock; and never a failure of its own.
    if (lockOf(dir) !== before)
      try {
        removeTree(join(dir, "node_modules", ".vite"));
      } catch {}
  }
}
