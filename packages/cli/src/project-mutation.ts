// Serialize cooperating writers across requests and processes. This database holds no app data.
import { createHash } from "node:crypto";
import {
  accessSync,
  chmodSync,
  constants,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { git } from "./git.js";
import { projectUser } from "./secrets.js";

/** How long a writer waits for another process, or behind a coder, before it is refused. */
const PATIENCE = 10_000;
/** How often it tries meanwhile: with a timer, so that nothing else of this process waits. */
const TRY_EVERY = 100;
const pause = () => new Promise<void>((done) => setTimeout(done, TRY_EVERY));

/** What holds a project, in words that go before "since", and from when. */
interface Work {
  what: string;
  since: number;
}
/** What this process holds: its locks, and the work once that is one others do not wait out. */
interface Holding {
  locks: Lock[];
  long?: Work;
}
const holdings = new Map<string, Holding>();
const turns = new Map<string, Promise<void>>();
/** Told of each new commit a writer of this process made, once it has let the project go. */
type Tell = (root: string, revision: string) => void;
let committed: Tell | undefined;
export function afterProjectChange(told: Tell | undefined): void {
  committed = told;
}
/**
 * The current commit; nothing when nobody is told. Read while the project is held, so before
 * COMMIT: another writer may commit right after it.
 */
function headOf(root: string): string | undefined {
  try {
    return committed && (git(root, ["rev-parse", "--verify", "HEAD"]).out.trim() || undefined);
  } catch {
    return undefined;
  }
}
/** Whether a writer of this process has the project: what it commits, it has not told of yet. */
export function holdsProject(dir: string): boolean {
  try {
    return holdings.has(realpathSync(dir));
  } catch {
    // Moved away just now: nobody holds it, and Studio's timer must not throw on it.
    return false;
  }
}
/** The change stands whatever comes of telling it. */
function tell(root: string, before: string | undefined, now: string | undefined): void {
  if (!now || now === before) return;
  try {
    committed?.(root, now);
  } catch {}
}
/** Another writer holds the project: this change is refused for now, and may be asked again. */
export class ProjectBusyError extends Error {}
/**
 * The lock itself cannot be set up (its folder or file is not what it must be, the database does
 * not open): asking again changes nothing until someone fixes it, so not a ProjectBusyError.
 */
export class ProjectLockError extends Error {}

interface Lock {
  database: DatabaseSync;
  /** Beside the lock: what its holder does. Read only while the lock is held. */
  note: string;
  /** What both files are made with, before the umask. */
  mode: number;
}

const refusal = (what: string) =>
  new ProjectLockError(`This project cannot be changed right now: ${what}`);
const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

/**
 * The lock files of a project, in the order they are taken: inside its own `.git`, else in its data
 * folder, never in a place that depends on the environment (two processes would each hold it). A
 * project that got its repository later has both: the change that made it may still hold the first.
 * With a project user the folder is that user's, who could put a link or a database of its own
 * there for this process to open: the lock stays in this user's private temporary folder.
 * A folder of the project's data (the kept rules' results) has a lock of its own, beside it.
 */
function lockFiles(root: string): string[] {
  if (projectUser())
    return [join(privateFolder(), `${createHash("sha256").update(root).digest("hex")}.db`)];
  const above = dirname(root);
  if (basename(above) === ".smithable") return [join(above, "lock", `${basename(root)}.db`)];
  const inData = join(root, "data", ".smithable", "lock", "project.db");
  if (!lstatSync(join(root, ".git"), { throwIfNoEntry: false })?.isDirectory()) return [inData];
  const inGit = join(root, ".git", "smithable-lock.db");
  return existsSync(inData) ? [inData, inGit] : [inGit];
}

const privatePath = () =>
  join(tmpdir(), `sm-project-mutation-locks-${process.getuid?.() ?? "user"}`);

function privateFolder(): string {
  const data = privatePath();
  mkdirSync(data, { recursive: true, mode: 0o700 });
  const owner = lstatSync(data);
  if (
    !owner.isDirectory() ||
    owner.isSymbolicLink() ||
    (process.getuid && (owner.uid !== process.getuid() || (owner.mode & 0o077) !== 0))
  )
    throw new Error(
      `the coordination folder ${data} is not a private folder of this user (a symbolic link, another owner or open permissions). Fix or remove it, then retry.`,
    );
  return data;
}

function writable(path: string): boolean {
  try {
    accessSync(path, constants.W_OK);
    return true;
  } catch {
    return false;
  }
}

/** One lock file, held; or a refusal that says who holds it. Never waits. */
function lockFile(path: string): Lock {
  const note = path.replace(/\.db$/, ".json");
  // In this user's own folder the files are the user's alone too; a project's may be a group's.
  const mode = dirname(path) === privatePath() ? 0o600 : 0o666;
  let database: DatabaseSync | undefined;
  try {
    const folder = dirname(path);
    if (basename(folder) === "lock" && !existsSync(join(folder, ".gitignore"))) {
      mkdirSync(folder, { recursive: true });
      // A project without a .gitignore yet: the lock is no change of its own, and in no commit.
      writeFileSync(join(folder, ".gitignore"), "*\n");
    }
    // lstat, not exists: a dangling symbolic link is there too, and is refused.
    const file = lstatSync(path, { throwIfNoEntry: false });
    if (file && (!file.isFile() || file.isSymbolicLink()))
      throw new Error(
        `the coordination file ${path} is not a regular file. Remove it, then retry.`,
      );
    // SQLite opens a file it may only read all the same, and its BEGIN IMMEDIATE then holds nothing.
    if (file && !writable(path))
      throw new Error(
        `this user may not write the coordination file ${path}, which another user may have made. Remove it while no change is running, then retry.`,
      );
    // SQLite would make it writable by this user alone; made here, a project that a group shares
    // (its umask says so) has a lock the group can take.
    if (!file) writeFileSync(path, "", { flag: "a", mode });
    // One made before this was so.
    else if (mode === 0o600 && (file.mode & 0o077) !== 0) chmodSync(path, mode);
    database = new DatabaseSync(path);
    database.exec("PRAGMA busy_timeout = 0");
    database.exec("BEGIN IMMEDIATE");
    return { database, note, mode };
  } catch (error) {
    database?.close();
    // SQLite's kind of error is in the low byte. Only a busy file (5) is worth waiting for.
    if (((error as { errcode?: number }).errcode ?? 0) % 256 === 5) throw busy(readNote(note));
    throw refusal(database ? `${reason(error)} (${path})` : reason(error));
  }
}

/** Serialize setup and recovery before a new project has a repository. */
export function withBuildSetup<T>(dir: string, work: () => T): T {
  const name = createHash("sha256").update(realpathSync(dir)).digest("hex");
  const item = lockFile(join(privateFolder(), `build-${name}.db`));
  try {
    return work();
  } finally {
    free([item]);
  }
}

/**
 * Held around the few lines that say who runs a project's dev server, so two that start at once do
 * not both take it: a lock of its own, held for a moment, so another's turn is waited for.
 */
export function withStartClaim<T>(dir: string, work: () => T): T {
  const name = createHash("sha256").update(realpathSync(dir)).digest("hex");
  const path = join(privateFolder(), `start-${name}.db`);
  const until = Date.now() + PATIENCE;
  let item: Lock;
  for (;;) {
    try {
      item = lockFile(path);
      break;
    } catch (error) {
      if (!(error instanceof ProjectBusyError) || Date.now() >= until) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
    }
  }
  try {
    return work();
  } finally {
    free([item]);
  }
}

/**
 * Takes the project's turn, or refuses at once. Every way the lock cannot be taken is a refusal of
 * this one change, said with its reason (an error the callers answer with), never an error that
 * would fail every operation the same way without saying why.
 */
function lock(root: string): Lock[] {
  // Coordination only, never durable project state or a tracked file. Do not unlink lock files:
  // other processes may hold their inodes. OS locks release on crash/reboot automatically.
  const files = () => {
    try {
      return lockFiles(root);
    } catch (error) {
      throw refusal(reason(error));
    }
  };
  for (;;) {
    const locks: Lock[] = [];
    try {
      const paths = files();
      for (const path of paths) locks.push(lockFile(path));
      // A repository made since the files were named has a lock of its own: it is held too.
      if (files().length === paths.length) {
        writeNotes(locks, { what: "Another change has been running", since: Date.now() });
        return locks;
      }
    } catch (error) {
      free(locks);
      throw error;
    }
    free(locks);
  }
}

function free(locks: Lock[]): void {
  for (const { database } of locks) database.close();
}

/** Ends the turn: from its last COMMIT on another writer may hold the project. */
function release(locks: Lock[]): void {
  for (const { note } of locks)
    try {
      rmSync(note, { force: true });
    } catch {}
  for (const { database } of locks) database.exec("COMMIT");
}

/** Only for what a refusal says: a change does not fail for a note that cannot be written. */
function writeNotes(locks: Lock[], work: Work): void {
  for (const { note, mode } of locks)
    try {
      // First gone: one a killed writer of another user left cannot be written over.
      rmSync(note, { force: true });
      writeFileSync(note, JSON.stringify(work), { mode });
    } catch {}
}

function readNote(path: string): Work | undefined {
  try {
    const { what, since } = JSON.parse(readFileSync(path, "utf8")) as Partial<Work>;
    return typeof what === "string" && typeof since === "number"
      ? { what: what.replace(/\s+/g, " ").slice(0, 300), since }
      : undefined;
  } catch {
    return undefined;
  }
}

/** With the time zone: a hosted workspace's clock is not the reader's. */
function busy(work: Work | undefined): ProjectBusyError {
  if (!work)
    return new ProjectBusyError(
      "Another process is changing this project. Retry when it finishes.",
    );
  const since = new Date(work.since).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  });
  return new ProjectBusyError(`${work.what} since ${since}. Retry when it finishes.`);
}

/**
 * Said by the work that holds the project, once it knows that it may take many minutes, in words
 * that go before "since": whoever waits for it is refused with them after a while, also in this
 * process, where a writer waits out any other change.
 */
export function sayLongWork(dir: string, what: string): void {
  const holding = holdings.get(realpathSync(dir));
  if (!holding) return;
  holding.long = { what, since: Date.now() };
  writeNotes(holding.locks, holding.long);
}

/** Waits for the writers of this process that came before; refused behind long work. */
async function turnAfter(root: string, prior: Promise<void>): Promise<void> {
  const asked = Date.now();
  let mine = false;
  const come = prior.then(() => {
    mine = true;
  });
  await Promise.race([come, pause()]);
  while (!mine) {
    const long = holdings.get(root)?.long;
    if (long && Date.now() - Math.max(asked, long.since) >= PATIENCE) throw busy(long);
    await Promise.race([come, pause()]);
  }
}

/** Tries for the project's lock until another process lets it go, or the patience is over. */
async function lockInTime(root: string): Promise<Lock[]> {
  const asked = Date.now();
  for (;;) {
    try {
      return lock(root);
    } catch (error) {
      if (!(error instanceof ProjectBusyError) || Date.now() - asked >= PATIENCE) throw error;
    }
    await pause();
  }
}

export async function withProjectMutation<T>(
  dir: string,
  work: (root: string) => Promise<T>,
): Promise<T> {
  const root = realpathSync(dir);
  const prior = turns.get(root);
  let done!: () => void;
  const held = new Promise<void>((resolve) => {
    done = resolve;
  });
  const tail = prior ? prior.then(() => held) : held;
  turns.set(root, tail);
  const leave = () => {
    if (turns.get(root) === tail) turns.delete(root);
  };
  let before: string | undefined;
  let now: string | undefined;
  try {
    if (prior) await turnAfter(root, prior);
  } catch (error) {
    // Refused while an earlier writer goes on: the ones behind still wait for that one.
    done();
    void tail.then(leave);
    throw error;
  }
  let locks: Lock[] = [];
  try {
    locks = await lockInTime(root);
    holdings.set(root, { locks });
    before = headOf(root);
    try {
      return await work(root);
    } finally {
      now = headOf(root);
      release(locks);
    }
  } finally {
    holdings.delete(root);
    free(locks);
    done();
    leave();
    tell(root, before, now);
  }
}

/** Preserve synchronous Undo's public contract. It must refuse promptly, never block its own
 * event loop while an asynchronous writer needs that loop to release the lock. */
export function withProjectMutationSync<T>(dir: string, work: (root: string) => T): T {
  const root = realpathSync(dir);
  if (turns.has(root)) {
    const long = holdings.get(root)?.long;
    throw long
      ? busy(long)
      : new ProjectBusyError("Another request is changing this project. Retry when it finishes.");
  }
  const locks = lock(root);
  const before = headOf(root);
  let now: string | undefined;
  try {
    return work(root);
  } finally {
    now = headOf(root);
    try {
      release(locks);
    } finally {
      // Closed whatever COMMIT says: a lock left open would hold the project as long as this runs.
      free(locks);
    }
    tell(root, before, now);
  }
}
