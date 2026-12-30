import { spawn } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, readlinkSync, rmSync } from "node:fs";
import { join, sep } from "node:path";
import { RELEASE_EXCLUSIONS, RELEASE_POLICY } from "@smithable/adapter-tanstack";
import { YamlEditor } from "@smithable/core";
import { copiesBehind } from "./copies.js";
import { generate, hash, readRecord } from "./generate.js";
import { git, gitRead, indexRefusal, ownRepository, trailer, uncommittedRefusal } from "./git.js";
import { hostedLevel } from "./hosted-level.js";
import type { Io } from "./io.js";
import { runtimeDrift, runtimeUpgradeInstruction } from "./maintenance.js";
import { fixesSaid, fixesShown, newFixes, opensSaid } from "./new-fixes.js";
import {
  hasOlderRules,
  RULE_PATHS,
  ruleChanges,
  rulesSaid,
  ruleTexts,
  writeRules,
} from "./older-rules.js";
import type { OpFlags, RuntimeStage, UpdateQuestion } from "./op-flags.js";
import {
  beginOp,
  endOp,
  finishRuntimeDependencies,
  type RuntimeDependencies,
  runtimeDependencyBackup,
} from "./op-recovery.js";
import { sayLongWork } from "./project-mutation.js";
import { projectRevision, revisionAt } from "./project-revision.js";
import { ProjectWrites } from "./project-writes.js";
import {
  childOptions,
  readTree,
  reopenScratchForCleanup,
  scratchDir,
  sealScratch,
  treeText,
} from "./secrets.js";
import { scratchPrefix } from "./stale-work.js";
import { changeTree, copyCoderPackages, removeTree, type TreeChange } from "./tree-files.js";
import { customLines } from "./upgrade.js";
import { loadSpec } from "./validate.js";
import { PACKAGE_INPUTS } from "./vite-cache.js";

/** A pnpm-workspace.yaml without the release-age policy and its exclusions. */
function withoutReleasePolicy(text: string): string {
  const yaml = new YamlEditor(text);
  for (const key of [...Object.keys(RELEASE_POLICY), ...RELEASE_EXCLUSIONS])
    if (yaml.has([key])) yaml.removeAndPrune([key], 0);
  return yaml.text;
}

/**
 * True when two versions of pnpm-workspace.yaml differ only in the release-age policy (the three
 * settings generate keeps there, T4044) and release-age exclusions: everything else, overrides and
 * build settings included, is the same text. Such a change decides nothing about which versions the
 * lock holds, so the runtime update treats the workspace file as unchanged (T4139). A file that does
 * not read as YAML, or any other difference, is not this.
 */
export function releasePolicyOnly(before: string, after: string): boolean {
  try {
    return withoutReleasePolicy(before) === withoutReleasePolicy(after);
  } catch {
    return false;
  }
}

function clean(dir: string): boolean {
  const status = git(dir, ["status", "--porcelain", "--untracked-files=all"]);
  return status.ok && !status.out;
}

/** A request stopped after publishing its runtime commit can still use its original revision. */
export function runtimeContinues(dir: string, revision: string): boolean {
  if (!runtimeMatches(dir, revision) || !clean(dir)) return false;
  const parent = git(dir, ["rev-parse", "HEAD^"]);
  return parent.ok && revisionAt(dir, parent.out, writtenByUpdate(dir)) === revision;
}

/** The project's own files that the update at HEAD wrote its rules in, as they were before it; undefined for one it made. */
export function writtenByUpdate(dir: string): Record<string, string | undefined> {
  return Object.fromEntries(
    RULE_PATHS.flatMap((name) => {
      if (!git(dir, ["diff", "--name-only", "HEAD^", "HEAD", "--", name]).out) return [];
      const before = gitRead(dir, ["show", `HEAD^:./${name}`]);
      return [[name, before.ok ? before.out : undefined]];
    }),
  );
}

export function runtimeMatches(dir: string, revision: string): boolean {
  const head = git(dir, ["log", "-1", "--format=%B"]);
  return trailer(head.out, "Smithable-Runtime") === revision;
}

/** What the update does otherwise for a command whose app it could not generate as it stands. */
interface Candidate {
  /** Changes the checked copy before it is generated; what it writes there is not committed. */
  prepare?: (app: string) => void;
  /** Hand-edited files of Smithable's that the update leaves alone: the command moves their edit. */
  keep?: string[];
}

/** How a command that is no operation updates first, and what its host is told of it. */
export type UpdateFirst = Candidate & { agreed?: string } & Pick<
    OpFlags,
    "outcome" | "runtimeChecking" | "runtimeProgress"
  >;

/**
 * The silent update an edit makes first, for the other commands that regenerate the app: in a commit
 * of its own, so theirs holds their own change. Called with the project's lock held, once the command
 * has nothing left to refuse and before it writes. False when the command must stop, as said.
 */
export async function updateFirst(
  dir: string,
  io: Io,
  { outcome, runtimeChecking, runtimeProgress, ...candidate }: UpdateFirst = {},
): Promise<boolean> {
  try {
    const { ok, update, updateNeeded, asks } = await runtimePreflight(
      dir,
      io,
      false,
      (checking) => {
        // It runs the app's own tests, which may never end: nobody waits behind them without a word.
        if (checking) sayLongWork(dir, "The app has been updating to this version of Smithable");
        runtimeChecking?.(checking);
      },
      runtimeProgress,
      candidate,
    );
    if (update && outcome)
      outcome.runtime = { commit: update.commit, revision: projectRevision(dir) };
    if (!ok) {
      if (outcome) {
        outcome.runtimeFailed = true;
        if (updateNeeded) outcome.updateNeeded = true;
        if (asks) outcome.updateAsks = asks;
      }
      return false;
    }
    if (!update || runtimeContinues(dir, update.base)) return true;
    io.err("The app changed during the runtime update. Look at it as it is now, then try again.\n");
    return false;
  } finally {
    runtimeProgress?.(null);
  }
}

type Preflight = {
  ok: boolean;
  update?: { commit: string; base: string };
  /** It stopped at what only `smithable upgrade` may change. */
  updateNeeded?: true;
  /** It is ready, and waits for a yes to this. */
  asks?: UpdateQuestion;
};

/** What the silent update leaves to `smithable upgrade`. */
class UpgradeFirst extends Error {}

/** What the silent update brings only after a yes. */
class YesFirst extends Error {
  constructor(readonly asks: UpdateQuestion) {
    super(asks.question);
  }
}

/**
 * The operation owns the project mutation lock for both commits. `agreed` is the digest of the
 * question a person said yes to in a hosted Studio.
 */
export async function runtimePreflight(
  dir: string,
  io: Io,
  setup?: boolean,
  onChecking?: (checking: boolean) => void,
  onStage?: (stage: RuntimeStage) => void,
  { prepare, keep, agreed }: Candidate & { agreed?: string } = {},
): Promise<Preflight> {
  const { compatible, differences } = runtimeDrift(dir);
  if (!differences.length) return { ok: true };
  if (setup || !compatible || !ownRepository(dir)) {
    io.err(`${runtimeUpgradeInstruction(dir)}\n`);
    return { ok: false, ...(!setup && ownRepository(dir) ? { updateNeeded: true as const } : {}) };
  }
  const behind = clean(dir) ? undefined : indexRefusal(dir);
  if (behind) {
    io.err(behind);
    return { ok: false };
  }
  if (!clean(dir)) {
    io.err(
      `A runtime update is needed, and there are local changes. ${uncommittedRefusal(dir, "then retry") ?? ""}The files and your pending edit are unchanged.\n`,
    );
    return { ok: false };
  }

  io.out(`Checking runtime update (${differences.join(", ")})…\n`);
  const head = git(dir, ["rev-parse", "HEAD"]);
  const base = revisionAt(dir, head.out);
  const branch = git(dir, ["symbolic-ref", "-q", "HEAD"]).out;
  const stillOnBase = () =>
    projectRevision(dir) === base && git(dir, ["symbolic-ref", "-q", "HEAD"]).out === branch;
  let scratch: string | undefined;
  onChecking?.(true);
  try {
    onStage?.("preparing");
    if (!head.ok) throw new Error(head.out);
    const news = newFixes(dir);
    // A hosted project has no terminal to say yes in, and its Studio's update is this one: there it
    // is asked once all the rest has passed. A command's own copy is not what that update makes.
    const asksHere = hostedLevel() !== undefined && !prepare && !keep;
    if (news.opens.length && !asksHere)
      throw new UpgradeFirst(
        `${opensSaid(news)} Run "smithable upgrade" to look at it and say yes.`,
      );
    scratch = scratchDir(scratchPrefix("smithable-runtime-"), true);
    const app = join(scratch, "app");
    changeTree([{ path: app, folder: true }]);
    const index = { GIT_INDEX_FILE: join(scratch, "index") };
    const snapshot = git(dir, ["read-tree", head.out], index);
    if (!snapshot.ok) throw new Error(snapshot.out);
    const checkedOut = git(dir, ["checkout-index", "--all", `--prefix=${app}${sep}`], index);
    if (!checkedOut.ok) throw new Error(checkedOut.out);
    const listing = gitRead(dir, ["ls-tree", "-r", "--name-only", "-z", head.out]);
    if (!listing.ok) throw new Error(listing.err);
    const tracked = listing.out.split("\0").filter(Boolean);

    prepare?.(app);
    const record = readRecord(app);
    const previous = record.files;
    const staged = new ProjectWrites(app);
    // What the app has from a rule that has changed since is said in its own files first, as an
    // upgrade does. Not in a prepared copy, whose spec is not the project's.
    const texts = ruleTexts(app);
    const rules =
      !prepare && hasOlderRules(dir)
        ? writeRules(dir, texts, loadSpec(app, { out() {}, err() {} }))
        : undefined;
    const ruled = rules ? ruleChanges(app, texts, rules) : [];
    if (ruled.length) staged.change(ruled);
    if (await generate(app, io, { tools: false, force: false, keep, writes: staged }))
      throw new Error("generation failed.");
    const allowed = new Set([
      ...Object.keys(previous ?? {}),
      ...Object.keys(readRecord(app).files ?? {}),
      ...PACKAGE_INPUTS,
      ...(rules ? RULE_PATHS : []),
      ".smithable/files.json",
      ".smithable/custom-code.json",
      "src/routeTree.gen.ts",
    ]);
    const explicit = staged
      .changedPaths()
      .find(
        (path) => path === "src/db/schema.ts" || path.startsWith("drizzle/") || !allowed.has(path),
      );
    if (explicit)
      throw new UpgradeFirst(
        `${explicit} needs an explicit change. Run "smithable upgrade" to review and check it.`,
      );

    const installInputs = [...new Set([...tracked, ...staged.changedPaths()])].filter(
      (path) => path !== "pnpm-lock.yaml" && path !== "src/routeTree.gen.ts",
    );
    const beforeTools = filesDigest(app, installInputs);
    const modules = join(dir, "node_modules");
    // A workspace file that only gained the release-age policy resolves nothing again: the lock stays
    // as it is and the update installs from it, as it does for an app that already has the policy.
    const baseWorkspace = gitRead(dir, ["show", `${head.out}:pnpm-workspace.yaml`]);
    let policyOnly = false;
    try {
      policyOnly =
        baseWorkspace.ok &&
        releasePolicyOnly(baseWorkspace.out, treeText(join(app, "pnpm-workspace.yaml")));
    } catch {
      // The file is gone or unreadable: that is a change of its own.
    }
    const resolvesAgain = (path: string) =>
      PACKAGE_INPUTS.includes(path) && !(path === "pnpm-workspace.yaml" && policyOnly);
    const changedInputs = staged.changedPaths().some(resolvesAgain);
    // A prepared external store has links relative to the live app's location. Install a fresh
    // candidate from the same package cache when those links cannot travel with the copy.
    const sharedStore = process.env.pnpm_config_virtual_store_dir;
    const reuseModules = existsSync(modules) && !changedInputs && !sharedStore;
    onStage?.("dependencies");
    if (reuseModules) copyCoderPackages(modules, join(app, "node_modules"));
    else {
      const finishInstall = staged.watch(() => [join(app, "pnpm-lock.yaml")]);
      const offline = Boolean(sharedStore || process.env.SMITHABLE_HOSTED_LEVEL);
      const frozen = !changedInputs && existsSync(join(app, "pnpm-lock.yaml"));
      await check(
        app,
        "dependency install",
        [
          "install",
          "--silent",
          frozen ? "--frozen-lockfile" : "--no-frozen-lockfile",
          "--virtual-store-dir=node_modules/.pnpm",
          ...(offline ? ["--offline"] : []),
        ],
        // A frozen install resolves nothing: the lock's versions are installed as they are, and pnpm
        // would still ask for each one's publication time, which a prepared set's mirror need not
        // hold, and a registry may leave out (T4139, T4151). Any install that resolves keeps the whole
        // release-age rule.
        frozen ? { pnpm_config_minimum_release_age_ignore_missing_time: "true" } : {},
      );
      finishInstall();
    }
    const finishRoutes = staged.watch(() => [join(app, "src/routeTree.gen.ts")]);
    onStage?.("routes");
    await check(app, "route generation", ["exec", "tsr", "generate"]);
    finishRoutes();
    if (filesDigest(app, installInputs) !== beforeTools)
      throw new Error("the dependency or route tools changed files outside their outputs.");

    const paths = staged.changedPaths();
    const checkedFiles = [...new Set([...tracked, ...paths])];
    const beforeCheck = filesDigest(app, checkedFiles);
    onStage?.("typecheck");
    await check(app, "type check", ["typecheck"]);
    onStage?.("tests");
    await check(app, "tests", ["test"]);
    sealScratch(scratch);
    if (filesDigest(app, checkedFiles) !== beforeCheck)
      throw new Error("the checks changed the app files.");
    const candidate = paths.map((path) => readTree(join(app, path)) ?? null);
    if (!stillOnBase() || !clean(dir))
      throw new Error(
        "the project changed during the checks. Review the current project before retrying.",
      );

    if (news.opens.length) {
      const question = `${opensSaid(news)} What else the update brings is named in Changes afterwards. A published app changes only when you publish it again.`;
      // To these words about the project as it is: after any other change it is asked again.
      const digest = hash(`${base}\n${question}`);
      if (agreed !== digest) throw new YesFirst({ digest, question });
    }

    const behind = copiesBehind(dir, record, readRecord(app));
    const said = `${rules ? rulesSaid(rules) : ""}${behind.map((line) => `${line}\n`).join("")}`;
    const dependencies: RuntimeDependencies = lstatSync(modules, { throwIfNoEntry: false })
      ? paths.some(resolvesAgain)
        ? "present"
        : "keep"
      : "missing";
    const backup = dependencies === "present" ? runtimeDependencyBackup(dir) : undefined;
    if (backup && lstatSync(backup, { throwIfNoEntry: false }))
      throw new Error("a prior package backup needs to be recovered before retrying.");
    onStage?.("publishing");
    const writes = new ProjectWrites(dir);
    if (
      !beginOp(dir, { id: randomUUID(), snapshot: false, importing: false, runtime: dependencies })
    )
      throw new Error("could not start a recoverable runtime update.");
    try {
      if (backup) changeTree([{ from: modules, path: backup }]);
      if (dependencies !== "keep") copyCoderPackages(join(app, "node_modules"), modules);
      if (!stillOnBase() || !clean(dir)) throw new Error("the project changed before publication.");
      const changes: TreeChange[] = paths.map((path, i) => ({
        path: join(dir, path),
        data: candidate[i] ?? null,
      }));
      writes.change(changes);
      // Other writers can bypass the mutation lock. Stage only our recorded outputs, and also
      // refuse to advance a queued edit across unrelated changes made during publication.
      const published = writes.commit(
        `smithable: Update app runtime\n\n${said ? `${said}\n` : ""}${news.fixes.length ? `${fixesSaid(news)}\n` : ""}Smithable-Runtime: ${base}`,
      );
      if (!published.ok) throw new Error(`could not commit the runtime (${published.out}).`);
    } catch (error) {
      const restored = writes.rollback();
      finishRuntimeDependencies(dir, dependencies, false);
      if (!restored)
        throw new Error(
          "the prior files could not all be restored. Recover the interrupted update before retrying.",
        );
      endOp(dir);
      throw error;
    }
    const commit = git(dir, ["rev-parse", "HEAD"]).out;
    io.out(`Updated the app runtime (${commit.slice(0, 7)}).\n${said}${fixesShown(news)}`);
    try {
      finishRuntimeDependencies(dir, dependencies, true);
      endOp(dir);
    } catch {
      // The recovery marker can finish cleanup on the next write. The runtime has committed.
      io.err(
        "The prior dependency backup could not be removed. The runtime update is committed.\n",
      );
      return { ok: false, update: { commit, base } };
    }
    return { ok: true, update: { commit, base } };
  } catch (error) {
    if (error instanceof YesFirst) {
      io.err(`${error.message} Nothing was changed yet.\n`);
      return { ok: false, asks: error.asks };
    }
    io.err(
      `Runtime update stopped: ${error instanceof Error ? error.message : String(error)} Your app edit was not applied.\n`,
    );
    return { ok: false, ...(error instanceof UpgradeFirst ? { updateNeeded: true as const } : {}) };
  } finally {
    if (scratch && existsSync(scratch)) {
      try {
        reopenScratchForCleanup(scratch);
        removeTree(join(scratch, "app"));
        rmSync(scratch, { force: true, recursive: true });
      } catch {
        io.err("The temporary runtime check files could not be removed.\n");
      }
    }
    onChecking?.(false);
  }
}

function filesDigest(dir: string, files: string[]): string {
  const digest = createHash("sha256");
  for (const file of files) {
    const path = join(dir, file);
    const info = lstatSync(path, { throwIfNoEntry: false });
    const bytes = info?.isSymbolicLink() ? readlinkSync(path) : info ? readTree(path) : undefined;
    digest.update(JSON.stringify([file, info?.mode, bytes?.length]));
    if (bytes !== undefined) digest.update(bytes);
  }
  return digest.digest("hex");
}

function check(
  dir: string,
  phase: string,
  args: string[],
  extraEnv: Record<string, string> = {},
): Promise<void> {
  // The checked app uses its candidate data directory and gets no live app service configuration.
  const env = Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
      /^(PATH|HOME|USER|LOGNAME|TMPDIR|TEMP|TMP|SystemRoot|ComSpec|LANG|LC_ALL|CI|PNPM_HOME|pnpm_config_(?:(?:store|cache)_dir|pm_on_fail)|COREPACK_(?:HOME|ENABLE_DOWNLOAD_PROMPT|ENABLE_NETWORK))$/.test(
        name,
      ),
    ),
  );
  return new Promise((resolve, reject) => {
    const child = spawn("pnpm", args, {
      cwd: dir,
      ...childOptions({ ...env, ...extraEnv }, { DATA_DIR: join(dir, "data") }),
      stdio: ["ignore", "pipe", "pipe"],
    });
    let output = "";
    function keep(chunk: Buffer) {
      // Long enough that a line of the app's own code is not cut off before it is picked out.
      output = (output + chunk.toString()).slice(-(1 << 20));
    }
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);
    child.on("error", (error) => reject(new Error(`${phase} failed (${error.message}).`)));
    child.on("close", (status) => {
      if (status === 0) resolve();
      else {
        const custom = customLines(output);
        const said = custom.length
          ? `Your code in src/custom/ no longer fits what Smithable generates:\n${custom.map((l) => `  ${l.trim()}`).join("\n")}`
          : output.slice(-8192).trim();
        reject(new Error(`${phase} failed.\n${said}\n`));
      }
    });
  });
}
