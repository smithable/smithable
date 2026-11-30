// A change cut off mid-way (the process killed between its first write and its commit, T1996):
// the next change, holding the project's lock, puts the project back as before it, as the cut-off
// change's own rollback would have, and keeps what it put back reachable.
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { restoreDatabase, snapshotDatabase } from "./database.js";
import { discardChanges, git, ownRepository, uncommitted } from "./git.js";
import { dropImport } from "./import.js";

/** What a change writes before its first write; removed whenever it ends, so only a kill leaves it. */
export interface OpMarker {
  /** The change's id (its database snapshot's name). */
  id: string;
  /** The commit the change started from. */
  base: string;
  /** The project had no uncommitted changes when it started: recovery needs it. */
  clean: true;
  /** It took a database snapshot. */
  snapshot: boolean;
  /** It was importing data (its kept file is dropped on rollback). */
  importing: boolean;
}

/** Inside the repository's own folder, where status, clean and commits never see it. */
function markerPath(dir: string): string | undefined {
  const gitDir = git(dir, ["rev-parse", "--absolute-git-dir"]);
  return gitDir.ok ? join(gitDir.out, "smithable-op-in-progress.json") : undefined;
}

/** Marks a change as begun: only for the project's own repository and a clean tree. */
export function beginOp(dir: string, marker: Omit<OpMarker, "base" | "clean">): boolean {
  if (!ownRepository(dir) || uncommitted(dir).length > 0) return false;
  const path = markerPath(dir);
  const base = git(dir, ["rev-parse", "HEAD"]);
  if (!path || !base.ok) return false;
  const value: OpMarker = { ...marker, base: base.out, clean: true };
  writeFileSync(`${path}.incoming`, JSON.stringify(value));
  renameSync(`${path}.incoming`, path);
  return true;
}

/** The change ended (committed, rolled back or refused): its marker goes. */
export function endOp(dir: string): void {
  const path = markerPath(dir);
  if (path) rmSync(path, { force: true });
}

function readMarker(path: string): OpMarker | undefined {
  try {
    const m = JSON.parse(readFileSync(path, "utf8")) as Partial<OpMarker>;
    const ok =
      typeof m.id === "string" &&
      /^[0-9A-Za-z-]{1,40}$/.test(m.id) &&
      typeof m.base === "string" &&
      /^[0-9a-f]{40,64}$/.test(m.base) &&
      m.clean === true &&
      typeof m.snapshot === "boolean" &&
      typeof m.importing === "boolean";
    return ok ? (m as OpMarker) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Puts back a change that was cut off, when one was: called by the next change under the
 * project's lock, so no change is still running. Returns what it did, to be said, or undefined.
 */
export function recoverCutOff(dir: string): string | undefined {
  if (!ownRepository(dir)) return undefined;
  const path = markerPath(dir);
  if (!path || !existsSync(path)) return undefined;
  const marker = readMarker(path);
  const head = git(dir, ["rev-parse", "HEAD"]);
  // Not a marker this code wrote, or the change's commit landed before it could remove it:
  // nothing to put back.
  if (!marker || !head.ok || head.out !== marker.base) {
    rmSync(path, { force: true });
    return undefined;
  }
  const files = uncommitted(dir);
  const said: string[] = [];
  if (files.length > 0) {
    // The tree as found (someone may have edited since the kill), kept on a ref of its own.
    const ref = `refs/smithable/cut-off/${marker.id}`;
    const index = join(path, "..", `smithable-cut-off-${marker.id}.index`);
    const env = { GIT_INDEX_FILE: index };
    const kept =
      gitWith(dir, ["read-tree", "HEAD"], env).ok &&
      gitWith(dir, ["add", "-A", "--", "."], env).ok &&
      (() => {
        const tree = gitWith(dir, ["write-tree"], env);
        if (!tree.ok) return false;
        const commit = git(dir, [
          "commit-tree",
          tree.out,
          "-p",
          marker.base,
          "-m",
          `smithable: the files of a change cut off (${marker.id}), as found`,
        ]);
        return commit.ok && git(dir, ["update-ref", ref, commit.out]).ok;
      })();
    rmSync(index, { force: true });
    // Nothing is put back that could not be kept first.
    if (!kept)
      return "A change was cut off before it finished, and its files could not be kept aside, so they were left as they are. Commit or discard them to continue.";
    discardChanges(dir);
    said.push(
      `A change was cut off before it finished (${marker.id}). Its files were put back as they were before it:\n${files.map((l) => `  ${l}\n`).join("")}What was there is kept in ${ref} (git diff ${marker.base} ${ref}).`,
    );
  }
  if (marker.snapshot) {
    // The database as found is kept too, beside the snapshot it goes back to.
    const keptDb = snapshotDatabase(dir, `cut-off-${marker.id}`);
    if (restoreDatabase(dir, marker.id))
      said.push(
        `The development database went back to the snapshot ${marker.id}${keptDb ? `; as it was, it is kept as the snapshot cut-off-${marker.id}` : ""}.`,
      );
  }
  if (marker.importing) dropImport(dir, marker.id);
  rmSync(path, { force: true });
  return said.length ? `${said.join("\n")}\n` : undefined;
}

/** git with extra environment (a separate index), the same safe settings as git(). */
function gitWith(dir: string, args: string[], env: Record<string, string>) {
  const saved = Object.fromEntries(Object.keys(env).map((k) => [k, process.env[k]]));
  Object.assign(process.env, env);
  try {
    return git(dir, args);
  } finally {
    for (const [k, v] of Object.entries(saved)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
}
