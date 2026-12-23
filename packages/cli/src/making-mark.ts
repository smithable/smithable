// What a described app is being made from, kept on disk while Studio makes it, so that a Studio
// stopped in the middle takes it up again (T4956). The mark exists only while the project is
// closed to changes: a mark found at a start means nobody has worked in the app.
import { lstatSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { projectUser, readOwn } from "./secrets.js";
import { changeTree } from "./tree-files.js";

export const MAKING = join("data", ".smithable", "making.json");

/** Drafts that may be cut off before the closest starter is made without one. */
export const DRAFTS = 2;
/** Starts that may find a making unfinished, its questions included, before the same. */
export const RESUMES = 5;

/**
 * Where the mark is. Where the project runs as its own user (a hosted workspace), it is Studio's
 * own file beside the project, which the project's code can neither write nor forge; elsewhere it
 * is in the project, whose code runs as the person anyway.
 */
export const markFile = (dir: string): string =>
  projectUser()
    ? join(dirname(resolve(dir)), `.${basename(resolve(dir))}-making.json`)
    : join(dir, MAKING);

/** The fields of a replacement that a mark may bring back: never `from` or `website`. */
export interface Marked {
  describe: string;
  answers?: string;
  instructions?: string;
  starter?: string;
  name?: string;
  admin?: string;
  timezone?: string;
  usual?: number;
  ask?: boolean;
}

export interface Mark {
  to: Marked;
  /** Drafts begun; reading the description and asking about it uses none. */
  drafts: number;
  /** Starts that found it unfinished. */
  resumes: number;
}

const TEXT = {
  describe: 20_000,
  answers: 4_000,
  instructions: 4_000,
  starter: 100,
  name: 200,
  admin: 320,
  timezone: 100,
} as const;

/** The mark's fields copied one by one, whatever the file says. */
function marked(value: unknown): Marked | undefined {
  if (!value || typeof value !== "object") return undefined;
  const given = value as Record<string, unknown>;
  const to: Partial<Record<keyof Marked, string | number | boolean>> = {};
  for (const [key, most] of Object.entries(TEXT)) {
    const text = given[key];
    if (typeof text === "string") to[key as keyof Marked] = text.slice(0, most);
  }
  if (typeof given.usual === "number") to.usual = given.usual;
  if (given.ask === true) to.ask = true;
  return typeof to.describe === "string" && to.describe.trim() ? (to as Marked) : undefined;
}

/** A count from the file; anything else counts as used up. */
const count = (value: unknown, most: number) =>
  Number.isInteger(value) && (value as number) >= 0 ? (value as number) : most;

function read(dir: string): string | undefined {
  const file = markFile(dir);
  // Studio's own file only: one the project's user put at the name is not a mark.
  if (projectUser() && lstatSync(file).uid !== process.getuid?.()) return undefined;
  return readOwn(file);
}

export function readMark(dir: string): Mark | undefined {
  try {
    const value = JSON.parse(read(dir) ?? "") as {
      to?: unknown;
      drafts?: unknown;
      resumes?: unknown;
    };
    const to = marked(value.to);
    return to
      ? { to, drafts: count(value.drafts, DRAFTS), resumes: count(value.resumes, RESUMES) }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Writes the mark; a making goes on without one where it cannot be written. An older mark never
 * stays behind a failed write, since its counts are not this making's: throws where it would.
 */
export function writeMark(
  dir: string,
  to: object,
  drafts: number,
  resumes: number,
  log: (text: string) => void,
): void {
  const kept = marked(to);
  if (!kept) return;
  const file = markFile(dir);
  const data = `${JSON.stringify({ to: kept, drafts, resumes })}\n`;
  try {
    if (!projectUser()) {
      changeTree([{ path: file, data }]);
      return;
    }
    // Made anew and renamed into place, so a link at either name is never written through.
    rmSync(`${file}.new`, { force: true });
    writeFileSync(`${file}.new`, data, { flag: "wx", mode: 0o600 });
    renameSync(`${file}.new`, file);
  } catch (error) {
    log(String(error));
    removeMark(dir);
  }
}

/** Removes the mark; throws where Studio's mark would stay. */
export function removeMark(dir: string): void {
  const file = markFile(dir);
  if (!projectUser()) {
    changeTree([{ path: file, data: null }]);
    return;
  }
  if (lstatSync(file, { throwIfNoEntry: false })?.uid === process.getuid?.())
    rmSync(file, { force: true });
}
