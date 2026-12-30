import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { delimiter, join } from "node:path";
import { STACK_PINS_HASH, STACK_PROFILE } from "@smithable/adapter-tanstack";
import { afterEach, expect, test, vi } from "vitest";
import { prepareDevApp } from "./dev.js";
import { type GenerateFlags, generateProject } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import {
  engineRecord,
  generatorRevision,
  runtimeDrift,
  templateKitRevision,
} from "./maintenance.js";
import { type Outcome, runOperation } from "./op.js";
import type { RuntimeStage } from "./op-flags.js";
import { beginOp, runtimeDependencyBackup } from "./op-recovery.js";
import { projectRevision } from "./project-revision.js";
import { captureIo } from "./test-io.js";
import { undoableChanges, undoLatest } from "./undo.js";
import { VERSION } from "./version.js";

/** What else the new generator changes. */
let also: string | undefined;
vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generate: async (dir: string, _io: unknown, flags: GenerateFlags) => {
    flags.writes?.change([
      { path: join(dir, "generated.txt"), data: "candidate runtime\n" },
      { path: join(dir, "smithable.lock"), data: lock({}) },
      { path: join(dir, "package.json"), data: '{"name":"fixture","version":"2.0.0"}\n' },
      ...(also ? [{ path: join(dir, also), data: "export const more = 1;\n" }] : []),
    ]);
    return 0;
  },
}));

const roots: string[] = [];
const theme = {
  name: "paper",
  text: 'smithableTheme: 0.1\nname: paper\nmodes: light\nlight: { background: "#ffffff", foreground: "#101522", primary: "#335588" }\n',
  mode: "create",
};

function lock(values: Record<string, string | undefined>) {
  return JSON.stringify({
    smithable: VERSION,
    stackProfile: STACK_PROFILE.id,
    kitRevision: templateKitRevision,
    generatorRevision,
    fixes: engineRecord.fixes,
    stackPinsHash: STACK_PINS_HASH,
    ...values,
  });
}

afterEach(() => {
  also = undefined;
  vi.unstubAllEnvs();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function fixture(
  phase?: string,
  drift: Parameters<typeof lock>[0] = { stackPinsHash: "a".repeat(64) },
) {
  const root = mkdtempSync(join(tmpdir(), "runtime-check-test-"));
  roots.push(root);
  const bin = join(root, "bin");
  const dir = join(root, "project");
  mkdirSync(bin);
  mkdirSync(join(dir, ".smithable"), { recursive: true });
  mkdirSync(join(dir, "node_modules/demo"), { recursive: true });
  writeFileSync(join(dir, ".gitignore"), "node_modules/\ndata/\n");
  writeFileSync(
    join(dir, ".smithable/files.json"),
    JSON.stringify({
      files: { "generated.txt": "0".repeat(64), "smithable.lock": "0".repeat(64) },
    }),
  );
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(join(dir, "smithable.ux.yml"), "smithableUx: 0.1\ntheme: { preset: modern }\n");
  writeFileSync(join(dir, "generated.txt"), "prior runtime\n");
  writeFileSync(join(dir, "smithable.lock"), lock(drift));
  writeFileSync(join(dir, "package.json"), '{"name":"fixture","version":"1.0.0"}\n');
  writeFileSync(join(dir, "pnpm-lock.yaml"), "1.0.0\n");
  writeFileSync(join(dir, "node_modules/demo/index.cjs"), 'module.exports = "1.0.0";\n');

  // Keep the command boundary real, including failure, the lockfile and loading an installed module.
  writeFileSync(
    join(bin, "pnpm"),
    `#!${process.execPath}
const fs = require('node:fs');
if (process.env.COREPACK_HOME !== '/opt/corepack' || process.env.COREPACK_ENABLE_DOWNLOAD_PROMPT !== '0') {
  console.error('fixture Corepack environment missing');
  process.exit(1);
}
const phase = process.argv[2];
if (phase === ${JSON.stringify(phase)} && !fs.existsSync(require('node:path').join(__dirname, 'checks-recovered'))) {
  console.error('fixture check failed');
  process.exit(1);
}
if (phase === 'install') {
  const version = JSON.parse(fs.readFileSync('package.json', 'utf8')).version;
  if (!process.argv.includes('--frozen-lockfile')) fs.writeFileSync('pnpm-lock.yaml', version + '\\n');
  if (fs.readFileSync('pnpm-lock.yaml', 'utf8').trim() !== version) process.exit(1);
  fs.mkdirSync('node_modules/demo', {recursive:true});
  fs.writeFileSync('node_modules/demo/index.cjs', 'module.exports = ' + JSON.stringify(version) + ';');
  if (fs.existsSync(require('node:path').join(__dirname, 'fail-undo-install'))) process.exit(1);
}
`,
    { mode: 0o755 },
  );
  vi.stubEnv("COREPACK_HOME", "/opt/corepack");
  vi.stubEnv("COREPACK_ENABLE_DOWNLOAD_PROMPT", "0");
  vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
  ensureRepository(dir);
  return dir;
}

const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;
const installed = (dir: string) => {
  const require = createRequire(join(dir, "package.json"));
  const path = require.resolve("demo/index.cjs");
  delete require.cache[path];
  return require(path);
};

test("runtime undo keeps the current runtime on install failure and retries the same change", async () => {
  const dir = fixture();
  writeFileSync(join(dir, "note.txt"), "A prior edit\n");
  expect(git(dir, ["add", "note.txt"]).ok).toBe(true);
  expect(git(dir, ["commit", "-m", "smithable: Add a note"]).ok).toBe(true);
  const before = head(dir);
  const originalLock = readFileSync(join(dir, "smithable.lock"), "utf8");
  const outcome: Outcome = {};
  const stages: (RuntimeStage | null)[] = [];
  const checking = vi.fn();
  const io = captureIo();
  expect(
    await runOperation(dir, io, "applyTheme", theme, {
      yes: true,
      expectedRevision: projectRevision(dir),
      requestId: "runtime_undo",
      outcome,
      runtimeChecking: checking,
      runtimeProgress: (stage) => stages.push(stage),
    }),
    io.stderr,
  ).toBe(0);
  expect(checking.mock.calls).toEqual([[true], [false]]);
  expect(stages).toEqual([
    "preparing",
    "dependencies",
    "routes",
    "typecheck",
    "tests",
    "publishing",
    "applying-edit",
    null,
  ]);
  const runtime = outcome.runtime?.commit;
  if (!runtime) throw new Error("No runtime commit was reported");
  expect(runtime).toBe(git(dir, ["rev-parse", "HEAD^"]).out);
  expect(git(dir, ["rev-parse", "HEAD^^"]).out).toBe(before);
  expect(installed(dir)).toBe("2.0.0");
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(readFileSync(join(dir, "generated.txt"), "utf8")).toBe("candidate runtime\n");
  const beforeUndo = head(dir);
  const failInstall = join(dir, "..", "bin", "fail-undo-install");
  writeFileSync(failInstall, "");
  const failed = captureIo();
  expect(await undoLatest(dir, failed)).toBe(1);
  expect(failed.stderr).toContain("reinstalling the packages failed");
  expect(head(dir)).toBe(beforeUndo);
  expect(undoableChanges(dir)[0]?.sha).toBe(runtime);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
  expect(git(dir, ["rev-parse", "-q", "--verify", "REVERT_HEAD"]).ok).toBe(false);
  expect(readFileSync(join(dir, "generated.txt"), "utf8")).toBe("candidate runtime\n");
  expect(readFileSync(join(dir, "pnpm-lock.yaml"), "utf8")).toBe("2.0.0\n");
  expect(installed(dir)).toBe("2.0.0");
  expect(existsSync(runtimeDependencyBackup(dir))).toBe(false);
  rmSync(failInstall);
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(undoableChanges(dir)[0]?.sha).toBe(before);
  expect(readFileSync(join(dir, "note.txt"), "utf8")).toBe("A prior edit\n");
  expect(readFileSync(join(dir, "generated.txt"), "utf8")).toBe("prior runtime\n");
  expect(readFileSync(join(dir, "smithable.lock"), "utf8")).toBe(originalLock);
  expect(readFileSync(join(dir, "pnpm-lock.yaml"), "utf8")).toBe("1.0.0\n");
  expect(installed(dir)).toBe("1.0.0");
});

test("a retry after a committed runtime undo only finishes recovery", async () => {
  const dir = fixture();
  writeFileSync(join(dir, "note.txt"), "A prior edit\n");
  expect(git(dir, ["add", "note.txt"]).ok).toBe(true);
  expect(git(dir, ["commit", "-m", "smithable: Add a note"]).ok).toBe(true);
  const earlier = head(dir);
  writeFileSync(join(dir, "generated.txt"), "changed\n");
  expect(git(dir, ["add", "generated.txt"]).ok).toBe(true);
  expect(
    git(dir, ["commit", "-m", "smithable: Update app runtime\n\nSmithable-Runtime: test"]).ok,
  ).toBe(true);
  const runtime = head(dir);
  const id = "runtime-undo-test";
  expect(
    beginOp(dir, { id, snapshot: false, importing: false, runtime: "keep", runtimeUndo: runtime }),
  ).toBe(true);
  expect(git(dir, ["revert", "--no-commit", runtime]).ok).toBe(true);
  expect(git(dir, ["revert", "--quit"]).ok).toBe(true);
  expect(
    git(dir, [
      "commit",
      "-m",
      `Revert "smithable: Update app runtime"\n\nThis reverts commit ${runtime}.\n\nSmithable-Runtime-Undo: ${id}`,
    ]).ok,
  ).toBe(true);
  const reverted = head(dir);
  const io = captureIo();
  expect(await undoLatest(dir, io)).toBe(1);
  expect(io.stderr).toContain("prior runtime undo was already committed");
  expect(head(dir)).toBe(reverted);
  expect(undoableChanges(dir)[0]?.sha).toBe(earlier);
  expect(readFileSync(join(dir, "note.txt"), "utf8")).toBe("A prior edit\n");
});

test("a retry resumes a published runtime and applies the same edit at most once", async () => {
  const dir = fixture();
  const before = head(dir);
  const outcome: Outcome = {};
  const request = { yes: true, requestId: "runtime_retry", expectedRevision: projectRevision(dir) };
  const io = captureIo();
  expect(
    await runOperation(dir, io, "applyTheme", theme, {
      ...request,
      outcome,
      projectCheck: () => !outcome.runtime,
    }),
  ).toBe(1);
  expect(head(dir)).toBe(outcome.runtime?.commit);
  expect(await runOperation(dir, io, "applyTheme", theme, request), io.stderr).toBe(0);
  const after = head(dir);
  expect(await runOperation(dir, io, "applyTheme", theme, request), io.stderr).toBe(0);
  expect(head(dir)).toBe(after);
  expect(git(dir, ["rev-list", "--count", `${before}..HEAD`]).out).toBe("2");
});

test.each(["install", "typecheck", "test"])(
  "keeps the prior app and packages when %s fails",
  async (phase) => {
    const dir = fixture(phase);
    const before = head(dir);
    const io = captureIo();
    expect(await runOperation(dir, io, "applyTheme", theme, { yes: true, reportLater: true })).toBe(
      1,
    );
    expect(io.stderr).toContain("fixture check failed");
    expect(head(dir)).toBe(before);
    expect(git(dir, ["status", "--porcelain"]).out).toBe("");
    expect(installed(dir)).toBe("1.0.0");
  },
);

test("failed checks clear progress and a retry starts again at the first step", async () => {
  const dir = fixture("typecheck");
  const runtimeProgress = vi.fn();
  const io = captureIo();
  expect(await runOperation(dir, io, "applyTheme", theme, { yes: true, runtimeProgress })).toBe(1);
  expect(io.stderr).toContain("fixture check failed");
  expect(runtimeProgress.mock.calls).toEqual([
    ["preparing"],
    ["dependencies"],
    ["routes"],
    ["typecheck"],
    [null],
  ]);
  runtimeProgress.mockClear();
  writeFileSync(join(dir, "..", "bin", "checks-recovered"), "");
  expect(await runOperation(dir, io, "applyTheme", theme, { yes: true, runtimeProgress })).toBe(0);
  expect(runtimeProgress.mock.calls[0]).toEqual(["preparing"]);
  expect(runtimeProgress.mock.calls.slice(-2)).toEqual([["applying-edit"], [null]]);
});

test("a normal edit with no runtime drift never emits runtime progress", async () => {
  const dir = fixture(undefined, {});
  const runtimeProgress = vi.fn();
  const runtimeChecking = vi.fn();
  const io = captureIo();
  expect(
    await runOperation(dir, io, "applyTheme", theme, {
      yes: true,
      runtimeProgress,
      runtimeChecking,
    }),
    io.stderr,
  ).toBe(0);
  expect(runtimeProgress).not.toHaveBeenCalled();
  expect(runtimeChecking).not.toHaveBeenCalled();
});

test("preserves local edits and directs standalone writers to a checked upgrade", async () => {
  const dir = fixture();
  const before = head(dir);
  writeFileSync(join(dir, "local.txt"), "local edits");
  const io = captureIo();
  expect(await runOperation(dir, io, "applyTheme", theme, { yes: true })).toBe(1);
  expect(io.stderr).toContain("local changes");
  expect(await generateProject(dir, io, { tools: false, force: false })).toBe(1);
  expect(await prepareDevApp(dir, io)).toBe(1);
  expect(io.stderr).toContain("smithable upgrade");
  expect(head(dir)).toBe(before);
  expect(readFileSync(join(dir, "local.txt"), "utf8")).toBe("local edits");
});

test("an index the last commit left behind is brought along, or its lock named, before a runtime update", async () => {
  const dir = fixture();
  const before = head(dir);
  writeFileSync(join(dir, "generated.txt"), "a later change\n");
  expect(git(dir, ["commit", "-qam", "smithable: a later change"]).ok).toBe(true);
  expect(git(dir, ["read-tree", before]).ok).toBe(true);
  const lockFile = join(dir, ".git/index.lock");
  writeFileSync(lockFile, "");
  const stopped = captureIo();
  expect(await runOperation(dir, stopped, "applyTheme", theme, { yes: true })).not.toBe(0);
  expect(stopped.stderr).toContain(lockFile);
  expect(stopped.stderr).not.toContain("Commit or set aside");
  rmSync(lockFile);
  const io = captureIo();
  expect(await runOperation(dir, io, "applyTheme", theme, { yes: true }), io.stderr).toBe(0);
  expect(git(dir, ["status", "--porcelain"]).out).toBe("");
});

test("distinguishes known runtime differences from an old lock without a pins hash", () => {
  expect(runtimeDrift(fixture(undefined, { stackPinsHash: undefined })).differences).toEqual([]);
  expect(runtimeDrift(fixture(undefined, { smithable: "0.0.1" })).differences).toEqual([
    "engine version",
  ]);
  expect(runtimeDrift(fixture(undefined, { kitRevision: "earlier kit" })).differences).toEqual([
    "kit revision",
  ]);
  expect(
    runtimeDrift(fixture(undefined, { generatorRevision: "earlier generator" })).differences,
  ).toEqual(["generator revision"]);
  expect(runtimeDrift(fixture()).differences).toEqual(["stack pins"]);
});

test("a changed generator arrives in a commit of its own before the edit", async () => {
  const dir = fixture(undefined, { generatorRevision: "earlier generator" });
  const before = head(dir);
  const outcome: Outcome = {};
  const io = captureIo();
  expect(await runOperation(dir, io, "applyTheme", theme, { yes: true, outcome }), io.stderr).toBe(
    0,
  );
  expect(io.stdout).toContain("Checking runtime update (generator revision)");
  expect(outcome.runtime?.commit).toBe(git(dir, ["rev-parse", "HEAD^"]).out);
  expect(git(dir, ["rev-parse", "HEAD^^"]).out).toBe(before);
  expect(await undoLatest(dir, io), io.stderr).toBe(0);
  expect(readFileSync(join(dir, "generated.txt"), "utf8")).toBe("candidate runtime\n");
});

test("recovers interrupted runtime publication without a configured Git identity", async () => {
  const dir = fixture("test");
  for (const name of [
    "GIT_AUTHOR_NAME",
    "GIT_AUTHOR_EMAIL",
    "GIT_COMMITTER_NAME",
    "GIT_COMMITTER_EMAIL",
    "EMAIL",
  ])
    vi.stubEnv(name, undefined);
  vi.stubEnv("GIT_CONFIG_GLOBAL", join(dir, ".git", "no-global-config"));
  vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
  expect(git(dir, ["config", "user.useConfigOnly", "true"]).ok).toBe(true);
  const before = head(dir);
  expect(
    beginOp(dir, { id: "runtime-test", snapshot: false, importing: false, runtime: "present" }),
  ).toBe(true);
  renameSync(join(dir, "node_modules"), runtimeDependencyBackup(dir));
  mkdirSync(join(dir, "node_modules"));
  writeFileSync(join(dir, "generated.txt"), "interrupted runtime\n");
  const io = captureIo();
  expect(await runOperation(dir, io, "applyTheme", theme, { yes: true, reportLater: true })).toBe(
    1,
  );
  expect(io.stderr).toContain("fixture check failed");
  expect(head(dir)).toBe(before);
  expect(git(dir, ["show", "refs/smithable/cut-off/runtime-test:generated.txt"]).out).toBe(
    "interrupted runtime",
  );
  expect(readFileSync(join(dir, "generated.txt"), "utf8")).toBe("prior runtime\n");
  expect(installed(dir)).toBe("1.0.0");
});

test("an update that needs more than the silent one says so apart from its words; a failed check does not", async () => {
  const stopped = async (dir: string) => {
    const outcome: Outcome = {};
    const before = head(dir);
    expect(await runOperation(dir, captureIo(), "applyTheme", theme, { yes: true, outcome })).toBe(
      1,
    );
    expect(head(dir)).toBe(before);
    expect(git(dir, ["status", "--porcelain"]).out).toBe("");
    return outcome;
  };
  also = "src/db/schema.ts";
  expect(await stopped(fixture())).toMatchObject({ runtimeFailed: true, updateNeeded: true });
  also = undefined;
  expect(
    await stopped(fixture(undefined, { stackPinsHash: "a".repeat(64), stackProfile: "2026-08" })),
  ).toMatchObject({ updateNeeded: true });
  const failed = await stopped(fixture("typecheck"));
  expect(failed.runtimeFailed).toBe(true);
  expect(failed.updateNeeded).toBeUndefined();
});
