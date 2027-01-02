import { spawnSync } from "node:child_process";
import {
  existsSync,
  globSync,
  mkdirSync,
  readFileSync,
  readlinkSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { hostname } from "node:os";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { columnOf, plural } from "@smithable/adapter-tanstack";
import {
  type Check,
  type CheckId,
  type Consequence,
  checkOf,
  DEPTH_CHECKS,
  DEPTHS,
  type Depth,
  deepen,
  type Effect,
  KEPT_PATH,
  noKeptRule,
  type SpecIR,
  setCheck,
  storageOf,
  testsCheck,
  unverified,
  type Verification,
} from "@smithable/core";
import { findTests } from "@smithable/index";
import { outsideBefore, outsideLines, ownFiles, ownText } from "./custom-code.js";
import { countValues, databasePath } from "./database.js";
import { git, gitUnusable, historyReady, ownRepository, uncommittedRefusal } from "./git.js";
import { exec, execQuiet, execQuietWith, type Io, tool } from "./io.js";
import { projectRevision } from "./project-revision.js";
import { projectIndex } from "./rules.js";
import { childOptions, treeText } from "./secrets.js";
import { writeTreeFile } from "./tree-files.js";
import { refusedCode } from "./unlisted.js";
import { loadSpec } from "./validate.js";
import { VERSION } from "./version.js";
import { installing } from "./vite-cache.js";

/** Where results are kept: one file per revision and place (change-verified.md §3.2). */
const KEPT = "data/.smithable/verified";
const quiet: Io = { out: () => {}, err: () => {} };

export type Where = Verification["environment"]["where"];

export function environment(where?: Where): Verification["environment"] {
  return {
    // A hosted workspace is told its level; there every change is a hosted one.
    where: process.env.SMITHABLE_HOSTED_LEVEL ? "hosted" : (where ?? "local"),
    engine: VERSION,
  };
}

export function keptPath(dir: string, revision: string, where: Where): string {
  return join(dir, KEPT, `${revision}-${where}.json`);
}

/**
 * Keeps a result for its revision; one without a revision (a failure before the commit) is not
 * kept. `out`: another folder to write it to (a project mounted read-only, the hosted runner).
 */
export function keep(dir: string, v: Verification, out?: string): void {
  if (!v.revision) return;
  const file = out
    ? join(out, `${v.revision}-${v.environment.where}.json`)
    : keptPath(dir, v.revision, v.environment.where);
  const text = `${JSON.stringify(v, null, 2)}\n`;
  if (out) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
  } else writeTreeFile(file, text);
}

export function readKept(dir: string, revision: string, where: Where): Verification | undefined {
  try {
    const v = JSON.parse(treeText(keptPath(dir, revision, where))) as Verification;
    if (v.revision !== revision || v.environment?.where !== where) return undefined;
    // A result kept from before one of these checks was there has it as not run.
    for (const [id, next] of [
      ["dependencies", "typecheck"],
      ["surface", "dependencies"],
    ] as const) {
      if (checkOf(v, id)) continue;
      const position = v.checks.findIndex((check) => check.id === next);
      v.checks.splice(position, 0, checkOf(unverified(v.base, v.environment, v.depth), id));
    }
    const at = v.checks.findIndex((check) => check.id === "kept");
    v.checks.splice(
      at < 0 ? v.checks.findIndex((check) => check.id === "browser") : at,
      at < 0 ? 0 : 1,
      rulesCheck(dir, revision, where, v.checks[at]),
    );
    const waiting = checkOf(v, "tests")?.evidence?.pendingSince;
    if (waiting !== undefined) {
      const file = readRules(dir, revision, where, "tests");
      const current = where !== "hosted" && v.environment.engine === VERSION;
      const result =
        current && file?.engine === VERSION && file.started >= waiting ? file : undefined;
      // A later explicit verification replaces the pending marker and always wins.
      if (result?.ended)
        v.checks[v.checks.findIndex((c) => c.id === "tests")] = {
          ...result.check,
          evidence: { ...result.check.evidence, ownOnly: true },
        };
      else if (!current || (result ? !holds(result) : Date.now() - waiting >= RULES_MOST))
        setCheck(v, "tests", "not-run", "The app's own tests have not run for this change.", {
          evidence: { ownOnly: true },
          reason: "Run smithable verify --depth tests.",
        });
    }
    return v;
  } catch {
    return undefined;
  }
}

/**
 * A background check on a revision, in a separate file for each check (kept-run.ts):
 * whatever else is verified meanwhile neither waits for it nor puts an older answer back.
 */
export interface RulesFile {
  /** The run that started last has the word. */
  run: string;
  /** When it started; a run that never ended is told from one that is going on. */
  started: number;
  ended?: boolean;
  /** The process that runs it, or that it waits for: with that one gone, nobody goes on with it. */
  by?: number;
  /** Where `by` is a process (processPlace): its number says nothing in another place. */
  on?: string;
  engine: string;
  check: Check;
}
const CUT_OFF = "The check was cut off before it ended.";
const NO_RULE = "The app has no rule you asked to keep checked.";
const rulesPath = (dir: string, revision: string, where: Where, id: Check["id"]) =>
  join(dir, KEPT, `${revision}-${where}.${id === "tests" ? "tests" : "rules"}.json`);
export function readRules(
  dir: string,
  revision: string,
  where: Where,
  id: "kept" | "tests" = "kept",
): RulesFile | undefined {
  try {
    const file = JSON.parse(treeText(rulesPath(dir, revision, where, id))) as RulesFile;
    return file.check?.id === id ? file : undefined;
  } catch {
    return undefined;
  }
}
export function writeRules(dir: string, revision: string, where: Where, file: RulesFile): void {
  writeTreeFile(
    rulesPath(dir, revision, where, file.check.id),
    `${JSON.stringify(file, null, 2)}\n`,
  );
}
/** The longest a run may take; one that has not ended well after it was cut off. */
export const RULES_MOST = 3 * 60_000;

/** Whether a process is there, another user's too. */
export function alive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Where this process's number means something: the machine, and in Linux the container's own numbers. */
export function processPlace(): string {
  try {
    return `${hostname()} ${readlinkSync("/proc/self/ns/pid")}`;
  } catch {
    return hostname();
  }
}

/** Whether a run has ended or still may: within its time, its process not known to be gone. */
const holds = (file: RulesFile): boolean =>
  file.ended === true ||
  (Date.now() - file.started < 2 * RULES_MOST &&
    (file.by === undefined || file.on !== processPlace() || alive(file.by)));

/**
 * The `kept` check of a revision: its own run's answer, or why there is none. `noted` is the check
 * as the revision's other result has it: whether there was a rule then.
 */
function rulesCheck(dir: string, revision: string, where: Where, noted?: Check): Check {
  const check = (state: Check["state"], says: string, reason?: string): Check => ({
    id: "kept",
    kind: "unit",
    state,
    says,
    ...(reason ? { reason } : {}),
  });
  const again = "Run smithable verify --kept.";
  let file = readRules(dir, revision, where);
  let good = file !== undefined && holds(file);
  // Its process may have ended the run, and itself, since the file was read.
  if (file && !good) {
    file = readRules(dir, revision, where);
    good = file !== undefined && holds(file);
  }
  // A rule holds for the engine it ran on.
  if (file?.engine === VERSION) return good ? file.check : check("inconclusive", CUT_OFF, again);
  const had = noted
    ? noted.state !== "not-configured"
    : git(dir, ["cat-file", "-e", `${revision}:${KEPT_PATH}`]).ok;
  if (!had) return check("not-configured", NO_RULE);
  return where === "hosted"
    ? check("not-run", "Rules are not checked on the hosted service yet.")
    : check("not-run", "Not checked since your last change.", again);
}

/**
 * What the kept rules say of the app as it is now, for the release review (keep-checking.md §5):
 * nothing of edits not committed, and no answer of this computer's for the hosted service.
 */
export function keptNow(dir: string, hosted = false): Check {
  const where = hosted ? "hosted" : environment("studio").where;
  // Without its own history Git may answer for one above: no result of its revision is the app's.
  if (!ownRepository(dir)) {
    const why = gitUnusable(dir) ? "Git cannot be used here" : "this project has no history yet";
    return existsSync(join(dir, KEPT_PATH))
      ? { id: "kept", kind: "unit", state: "not-run", says: `Not checked: ${why}.` }
      : { id: "kept", kind: "unit", state: "not-configured", says: NO_RULE };
  }
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const now = rulesCheck(dir, revision, where);
  if (where === "hosted" || now.state === "not-configured") return now;
  if (uncommittedRefusal(dir, "since a rule is checked on a committed revision"))
    return {
      id: "kept",
      kind: "unit",
      state: "not-run",
      says: "Not checked: the app has edits that are not committed.",
    };
  // The command that a cut-off check names writes its answer as this computer's own.
  return now.state === "not-run" || now.says === CUT_OFF ? rulesCheck(dir, revision, "local") : now;
}

/** The kept result of a revision, as this engine may go on from it, or the one it starts with. */
export function resultFor(
  dir: string,
  revision: string,
  env: Verification["environment"],
  depth: Depth,
  kept = readKept(dir, revision, env.where),
): Verification {
  if (kept) return ofThisEngine(kept, env, depth);
  const v = { ...unverified(projectRevision(dir), env, depth), revision };
  const rules = rulesCheck(dir, revision, env.where);
  v.checks = v.checks.map((c) => (c.id === "kept" ? rules : c));
  return v;
}

/**
 * A kept result as this engine may go on from (change-verified.md §3.2). What the change did
 * happened once and stands: generated, migrated, its data kept. What can be run again counts only
 * for the engine that ran it, so of another's it is not run, and neither is what such a check
 * blocked there.
 */
function ofThisEngine(
  v: Verification,
  env: Verification["environment"],
  depth: Depth,
): Verification {
  if (v.environment.engine === env.engine) return v;
  const once: CheckId[] = ["generate", "migrate", "data", "outside", "kept"];
  const tests = checkOf(v, "tests");
  if (tests.state === "not-run" && tests.evidence?.ownOnly) once.push("tests");
  const checks = unverified(v.base, env, depth).checks.map((c) =>
    once.includes(c.id) && !checkOf(v, c.id).reason?.startsWith("blocked by")
      ? checkOf(v, c.id)
      : c,
  );
  return { ...v, environment: env, depth, checks };
}

/** The custom files that use a concept ("field:Customer.phone"), from the project's index. */
export function customUsers(dir: string): ((concept: string) => string[]) | undefined {
  if (!existsSync(join(dir, "src", "custom"))) return undefined;
  const { ir, auth } = loadSpec(dir, quiet);
  if (!ir || !auth) return undefined;
  const index = projectIndex(dir, ir, auth);
  return (concept) =>
    (index.concepts.find((c) => c.concept === concept)?.files ?? [])
      .filter((f) => f.role === "uses" || f.role === "implements")
      .map((f) => f.path);
}

/** Row and value counts: "Model" is its records, "Model.field" those with a value. */
export type Counts = Record<string, number | null>;

/** The counts of the given models' stored columns; undefined when there is no database. */
export function countModels(dir: string, ir: SpecIR, models: string[]): Counts | undefined {
  if (!existsSync(databasePath(dir))) return undefined;
  const counts: Counts = {};
  for (const model of ir.models.filter((m) => models.includes(m.name))) {
    const { table } = columnOf(model.name, "id");
    counts[model.name] = countValues(dir, table, "id")?.total ?? null;
    for (const field of model.fields) {
      const storage = storageOf(field);
      if (storage === "none") continue;
      const { column } = columnOf(model.name, field.name, storage === "reference");
      counts[`${model.name}.${field.name}`] = countValues(dir, table, column)?.filled ?? null;
    }
  }
  return counts;
}

/**
 * A record consequence's count (§4), from the database before the change: how many records hold
 * the values of a field it is about, else how many records its model has.
 */
export function countConsequences(
  dir: string,
  ir: SpecIR,
  effects: Effect[],
  consequences: Consequence[],
): void {
  for (const c of consequences) {
    if (c.about !== "records" || !c.model) continue;
    // A consequence names the model and field as they are after the change.
    const name =
      effects.flatMap((e) => (e.kind === "rename-model" && e.to === c.model ? [e.from] : []))[0] ??
      c.model;
    const model = ir.models.find((m) => m.name === name);
    if (!model) continue;
    const fieldName =
      effects.flatMap((e) =>
        e.kind === "rename-field" && e.model === c.model && e.to === c.field ? [e.from] : [],
      )[0] ?? c.field;
    const field = model.fields.find((f) => f.name === fieldName);
    const stored = field && storageOf(field) !== "none" ? field : undefined;
    const { table, column } = columnOf(
      model.name,
      stored?.name ?? "id",
      stored ? storageOf(stored) === "reference" : false,
    );
    const n = countValues(dir, table, column);
    if (!n) continue;
    const noun = plural(c.model).toLowerCase();
    c.says = stored
      ? `${c.says} ${n.filled} of ${n.total} ${noun} have a value.`
      : `${c.says} ${n.total} ${n.total === 1 ? c.model.toLowerCase() : noun} so far.`;
  }
}

/**
 * The counts said of a change that is made: it may have emptied some of those counted (T5800). Only
 * then: a question or a refusal hands the same consequences on with nothing changed.
 */
export function countsSaidAfter(consequences: Consequence[]): void {
  for (const c of consequences)
    if (c.about === "records") c.says = c.says.replace(/ have a value\.$/, " had a value before.");
}

/**
 * The data check (§3.1): the values per touched column, counted before and after, equal apart
 * from what the change set out to remove: a column the spec no longer has is not compared, and
 * `mayLose` are those a confirmed change may empty (a type conversion, a choice value emptied,
 * the trash).
 */
export function dataCheck(
  counted: Counts | undefined,
  after: Counts | undefined,
  effects: Effect[],
  mayLose: Set<string>,
): Pick<Check, "state" | "says" | "reason"> {
  if (!counted)
    return { state: "passed", says: "There was no development database: no records to keep." };
  // A renamed field that leaves its column behind (the app's own, core's names.ts) moved no values.
  const left = effects.flatMap((e) =>
    e.kind === "rename-field" && e.storage === "none" ? [`${e.model}.${e.from}`] : [],
  );
  const before = Object.fromEntries(Object.entries(counted).filter(([key]) => !left.includes(key)));
  if (Object.keys(before).length === 0)
    return { state: "passed", says: "No stored values were touched." };
  if (!after)
    return { state: "inconclusive", says: "The database could not be read after the change." };
  // A key before the change as it is named after it: a renamed model, a renamed field.
  const now = (key: string) => {
    const [model, field] = key.split(".") as [string, string | undefined];
    let to = model;
    let name = field;
    for (const e of effects) {
      if (e.kind === "rename-model" && e.from === model) to = e.to;
      if (e.kind === "rename-field" && e.from === field && (e.model === model || e.model === to))
        name = e.to;
    }
    return name === undefined ? to : `${to}.${name}`;
  };
  // A key the spec no longer has after the change went with it: said, not compared.
  const keys = Object.keys(before).filter((key) => now(key) in after);
  const modelOf = (key: string) => key.split(".")[0] as string;
  // A removed model is named once, not with each of its fields.
  const removed = Object.keys(before)
    .filter((key) => !(now(key) in after) && (!key.includes(".") || now(modelOf(key)) in after))
    .map((key) => `${key} (${before[key] ?? "?"})`);
  const may = (key: string) =>
    [key, now(key), modelOf(key), modelOf(now(key))].some((k) => mayLose.has(k));
  const lost: string[] = [];
  const confirmed: string[] = [];
  let uncounted: string | undefined;
  for (const key of keys) {
    const was = before[key];
    const is = after[now(key)];
    // There before and not to be found after: never a success.
    if (was !== null && was !== undefined && (is === null || is === undefined)) {
      lost.push(`${key} ${was} → not found`);
      continue;
    }
    if (was === null || was === undefined || is === null || is === undefined) {
      uncounted ??= key;
      continue;
    }
    if (is >= was) continue;
    (may(key) ? confirmed : lost).push(`${key} ${was} → ${is}`);
  }
  const models = keys.filter((k) => !k.includes("."));
  const records = models.reduce((n, k) => n + (before[k] ?? 0), 0);
  if (lost.length)
    return {
      state: "failed",
      says: `Values were lost: ${lost.join(", ")}.`,
      reason: "counts dropped",
    };
  if (uncounted)
    return {
      state: "inconclusive",
      says: `${uncounted} could not be counted before and after the change.`,
      reason: "not counted",
    };
  const gone = removed.length ? ` Removed with the spec's change: ${removed.join(", ")}.` : "";
  if (records === 0) return { state: "passed", says: gone ? gone.trim() : "No records to keep." };
  const noun = models.length === 1 ? plural(models[0] as string).toLowerCase() : "records";
  return {
    state: "passed",
    says: `${records} ${noun} kept their values${confirmed.length ? `, apart from what the change was confirmed to remove (${confirmed.join(", ")})` : ""}.${gone}`,
  };
}

/** The app's test files (the generated vitest config's include: src/**\/*.test.ts). */
function testFiles(dir: string): string[] {
  return globSync("src/**/*.test.ts", { cwd: dir })
    .map((file) => file.split(sep).join("/"))
    .sort();
}

/** Match the generated build: tests added by the owner and examples of custom actions. */
export function ownTests(dir: string, files = testFiles(dir)): string[] {
  return files.filter(
    (file) =>
      !file.startsWith("src/kit/") &&
      (!file.startsWith("src/generated/") || file.startsWith("src/generated/actions/")),
  );
}

interface TestRun {
  ran?: number;
  failed?: number;
  broken?: number;
  log?: string;
  failures?: string[];
}

/** Keep only the test title and a known path in the project. Messages, stacks and console
 * output can contain records or settings. Never present those as part of a change. */
export function testReport(
  dir: string,
  files: string[],
  text: string,
  status: number | null,
): TestRun {
  const json = JSON.parse(text) as {
    numPassedTests: number;
    numFailedTests: number;
    numFailedTestSuites?: number;
    testResults?: {
      name: string;
      status: string;
      assertionResults?: { status: string; fullName?: string; title?: string }[];
    }[];
  };
  const failed = json.numFailedTests;
  let broken = 0;
  const failures: string[] = [];
  const clean = (s: string) =>
    s
      .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, " ")
      .trim()
      .slice(0, 256);
  for (const suite of json.testResults ?? []) {
    const file = relative(dir, resolve(dir, suite.name)).split(sep).join("/");
    if (!files.includes(file)) continue;
    const before = failures.length;
    for (const a of suite.assertionResults ?? []) {
      if (a.status !== "failed") continue;
      failures.push(`${clean(a.fullName || a.title || "Test")} (${clean(file)})`);
    }
    if (suite.status === "failed" && before === failures.length) {
      broken++;
      failures.push(clean(file));
    }
  }
  if (!failed && !broken) broken = json.numFailedTestSuites ?? 0;
  if (status !== 0 && !failed && !broken) return {};
  return { ran: json.numPassedTests + failed, failed, broken, failures };
}

export function testResult(available: number, named: number, run: TestRun, all = false): Check {
  const result = testsCheck({ available, named, ...run });
  if (result.state === "passed" && all)
    result.says += " Nothing the change touched is named by a test, so all of them ran.";
  if (result.state === "failed" && run.failed && run.broken)
    result.says += ` ${run.failed} of ${run.ran} tests failed.`;
  if (result.state === "failed" && run.failures?.length) {
    const more = run.failures.length - 3;
    result.says += ` ${run.failures.slice(0, 3).join(", ")}${more > 0 ? ` and ${more} more` : ""}.`;
    result.evidence = { ...result.evidence, failures: run.failures };
  }
  return { id: "tests", kind: "unit", at: new Date().toISOString(), ...result };
}

/**
 * The tests depth on the committed revision (§3.3): the app's type check, then the tests that
 * name what changed (all of them when nothing names a change, as `smithable verify` on edits).
 */
export function runDeeper(dir: string, v: Verification, typecheck = true, out?: string): void {
  const all = testFiles(dir);
  surfaceCheck(dir, v);
  if (typecheck && !typecheckCheck(dir, v, all.length > 0)) return;
  if (checkOf(v, "typecheck").state === "failed") return;
  const concepts = [
    ...v.changed.models.map((m) => `model:${m}`),
    ...v.changed.fields.map((f) => `field:${f}`),
    ...v.changed.pages.map((p) => `page:${p}`),
    ...v.changed.actions.map((a) => `action:${a}`),
  ];
  let named = all;
  if (concepts.length && all.length) {
    const { ir, auth } = loadSpec(dir, quiet);
    const index = ir && auth ? projectIndex(dir, ir, auth) : undefined;
    // Without an index we cannot rule out any test file.
    if (index) {
      const own = ownTests(dir, all);
      const related = concepts.flatMap((c) => findTests(index, c).map((t) => t.file));
      named = [...new Set([...related, ...own])].sort();
    }
  }
  let run: TestRun = {};
  if (all.length && named.length) {
    // Beside the kept results, not among them: one file per revision and place there.
    const folder = out ?? join(dir, "data/.smithable/test-runs");
    const file = join(folder, `${v.revision || "working"}-${v.environment.where}.json`);
    const log = out ? file : relative(dir, file);
    mkdirSync(folder, { recursive: true });
    // A report left by an earlier run is never read as this one's.
    rmSync(file, { force: true });
    const options = [
      "run",
      "--reporter",
      "json",
      "--outputFile.json",
      file,
      ...(named === all ? [] : named),
    ];
    // Keep file names out of cmd.exe on Windows.
    const [command, args]: [string, string[]] =
      process.platform === "win32"
        ? [process.execPath, [join(dir, "node_modules/vitest/vitest.mjs"), ...options]]
        : tool(dir, "vitest", options);
    const spawned = spawnSync(command, command === "pnpm" ? verifyPnpmArgs(dir, args) : args, {
      ...childOptions(),
      cwd: dir,
      stdio: "ignore",
      timeout: 15 * 60_000,
    });
    try {
      if (spawned.error) throw spawned.error;
      run = { ...testReport(dir, all, readFileSync(file, "utf8"), spawned.status), log };
    } catch {}
  }
  const result = testResult(all.length, named.length, run, !concepts.length);
  setCheck(v, "tests", result.state, result.says, result);
}

// Preparation has its own result, and verification of a committed tree must not create a lockfile.
function verifyPnpmArgs(dir: string, args: string[]): string[] {
  const config = ["--config.verify-deps-before-run=false"];
  if (!existsSync(join(dir, "pnpm-lock.yaml"))) config.push("--config.lockfile=false");
  return [...config, ...args];
}

function hasTool(dir: string, name: string): boolean {
  const bin = process.platform === "win32" ? `${name}.cmd` : name;
  return existsSync(join(dir, "node_modules", ".bin", bin));
}

/** The app's own code against the approved surface: what is new and not on it fails, and blocks nothing. */
export function surfaceCheck(dir: string, v: Verification): void {
  const loaded = loadSpec(dir, quiet);
  const { ir, auth } = loaded;
  if (!ir || !auth) return;
  const found = refusedCode(dir, { ...loaded, ir, auth }, { whole: true });
  if (!found) {
    setCheck(
      v,
      "surface",
      "not-configured",
      "What the app's own code already uses is written down with its next change; from then on it is checked.",
      { reason: "nothing written down yet" },
    );
    return;
  }
  const own = ownFiles(dir);
  const before = Object.keys(outsideBefore(dir) ?? {}).filter((f) => !own.includes(f)).length;
  const chosen = ownText(own);
  setCheck(
    v,
    "surface",
    found.length ? "failed" : "passed",
    found.length
      ? [...outsideLines(found), ...(chosen ? [chosen] : [])].join("\n")
      : `The app's own code uses what it may${before ? `, apart from what ${before === 1 ? "1 file" : `${before} files`} used before there was a check` : ""}.${chosen && ` ${chosen}`}`,
    found.length ? { reason: "outside the approved surface" } : {},
  );
}

/** Prepares dependencies and runs the app's own type check, if configured. */
export function typecheckCheck(
  dir: string,
  v: Verification,
  hasTests = testFiles(dir).length > 0,
): boolean {
  let pkg: {
    scripts?: Record<string, string>;
    dependencies?: Record<string, string>;
    devDependencies?: Record<string, string>;
  } = {};
  try {
    pkg = JSON.parse(treeText(join(dir, "package.json"))) ?? {};
  } catch {}
  const script = pkg.scripts?.typecheck;
  const needsTsc = Boolean(script && /^tsc(?:\s|$)/.test(script));
  const declaresDependencies =
    Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length > 0;
  if (needsTsc || hasTests || (script && declaresDependencies)) {
    const requiredTools = [...(needsTsc ? ["tsc"] : []), ...(hasTests ? ["vitest"] : [])];
    const needsInstall =
      requiredTools.some((name) => !hasTool(dir, name)) || !existsSync(join(dir, "node_modules"));
    if (needsInstall) {
      const lockMode = existsSync(join(dir, "pnpm-lock.yaml"))
        ? "--frozen-lockfile"
        : "--no-lockfile";
      // A frozen install chooses no version: no publication time is asked for (T4151).
      const code = installing(dir, () =>
        lockMode === "--frozen-lockfile"
          ? execQuietWith("pnpm", ["install", lockMode], dir, {
              pnpm_config_minimum_release_age_ignore_missing_time: "true",
            })
          : execQuiet("pnpm", ["install", lockMode], dir),
      );
      if (code !== 0) {
        setCheck(v, "dependencies", "failed", `The app's dependency setup failed (exit ${code}).`, {
          reason: "dependency setup failed",
        });
        return false;
      }
      const missing = requiredTools.filter((name) => !hasTool(dir, name));
      if (missing.length) {
        setCheck(
          v,
          "dependencies",
          "failed",
          `Dependency setup did not provide ${missing.join(", ")}.`,
          {
            reason: "missing tools after dependency setup",
          },
        );
        return false;
      }
    }
    setCheck(
      v,
      "dependencies",
      "passed",
      needsInstall
        ? "The app's dependencies were prepared."
        : "The app's dependencies were already available.",
    );
  } else {
    setCheck(v, "dependencies", "not-configured", "No dependencies are needed for verification.");
  }
  for (const check of v.checks) {
    if (check.reason === "blocked by dependencies") delete check.reason;
  }
  if (!script) {
    setCheck(v, "typecheck", "not-configured", "The app has no typecheck script.", {
      reason: "no typecheck script",
    });
    return true;
  }
  const code = exec("pnpm", verifyPnpmArgs(dir, ["run", "typecheck"]), dir);
  setCheck(
    v,
    "typecheck",
    code === 0 ? "passed" : "failed",
    code === 0 ? "The app's type check passed." : `The app's type check failed (exit ${code}).`,
    code === 0 ? {} : { reason: "type errors" },
  );
  return code === 0;
}

/** The browser check is sampleusers' (§5.4): until its report is handed over, not run. */
export function browserNotRun(v: Verification): void {
  const browser = checkOf(v, "browser");
  if (browser.state !== "not-run" || browser.reason?.startsWith("blocked by")) return;
  setCheck(v, "browser", "not-run", "Not run.", {
    reason:
      "Browser checks come with sampleusers (change-verified.md §7, step 4): hand its report over with smithable verify --record <report>.",
  });
}

const LABEL: Record<CheckId, string> = {
  spec: "Spec",
  generate: "Generate",
  migrate: "Migration",
  data: "Data",
  surface: "Your own code",
  dependencies: "Dependency setup",
  typecheck: "Type check",
  tests: "Tests",
  kept: "Rules you keep",
  browser: "Browser flow",
  outside: "Outside the app",
};

/** An app without a kept rule: nothing is said of the check. */
const nothingKept = (c: Check) => c.id === "kept" && c.state === "not-configured";

const partialTests = (c: Check) =>
  c.state === "passed" && c.evidence?.ownOnly
    ? "The app's own tests passed. Other tests have not run."
    : undefined;

/** After a change: a line per check that did not pass, the ones beyond its depth in one. */
export function notPassedLines(v: Verification): string {
  const lines: string[] = [];
  const beyond: string[] = [];
  for (const c of v.checks) {
    const partial = partialTests(c);
    if (partial) lines.push(`${partial}\n`);
    if (c.state === "passed" || (c.state === "not-configured" && c.id === "outside")) continue;
    if (nothingKept(c)) continue;
    if (c.evidence?.pendingSince) {
      lines.push(`${c.says} See smithable verify.\n`);
      continue;
    }
    if (c.evidence?.ownOnly && c.state === "not-run") {
      lines.push(`${c.says}\n`);
      continue;
    }
    if (c.state === "not-run" && !DEPTH_CHECKS[v.depth].includes(c.id)) {
      beyond.push(LABEL[c.id].toLowerCase());
      continue;
    }
    lines.push(
      `${LABEL[c.id]} ${c.state.replace("-", " ")}: ${c.says}${c.reason ? ` (${c.reason})` : ""}\n`,
    );
  }
  // After a failure the deeper depths are not the next step.
  if (beyond.length && !v.checks.some((c) => c.state === "failed")) {
    const next = DEPTHS[DEPTHS.indexOf(v.depth) + 1] ?? "browser";
    lines.push(`Not checked: ${beyond.join(", ")}. Run smithable verify --depth ${next}.\n`);
  }
  return lines.join("");
}

/** Every check, for `smithable verify`. */
/** With more than one kept rule, a line for each. */
const rulesLines = (c: Check) =>
  (c.evidence?.rules?.length ?? 0) > 1
    ? c.evidence?.rules
        ?.map((r) => `    “${r.asked}” ${r.state.replace("-", " ")}: ${r.says}\n`)
        .join("")
    : "";

function allLines(v: Verification): string {
  return `${v.revision.slice(0, 12)} (${v.environment.where}), depth ${v.depth}:\n${v.checks
    .filter((c) => !nothingKept(c))
    .map((c) => {
      const detail =
        c.state !== "not-run" || c.id === "kept" || c.evidence?.ownOnly || c.evidence?.pendingSince;
      const other = partialTests(c) ? " Other tests have not run." : "";
      const reason = c.reason && c.state !== "passed" ? ` (${c.reason})` : "";
      return `  ${LABEL[c.id]}: ${c.state.replace("-", " ")}${detail ? `. ${c.says}` : ""}${other}${reason}\n${rulesLines(c)}`;
    })
    .join("")}${v.consequences.map((c) => `  ${c.says}\n`).join("")}`;
}

/**
 * A sampleusers report as the browser check (§5.4): refused for another revision, place or (when
 * it names one) engine; passed is
 * passed, failed failed, blocked not run with the blocking step as reason, anything else
 * inconclusive.
 */
export function browserFromReport(
  v: Verification,
  report: {
    revision?: string;
    environment?: { where?: string; engine?: string };
    target?: { revision?: string; where?: string };
    status?: string;
    summary?: string;
    steps?: { status?: string; name?: string; reason?: string }[];
  },
  log: string,
): string | undefined {
  const revision = report.revision ?? report.target?.revision;
  if (!revision) return "The report names no revision, so it cannot be tied to this one.";
  if (revision !== v.revision)
    return `The report is for revision ${revision.slice(0, 12)}, not ${v.revision.slice(0, 12)}.`;
  const where = report.environment?.where ?? report.target?.where;
  if (where && where !== v.environment.where)
    return `The report is for the ${where} environment, not ${v.environment.where}.`;
  const engine = report.environment?.engine;
  if (engine && engine !== v.environment.engine)
    return `The report was made with Smithable ${engine}, not ${v.environment.engine}.`;
  const steps = report.steps ?? [];
  const failed = steps.filter((s) => s.status === "failed").length;
  const blocking = steps.find((s) => s.status === "blocked" || s.status === "failed");
  // Passed only with steps that ran and none that failed (§2.1).
  const state =
    report.status === "passed"
      ? steps.length && !failed
        ? "passed"
        : "inconclusive"
      : report.status === "failed"
        ? "failed"
        : report.status === "blocked"
          ? "not-run"
          : "inconclusive";
  setCheck(v, "browser", state, report.summary ?? `The sampleusers run ${report.status}.`, {
    ...(state === "passed"
      ? {}
      : {
          reason:
            state === "not-run"
              ? `blocked${blocking ? ` at ${blocking.name}${blocking.reason ? `: ${blocking.reason}` : ""}` : ""}`
              : String(report.status ?? "no status"),
        }),
    ...(state === "not-run" ? {} : { evidence: { ran: steps.length, failed, log } }),
  });
  return undefined;
}

/**
 * `smithable verify [--depth change|tests|browser] [--json] [--record <report>]`: the current
 * revision's result, deepened to the depth asked (§3.2, §3.3). With uncommitted edits it
 * verifies nothing and says why.
 */
export function verify(
  dir: string,
  io: Io,
  flags: {
    depth?: string;
    json?: boolean;
    record?: string;
    /** The report is a file of the project, read as its files are (MCP: the caller is not this process's user). */
    inProject?: boolean;
    where?: Where;
    /** Where the result and the test run's report are written; the project's data/ when unsaid. */
    out?: string;
    /** Given the result printed (MCP's structured content). */
    onResult?: (v: Verification) => void;
  },
): number {
  const depth = (flags.depth ?? "change") as Depth;
  if (!DEPTHS.includes(depth)) {
    io.err("--depth is change, tests or browser.\n");
    return 2;
  }
  const env = environment(flags.where);
  const print = (v: Verification, code: number) => {
    flags.onResult?.(v);
    if (flags.json) io.out(`${JSON.stringify(v, null, 2)}\n`);
    else io.out(allLines(v));
    return code;
  };
  // A fresh app starts its history here, as with an operation: its result is that commit's.
  // Without its own history Git may answer for one above: nothing is read or recorded from it.
  const usable = historyReady(dir, io);
  const refused = usable
    ? uncommittedRefusal(dir, "since a result belongs to one committed revision")
    : undefined;
  if (!usable || refused) {
    if (refused) io.err(refused);
    const v = unverified("", env, depth);
    if (!existsSync(join(dir, KEPT_PATH))) noKeptRule(v);
    const why = usable ? "uncommitted edits" : "Git cannot be used here";
    for (const c of v.checks) c.reason = `${why}: nothing was verified`;
    if (flags.json) return print(v, 1);
    flags.onResult?.(v);
    return 1;
  }
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const kept = readKept(dir, revision, env.where);
  const v = resultFor(dir, revision, env, depth, kept);
  if (v !== kept || checkOf(v, "spec").state === "not-run") {
    // The rules have a run of their own, and what the change did was told when it did it: both
    // stand, whatever the spec's check says now.
    const stands = v.checks.filter(
      (c) =>
        c.id === "kept" ||
        (c.id !== "spec" &&
          (c.state !== "not-run" || c.reason || c.evidence) &&
          kept?.checks.includes(c)),
    );
    const { ir, auth } = loadSpec(dir, quiet);
    setCheck(
      v,
      "spec",
      ir && auth ? "passed" : "failed",
      ir && auth ? "The spec has no errors." : "The spec has errors: smithable validate.",
    );
    for (const id of ["generate", "migrate", "data", "outside"] as const)
      if (checkOf(v, id).state === "not-run" && !checkOf(v, id).reason?.startsWith("blocked by"))
        setCheck(v, id, "not-run", "Not run.", {
          reason: "It runs with a change (smithable op); this revision has no result from one.",
        });
    v.checks = v.checks.map((c) => stands.find((s) => s.id === c.id) ?? c);
  }
  // Reading a saved change must not write back a snapshot of a background run. A worker
  // can finish between this read and the end of the command.
  if (v === kept && depth === "change" && !flags.record && !flags.out)
    return print(v, v.checks.some((c) => c.state === "failed") ? 1 : 0);
  // A browser report is recorded at depth browser, over the checks of the depths before it.
  deepen(v, flags.record ? "browser" : depth);
  if (flags.record) {
    // The lower checks of a kept result for this revision are reused when they passed (or had
    // nothing to run); otherwise they run first, unless the spec has errors.
    if (
      checkOf(v, "spec").state !== "failed" &&
      !(["typecheck", "tests"] as const).every((id) =>
        ["passed", "not-configured"].includes(checkOf(v, id).state),
      )
    )
      runDeeper(dir, v, true, flags.out);
    const failed = v.checks.find(
      (c) => c.id !== "browser" && c.id !== "kept" && c.state === "failed",
    );
    if (failed) {
      io.err(
        `The browser report is not recorded: the ${LABEL[failed.id].toLowerCase()} check failed.\n`,
      );
      keep(dir, v, flags.out);
      return print(v, 1);
    }
    let report: Parameters<typeof browserFromReport>[1];
    try {
      if (flags.inProject) {
        const at = resolve(dir, flags.record);
        const rel = relative(dir, at);
        if (!rel || rel === ".." || rel.startsWith(`..${sep}`) || isAbsolute(rel))
          throw new Error("it is not a file of the project");
        report = JSON.parse(treeText(at));
      } else report = JSON.parse(readFileSync(flags.record, "utf8"));
    } catch (error) {
      // Over MCP the reason says nothing of the file's text: a parse error quotes its start.
      const why = flags.inProject
        ? "it is not a JSON report among the project's files"
        : (error as Error).message;
      io.err(`Could not read the report ${flags.record}: ${why}\n`);
      keep(dir, v, flags.out);
      return print(v, 1);
    }
    const refusal = browserFromReport(v, report, flags.record);
    if (refusal) {
      io.err(`${refusal}\n`);
      keep(dir, v, flags.out);
      return print(v, 1);
    }
  } else if (depth !== "change" && checkOf(v, "spec").state !== "failed") {
    runDeeper(dir, v, true, flags.out);
    if (depth === "browser") browserNotRun(v);
  }
  keep(dir, v, flags.out);
  return print(v, v.checks.some((c) => c.state === "failed") ? 1 : 0);
}
