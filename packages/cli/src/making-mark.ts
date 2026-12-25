// What a described app is being made from, kept on disk while Studio makes it, so that a Studio
// stopped in the middle takes it up again (T4956). The mark exists only while the project is
// closed to changes: a mark found at a start means nobody has worked in the app.
import {
  closeSync,
  constants,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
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
  teamSendsForm?: boolean;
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
  if (given.teamSendsForm === true) to.teamSendsForm = true;
  return typeof to.describe === "string" && to.describe.trim() ? (to as Marked) : undefined;
}

/** A count from the file; anything else counts as used up. */
const count = (value: unknown, most: number) =>
  Number.isInteger(value) && (value as number) >= 0 ? (value as number) : most;

/** The mark's text; undefined when there is none, an error when there is one that cannot be read. */
function read(dir: string): string | undefined {
  const file = markFile(dir);
  // A local mark is a file of the project's. A hosted one is Studio's own, which readOwn (the
  // project user's files) would refuse; one the project's user put at the name is not a mark.
  if (!projectUser()) return readOwn(file);
  const stat = lstatSync(file, { throwIfNoEntry: false });
  if (!stat?.isFile() || stat.uid !== process.getuid?.()) return undefined;
  const fd = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    return readFileSync(fd, "utf8");
  } finally {
    closeSync(fd);
  }
}

function parsed(text: string): Mark | undefined {
  try {
    const value = JSON.parse(text) as { to?: unknown; drafts?: unknown; resumes?: unknown };
    const to = marked(value.to);
    return to
      ? { to, drafts: count(value.drafts, DRAFTS), resumes: count(value.resumes, RESUMES) }
      : undefined;
  } catch {
    return undefined;
  }
}

/**
 * The mark, if there is one; throws where that cannot be told, so that the project stays closed.
 * Marks are written whole, so one that says nothing was never Studio's: it is removed.
 */
export function readMark(dir: string): Mark | undefined {
  const text = read(dir);
  if (text === undefined) return undefined;
  const mark = parsed(text);
  if (!mark) removeMark(dir);
  return mark;
}

/**
 * Writes the mark, or throws: a making is not gone on with where it could not be taken up again,
 * so no draft is begun that the mark has not counted. An older mark stays behind a failed write:
 * it may be the only copy of the words.
 */
export function writeMark(dir: string, to: object, drafts: number, resumes: number): void {
  const kept = marked(to);
  if (!kept) return;
  const file = markFile(dir);
  const data = `${JSON.stringify({ to: kept, drafts, resumes })}\n`;
  if (!projectUser()) {
    changeTree([
      { path: `${file}.new`, data },
      { path: file, from: `${file}.new` },
    ]);
    return;
  }
  // Made anew and renamed into place, so a link at either name is never written through.
  rmSync(`${file}.new`, { force: true });
  writeFileSync(`${file}.new`, data, { flag: "wx", mode: 0o600 });
  renameSync(`${file}.new`, file);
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
