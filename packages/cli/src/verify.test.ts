import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { delimiter, join } from "node:path";
import { STACK_PROFILE } from "@smithable/adapter-tanstack";
import { checkOf, setCheck, unverified, type Verification } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { git } from "./git.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { changesRoutes } from "./studio-routes-changes.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import {
  browserFromReport,
  dataCheck,
  environment,
  keep,
  keptPath,
  notPassedLines,
  RULES_MOST,
  readKept,
  runDeeper,
  testReport,
  testResult,
  verify,
  writeRules,
} from "./verify.js";

const env = environment("local");

/** A project with a spec, an auth file and one commit. */
function project(): string {
  const dir = tempDir("smithable-verify-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data\n");
  git(dir, ["init", "-q"]);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  return dir;
}

test("the data check: counts held pass, a lost value fails, a confirmed loss is said", () => {
  const before = { Item: 3, "Item.name": 3, "Item.note": 2, "Item.old": 1 };
  expect(dataCheck(before, { ...before }, [], new Set())).toMatchObject({
    state: "passed",
    says: "3 items kept their values.",
  });
  // A column the spec no longer has (old) is not compared.
  const lost = dataCheck(before, { Item: 3, "Item.name": 3, "Item.note": 1 }, [], new Set());
  expect(lost).toMatchObject({ state: "failed", says: "Values were lost: Item.note 2 → 1." });
  const confirmed = dataCheck(
    before,
    { Item: 3, "Item.name": 3, "Item.note": 1 },
    [],
    new Set(["Item.note"]),
  );
  expect(confirmed.state).toBe("passed");
  expect(confirmed.says).toContain("confirmed to remove (Item.note 2 → 1)");
  // A rename: counted under the old name before and the new one after.
  const renamed = dataCheck(
    { Item: 3, "Item.note": 2 },
    { Thing: 3, "Thing.memo": 2 },
    [
      { kind: "rename-model", from: "Item", to: "Thing" },
      { kind: "rename-field", model: "Thing", from: "note", to: "memo", storage: "value" },
    ],
    new Set(),
  );
  expect(renamed.state).toBe("passed");
  // A field that shared the app's own column gives up the name; the values stay where they are.
  const left = { kind: "rename-field", model: "Item", from: "deletedAt", to: "binned" } as const;
  const [was, is] = [
    { Item: 3, "Item.deletedAt": 1 },
    { Item: 3, "Item.binned": 0 },
  ];
  expect(dataCheck(was, is, [{ ...left, storage: "none" }], new Set())).toEqual({
    state: "passed",
    says: "3 items kept their values.",
  });
  expect(dataCheck(was, is, [{ ...left, storage: "value" }], new Set()).state).toBe("failed");
  expect(dataCheck(undefined, undefined, [], new Set()).says).toContain("no records to keep");
  expect(
    dataCheck({ Item: 0, "Item.name": 0 }, { Item: 0, "Item.name": 0 }, [], new Set()),
  ).toEqual({ state: "passed", says: "No records to keep." });
  expect(dataCheck({ Item: null }, { Item: 3 }, [], new Set()).state).toBe("inconclusive");
  // Counted before and not to be found after is a loss, also after one that never could be counted.
  expect(
    dataCheck(
      { Item: 3, "Item.new": null, "Item.name": 3 },
      { Item: 3, "Item.new": 0, "Item.name": null },
      [],
      new Set(["Item"]),
    ),
  ).toMatchObject({ state: "failed", says: "Values were lost: Item.name 3 → not found." });
  // A model the spec no longer has is named once with its count, never "no records to keep".
  expect(dataCheck({ Item: 12, "Item.name": 12 }, {}, [], new Set()).says).toBe(
    "Removed with the spec's change: Item (12).",
  );
  // The trash emptied: the model's rows and every field of them may go.
  expect(
    dataCheck({ Item: 3, "Item.name": 3 }, { Item: 1, "Item.name": 1 }, [], new Set(["Item"]))
      .state,
  ).toBe("passed");
});

test("a result is kept per revision and place; one without a revision is not", () => {
  const dir = tempDir("smithable-kept-");
  const failed = unverified("b", env, "change");
  keep(dir, failed);
  expect(existsSync(join(dir, "data/.smithable/verified"))).toBe(false);
  const v = { ...unverified("b", env, "change"), revision: "abc123" };
  setCheck(v, "spec", "passed", "ok");
  keep(dir, v);
  expect(keptPath(dir, "abc123", "local")).toMatch(
    /data\/\.smithable\/verified\/abc123-local\.json$/,
  );
  expect(readKept(dir, "abc123", "local")?.checks[0]?.state).toBe("passed");
  expect(readKept(dir, "abc123", "studio")).toBeUndefined();
  expect(readKept(dir, "def456", "local")).toBeUndefined();
});

test("a sampleusers report is refused for another revision and mapped onto the browser check", () => {
  const v = { ...unverified("b", env, "browser"), revision: "abc123" };
  expect(browserFromReport(v, { revision: "zzz", status: "passed" }, "r.json")).toContain(
    "not abc123",
  );
  expect(browserFromReport(v, { status: "passed" }, "r.json")).toContain("names no revision");
  expect(checkOf(v, "browser").state).toBe("not-run");
  const steps = [
    { status: "passed", name: "open" },
    { status: "blocked", name: "save", reason: "no button" },
  ];
  browserFromReport(v, { revision: "abc123", status: "blocked", steps }, "r.json");
  expect(checkOf(v, "browser")).toMatchObject({
    state: "not-run",
    reason: "blocked at save: no button",
  });
  // Passed needs steps that ran, none failed; a report for another environment is refused.
  browserFromReport(v, { revision: "abc123", status: "passed", steps: [] }, "r.json");
  expect(checkOf(v, "browser").state).toBe("inconclusive");
  expect(
    browserFromReport(v, { revision: "abc123", environment: { where: "hosted" } }, "r.json"),
  ).toContain("hosted environment");
  for (const [status, state] of [
    ["passed", "passed"],
    ["failed", "failed"],
    ["budget exhausted", "inconclusive"],
    ["cancelled", "inconclusive"],
  ]) {
    browserFromReport(v, { revision: "abc123", status, steps: [{ status: "passed" }] }, "r.json");
    expect(checkOf(v, "browser").state).toBe(state);
  }
});

test("verify keeps a result for the committed revision and refuses uncommitted edits", () => {
  const dir = project();
  const io = captureIo();
  expect(verify(dir, io, { json: true })).toBe(0);
  const v = JSON.parse(io.stdout);
  const head = git(dir, ["rev-parse", "HEAD"]).out.trim();
  expect(v.revision).toBe(head);
  expect(checkOf(v, "spec").state).toBe("passed");
  expect(checkOf(v, "generate")).toMatchObject({ state: "not-run" });
  expect(checkOf(v, "generate").reason).toContain("no result from one");
  expect(readdirSync(join(dir, "data/.smithable/verified"))).toEqual([`${head}-local.json`]);

  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\napp: { name: Changed }\n");
  const dirty = captureIo();
  expect(verify(dir, dirty, { json: true })).toBe(1);
  expect(dirty.stderr).toContain("Commit or discard these changes first");
  expect(JSON.parse(dirty.stdout).revision).toBe("");
  expect(verify(dir, captureIo(), { depth: "deep" })).toBe(2);
});

test("verify on a fresh app starts its history, as an operation does", () => {
  const dir = tempDir("smithable-verify-fresh-");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data\n");
  const io = captureIo();
  expect(verify(dir, io, { json: true })).toBe(0);
  const head = git(dir, ["rev-parse", "HEAD"]).out.trim();
  expect(JSON.parse(io.stdout).revision).toBe(head);
  expect(git(dir, ["log", "--format=%s"]).out.trim()).toBe("smithable: start of history");
  expect(readKept(dir, head, "local")).toBeDefined();
});

test("verify --out writes the result elsewhere, for a project mounted read-only", () => {
  const dir = project();
  const out = tempDir("smithable-verify-out-");
  chmodSync(dir, 0o555);
  try {
    expect(verify(dir, captureIo(), { json: true, out })).toBe(0);
  } finally {
    chmodSync(dir, 0o755);
  }
  const head = git(dir, ["rev-parse", "HEAD"]).out.trim();
  expect(readdirSync(out)).toEqual([`${head}-local.json`]);
  expect(existsSync(join(dir, "data"))).toBe(false);
});

test.each(["missing dependencies", "linked dependencies", "type errors"] as const)(
  "verify distinguishes %s",
  (scenario) => {
    const dir = project();
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "verify-fixture",
        packageManager: STACK_PROFILE.packageManager,
        scripts: { typecheck: "tsc" },
        devDependencies: { unavailable: "file:./unavailable" },
      }),
    );
    writeFileSync(join(dir, "pnpm-workspace.yaml"), "verifyDepsBeforeRun: install\n");
    writeFileSync(join(dir, ".gitignore"), "data\nnode_modules\nran\n");
    const linked = scenario !== "missing dependencies";
    const compilerExit = scenario === "type errors" ? 9 : 0;
    const linkCompiler = () => {
      const shared = tempDir("smithable-linked-deps-");
      const bin = join(shared, ".bin");
      mkdirSync(bin);
      if (process.platform === "win32")
        writeFileSync(join(bin, "tsc.cmd"), `@type nul > ran\n@exit /b ${compilerExit}\n`);
      else
        writeFileSync(join(bin, "tsc"), `#!/bin/sh\ntouch ran\nexit ${compilerExit}\n`, {
          mode: 0o755,
        });
      symlinkSync(shared, join(dir, "node_modules"), "junction");
    };
    if (linked) linkCompiler();
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "smithable: a type check and its dependencies"]);

    const io = captureIo();
    expect(verify(dir, io, { depth: "tests", json: true })).toBe(
      scenario === "linked dependencies" ? 0 : 1,
    );
    const v = JSON.parse(io.stdout);
    expect(existsSync(join(dir, "ran"))).toBe(linked);
    expect(existsSync(join(dir, "pnpm-lock.yaml"))).toBe(false);
    if (linked) {
      expect(checkOf(v, "dependencies").state).toBe("passed");
      if (compilerExit)
        expect(checkOf(v, "typecheck")).toMatchObject({ state: "failed", reason: "type errors" });
      else expect(checkOf(v, "typecheck").state).toBe("passed");
    } else {
      expect(checkOf(v, "dependencies")).toMatchObject({
        state: "failed",
        says: expect.stringMatching(/dependency setup failed \(exit \d+\)/),
      });
      expect(checkOf(v, "typecheck")).toMatchObject({
        state: "not-run",
        reason: "blocked by dependencies",
      });
      expect(checkOf(v, "tests").state).toBe("not-run");
      linkCompiler();
      const retry = captureIo();
      expect(verify(dir, retry, { depth: "browser", json: true })).toBe(0);
      const recovered = JSON.parse(retry.stdout);
      expect(checkOf(recovered, "typecheck").state).toBe("passed");
      expect(checkOf(recovered, "browser").reason).toContain("sampleusers");
      expect(existsSync(join(dir, "pnpm-lock.yaml"))).toBe(false);
    }
  },
);

test("verify's dependency setup: a frozen install is asked for no publication time, a lock-less one keeps the rule (T4151)", () => {
  const RELAX = "pnpm_config_minimum_release_age_ignore_missing_time";
  for (const locked of [true, false]) {
    const dir = project();
    const bin = tempDir("smithable-verify-bin-");
    const log = join(bin, "installs.log");
    writeFileSync(
      join(bin, "pnpm"),
      `#!${process.execPath}\nconst fs = require('node:fs');\nif (process.argv[2] === 'install') {\n  fs.appendFileSync(${JSON.stringify(log)}, JSON.stringify([process.argv.slice(3), Object.keys(process.env)]) + '\\n');\n  fs.mkdirSync('node_modules/.bin', { recursive: true });\n  fs.writeFileSync('node_modules/.bin/tsc', '#!/bin/sh\\nexit 0\\n', { mode: 0o755 });\n}\n`,
      { mode: 0o755 },
    );
    vi.stubEnv("PATH", `${bin}${delimiter}${process.env.PATH}`);
    writeFileSync(
      join(dir, "package.json"),
      JSON.stringify({
        name: "verify-fixture",
        packageManager: STACK_PROFILE.packageManager,
        scripts: { typecheck: "tsc" },
        devDependencies: { demo: "1.0.0" },
      }),
    );
    if (locked) writeFileSync(join(dir, "pnpm-lock.yaml"), "lockfileVersion: '9.0'\n");
    writeFileSync(join(dir, ".gitignore"), "data\nnode_modules\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "smithable: a type check and its dependencies"]);
    try {
      verify(dir, captureIo(), { depth: "tests", json: true });
    } finally {
      vi.unstubAllEnvs();
    }
    const installs = readFileSync(log, "utf8")
      .split("\n")
      .filter(Boolean)
      .map((line) => JSON.parse(line) as [string[], string[]]);
    expect(installs.map(([args]) => args)).toEqual([
      [locked ? "--frozen-lockfile" : "--no-lockfile"],
    ]);
    expect(installs[0]?.[1].includes(RELAX)).toBe(locked);
  }
});

test("--record reuses a kept result's passed type check and tests", () => {
  const dir = project();
  // A type check that would leave a mark, were it run.
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ scripts: { typecheck: "node -e \"require('fs').writeFileSync('ran','')\"" } }),
  );
  writeFileSync(join(dir, ".gitignore"), "data\nran\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: a type check"]);
  const head = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const v = { ...unverified(head, env, "tests"), revision: head };
  setCheck(v, "spec", "passed", "ok");
  setCheck(v, "typecheck", "passed", "ok");
  setCheck(v, "tests", "passed", "ok");
  v.checks = v.checks.filter((check) => check.id !== "dependencies");
  keep(dir, v);
  const report = join(tempDir("smithable-report-"), "report.json");
  writeFileSync(
    report,
    JSON.stringify({ revision: head, status: "passed", steps: [{ status: "passed" }] }),
  );
  const io = captureIo();
  expect(verify(dir, io, { json: true, record: report })).toBe(0);
  expect(existsSync(join(dir, "ran"))).toBe(false);
  const recorded = JSON.parse(io.stdout);
  expect(checkOf(recorded, "browser").state).toBe("passed");
  expect(checkOf(recorded, "tests").state).toBe("passed");

  // A kept rule that does not hold is said, and keeps no report of the browser out.
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const check = { id: "kept", kind: "unit", state: "failed", says: "It does not hold." } as const;
  const engine = environment().engine;
  writeRules(dir, revision, "local", { run: "1", started: Date.now(), ended: true, engine, check });
  const again = captureIo();
  expect(verify(dir, again, { json: true, record: report })).toBe(1);
  const second = JSON.parse(again.stdout) as Verification;
  expect(checkOf(second, "browser").state).toBe("passed");
  expect(checkOf(second, "kept").state).toBe("failed");
});

test("of another engine's result only what the change itself did still counts", () => {
  const dir = project();
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ scripts: { typecheck: "node -e \"require('fs').writeFileSync('ran','')\"" } }),
  );
  writeFileSync(join(dir, ".gitignore"), "data\nran\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "smithable: a type check"]);
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const v = { ...unverified(revision, { ...env, engine: "0.0.0-older" }, "tests"), revision };
  for (const id of ["spec", "data", "dependencies", "typecheck", "tests"] as const)
    setCheck(v, id, "passed", `${id} by the older engine`);
  keep(dir, v);
  const states = () => {
    const io = captureIo();
    verify(dir, io, { json: true });
    const now = JSON.parse(io.stdout) as Verification;
    expect(now.environment.engine).toBe(env.engine);
    return Object.fromEntries(now.checks.map((c) => [c.id, c.state]));
  };
  expect(states()).toMatchObject({
    spec: "passed",
    data: "passed",
    typecheck: "not-run",
    tests: "not-run",
  });
  expect(existsSync(join(dir, "ran"))).toBe(false);
  // Written back as this engine's: a second look does not bring the older answers back.
  expect(states()).toMatchObject({ data: "passed", typecheck: "not-run", tests: "not-run" });
});

test("what the change did stands also when this engine refuses the spec", () => {
  const dir = project();
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\nmodels: 3\n");
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ scripts: { typecheck: "node -e \"require('fs').writeFileSync('ran','')\"" } }),
  );
  writeFileSync(join(dir, ".gitignore"), "data\nran\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "a spec this engine refuses"]);
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const v = { ...unverified(revision, { ...env, engine: "0.0.0-older" }, "change"), revision };
  for (const id of ["spec", "generate", "migrate", "data"] as const)
    setCheck(v, id, "passed", `${id} by the older engine`);
  setCheck(v, "outside", "not-run", "It sends mail.", { reason: "read before Apply" });
  keep(dir, v);
  for (let look = 0; look < 2; look++) {
    const io = captureIo();
    expect(verify(dir, io, { json: true })).toBe(1);
    const now = JSON.parse(io.stdout) as Verification;
    expect(checkOf(now, "spec").state).toBe("failed");
    expect(checkOf(now, "typecheck").reason).toBe("blocked by spec");
    for (const id of ["generate", "migrate", "data", "outside"] as const)
      expect(checkOf(now, id)).toEqual(checkOf(v, id));
  }
  // And a browser report is not recorded, with nothing of the app's run for it.
  const report = join(tempDir("smithable-report-"), "report.json");
  writeFileSync(
    report,
    JSON.stringify({ revision, status: "passed", steps: [{ status: "passed" }] }),
  );
  const io = captureIo();
  expect(verify(dir, io, { json: true, record: report })).toBe(1);
  const now = JSON.parse(io.stdout) as Verification;
  expect(checkOf(now, "typecheck").reason).toBe("blocked by spec");
  expect(checkOf(now, "browser").state).toBe("not-run");
  expect(existsSync(join(dir, "ran"))).toBe(false);
});

test("a browser report another engine made is refused; one that names none is taken", () => {
  const v = { ...unverified("a", env, "browser"), revision: "a" };
  const report = { revision: "a", status: "passed", steps: [{ status: "passed" }] };
  const by = (engine: string) => ({ ...report, environment: { where: "local", engine } });
  expect(browserFromReport(v, by("0.0.0-older"), "r.json")).toContain("0.0.0-older");
  expect(checkOf(v, "browser").state).toBe("not-run");
  expect(browserFromReport(v, by(env.engine), "r.json")).toBeUndefined();
  expect(browserFromReport(v, report, "r.json")).toBeUndefined();
  expect(checkOf(v, "browser").state).toBe("passed");
});

test("op --json prints the operation's result alone on stdout, its words on stderr", async () => {
  const dir = project();
  const io = captureIo();
  const code = await run(["op", "removeField", "Item", "nope", "--json", "--dir", dir], io);
  expect(code).toBe(1);
  const result = JSON.parse(io.stdout);
  expect(result).toMatchObject({ ok: false });
  expect(result.message).toContain("nope");
  expect(result.files).toBeUndefined();
  const v = result.verification;
  expect(v.revision).toBe("");
  expect(checkOf(v, "spec").state).toBe("failed");
  expect(io.stderr).toContain("nope");
  expect(existsSync(join(dir, "data/.smithable/verified"))).toBe(false);
  // Refused before it had a result: still one JSON document, with what it said.
  const unknown = captureIo();
  expect(await run(["op", "noSuchOperation", "--json", "--dir", dir], unknown)).toBe(2);
  expect(JSON.parse(unknown.stdout)).toMatchObject({ ok: false, diagnostics: [] });
  expect(JSON.parse(unknown.stdout).message).toContain('Unknown operation "noSuchOperation".');
  const bad = captureIo();
  expect(
    await run(["op", "removeField", "Item", "name", "--verify", "deep", "--dir", dir], bad),
  ).toBe(2);
});

test("over MCP a report is a file of the project, and a refusal quotes none of the file", () => {
  const dir = project();
  const outside = join(tempDir("smithable-outside-"), "token");
  writeFileSync(outside, "not-json-PRIVATE-TEXT");
  const io = captureIo();
  expect(verify(dir, io, { json: true, record: outside, inProject: true })).toBe(1);
  expect(io.stderr).toContain("not a JSON report among the project's files");
  expect(io.stderr).not.toContain("PRIVATE");
  // Inside the project too, a file that is no report is refused without its text.
  writeFileSync(join(dir, "..notes.json"), "{ PRIVATE-TEXT");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "notes"]);
  const inside = captureIo();
  expect(verify(dir, inside, { json: true, record: "..notes.json", inProject: true })).toBe(1);
  expect(inside.stderr).toContain("not a JSON report among the project's files");
  expect(inside.stderr).not.toContain("PRIVATE");
});

test("deep checks also run tests unrelated to the changed field and show their names in hosted Studio", async () => {
  const dir = project();
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const v = { ...unverified(revision, { ...env, where: "hosted" as const }, "tests"), revision };
  v.changed.fields.push("Item.name");
  for (const folder of ["src/custom", "src/generated/actions", "node_modules/.bin"])
    mkdirSync(join(dir, folder), { recursive: true });
  for (const file of ["custom/price", "generated/actions/send", "added", "generated/unrelated"])
    writeFileSync(join(dir, "src", `${file}.test.ts`), "");
  const bin = join(dir, "node_modules/.bin/vitest");
  writeFileSync(
    bin,
    `#!/usr/bin/env node
    const args = process.argv;
    const all = require("node:fs").existsSync("expect-all");
    if (all ? args.some(arg => arg.endsWith(".test.ts")) :
        !["src/custom/price.test.ts", "src/generated/actions/send.test.ts", "src/added.test.ts"].every(file => args.includes(file)) ||
        args.includes("src/generated/unrelated.test.ts")) process.exit(2);
    require("node:fs").writeFileSync(args[args.indexOf("--outputFile.json") + 1], JSON.stringify({
      numFailedTests: 1, numPassedTests: 2,
      testResults: [{name:"src/added.test.ts", status:"failed", assertionResults:[{title:"keeps the tax",status:"failed"}]}]
    }));
    process.exitCode = 1;
  `,
  );
  chmodSync(bin, 0o755);
  runDeeper(dir, v, false);
  expect(checkOf(v, "tests").says).toContain("keeps the tax (src/added.test.ts)");
  // Without an index Vitest gets no file filters, so the generated tests run too.
  writeFileSync(join(dir, "expect-all"), "");
  const noIndex = structuredClone(v);
  setCheck(noIndex, "tests", "not-run", "Not tried.");
  writeFileSync(join(dir, "smithable.yml"), "invalid: [");
  runDeeper(dir, noIndex, false);
  expect(checkOf(noIndex, "tests").says).toContain("keeps the tax (src/added.test.ts)");
  keep(dir, v);
  const json = vi.fn(() => true as const);
  vi.stubEnv("SMITHABLE_HOSTED_LEVEL", "normal");
  try {
    await changesRoutes(
      { dir } as StudioContext,
      {
        req: { method: "POST" },
        url: new URL("http://localhost/api/verified"),
        body: async () => ({ ids: [revision] }),
        json,
      } as unknown as Exchange,
    );
    expect(json).toHaveBeenCalledWith({
      [revision]: expect.objectContaining({
        checks: expect.arrayContaining([checkOf(v, "tests")]),
      }),
    });
  } finally {
    vi.unstubAllEnvs();
  }
});

test("a broken file is named without its output or paths outside the app", () => {
  const report = JSON.stringify({
    numFailedTests: 0,
    numPassedTests: 0,
    numFailedTestSuites: 1,
    testResults: [
      { name: "src/added.test.ts", status: "failed", message: "private" },
      { name: "../outside.test.ts", status: "failed" },
    ],
  });
  expect(testReport("/app", ["src/added.test.ts"], report, 1)).toEqual({
    ran: 0,
    failed: 0,
    broken: 1,
    failures: ["src/added.test.ts"],
  });
});

test("a broken file and a failed assertion both count in the same run", () => {
  const files = ["src/added.test.ts", "src/load.test.ts"];
  const report = testReport(
    "/app",
    files,
    JSON.stringify({
      numPassedTests: 1,
      numFailedTests: 1,
      numFailedTestSuites: 2,
      testResults: [
        {
          name: files[0],
          status: "failed",
          assertionResults: [{ title: "keeps tax", status: "failed" }],
        },
        { name: files[1], status: "failed", message: "private" },
      ],
    }),
    1,
  );
  expect(report).toEqual({
    ran: 2,
    failed: 1,
    broken: 1,
    failures: ["keeps tax (src/added.test.ts)", "src/load.test.ts"],
  });
  const result = testResult(2, 2, report);
  expect(result.says).toContain("1 test file could not run");
  expect(result.says).toContain("1 of 2 tests failed");
});

test("the test summary names at most three failures and the result keeps them all", () => {
  const failures = ["one", "two", "three", "four", "five"];
  const result = testResult(1, 1, { ran: 5, failed: 5, failures });
  expect(result.says).toBe("5 of 5 tests failed. one, two, three and 2 more.");
  expect(result.evidence?.failures).toEqual(failures);
  expect(testResult(1, 1, { ran: 3, failed: 3, failures: failures.slice(0, 3) }).says).toBe(
    "3 of 3 tests failed. one, two, three.",
  );
});

test("only a matching test run that started after the pending mark can answer", () => {
  const dir = project();
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const v = { ...unverified(revision, env, "change"), revision };
  const since = Date.now();
  const read = () => checkOf(readKept(dir, revision, "local") as Verification, "tests");
  const mark = (time: number, engine = env.engine) => {
    setCheck(v, "tests", "not-run", "Checking now.", { evidence: { pendingSince: time } });
    keep(dir, { ...v, environment: { ...env, engine } });
  };
  const ended = {
    run: "earlier",
    started: since - 1,
    ended: true,
    engine: env.engine,
    check: { ...checkOf(v, "tests"), state: "passed" as const, says: "An earlier pass." },
  };
  mark(since - RULES_MOST);
  expect(read().says).toContain("have not run for this change");
  writeRules(dir, revision, "local", ended);
  mark(since);
  expect(read().evidence?.pendingSince).toBe(since);
  const pending = captureIo();
  verify(dir, pending, {});
  expect(pending.stdout).toContain("Checking now.");
  mark(since - 1, "older");
  expect(read().evidence?.pendingSince).toBeUndefined();
  expect(read().says).toContain("have not run for this change");
  const older = captureIo();
  verify(dir, older, {});
  expect(older.stdout).toContain("have not run for this change");
  mark(since - RULES_MOST);
  writeRules(dir, revision, "local", { ...ended, ended: false });
  expect(read().evidence?.pendingSince).toBe(since - RULES_MOST);
  mark(since - 2 * RULES_MOST);
  writeRules(dir, revision, "local", { ...ended, started: since - 2 * RULES_MOST, ended: false });
  expect(read().evidence?.pendingSince).toBeUndefined();
  expect(read().says).toContain("have not run for this change");
  writeRules(dir, revision, "local", ended);
  expect(read().says).toBe("An earlier pass.");
  expect(notPassedLines(readKept(dir, revision, "local") as Verification)).toContain(
    "Other tests have not run.",
  );
});

test("verify explains a missing change result while keeping the reasons already recorded", () => {
  const dir = project();
  const revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
  const v = { ...unverified(revision, env, "change"), revision };
  for (const id of ["generate", "migrate", "data"] as const) setCheck(v, id, "not-run", "Not run.");
  setCheck(v, "outside", "not-run", "Not tried.", { reason: "read before Apply" });
  keep(dir, v);
  const io = captureIo();
  expect(verify(dir, io, { json: true })).toBe(0);
  const now = JSON.parse(io.stdout) as Verification;
  expect(checkOf(now, "outside").reason).toBe("read before Apply");
  for (const id of ["generate", "migrate", "data"] as const)
    expect(checkOf(now, id).reason).toContain("no result from one");
});
