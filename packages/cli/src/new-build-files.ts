import { accessSync, constants, existsSync, lstatSync, readdirSync, readlinkSync } from "node:fs";
import { join } from "node:path";

/**
 * Every path in a folder, its folders too, relative to it; prepared packages count as one entry.
 * What a stopped build keeps (T2561): a draft's folder already holds files the build adds beside.
 */
export function filesIn(dir: string, at = ""): string[] {
  return readdirSync(join(dir, at), { withFileTypes: true }).flatMap((entry) => {
    const path = at ? `${at}/${entry.name}` : entry.name;
    return entry.isDirectory() && !PREPARED.includes(path) ? [path, ...filesIn(dir, path)] : [path];
  });
}

/** The folder a build works in, inside the project so it is always on the same file system (T2561). */
export const BUILDING = ".smithable-build";
/** Left in BUILDING while its files move in, so a crash there is found by the next build. */
export const MOVING = ".moving";

/** Why a build will not start with the folder it found: never follow it through a link. */
export function foundAside(at: string): string {
  const crashed =
    lstatSync(at, { throwIfNoEntry: false })?.isDirectory() && existsSync(join(at, MOVING));
  return crashed
    ? `An earlier build stopped while moving its files in, and ${at} holds the rest of them. To finish it, move what is in that folder into the project (replacing what is there) and remove it; to discard it, remove it and build again. Nothing was changed.\n`
    : `${at} is already there and was not made by this build. Remove or rename it, then build again. Nothing was changed.\n`;
}

/** What a copied entry was, to tell later whether the build changed it (never its contents). */
export function stamp(path: string): string {
  const s = lstatSync(path, { bigint: true });
  const link = s.isSymbolicLink() ? readlinkSync(path) : "";
  // The birth time too: a new entry can get the inode number of the one it replaced. (A folder's
  // change time moves when the pass removes what is in it, so it is left out.)
  return s.isDirectory()
    ? `dir ${s.ino} ${s.birthtimeNs} ${s.mode}`
    : `${s.ino} ${s.ctimeNs} ${s.birthtimeNs} ${s.size} ${s.mtimeNs} ${s.mode} ${link}`;
}

/** A file or folder anyone may read: what a build copies, and so may change or remove. */
export function copyable(path: string): boolean {
  const s = lstatSync(path);
  if (!s.isFile() && !s.isDirectory()) return false;
  try {
    accessSync(path, constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

/** Every path under `dir`, folders before what is in them. */
export function entriesIn(dir: string, at = "", skip: string[] = []): string[] {
  return readdirSync(join(dir, at), { withFileTypes: true }).flatMap((entry) => {
    const path = at ? `${at}/${entry.name}` : entry.name;
    if (skip.includes(path)) return [];
    return entry.isDirectory() ? [path, ...entriesIn(dir, path)] : [path];
  });
}

/** What may be in a new project's folder before it is made: its packages, put in place. */
export const PREPARED = ["node_modules", "pnpm-lock.yaml"];
