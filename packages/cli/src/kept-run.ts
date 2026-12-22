import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmdirSync } from "node:fs";
import { basename, isAbsolute, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { KEPT_CONFIG, KEPT_REPORT, keptRunFiles } from "@smithable/adapter-tanstack";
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
import { changeTree, copyCoderPackages, removeTree } from "./tree-files.js";
import { loadSpec } from "./validate.js";
import { environment, RULES_MOST, readRules, type Where, writeRules } from "./verify.js";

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

/**
 * Runs the kept rules of a committed revision (the current one when unsaid) and keeps their
 * result, in a file of its own under a lock of its own: no change waits for it. `run` is the run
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
  const at = git(root, ["rev-parse", "--verify", `${revision ?? "HEAD"}^{commit}`]).out.trim();
  // The rules of that revision, never of the folder: a later change has its own run.
  if (!at || !git(root, ["cat-file", "-e", `${at}:${KEPT_PATH}`]).ok) return undefined;
  const folder = join(root, "data/.smithable/verified");
  mkdirSync(folder, { recursive: true });
  const mine = { run: randomUUID(), started: Date.now(), engine: env.engine };
  await withProjectMutation(folder, async () =>
    writeRules(root, at, env.where, { ...mine, check: running("Being checked now.") }),
  );
  const { read, found, why } = await run(root, at);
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
  await withProjectMutation(folder, async () => {
    // A run started later for the same revision has the word, also when this one ends last.
    if (readRules(root, at, env.where)?.run !== mine.run) return;
    writeRules(root, at, env.where, { ...mine, ended: true, check });
  });
  return Date.now() - mine.started;
}

export interface Ran {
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
  const entries = (folder: string) => (existsSync(folder) ? readdirSync(folder) : []);
  const packages = (folder: string) =>
    entries(folder)
      .filter((name) => !name.startsWith("."))
      .flatMap((name) =>
        name.startsWith("@") ? entries(join(folder, name)).map((one) => `${name}/${one}`) : [name],
      )
      .map((name) => ({ name, path: join(folder, name) }));
  // pnpm keeps each package beside links to what it needs.
  const store = join(root, ".pnpm");
  const folders = [
    root,
    join(store, "node_modules"),
    ...entries(store).map((one) => join(store, one, "node_modules")),
  ];
  // A link to nothing is no package.
  return folders
    .flatMap(packages)
    .find(({ path }) => existsSync(path) && outside(realpathSync(path), root))?.name;
}

/** One run in a copy of the revision, thrown away afterwards; two runs share nothing. */
export async function runCopy(dir: string, revision: string): Promise<Ran> {
  const since = Date.now();
  let parent: string | undefined;
  let read: Rules | undefined;
  try {
    parent = scratchDir("smithable-kept-", true);
    const copy = join(parent, "app");
    const clone = git(dir, ["clone", "-q", "--no-hardlinks", "--no-checkout", "--", dir, copy]);
    sealScratch(parent);
    if (!clone.ok) throw new Error(clone.out);
    const checkout = git(copy, ["checkout", "-q", "--detach", revision]);
    if (!checkout.ok) throw new Error(checkout.out);
    read = rulesIn(copy);
    if (!read) return { read, why: "The app's files could not be read." };
    if (!read.rules.length) return { read };
    const packages = join(dir, "node_modules");
    if (!existsSync(packages))
      return { read, why: "The app's packages are not installed, so the rule could not be tried." };
    const linked = linkedOut(dir, packages);
    if (linked)
      return {
        read,
        why: `The package ${linked} is linked from another folder, so what was committed could not be tried by itself.`,
      };
    // None of the app's settings and data, should files of them be committed.
    removeTree(join(copy, "data"));
    const files = git(copy, ["ls-files", "-z"]);
    if (!files.ok) throw new Error(files.out);
    for (const path of files.out.split("\0"))
      if (basename(path).startsWith(".env")) removeTree(join(copy, path));
    copyCoderPackages(packages, join(copy, "node_modules"));
    const report = join(copy, "data/kept-report.json");
    changeTree([
      ...keptRunFiles(read.ir, read.auth, read.rules).map(({ path, content }) => ({
        path: join(copy, path),
        data: content,
      })),
      { path: report, data: "" },
    ]);
    const left = RULES_MOST - (Date.now() - since);
    const code = left > 0 ? await vitest(copy, report, left) : undefined;
    if (code !== 0)
      return {
        read,
        why:
          code === undefined
            ? "The check took too long and was stopped."
            : "The check could not be run on the app's code: see smithable verify --depth tests.",
      };
    const found = foundIn(readFileSync(report, "utf8"));
    return found ? { read, found } : { read, why: "The check's report could not be read." };
  } catch (error) {
    return { read, why: `The check could not be run: ${(error as Error).message}` };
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
function vitest(copy: string, report: string, most: number): Promise<number | undefined> {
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
        if (process.platform === "win32")
          spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"]);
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
 * From now on each change this process commits has its kept rules checked in the background, by a
 * process of its own: the change is answered at once, and the check goes on when this one ends.
 */
export function checkKeptAfterChanges(where?: Where): void {
  afterProjectChange((root, revision) => {
    if (!git(root, ["cat-file", "-e", `${revision}:${KEPT_PATH}`]).ok) return;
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
