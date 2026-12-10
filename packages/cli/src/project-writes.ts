import { lstatSync } from "node:fs";
import { isAbsolute, relative, sep } from "node:path";
import { git, uncommitted } from "./git.js";
import type { Io } from "./io.js";
import { readTree } from "./secrets.js";
import { changeTree, type TreeChange } from "./tree-files.js";

type File = { data: Buffer; mode: number } | null;
type Write = { before: File; after: File };

function read(path: string): File {
  const stat = lstatSync(path, { throwIfNoEntry: false });
  if (!stat) return null;
  const data = stat.isFile() && readTree(path);
  if (!data) throw new Error(`The project path ${path} is no longer a regular file.`);
  return { data, mode: stat.mode & 0o777 };
}

function same(one: File, two: File): boolean {
  return one === null || two === null
    ? one === two
    : one.mode === two.mode && one.data.equals(two.data);
}

/** Tracks a locked writer's outputs so its Git checkpoint and rollback can stay on those paths. */
export class ProjectWrites {
  private readonly files = new Map<string, Write>();
  private readonly revision: string;

  constructor(private readonly dir: string) {
    this.revision = this.currentRevision();
  }

  private currentRevision(): string {
    return `${git(this.dir, ["rev-parse", "HEAD"]).out}\n${git(this.dir, ["symbolic-ref", "-q", "HEAD"]).out}`;
  }

  private relativePath(path: string): string {
    const name = relative(this.dir, path);
    if (!name || isAbsolute(name) || name === ".." || name.startsWith(`..${sep}`))
      throw new Error(`The output path ${path} is outside the project.`);
    return name.split(sep).join("/");
  }

  get changed(): boolean {
    return [...this.files.values()].some(({ before, after }) => !same(before, after));
  }

  changedPaths(): string[] {
    return [...this.files].flatMap(([path, { before, after }]) =>
      same(before, after) ? [] : [this.relativePath(path)],
    );
  }

  /** Begins recording one write phase with known output paths, including tools that add files. */
  watch(paths: () => string[]): () => void {
    const before = new Map<string, File>();
    for (const path of paths()) {
      this.relativePath(path);
      const current = read(path);
      const recorded = this.files.get(path);
      if (recorded && !same(current, recorded.after))
        throw new Error(`The project path ${path} changed while the command was running.`);
      before.set(path, current);
    }
    return () => {
      for (const path of new Set([...before.keys(), ...paths()])) {
        this.relativePath(path);
        const prior = before.get(path) ?? null;
        const after = read(path);
        if (!same(prior, after)) {
          const recorded = this.files.get(path);
          this.files.set(path, { before: recorded ? recorded.before : prior, after });
        }
      }
    };
  }

  change(changes: TreeChange[]): void {
    for (const change of changes) {
      if ("data" in change && change.fresh && lstatSync(change.path, { throwIfNoEntry: false }))
        throw new Error(`The project path ${change.path} already exists.`);
    }
    const finish = this.watch(() =>
      changes.flatMap((change) =>
        "folder" in change ? [] : "from" in change ? [change.from, change.path] : [change.path],
      ),
    );
    try {
      changeTree(changes);
    } catch (error) {
      // An exclusive create can lose to an editor while the project worker is starting.
      if (!(changes.length === 1 && (error as NodeJS.ErrnoException).code === "EEXIST")) finish();
      throw error;
    }
    finish();
  }

  rollback(): boolean {
    if (this.currentRevision() !== this.revision) return false;
    let restored = true;
    const changes: TreeChange[] = [];
    for (const [path, { before, after }] of this.files) {
      try {
        if (same(read(path), after)) {
          if (!same(before, after))
            changes.push({ path, data: before?.data ?? null, mode: before?.mode, setMode: true });
        } else restored = false;
      } catch {
        restored = false;
      }
    }
    try {
      changeTree(changes);
      return restored;
    } catch {
      return false;
    }
  }

  commit(message: string): { ok: boolean; out: string } {
    if (this.currentRevision() !== this.revision)
      return {
        ok: false,
        out: "The project's branch or commit changed while the command was running.",
      };
    const names: string[] = [];
    const added: string[] = [];
    const tracked = new Set(git(this.dir, ["ls-files", "-z"]).out.split("\0"));
    for (const [path, { before, after }] of this.files) {
      if (same(before, after)) continue;
      if (!same(read(path), after))
        return { ok: false, out: `${path} changed while the command was running.` };
      const name = this.relativePath(path);
      const literal = `:(top,literal)${name}`;
      names.push(literal);
      if (after && !tracked.has(name)) added.push(literal);
    }
    if (names.length === 0) return { ok: true, out: "" };
    const staged = added.length
      ? git(this.dir, ["add", "-N", "--", ...added])
      : { ok: true, out: "" };
    const result = staged.ok
      ? git(this.dir, ["commit", "--only", "-q", "-m", message, "--", ...names])
      : staged;
    if (!result.ok && added.length) git(this.dir, ["reset", "-q", "--", ...added]);
    return result;
  }
}

/** Runs the writing part of a command after its initial tree checks. */
export async function withProjectWrites(
  dir: string,
  io: Io,
  work: (writes: ProjectWrites) => Promise<number>,
): Promise<number> {
  const writes = new ProjectWrites(dir);
  try {
    try {
      if ((await work(writes)) === 0) return 0;
    } catch (error) {
      io.err(`${error instanceof Error ? error.message : String(error)}\n`);
    }
    if (writes.changed) {
      io.err(
        writes.rollback()
          ? "The command's file changes were undone.\n"
          : "Some files could not be put back. Review the working tree before trying again.\n",
      );
    }
    return 1;
  } finally {
    const remaining = uncommitted(dir);
    if (remaining.length)
      io.err(
        `Review the files still changed in the project:\n${remaining.map((line) => `  ${line}`).join("\n")}\n`,
      );
  }
}
