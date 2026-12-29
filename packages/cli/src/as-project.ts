// Work on the project's tree that needs the project's own rights (T1081). Where children run under
// a configured uid (secrets.ts childOptions), this process is another user: the app's database
// is that user's (SQLite makes its files 0644 whatever the umask), and a file this process wrote
// in its place would be this process's, which the app could then not write. Each such function is
// wrapped by asProject: given a project user, it runs in a node child as that user (the CLI's
// as-project-main.js, one call each, the arguments and the answer as JSON); otherwise here.
//
// A child's answer is the project's word, not this process's: another process of the project's
// user may reach the child while it runs. So this process never uses an answer as a path it then
// opens, reads or writes itself. keepImport's answer, for one, only goes into the operation log's
// recorded arguments, which the child then appends to (op.ts).
import { spawnSync } from "node:child_process";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  lstatSync,
  openSync,
  realpathSync,
  writeSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { childOptions, projectUser } from "./secrets.js";

const MAIN = fileURLToPath(new URL("../dist/as-project-main.js", import.meta.url));

// biome-ignore lint/suspicious/noExplicitAny: a registry of functions of any shape.
type Op = (...args: any[]) => unknown;
const ops = new Map<string, Op>();

/** The one-key objects the codec stands for something else with. */
const TAGS = new Set(["$bytes", "$map", "$set", "$undefined", "$object"]);

/**
 * JSON that keeps Maps, Sets, bytes and an undefined in a list (an argument left out), and leaves
 * an undefined property out, as a call would see them. A plain object that looks like one of its
 * tags is escaped, so it comes back as it went.
 */
export function encode(value: unknown): string {
  return JSON.stringify(value, function (key, v) {
    // The value before its toJSON (a Buffer's turns it into a list of numbers).
    const raw = (this as Record<string, unknown>)[key];
    if (raw instanceof Uint8Array) return { $bytes: Buffer.from(raw).toString("base64") };
    if (v instanceof Map) return { $map: [...v.entries()] };
    if (v instanceof Set) return { $set: [...v] };
    // Any record goes on as the entries JSON would write, each read once (a getter too).
    if (v && typeof v === "object" && !Array.isArray(v)) {
      const kept = Object.entries(v).filter(
        ([, x]) => x !== undefined && typeof x !== "function" && typeof x !== "symbol",
      );
      return kept.length === 1 && TAGS.has(kept[0]?.[0] as string)
        ? { $object: kept }
        : Object.fromEntries(kept);
    }
    return v === undefined && Array.isArray(this) ? { $undefined: true } : v;
  });
}
export function decode(text: string): unknown {
  return JSON.parse(text, (_, v) => {
    // An undefined in a list is a hole once revived: made a value again, as a call passes it.
    if (Array.isArray(v)) return Array.from(v);
    if (!v || typeof v !== "object" || Object.keys(v).length !== 1) return v;
    if (Array.isArray(v.$object)) return Object.fromEntries(v.$object);
    if (Array.isArray(v.$map)) return new Map(v.$map);
    if (Array.isArray(v.$set)) return new Set(v.$set);
    if (typeof v.$bytes === "string") return new Uint8Array(Buffer.from(v.$bytes, "base64"));
    if (v.$undefined === true) return undefined;
    return v;
  });
}

/**
 * `fn`, registered under `name`, run as the project user where one is configured. Only for
 * synchronous functions whose arguments and answer are plain data (and Maps).
 */
export function asProject<F extends Op>(name: string, fn: F): F {
  if (ops.has(name)) throw new Error(`asProject: ${name} is registered twice.`);
  ops.set(name, fn);
  return ((...args: unknown[]) => (projectUser() ? inChild(name, args) : fn(...args))) as F;
}

let calls = 0;
/** For tests: how many calls went to a child. */
export const childCallsForTests = (): number => calls;

function inChild(name: string, args: unknown[]): unknown {
  calls++;
  const run = spawnSync(process.execPath, [MAIN], {
    ...childOptions(),
    cwd: process.cwd(),
    input: encode({ name, args }),
    encoding: "utf8",
    maxBuffer: 256 * 1024 * 1024,
    stdio: ["pipe", "pipe", "pipe"],
  });
  if (run.error) throw run.error;
  let answer:
    | { value?: unknown; error?: { name: string; message: string; code?: string } }
    | undefined;
  try {
    answer = decode(run.stdout) as typeof answer;
  } catch {}
  if (!answer || run.status !== 0) {
    if (answer?.error) {
      const error: Error & { code?: string } = new Error(answer.error.message);
      error.name = answer.error.name;
      if (answer.error.code) error.code = answer.error.code;
      throw error;
    }
    throw new Error(`${name} as the project's user failed: ${run.stderr.trim().slice(-500)}`);
  }
  return answer.value;
}

let child = false;
/** The function this child runs. */
let running = "";
/** Whether this process is such a child. */
export const asChild = (): boolean => child;
/**
 * Whether the process that started this child is gone: its standard error leads there. What cannot
 * be told counts as gone. What a child listed before it asks was there while that one still held the
 * project, so nothing of a later change is in the list.
 */
function starterGone(): boolean {
  if (!child) return false;
  try {
    const pipe = fstatSync(2);
    if (!pipe.isFIFO() && !pipe.isSocket()) return true;
    writeSync(2, " ");
    return false;
  } catch {
    return true;
  }
}

/** Where a child that stopped for this says so: nobody reads its answer any more. */
const LATE = join("data", ".smithable", "late-children.log");

/**
 * Asked right before a child writes: once its starter is gone the project is someone else's, and
 * nothing more is written. In a transaction it is asked with the lock held, before the commit. A
 * file has no such lock, so there the moment between this and the write is left. `at` is a path in
 * the project, whose log then has a line.
 */
export function stopIfAlone(at: string): void {
  if (!starterGone()) return;
  try {
    let root = resolve(at);
    // A folder reached through a link may be another project's.
    const project = (path: string) =>
      existsSync(join(path, "smithable.yml")) && realpathSync(path) === path;
    while (!project(root) && dirname(root) !== root) root = dirname(root);
    const real = (...path: string[]) => lstatSync(join(root, ...path)).isDirectory();
    if (project(root) && real("data") && real("data", ".smithable")) {
      // Never through a link, nor into anything but a file with this one name.
      const { O_WRONLY, O_APPEND, O_CREAT, O_NOFOLLOW, O_NONBLOCK } = constants;
      const log = openSync(
        join(root, LATE),
        O_WRONLY | O_APPEND | O_CREAT | O_NOFOLLOW | O_NONBLOCK,
        0o644,
      );
      try {
        const file = fstatSync(log);
        if (file.isFile() && file.nlink === 1)
          writeSync(log, `${new Date().toISOString()} ${running} stopped: its command is gone\n`);
      } finally {
        closeSync(log);
      }
    }
  } catch {}
  throw new Error("The command that started this is gone, so nothing more was written.");
}

/** In the child: runs one registered function on the call read from standard input. */
export function answerCall(text: string): { code: number; out: string } {
  child = true;
  const { name, args } = decode(text) as { name: string; args: unknown[] };
  running = name;
  const fn = ops.get(name);
  if (!fn) return { code: 2, out: encode({ error: { name: "Error", message: `No ${name}.` } }) };
  try {
    return { code: 0, out: encode({ value: fn(...args) }) };
  } catch (error) {
    const e: Error & { code?: unknown } = error instanceof Error ? error : new Error(String(error));
    const code = typeof e.code === "string" ? e.code : undefined;
    return { code: 1, out: encode({ error: { name: e.name, message: e.message, code } }) };
  }
}
