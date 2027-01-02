// Studio's token, the model key (T991) and the host's token for advisory lists: taken out of
// process.env when a smithable process starts, so no child it runs inherits them (pnpm and its
// scripts, git and its hooks, the project's tests, the preview's dev server), and handed only to
// the engine's own calls that need them. Every child's options are built by childOptions, which
// leaves them out whatever it is given.

import type { Stats } from "node:fs";
import {
  chmodSync,
  chownSync,
  closeSync,
  constants,
  existsSync,
  fchmodSync,
  fchownSync,
  fstatSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  readlinkSync,
  readSync,
  writeSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";

const NAMES = [
  "SMITHABLE_STUDIO_TOKEN",
  "SMITHABLE_MODEL_KEY",
  "SMITHABLE_ADVISORIES_TOKEN",
] as const;
type SecretName = (typeof NAMES)[number];

const held: Partial<Record<SecretName, string>> = {};
/** The values came on standard input, as only a hosted workspace's start passes them. */
let fromStdin = false;

/** At start: the names out of the environment, into this module only. Idempotent. */
export function holdSecrets(env: NodeJS.ProcessEnv = process.env): void {
  for (const name of NAMES) {
    const value = env[name];
    if (value !== undefined) held[name] = value;
    delete env[name];
  }
}

/**
 * From the process's standard input (`--secrets-stdin`): a JSON object with `studioToken` and
 * `modelKey`, each a string or left out, as a hosted workspace's start passes them, so they are
 * never in the environment at all. Anything else in it is refused.
 */
export function holdSecretsFromJson(text: string): void {
  const given = JSON.parse(text) as unknown;
  if (!given || typeof given !== "object" || Array.isArray(given))
    throw new Error("--secrets-stdin wants a JSON object.");
  const keys: Record<string, SecretName> = {
    studioToken: "SMITHABLE_STUDIO_TOKEN",
    modelKey: "SMITHABLE_MODEL_KEY",
  };
  for (const [key, value] of Object.entries(given)) {
    const name = keys[key];
    if (!name) throw new Error(`--secrets-stdin does not take "${key}".`);
    if (typeof value !== "string" || !value)
      throw new Error(`--secrets-stdin: "${key}" must be a string.`);
    held[name] = value;
  }
  fromStdin = true;
}

/** Studio's token (the proxy's bearer), for Studio's own checks and its requests to the preview. */
export const studioToken = (): string | undefined => held.SMITHABLE_STUDIO_TOKEN;

/** The hosted model's key, for the engine's own calls to the model. */
export const modelKey = (): string | undefined => held.SMITHABLE_MODEL_KEY;

/**
 * The token GitHub's advisory lists are read with: the host's own, held here so that nothing of the
 * project's gets it, else the one in the person's environment, which is theirs.
 */
export const advisoriesToken = (): string | undefined =>
  held.SMITHABLE_ADVISORIES_TOKEN || (process.env.GITHUB_TOKEN ?? process.env.GH_TOKEN);

/**
 * Whether this process holds a value it must keep from the project's code: Studio's token, the
 * host's token for advisory lists (an empty one is none), values given on standard input, or
 * anything held in a hosted workspace (SMITHABLE_HOSTED_LEVEL set). Such a process loads no code
 * the project can write: no plugin, and the app's own tools only in the project worker. A model key
 * from the environment alone, on someone's own machine, is the local product (docs/ai.md): the key
 * is theirs and so is the project's code, so plugins load.
 */
export const holdsSecret = (env: NodeJS.ProcessEnv = process.env): boolean =>
  held.SMITHABLE_STUDIO_TOKEN !== undefined ||
  Boolean(held.SMITHABLE_ADVISORIES_TOKEN) ||
  (NAMES.some((name) => held[name] !== undefined) &&
    (fromStdin || Boolean(env.SMITHABLE_HOSTED_LEVEL?.trim())));

/**
 * This process loads no code the project can write (its plugins, the app's own tools, the app's
 * Playwright): it holds a secret, or its children run as the project's user, which only means
 * something if this process is not that user.
 */
export const loadsNoProjectCode = (): boolean => holdsSecret() || projectUser() !== undefined;

/** The user children may run as, by `SMITHABLE_PROJECT_UID` and `_GID`; none when they are not set. */
const PROJECT = ["SMITHABLE_PROJECT_UID", "SMITHABLE_PROJECT_GID"] as const;

export type ProjectUser = { uid: number; gid: number; home?: string; name?: string };

/** An id as the environment gives it: digits only, or nothing. */
function idOf(value: string | undefined, name: string): number | undefined {
  if (value === undefined || value === "") return undefined;
  if (!/^\d+$/.test(value)) throw new Error(`${name} must be a number.`);
  return Number(value);
}

let project: ProjectUser | null | undefined;
/**
 * The user the project's processes run as, when this process was started with one (both ids or
 * neither); its home and name from /etc/passwd, so a child's tools find that user's settings. Read
 * once, from the environment as the process started.
 */
export function projectUser(env: NodeJS.ProcessEnv = process.env): ProjectUser | undefined {
  if (project !== undefined) return project ?? undefined;
  const uid = idOf(env.SMITHABLE_PROJECT_UID, "SMITHABLE_PROJECT_UID");
  const gid = idOf(env.SMITHABLE_PROJECT_GID, "SMITHABLE_PROJECT_GID");
  if ((uid === undefined) !== (gid === undefined))
    throw new Error("SMITHABLE_PROJECT_UID and SMITHABLE_PROJECT_GID go together.");
  if (uid === undefined || gid === undefined) {
    project = null;
    return undefined;
  }
  let passwd = "";
  try {
    passwd = readFileSync("/etc/passwd", "utf8");
  } catch {}
  const line = passwd.split("\n").find((l) => l.split(":")[2] === String(uid));
  const [name, , , , , home] = line?.split(":") ?? [];
  project = { uid, gid, ...(home ? { home } : {}), ...(name ? { name } : {}) };
  return project;
}

/** A child's environment: the one given (this process's by default) and extras, without the two. */
function childEnv(base: NodeJS.ProcessEnv, extra: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...base, ...extra };
  for (const name of [...NAMES, ...PROJECT]) delete out[name];
  return out;
}

/**
 * A child's options, spread into every spawn: its environment without the secrets, and, where
 * this process was given a project user, that user's uid, gid, home and name, so nothing the
 * project runs runs as this process's own user. On someone's own machine, the environment alone.
 */
export function childOptions(
  base: NodeJS.ProcessEnv = process.env,
  extra: NodeJS.ProcessEnv = {},
): { env: NodeJS.ProcessEnv; uid?: number; gid?: number } {
  const user = projectUser();
  if (!user) return { env: childEnv(base, extra) };
  const env = childEnv(base, {
    ...extra,
    ...(user.home ? { HOME: user.home } : {}),
    ...(user.name ? { USER: user.name, LOGNAME: user.name } : {}),
  });
  return { env, uid: user.uid, gid: user.gid };
}

/**
 * A new temporary folder for this process and its children: where a project user is configured,
 * that user's group may enter and read it (2750), and write in it too (2770) only with
 * `childWrites`, for a folder a child running as that user makes its files in (a plain mkdtemp is
 * 0700, this process's alone). The temporary folder can be listed, so a project process may put a
 * link in a writable one first: this process writes there only with `wx`, locks it with
 * `sealScratch` once the child is done, and takes the child's files with `copyBack`
 * or `takeBack`, never through a link.
 */
export function scratchDir(prefix: string, childWrites = false): string {
  const made = mkdtempSync(join(tmpdir(), prefix));
  const user = projectUser();
  if (user) {
    chownSync(made, -1, user.gid);
    chmodSync(made, childWrites ? 0o2770 : 0o2750);
  }
  return made;
}

/** Locks a writable scratch folder once its child is done: the group may enter and read it, no more. */
export function sealScratch(dir: string): void {
  if (projectUser()) chmodSync(dir, 0o2750);
}

/** Lets the project user remove its draft after the CLI has finished reading it. */
export function reopenScratchForCleanup(dir: string): void {
  if (projectUser()) chmodSync(dir, 0o2770);
}

/** Folders this process made and alone writes in, held open until handed on (the staged app in replace). */
const own = new Set<number>();

/**
 * Marks a folder this process has just made in a place only it may change (the staged app in
 * replace, a new temporary folder of its own, until sync copies it in as the project user): a
 * file `readTree` opens in it may be this process's own as well as the project user's. The folder
 * is held open and known by that, never by its name, and must be this process's. It is made the
 * project user's group's (2770, as `scratchDir` with a child that writes): the children making
 * the app run as that user and write in it (git init and its first commit, drizzle-kit's
 * migration), and sync reads it as that user; no one else may enter it. That loosens nothing for
 * reads: a file the project user puts there is its own and passes the project's rule anyway, and
 * it cannot make one of this process's. A file counts as in it where the opened file and the held
 * folder are (Linux's /proc/self/fd, compared as bytes), so a link in it, the staged app's
 * node_modules or one a child put there, leads to the project's rules. Gives back the function
 * that unmarks it, once.
 */
export function ownFolder(dir: string): () => void {
  // Without a project user every tree read is a plain one: nothing to mark (and no uid on Windows).
  if (!projectUser()) return () => {};
  const fd = openSync(
    dir,
    constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const stat = fstatSync(fd);
    if (!stat.isDirectory() || stat.uid !== process.getuid?.())
      throw new Error(`${dir} is not a folder this process made.`);
    const gid = projectUser()?.gid;
    if (gid !== undefined && stat.gid !== gid) fchownSync(fd, -1, gid);
    fchmodSync(fd, 0o2770);
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  own.add(fd);
  let open = true;
  return () => {
    if (!open) return;
    open = false;
    own.delete(fd);
    closeSync(fd);
  };
}

/** Where an open file or folder is now, as the kernel names it; undefined when it cannot say. */
function whereOpen(fd: number): Buffer | undefined {
  try {
    const at = readlinkSync(`/proc/self/fd/${fd}`, { encoding: "buffer" });
    return at.toString("latin1").endsWith(" (deleted)") ? undefined : at;
  } catch {
    return undefined;
  }
}

/** Whether an open file is this process's own, in a folder it marked as its own. */
function ownFile(fd: number, stat: Stats): boolean {
  if (!own.size || stat.uid !== process.getuid?.()) return false;
  const at = whereOpen(fd);
  if (!at) return false;
  for (const dir of own) {
    const folder = whereOpen(dir);
    if (!folder) continue;
    const prefix = Buffer.concat([folder, Buffer.from(sep)]);
    if (at.length > prefix.length && at.subarray(0, prefix.length).equals(prefix)) return true;
  }
  return false;
}

/**
 * A file of the project's opened as `copyBack` and `readOwn` open it, or an error; with
 * `inOwn`, one of this process's in a folder it marked (`ownFolder`) is taken too.
 */
function openOwn(path: string, inOwn = false): [number, Stats] {
  const fd = openSync(
    path,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0),
  );
  try {
    const stat = fstatSync(fd);
    const owner = projectUser()?.uid ?? process.getuid?.() ?? stat.uid;
    if (stat.isFile() && stat.nlink === 1 && (stat.uid === owner || (inOwn && ownFile(fd, stat))))
      return [fd, stat];
  } catch (error) {
    closeSync(fd);
    throw error;
  }
  closeSync(fd);
  throw new Error(`${path} is not a file the child made.`);
}

/**
 * A small file of the project's tree read by this process: not through a link at its end, a
 * plain file with one name of the project user's (this process's where none is configured), so a
 * link the project put there cannot show this process's own files. Undefined when it is not there.
 */
export function readOwn(path: string, max = 64 * 1024): string | undefined {
  return readOwnBytes(path, max, false)?.toString("utf8");
}

function readOwnBytes(path: string, max: number, inOwn: boolean): Buffer | undefined {
  let opened: [number, Stats];
  try {
    opened = openOwn(path, inOwn);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
  try {
    if (opened[1].size > max) throw new Error(`${path} is larger than ${max} bytes.`);
    const buffer = Buffer.alloc(opened[1].size);
    const read = readSync(opened[0], buffer, 0, buffer.length, 0);
    return buffer.subarray(0, read);
  } finally {
    closeSync(opened[0]);
  }
}

/**
 * A file of the project's tree whose content this process shows or sends on (Studio's pages, a
 * report). Where children run under a configured uid it is read as `readOwn` reads it, so a link
 * the project put on its path cannot show this process's own files; otherwise as before.
 * Undefined when it is not there; an error when it is there but not a plain file of the project's.
 */
export function readTree(path: string, max = 8 * 1024 * 1024): Buffer | undefined {
  if (projectUser()) return readOwnBytes(path, max, true);
  return existsSync(path) ? readFileSync(path) : undefined;
}

/** `readTree` as text. */
export const readTreeText = (path: string, max?: number): string | undefined =>
  readTree(path, max)?.toString("utf8");

/** `readTreeText`, failing as readFileSync does when the file is not there. */
export function treeText(path: string): string {
  const text = readTreeText(path);
  if (text === undefined)
    throw Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: "ENOENT" });
  return text;
}

/** `readTree`, failing as readFileSync does when the file is not there. */
export function treeBytes(path: string, max?: number): Buffer {
  const bytes = readTree(path, max);
  if (bytes === undefined)
    throw Object.assign(new Error(`ENOENT: no such file, open '${path}'`), { code: "ENOENT" });
  return bytes;
}

/** `readTree` where a file it refuses is left out, as if it were not there (a picture, a mail). */
export function readTreeOrNone(path: string, max?: number): Buffer | undefined {
  try {
    return readTree(path, max);
  } catch {
    return undefined;
  }
}

/**
 * Copies a file a child made into `to`, a new file in a folder of this process's, so that what
 * is read or opened later is this process's own copy. The child's file is opened without following
 * a link or waiting on a pipe, and must be a plain file with one name, of the project user's (this
 * process's where none is configured); anything else is refused.
 */
export function copyBack(from: string, to: string): void {
  const [fd, stat] = openOwn(from);
  try {
    const out = openSync(to, "wx", 0o600);
    try {
      // The size it had when opened: a project process still holding it open cannot add to it.
      const buffer = Buffer.alloc(1 << 20);
      for (let left = stat.size; left > 0; ) {
        const n = readSync(fd, buffer, 0, Math.min(buffer.length, left), null);
        if (n === 0) throw new Error(`${from} became shorter while it was copied.`);
        for (let done = 0; done < n; ) done += writeSync(out, buffer, done, n - done);
        left -= n;
      }
    } finally {
      closeSync(out);
    }
  } finally {
    closeSync(fd);
  }
}

/**
 * Copies what a child made in `from` into `to`, a folder of this process's: folders and plain
 * files only, each file as `copyBack` copies it (a link or another user's file is refused). Each
 * folder is held open while it is read, and on Linux its entries are reached through it
 * (/proc/self/fd/N, as openat would), so a folder swapped for a link once opened still shows only
 * its own entries; a folder below `from` must be the project user's, at most 32 deep. `from`
 * is this process's own scratch folder. With a project user, only Linux can pin a folder this way,
 * so elsewhere it is refused. `opened` is for tests.
 */
export function takeBack(from: string, to: string, opened?: (dir: string) => void): void {
  if (projectUser() && process.platform !== "linux")
    throw new Error("Taking a child's files back needs Linux where a project user is set.");
  takeFolder(from, to, 0, opened);
}

function takeFolder(from: string, to: string, depth: number, opened?: (dir: string) => void): void {
  if (depth > 32) throw new Error(`${from} is more than 32 folders deep.`);
  const fd = openSync(
    from,
    constants.O_RDONLY | (constants.O_DIRECTORY ?? 0) | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const stat = fstatSync(fd);
    const owner = projectUser()?.uid ?? process.getuid?.() ?? stat.uid;
    if (!stat.isDirectory() || (depth > 0 && stat.uid !== owner))
      throw new Error(`${from} is not a folder the child made.`);
    if (depth > 0) mkdirSync(to);
    opened?.(from);
    const here = process.platform === "linux" ? `/proc/self/fd/${fd}` : from;
    for (const entry of readdirSync(here)) {
      const [a, b] = [join(here, entry), join(to, entry)];
      if (lstatSync(a).isDirectory()) takeFolder(a, b, depth + 1, opened);
      else copyBack(a, b);
    }
  } finally {
    closeSync(fd);
  }
}

/** CAP_KILL, CAP_SETGID and CAP_SETUID: what starts and stops a child as the project user. */
const CAPS = (1n << 5n) | (1n << 6n) | (1n << 7n);

/**
 * Whether a process given a project user holds exactly the capabilities it needs and can pass none
 * on: effective and permitted exactly KILL, SETGID and SETUID, inheritable and ambient none. Without
 * that, a child started as the project user could keep a capability across its exec. The reason it
 * is not, or nothing when it is; `status` is /proc/self/status's text.
 */
export function capabilityFault(status: string): string | undefined {
  const caps = (name: string) => {
    const hex = new RegExp(`^${name}:\\s*([0-9a-f]+)$`, "m").exec(status)?.[1];
    return hex === undefined ? undefined : BigInt(`0x${hex}`);
  };
  for (const [name, want] of [
    ["CapEff", CAPS],
    ["CapPrm", CAPS],
    ["CapInh", 0n],
    ["CapAmb", 0n],
  ] as const) {
    const has = caps(name);
    if (has !== want)
      return `${name} is ${has === undefined ? "missing" : `0x${has.toString(16)}`}, not 0x${want.toString(16)}`;
  }
  return undefined;
}

/** For tests: forget the project user read, so the next call reads the environment again. */
export function forgetProjectUserForTests(): void {
  project = undefined;
}

/** For tests: forget what is held. */
export function releaseSecretsForTests(): void {
  for (const name of NAMES) delete held[name];
  fromStdin = false;
}
