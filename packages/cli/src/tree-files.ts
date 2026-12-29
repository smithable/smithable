// Plain file work in the project's tree, done as the project's user where one is configured
// (as-project.ts). Not here as this process: a file it wrote would be its own, 0644 under the usual
// umask, which the project could not change, a file of the project's it could not overwrite, and
// a link the project put in the tree would lead its write elsewhere.
import { createHash } from "node:crypto";
import {
  closeSync,
  constants,
  cpSync,
  fchmodSync,
  lstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative } from "node:path";
import { asChild, asProject, stopIfAlone } from "./as-project.js";

/**
 * A file to write (making its folders) or append to; with `data: null`, one file to remove; with
 * `from`, a file of the tree renamed to `path`; with `folder`, a folder made with those above it.
 */
export type TreeChange =
  | {
      path: string;
      data: string | Uint8Array | null;
      mode?: number;
      /** Apply the explicit mode to an existing file as well. */
      setMode?: boolean;
      append?: boolean;
      /** Only as a new file: the write fails (and the change with it) when one is there. */
      fresh?: boolean;
      /** Delete only a regular project file with the exact contents observed when planning. */
      removeIf?: { root: string; sha256: string };
    }
  | { path: string; from: string }
  | { path: string; folder: true };

/** Applies the changes in order, all in one child where there is a project user. */
export const changeTree = asProject("changeTree", (changes: TreeChange[]): void => {
  for (const change of changes) {
    stopIfAlone(change.path);
    if ("folder" in change) {
      mkdirSync(change.path, { recursive: true });
      continue;
    }
    if ("from" in change) {
      renameSync(change.from, change.path);
      continue;
    }
    const { path, data, mode, setMode, append, fresh, removeIf } = change;
    if (data === null) {
      if (removeIf) {
        const stat = lstatSync(path, { throwIfNoEntry: false });
        if (!stat) continue;
        if (
          !stat.isFile() ||
          realpathSync(path) !== join(realpathSync(removeIf.root), relative(removeIf.root, path)) ||
          createHash("sha256").update(readFileSync(path)).digest("hex") !== removeIf.sha256
        ) {
          throw new Error(
            `The project path ${path} changed before it could be removed. Retry generation.`,
          );
        }
      }
      rmSync(path, { force: true });
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    if (setMode && mode !== undefined) {
      const { O_WRONLY, O_CREAT, O_EXCL, O_NOFOLLOW, O_APPEND, O_TRUNC } = constants;
      const file = openSync(
        path,
        O_WRONLY | O_CREAT | O_NOFOLLOW | (fresh ? O_EXCL : append ? O_APPEND : O_TRUNC),
        mode,
      );
      try {
        writeFileSync(file, data);
        fchmodSync(file, mode);
      } finally {
        closeSync(file);
      }
      continue;
    }
    writeFileSync(path, data, {
      ...(mode === undefined ? {} : { mode }),
      ...(append ? { flag: "a" } : fresh ? { flag: "wx" } : {}),
    });
  }
});

/** Writes one file of the project's tree, making its folders. */
export function writeTreeFile(path: string, data: string | Uint8Array, mode?: number): void {
  changeTree([{ path, data, mode }]);
}

/**
 * Removes a file or folder and all in it, within a child or not. A child looks before each file: what
 * a later change makes again in a part it has not reached stays.
 */
export function removeWhole(path: string): void {
  if (asChild()) stopIfAlone(path);
  if (asChild() && lstatSync(path, { throwIfNoEntry: false })?.isDirectory()) {
    for (const name of readdirSync(path)) removeWhole(join(path, name));
    stopIfAlone(path);
    rmdirSync(path);
  } else rmSync(path, { recursive: !asChild(), force: true });
}

/** Removes a file or folder and all in it; nothing when it is not there. */
export const removeTree = asProject("removeTree", removeWhole);

/** Copies installed packages into a coder's own directory, preserving relative package links. */
export const copyCoderPackages = asProject(
  "copyCoderPackages",
  (from: string, to: string): void => {
    const look = () => {
      stopIfAlone(to);
      return true;
    };
    look();
    cpSync(realpathSync(from), to, {
      // Asked for each file and folder. Without it Node copies faster.
      ...(asChild() ? { filter: look } : {}),
      recursive: true,
      verbatimSymlinks: true,
      mode: constants.COPYFILE_FICLONE,
    });
  },
);

/**
 * Marks a file of the tree as changed now, for a watcher (a dev server), when it is there. Setting
 * a file's times is its owner's: a hosted Studio is only in the project's group (T1614).
 */
export const markChanged = asProject("markChanged", (path: string): void => {
  stopIfAlone(path);
  try {
    utimesSync(path, new Date(), new Date());
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
});
