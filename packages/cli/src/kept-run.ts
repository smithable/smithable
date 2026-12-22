import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, rmdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { KEPT_CONFIG, KEPT_REPORT, keptRunFiles } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  hasErrors,
  KEPT_PATH,
  type KeptFound,
  type KeptRule,
  keptCheck,
  keptResult,
  type SpecIR,
  setCheck,
  type Verification,
  validateKept,
} from "@smithable/core";
import { git } from "./git.js";
import { type Io, tool } from "./io.js";
import { afterProjectChange, withProjectMutation } from "./project-mutation.js";
import {
  childOptions,
  reopenScratchForCleanup,
  scratchDir,
  sealScratch,
  treeText,
} from "./secrets.js";
import { changeTree, copyCoderPackages, removeTree, writeTreeFile } from "./tree-files.js";
import { loadSpec } from "./validate.js";
import { environment, keep, resultFor, type Where } from "./verify.js";

// The rules the owner asked to keep checked, run on a committed revision (docs/design/
// keep-checking.md §4): in a disposable copy with an empty database, nothing going out, one test
// per example. A run never changes the app and never rolls anything back.

const quiet: Io = { out: () => {}, err: () => {} };
const BIN = fileURLToPath(new URL("../dist/bin.js", import.meta.url));
/** The longest a run may take; what it has not answered by then is not told. */
const MOST = 3 * 60_000;
/** Runs counted per revision and place: only the newest one started writes its result. */
const RUNS = "data/.smithable/kept-runs";

interface Rules {
  ir: SpecIR;
  auth: AuthIR;
  rules: KeptRule[];
}

/** The kept rules of a project folder, or undefined when its files cannot be read. */
function rulesIn(dir: string): Rules | undefined {
  const { ir, auth } = loadSpec(dir, quiet);
  if (!ir || !auth) return undefined;
  const path = join(dir, KEPT_PATH);
  if (!existsSync(path)) return { ir, auth, rules: [] };
  const read = validateKept({ path: KEPT_PATH, text: treeText(path) }, { ir, auth });
  return hasErrors(read.diagnostics) ? undefined : { ir, auth, rules: read.rules };
}

/** Sets the check from what a run found; without that, from why there is nothing. */
function setKept(
  v: Verification,
  { ir, auth, rules }: Rules,
  found: KeptFound[] | undefined,
  none: { state: "not-run" | "inconclusive"; says: string },
): void {
  const { state, says, ...more } = keptCheck(
    rules.map((rule) => keptResult(rule, { ir, auth }, found, none)),
  );
  setCheck(v, "kept", state, says, more);
}
const notRun = (says: string) => ({ state: "not-run" as const, says });
const RUNNING = notRun("Being checked now.");
const HOSTED = notRun("Not checked: rules are not checked on the hosted service yet.");

/** The `kept` check of a change just committed: what is known before anything has run. */
export function keptAtFirst(dir: string, v: Verification): void {
  const read = rulesIn(dir);
  if (read) setKept(v, read, undefined, v.environment.where === "hosted" ? HOSTED : RUNNING);
}

/**
 * Runs the kept rules of the current revision and keeps their result. `run` is the run itself, for
 * tests. Gives back the milliseconds it took, or undefined when nothing ran.
 */
export async function checkKept(
  dir: string,
  where: Where | undefined,
  run = runCopy,
): Promise<number | undefined> {
  const env = environment(where);
  const started = await withProjectMutation(dir, async (root) => {
    const revision = git(root, ["rev-parse", "HEAD"]).out.trim();
    const v = resultFor(root, revision, env, "change");
    // The spec of the revision, not of the folder: with edits on top the copy is read instead.
    const read = git(root, ["status", "--porcelain"]).out ? undefined : rulesIn(root);
    if (read && (!read.rules.length || env.where === "hosted")) {
      setKept(v, read, undefined, HOSTED);
      keep(root, v, undefined, true);
      return undefined;
    }
    if (env.where === "hosted") return undefined;
    if (read) {
      setKept(v, read, undefined, RUNNING);
      keep(root, v, undefined, true);
    }
    const file = join(root, RUNS, `${revision}-${env.where}`);
    const number = numberIn(file) + 1;
    writeTreeFile(file, String(number));
    return { root, revision, file, number };
  });
  if (!started) return undefined;
  const { root, revision, file, number } = started;
  const since = Date.now();
  const { read, found, why } = await run(root, revision);
  const ms = Date.now() - since;
  await withProjectMutation(dir, async () => {
    // A run started later for the same revision has the word, also when this one ends last.
    if (!read || numberIn(file) !== number) return;
    const v = resultFor(root, revision, env, "change");
    // A run that ended without telling anything is inconclusive, never "not run".
    setKept(v, read, found, { state: "inconclusive", says: why ?? "The check could not be run." });
    keep(root, v, undefined, true);
  });
  return ms;
}

function numberIn(file: string): number {
  try {
    return Number(treeText(file)) || 0;
  } catch {
    return 0;
  }
}

export interface Ran {
  read: Rules | undefined;
  found?: KeptFound[];
  why?: string;
}

/** One run in a copy of the revision, thrown away afterwards; two runs share nothing. */
export async function runCopy(dir: string, revision: string): Promise<Ran> {
  const parent = scratchDir("smithable-kept-", true);
  const copy = join(parent, "app");
  let read: Rules | undefined;
  try {
    const clone = git(dir, ["clone", "-q", "--no-hardlinks", "--no-checkout", "--", dir, copy]);
    sealScratch(parent);
    if (!clone.ok) throw new Error(clone.out);
    const checkout = git(copy, ["checkout", "-q", "--detach", revision]);
    if (!checkout.ok) throw new Error(checkout.out);
    read = rulesIn(copy);
    if (!read) return { read, why: "The app's files could not be read." };
    const packages = join(dir, "node_modules");
    if (!existsSync(packages))
      return { read, why: "The app's packages are not installed, so the rule could not be tried." };
    copyCoderPackages(packages, join(copy, "node_modules"));
    const report = join(copy, "data/kept-report.jsonl");
    changeTree([
      // None of the app's settings, should a file of them be committed.
      ...readdirSync(copy)
        .filter((name) => name.startsWith(".env"))
        .map((name) => ({ path: join(copy, name), data: null })),
      ...keptRunFiles(read.ir, read.auth, read.rules).map(({ path, content }) => ({
        path: join(copy, path),
        data: content,
      })),
      { path: report, data: "" },
    ]);
    const code = await vitest(copy, report);
    if (code !== 0)
      return {
        read,
        why:
          code === undefined
            ? "The check took too long and was stopped."
            : "The check could not be run on the app's code: see smithable verify --depth tests.",
      };
    return { read, found: foundIn(readFileSync(report, "utf8")) };
  } catch (error) {
    return { read, why: `The check could not be run: ${(error as Error).message}` };
  } finally {
    reopenScratchForCleanup(parent);
    removeTree(copy);
    try {
      rmdirSync(parent);
    } catch {}
  }
}

/** The report's lines; one that cannot be read is no answer, so its example is missing. */
export function foundIn(text: string): KeptFound[] {
  return text.split("\n").flatMap((line) => {
    try {
      const one = JSON.parse(line) as KeptFound;
      return typeof one?.rule === "string" && Number.isInteger(one.index) ? [one] : [];
    } catch {
      return [];
    }
  });
}

/** What the run gets of this process's environment: where programs are and nothing of the app's. */
const PASSED = [
  "PATH",
  "HOME",
  "USER",
  "LANG",
  "TZ",
  "TMPDIR",
  "TEMP",
  "TMP",
  "SystemRoot",
  "PATHEXT",
];

/** The exit code, or undefined when it was stopped for time. */
function vitest(copy: string, report: string): Promise<number | undefined> {
  const [command, args] = tool(copy, "vitest", ["run", "--config", KEPT_CONFIG]);
  const base = Object.fromEntries(
    PASSED.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
  );
  return new Promise((done) => {
    const child = spawn(command, args, {
      ...childOptions(base, { [KEPT_REPORT]: report, NODE_ENV: "test", CI: "1" }),
      cwd: copy,
      stdio: "ignore",
      // A group of its own, so stopping it stops the test's process too.
      detached: process.platform !== "win32",
      shell: process.platform === "win32",
    });
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      try {
        process.kill(
          process.platform === "win32" ? (child.pid as number) : -(child.pid as number),
          "SIGKILL",
        );
      } catch {}
    }, MOST);
    const end = (code: number | null) => {
      clearTimeout(timer);
      done(late ? undefined : (code ?? 1));
    };
    child.on("error", () => end(1));
    child.on("exit", end);
  });
}

/**
 * From now on each change this process commits has its kept rules checked in the background, by a
 * process of its own: the change is answered at once, and the check goes on when this one ends.
 */
export function checkKeptAfterChanges(where?: Where): void {
  afterProjectChange((root) => {
    if (!existsSync(join(root, KEPT_PATH))) return;
    spawn(
      process.execPath,
      [BIN, "verify", "--kept", ...(where ? ["--where", where] : []), "--dir", root],
      { ...childOptions(), stdio: "ignore", detached: true },
    )
      .on("error", () => {})
      .unref();
  });
}
