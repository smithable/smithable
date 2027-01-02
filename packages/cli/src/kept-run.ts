import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, rmdirSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { KEPT_CONFIG, KEPT_REACHED, KEPT_REPORT, keptRunFiles } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  type Check,
  hasErrors,
  KEPT_PATH,
  type KeptFound,
  type KeptRule,
  keptCheck,
  keptResult,
  noKeptRule,
  type SpecIR,
  setCheck,
  type Verification,
  validateKept,
} from "@smithable/core";
import { git, ownRepository } from "./git.js";
import { type Io, tool } from "./io.js";
import { afterProjectChange, withProjectMutation } from "./project-mutation.js";
import {
  childOptions,
  readTreeText,
  reopenScratchForCleanup,
  scratchDir,
  sealScratch,
  treeText,
} from "./secrets.js";
import { scratchPrefix } from "./stale-work.js";
import { changeTree, copyCoderPackages, removeTree, writeTreeFile } from "./tree-files.js";
import { loadSpec } from "./validate.js";
import {
  alive,
  environment,
  ownTests,
  processPlace,
  RULES_MOST,
  readKept,
  readRules,
  testReport,
  testResult,
  type Where,
  writeRules,
} from "./verify.js";

// The rules the owner asked to keep checked, run on a committed revision (docs/design/
// keep-checking.md §4): in a disposable copy with an empty database, nothing going out, one test
// per example. A run never changes the app and never rolls anything back.

const quiet: Io = { out: () => {}, err: () => {} };
const BIN = fileURLToPath(new URL("../dist/bin.js", import.meta.url));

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

const running = (says: string): Check => ({ id: "kept", kind: "unit", state: "not-run", says });

/** The `kept` check of a change just committed: what is known before anything has run. */
export function keptAtFirst(dir: string, v: Verification): void {
  if (!existsSync(join(dir, KEPT_PATH))) {
    noKeptRule(v);
    return;
  }
  const hosted = v.environment.where === "hosted";
  setCheck(
    v,
    "kept",
    "not-run",
    hosted ? "Rules are not checked on the hosted service yet." : "Being checked now.",
  );
}

/** A commit whose rules are to be checked. `run` names the run in the file of its result. */
interface Asked {
  run: string;
  revision: string;
  where: Where;
  rules: boolean;
  own: boolean;
}

function due(asked: Asked): ("kept" | "tests")[] {
  return asked.own ? (asked.rules ? ["kept", "tests"] : ["tests"]) : ["kept"];
}

/** Some Studio callers commit through the same command path as the CLI. Use the place
 * that actually holds this revision's pending result. Hosted results always stand alone. */
function pendingPlace(root: string, revision: string, where: Where): Where | undefined {
  for (const place of where === "studio" ? (["studio", "local"] as const) : [where]) {
    const v = readKept(root, revision, place);
    if (v?.depth === "change" && v.checks.some((c) => c.id === "tests" && c.evidence?.pendingSince))
      return place;
  }
  return undefined;
}

/** Whose turn it is to check a change of this project, and the newest one that waits. */
interface Turn {
  /** The newest commit asked for: an older one whose process came later is passed over. */
  newest: string;
  /** The process that checks, and since when. One that is gone, or has hung, has lost the turn. */
  by?: { pid: number; since: number; on?: string };
  next?: Asked;
}
const TURN = "data/.smithable/kept-turn.json";

function readTurn(root: string): Turn | undefined {
  try {
    return JSON.parse(treeText(join(root, TURN))) as Turn;
  } catch {
    return undefined;
  }
}

const checking = ({ pid, since }: { pid: number; since: number }): boolean =>
  Date.now() - since < 2 * RULES_MOST && alive(pid);

/**
 * Takes the turn for a commit, or leaves the commit to the process that has it. Only the newest
 * waits; of those between, each says that it was passed over. The caller holds the results' lock.
 */
function takeTurn(root: string, asked: Asked, engine: string): boolean {
  const say = (one: Asked, says: string, ended: boolean, by?: Turn["by"]) => {
    for (const id of due(one)) {
      const there = readRules(root, one.revision, one.where, id);
      // A newer run or one that already answered has the word.
      if (there && there.run !== one.run && (ended || there.ended)) continue;
      const its = { run: one.run, started: Date.now(), engine, ended, by: by?.pid, on: by?.on };
      writeRules(root, one.revision, one.where, { ...its, check: { ...running(says), id } });
    }
  };
  const passed = (one: Asked) => say(one, "Not checked: a newer change came right after.", true);
  const turn = readTurn(root);
  const { revision } = asked;
  // What the app is now is never passed over: also when the project was taken back to it, or when
  // a commit of another branch is asked for late.
  const head = git(root, ["rev-parse", "HEAD"]).out.trim();
  if (
    turn &&
    turn.newest !== revision &&
    head !== revision &&
    (turn.newest === head || git(root, ["merge-base", "--is-ancestor", revision, turn.newest]).ok)
  ) {
    passed(asked);
    return false;
  }
  if (turn?.next) passed(turn.next);
  const busy = turn?.by && checking(turn.by) ? turn.by : undefined;
  if (busy) say(asked, "Waits for the check of an earlier change.", false, busy);
  const now: Turn = busy
    ? { newest: revision, by: busy, next: asked }
    : { newest: revision, by: { pid: process.pid, since: Date.now(), on: processPlace() } };
  writeTreeFile(join(root, TURN), JSON.stringify(now));
  return !busy;
}

/** The commit that waited, for the process that has the turn to go on with; without one it ends. */
function nextTurn(root: string): Asked | undefined {
  const turn = readTurn(root);
  // Another process took it over.
  if (turn?.by?.pid !== process.pid) return undefined;
  const { newest, next } = turn;
  const now: Turn = next
    ? { newest, by: { pid: process.pid, since: Date.now(), on: processPlace() } }
    : { newest };
  writeTreeFile(join(root, TURN), JSON.stringify(now));
  return next;
}

/**
 * Runs the kept rules and pending owner tests of a committed revision. Each check has a
 * separate result under the results lock, outside the project lock. With a `revision`
 * it is the check after a change, one at a time for a project: while another process has the turn
 * this one ends at once, and that one goes on with the newest commit that waits. `run` is the run
 * itself, for tests. Gives back the milliseconds it took, or undefined when nothing ran.
 */
export async function checkKept(
  dir: string,
  where?: Where,
  { revision, run = runCopy }: { revision?: string; run?: typeof runCopy } = {},
): Promise<number | undefined> {
  const env = environment(where);
  if (env.where === "hosted") return undefined;
  const root = realpathSync(dir);
  // Without its own history Git may answer for one above: nothing is run or recorded from it.
  if (!ownRepository(root)) return undefined;
  const at = git(root, ["rev-parse", "--verify", `${revision ?? "HEAD"}^{commit}`]).out.trim();
  // The rules of that revision, never of the folder: a later change is asked for by itself.
  if (!at) return undefined;
  const place = revision ? pendingPlace(root, at, env.where) : undefined;
  const rules = git(root, ["cat-file", "-e", `${at}:${KEPT_PATH}`]).ok;
  if (!place && !rules) return undefined;
  const folder = join(root, "data/.smithable/verified");
  changeTree([{ path: folder, folder: true }]);
  const began = Date.now();
  const asked: Asked = {
    run: randomUUID(),
    revision: at,
    where: place ?? env.where,
    own: !!place,
    rules,
  };
  // Asked for by a person, who waits for the answer: at once.
  if (!revision) {
    await checkOne(root, folder, asked, env.engine, run);
    return Date.now() - began;
  }
  const mine = await withProjectMutation(folder, async () => takeTurn(root, asked, env.engine));
  if (!mine) return undefined;
  let next: Asked | undefined = asked;
  while (next) {
    await checkOne(root, folder, next, env.engine, run);
    next = await withProjectMutation(folder, async () => nextTurn(root));
  }
  return Date.now() - began;
}

/** One run and its result, in the file of its revision and place. */
async function checkOne(
  root: string,
  folder: string,
  asked: Asked,
  engine: string,
  run: typeof runCopy,
): Promise<void> {
  const { run: id, revision, where } = asked;
  const mine = { run: id, started: Date.now(), by: process.pid, on: processPlace(), engine };
  await withProjectMutation(folder, async () => {
    for (const kind of due(asked))
      writeRules(root, revision, where, {
        ...mine,
        check: { ...running("Being checked now."), id: kind },
      });
  });
  // Save the rules as soon as they finish, even if the tests later stop without an answer.
  // Both writers hold the results lock and leave a newer run for this revision alone.
  const finishRules = ({ read, found, why }: Ran) => {
    if (!asked.rules) return;
    const current = readRules(root, revision, where);
    if (current?.run !== id || current.ended) return;
    // A run that ended without telling anything is inconclusive, never "not run".
    const none = { state: "inconclusive" as const, says: why ?? "The check could not be run." };
    const check: Check = {
      id: "kept",
      kind: "unit",
      at: new Date().toISOString(),
      ...(read
        ? keptCheck(read.rules.map((rule) => keptResult(rule, read, found, none)))
        : { ...none, reason: "a kept rule cannot be told" }),
    };
    writeRules(root, revision, where, { ...mine, ended: true, check });
  };
  const result = await run(root, revision, asked, async (rules) => {
    await withProjectMutation(folder, async () => {
      finishRules(rules);
      const current = readRules(root, revision, where, "tests");
      if (current?.run === id)
        writeRules(root, revision, where, { ...current, started: Date.now() });
    });
  });
  await withProjectMutation(folder, async () => {
    // When no test started (including a failed copy), this is the rules' only answer.
    finishRules(result);
    if (!asked.own) return;
    const current = readRules(root, revision, where, "tests");
    if (current?.run !== id) return;
    writeRules(root, revision, where, {
      ...current,
      ended: true,
      check: result.tests ?? noTests("The app's tests could not run."),
    });
  });
}

export interface Ran {
  tests?: Check;
  read: Rules | undefined;
  found?: KeptFound[];
  why?: string;
}

/** An installed package, at any depth, that is a link out of the app's folder: not the revision's code. */
function linkedOut(dir: string, modules: string): string | undefined {
  const root = realpathSync(modules);
  const outside = (path: string, of: string) => {
    const to = relative(of, path);
    return to.startsWith("..") || isAbsolute(to);
  };
  if (outside(root, realpathSync(dir))) return "folder node_modules";
  const link = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((one) => one.isSymbolicLink())
    .map((one) => join(one.parentPath, one.name))
    // A link to nothing is no package.
    .find((path) => existsSync(path) && outside(realpathSync(path), root));
  return (
    link &&
    relative(root, link)
      .split(/node_modules[\\/]/)
      .at(-1)
  );
}

/** Run only the committed files in a disposable copy. Kept rules can decline the package
 * copy when there is nothing to try. Neither check gets the project's data or settings. */
async function withTestCopy<T>(
  dir: string,
  revision: string,
  run: (copy: string, prepare: () => string | undefined) => Promise<T>,
): Promise<T> {
  let parent: string | undefined;
  try {
    parent = scratchDir(scratchPrefix("smithable-kept-"), true);
    const copy = join(parent, "app");
    const clone = git(dir, ["clone", "-q", "--no-hardlinks", "--no-checkout", "--", dir, copy]);
    sealScratch(parent);
    if (!clone.ok) throw new Error(clone.out);
    const checkout = git(copy, ["checkout", "-q", "--detach", revision]);
    if (!checkout.ok) throw new Error(checkout.out);
    return await run(copy, () => {
      const packages = join(dir, "node_modules");
      if (!existsSync(packages))
        return "The app's packages are not installed, so the rule could not be tried.";
      const linked = linkedOut(dir, packages);
      if (linked)
        return `The package ${linked} is linked from another folder, so what was committed could not be tried by itself.`;
      // None of the app's settings and data, should files of them be committed.
      removeTree(join(copy, "data"));
      const files = git(copy, ["ls-files", "-z"]);
      if (!files.ok) throw new Error(files.out);
      for (const path of files.out.split("\0"))
        if (basename(path).startsWith(".env")) removeTree(join(copy, path));
      copyCoderPackages(packages, join(copy, "node_modules"));
      return undefined;
    });
  } finally {
    // What cannot be removed stays in the temporary folder; the result is told all the same.
    try {
      if (parent) {
        reopenScratchForCleanup(parent);
        removeTree(join(parent, "app"));
        rmdirSync(parent);
      }
    } catch {}
  }
}

const noTests = (says: string): Check => ({
  id: "tests",
  kind: "unit",
  state: "inconclusive",
  says,
  at: new Date().toISOString(),
  reason: "Run smithable verify --depth tests.",
});

/** One checkout and package copy for both checks. Read the rules' answer before the app's
 * own tests can write anything. Their results and timeouts are independent. */
export async function runCopy(
  dir: string,
  revision: string,
  { rules, own }: Pick<Asked, "rules" | "own"> = { rules: true, own: false },
  startTests?: (rules: Ran) => Promise<void>,
): Promise<Ran> {
  const since = Date.now();
  let read: Rules | undefined;
  try {
    return await withTestCopy<Ran>(dir, revision, async (copy, prepare) => {
      if (rules) read = rulesIn(copy);
      const files = own ? ownTests(copy) : [];
      if (read && !read.rules.length && !files.length) return { read };
      if (!read && !files.length) return { read, why: "The app's files could not be read." };
      const why = prepare();
      if (why) return { read, why, tests: noTests("The app's test packages are unavailable.") };
      if (own) removeTree(join(copy, ".git"));
      const helpers = read?.rules.length ? keptRunFiles(read.ir, read.auth, read.rules) : [];
      const result: Ran =
        read && helpers.length ? await tryRules(copy, read, since, helpers) : { read };
      if (files.length) {
        await startTests?.(result);
        if (helpers.length) {
          removeTree(join(copy, "data"));
          changeTree(helpers.map(({ path }) => ({ path: join(copy, path), data: null })));
        }
        result.tests = await tryTests(copy, files);
      }
      return result;
    });
  } catch (error) {
    return { read, why: `The check could not be run: ${(error as Error).message}` };
  }
}

async function tryTests(copy: string, files: string[]): Promise<Check> {
  if (!existsSync(join(copy, "node_modules/vitest/vitest.mjs")))
    return noTests("The app's test packages are unavailable.");
  try {
    const report = "own-tests.json";
    removeTree(join(copy, report));
    const code = await runVitest(
      copy,
      ["--reporter", "json", "--outputFile.json", report, "--passWithNoTests=false", ...files],
      RULES_MOST,
    );
    if (code === undefined) return noTests("The app's tests took too long and were stopped.");
    const text = readTreeText(join(copy, report), 8 * 1024 * 1024);
    return testResult(files.length, files.length, text ? testReport(copy, files, text, code) : {});
  } catch {
    return noTests("The app's tests could not run.");
  }
}

async function tryRules(
  copy: string,
  read: Rules,
  since: number,
  helpers: ReturnType<typeof keptRunFiles>,
): Promise<Ran> {
  try {
    const report = join(copy, "data/kept-report.json");
    changeTree([
      ...helpers.map(({ path, content }) => ({
        path: join(copy, path),
        data: content,
      })),
      { path: report, data: "" },
    ]);
    const left = RULES_MOST - (Date.now() - since);
    const code =
      left > 0
        ? await runVitest(copy, ["--config", KEPT_CONFIG], left, { [KEPT_REPORT]: report })
        : undefined;
    if (code !== 0)
      return {
        read,
        why:
          code === undefined
            ? "The check took too long and was stopped."
            : "The check could not be run on the app's code: see smithable verify --depth tests.",
      };
    const text = readFileSync(report, "utf8");
    if (text === KEPT_REACHED)
      return {
        read,
        why: "The app's own code tried to reach something outside the app, which this check stops.",
      };
    const found = foundIn(text);
    return found ? { read, found } : { read, why: "The check's report could not be read." };
  } catch {
    return { read, why: "The check could not be run." };
  }
}

/** The report, or undefined when any of it cannot be read. */
export function foundIn(text: string): KeptFound[] | undefined {
  try {
    const all = JSON.parse(text) as KeptFound[];
    const good = (one: KeptFound) =>
      typeof one?.rule === "string" &&
      Number.isInteger(one.index) &&
      (one.says === undefined || typeof one.says === "string") &&
      ["allowed", "refused", "nothing", "unclear"].includes(one.found);
    return Array.isArray(all) && all.every(good) ? all : undefined;
  } catch {
    return undefined;
  }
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
function runVitest(
  copy: string,
  options: string[],
  most: number,
  env: Record<string, string> = {},
): Promise<number | undefined> {
  // Project paths are arguments, never shell input, including on Windows.
  const [command, args] =
    process.platform === "win32" || existsSync(join(copy, "node_modules/vitest/vitest.mjs"))
      ? ([
          process.execPath,
          [join(copy, "node_modules/vitest/vitest.mjs"), "run", ...options],
        ] as const)
      : tool(copy, "vitest", ["run", ...options]);
  const base = Object.fromEntries(
    PASSED.flatMap((name) => (process.env[name] ? [[name, process.env[name]]] : [])),
  );
  return new Promise((done) => {
    const child = spawn(command, args, {
      ...childOptions(base, { ...env, NODE_ENV: "test", CI: "1" }),
      cwd: copy,
      stdio: "ignore",
      // A group of its own, so stopping it stops the test's process too.
      detached: process.platform !== "win32",
    });
    let late = false;
    const timer = setTimeout(() => {
      late = true;
      try {
        if (process.platform === "win32")
          spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { ...childOptions(base) });
        else process.kill(-(child.pid as number), "SIGKILL");
      } catch {}
    }, most);
    const end = (code: number | null) => {
      clearTimeout(timer);
      done(late ? undefined : (code ?? 1));
    };
    child.on("error", () => end(1));
    child.on("exit", end);
  });
}

/**
 * Check kept rules and the owner's tests after a change, in the background, by a
 * process of its own: the change is answered at once, and the check goes on when this one ends.
 * After changes in quick succession only the first and the newest run (`checkKept`).
 */
export function checkKeptAfterChanges(where?: Where): void {
  afterProjectChange((root, revision) => {
    const place = environment(where).where;
    if (place === "hosted") return;
    if (
      !pendingPlace(root, revision, place) &&
      !git(root, ["cat-file", "-e", `${revision}:${KEPT_PATH}`]).ok
    )
      return;
    spawn(
      process.execPath,
      [
        ...[BIN, "verify", "--kept", "--revision", revision, "--dir", root],
        ...(where ? ["--where", where] : []),
      ],
      { ...childOptions(), stdio: "ignore", detached: true },
    )
      .on("error", () => {})
      .unref();
  });
}
