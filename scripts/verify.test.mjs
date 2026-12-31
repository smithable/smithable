import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const verify = readFileSync(fileURLToPath(new URL("./verify.sh", import.meta.url)), "utf8");
const biomeBin = fileURLToPath(new URL("../node_modules/.bin/biome", import.meta.url));
// Without the caller's Git variables, and without verify.sh's own switches: these tests run inside
// `VERIFY_SNAPSHOT=1 scripts/verify.sh` too, where an inherited switch changed what each run did.
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") && !k.startsWith("VERIFY_")),
);

// verify.sh in a repository of its own, with pnpm, the gate and the marker standing in.
function run(
  changed,
  {
    gate = 0,
    build = 0,
    vitest = 0,
    commit = false,
    main = true,
    step,
    held = true,
    args = ["--lint"],
    base,
    text = "x\n",
    biome = false,
    biomeStatus = 0,
    envx = {},
    extra = [],
    exec = [],
    node = String(process.versions.node.split(".")[0]),
    modules = "own",
  } = {},
) {
  const dir = mkdtempSync(join(tmpdir(), "smithable-verify-"));
  try {
    const write = (file, text, mode = 0o644) => {
      mkdirSync(dirname(join(dir, file)), { recursive: true });
      writeFileSync(join(dir, file), text, { mode });
    };
    const git = (...args) =>
      assert.equal(
        spawnSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args], { env })
          .status,
        0,
        args.join(" "),
      );
    write("scripts/verify.sh", verify, 0o755);
    write("scripts/gate.sh", `#!/bin/sh\nexit ${gate}\n`, 0o755);
    write(
      "scripts/mark-verified.sh",
      '#!/bin/sh\nif [ "$1" = --lint ]; then echo marked >> calls; elif [ "$1" != --tree ]; then echo marked-tests >> calls; fi\necho tree\n',
      0o755,
    );
    write(
      "scripts/load-wait.sh",
      readFileSync(fileURLToPath(new URL("./load-wait.sh", import.meta.url)), "utf8"),
    );
    write("scripts/embed.mjs", "");
    // What verify.sh asks for first (T4195): CI's Node major, and this worktree's own node_modules with Biome in it.
    if (node) write(".node-version", `${node}\n`);
    if (modules === "own") write("node_modules/.bin/biome", "", 0o755);
    if (modules === "link") {
      write("elsewhere/.bin/biome", "", 0o755);
      symlinkSync(join(dir, "elsewhere"), join(dir, "node_modules"));
    }
    write("scripts/slow-tests.txt", "packages/cli/src/slow.test.ts  a slow one\n");
    // The gate's own folder, so that what runs on this machine does not reach the test.
    write("gate-home/.gate-lock", "");
    if (step) write("gate-home/.gate-lock.step", `${step}\n`);
    write(
      "bin/pnpm",
      `#!/bin/sh
echo "$*" >> calls
echo "$1 $(nice) \${BIOME_THREADS:-all}" >> priority
echo "\${PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN:-unset}" >> deps
if [ "$1" = exec ] && [ "$2" = biome ]; then
  shift 5
  printf '%s\\0' "$@" >> biome-args
  printf '\\0' >> biome-args
  exit ${biomeStatus}
fi
[ "$1" != build ] || exit ${build}
[ "$1" != exec ] || exit ${vitest}
`,
      0o755,
    );
    write("packages/cli/src/from.test.ts", 'await create(dir, quiet, "barbers", {});\n');
    write("packages/cli/src/other.test.ts", "// nothing from a starter\n");
    write(".gitignore", "calls\npriority\ndeps\nbiome-args\ngate-home\nloadavg\n");
    // biome: the real Biome answers `pnpm exec biome` and `pnpm lint`, over files of the test's own (T2821).
    if (biome) {
      write("biome.json", '{"vcs":{"enabled":true,"clientKind":"git","useIgnoreFile":true}}');
      write(
        "bin/pnpm",
        `#!/bin/sh\necho "$*" >> calls\nif [ "$1" = exec ] && [ "$2" = biome ]; then shift 2; exec "${biomeBin}" "$@"; fi\n[ "$1" != lint ] || exec "${biomeBin}" check .\n`,
        0o755,
      );
    }
    for (const [file, content] of extra) write(file, content, exec.includes(file) ? 0o755 : 0o644);
    if (base) write("package.json", base);
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "main");
    if (main) git("update-ref", "refs/remotes/origin/main", "HEAD");
    const changes = Array.isArray(changed) ? changed : [changed];
    for (const file of changes) write(file, text);
    if (commit) {
      git("add", "--", ...changes);
      git("commit", "-qm", "branch");
    }
    // A low load of its own, so no run waits on the machine's real load; the wait test overrides it (T2997).
    const lowLoad = join(dir, "loadavg");
    write("loadavg", "0.00 0.00 0.00 1/1 1\n");
    const command = ["bash", "scripts/verify.sh", ...args];
    if (step && held) command.unshift("flock", "gate-home/.gate-lock");
    const r = spawnSync(command[0], command.slice(1), {
      cwd: dir,
      env: {
        ...env,
        PATH: `${join(dir, "bin")}:${env.PATH}`,
        GATE_HOME: join(dir, "gate-home"),
        GATE_LOADAVG: lowLoad,
        GATE_LOAD_POLL: "1",
        ...envx,
      },
      encoding: "utf8",
    });
    const priority = join(dir, "priority");
    const deps = join(dir, "deps");
    const calls = join(dir, "calls");
    return {
      status: r.status,
      out: r.stdout,
      err: r.stderr,
      deps: existsSync(deps) ? readFileSync(deps, "utf8").trim().split("\n") : [],
      priority: existsSync(priority) ? readFileSync(priority, "utf8").trim().split("\n") : [],
      biomeBatches: existsSync(join(dir, "biome-args"))
        ? readFileSync(join(dir, "biome-args"), "utf8")
            .split("\0\0")
            .filter(Boolean)
            .map((batch) => batch.split("\0"))
        : [],
      calls: existsSync(calls)
        ? readFileSync(calls, "utf8")
            .trim()
            .split("\n")
            .map((c) => c.split(" --exclude packages/cli/src/slow.test.ts").join(""))
        : [],
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test("kit templates select the generation snapshot and explain how to refresh it on failure", () => {
  const changed = "packages/adapter-tanstack/templates/kit/Dashboard.tsx";
  const snapshotTest = "packages/adapter-tanstack/src/generate.test.ts";
  const options = { args: [], extra: [[snapshotTest, "// snapshot test\n"]] };
  const passed = run(changed, options);
  assert.equal(passed.status, 0, passed.err);
  assert.match(
    passed.out,
    /kit templates or snapshots changed: running the generated-code snapshot test/,
  );
  assert.deepEqual(
    passed.calls.filter((call) => call.startsWith("exec vitest")),
    [`exec vitest run --maxWorkers=4 ${snapshotTest}`],
  );
  assert.ok(passed.calls.includes("marked-tests"));
  const failed = run(changed, { ...options, vitest: 1 });
  assert.equal(failed.status, 1);
  assert.ok(failed.err.includes(`pnpm exec vitest run ${snapshotTest} -u`));
  assert.ok(!failed.calls.includes("marked-tests"));
});

test("--lint builds for a Studio or example change, and leaves the starter tests to CI by name (T5220)", () => {
  assert.deepEqual(run("docs/a.md").calls, ["lint", "marked"]);
  assert.deepEqual(run("apps/studio/src/a.ts").calls, ["lint", "build", "marked"]);
  const example = run("examples/barbers/smithable.yml");
  assert.deepEqual(example.calls, [
    "lint",
    "build",
    "exec vitest run packages/core/src/spec.test.ts",
    "marked",
  ]);
  assert.match(
    example.out,
    /starter are left to CI's units job: packages\/cli\/src\/from\.test\.ts\n/,
  );
  // CI's units run every test, divided with no path and no filter, so those too.
  const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
  const units = ci.split(/\n {2}(?=[\w-]+:\n)/).find((job) => job.startsWith("units-part:"));
  assert.match(units, /\n {6}- run: pnpm test --shard=\$\{\{ matrix\.part \}\}\/\S+ \S+ \}\}\n/);
});

test("a changed example spec runs core's example snapshots", () => {
  const result = run("examples/crm/smithable.yml", { args: [] });
  assert.equal(result.status, 0, result.stderr);
  assert.ok(result.calls.includes("exec vitest run --maxWorkers=4 packages/core/src/spec.test.ts"));
  assert.ok(!result.calls.includes("marked-tests"));
});

test("--lint compares the committed schemas when core changed, with no build", () => {
  const schema = "exec vitest run packages/core/src/schema.test.ts -t committed schema file";
  assert.deepEqual(run("packages/core/src/ux.ts").calls, ["lint", schema, "marked"]);
  assert.deepEqual(run("packages/core/schema/smithable.ux.schema.json", { gate: 1 }).calls, [
    "lint",
    schema,
    "marked",
  ]);
  assert.deepEqual(run("packages/core/package.json").calls, ["lint", schema, "marked"]);
  const stale = run("packages/core/src/ux.ts", { vitest: 1 });
  assert.notEqual(stale.status, 0);
  assert.deepEqual(stale.calls, ["lint", schema]);
  // -t with a name no test has runs nothing and passes.
  assert.match(
    readFileSync(new URL("../packages/core/src/schema.test.ts", import.meta.url), "utf8"),
    /test\("the committed schema file is up to date/,
  );
});

test("--lint leaves the schemas to CI while Studio's walk runs, and still leaves its record (T3647)", () => {
  const guard = (why) => ({
    extra: [["scripts/walk-guard.mjs", `export const walkRunning = () => ${why};\n`]],
  });
  const beside = run("packages/core/src/ux.ts", guard('"a walk"'));
  assert.equal(beside.status, 0, beside.err);
  assert.deepEqual(beside.calls, ["lint", "marked"]);
  assert.match(beside.out, /Studio's walk runs.*left to CI/);
  assert.equal(run("packages/core/src/ux.ts", guard("undefined")).calls.length, 3);
  // A walk outside the queue: the gate says it is idle.
  for (const changed of ["examples/barbers/smithable.yml", "apps/studio/src/a.ts"]) {
    const unqueued = run(changed, { ...guard('"a walk"'), gate: 0 });
    assert.equal(unqueued.status, 0, unqueued.err);
    assert.deepEqual(unqueued.calls, ["lint", "marked"]);
    assert.match(unqueued.out, /the build and the starter tests are left to CI/);
  }
});

test("CLAUDE.md names the lint that leaves the push hook's record, the one the hook asks for (T3542)", () => {
  const text = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
  assert.match(text("CLAUDE.md"), /Before a push,? `scripts\/verify\.sh --lint`/);
  assert.match(text(".githooks/pre-push"), /scripts\/verify\.sh --lint/);
});

test("--lint gives no marker when the build fails, and leaves both to CI beside a gate", () => {
  const failed = run("apps/studio/src/a.ts", { build: 2 });
  assert.notEqual(failed.status, 0);
  assert.deepEqual(failed.calls, ["lint", "build"]);
  assert.deepEqual(run("examples/a.yml", { gate: 1 }).calls, ["lint", "marked"]);
});

test("--lint sees committed changes, and runs both checks with no origin/main", () => {
  assert.deepEqual(run("apps/studio/src/a.ts", { commit: true }).calls, [
    "lint",
    "build",
    "marked",
  ]);
  assert.deepEqual(run("docs/a.md", { main: false }).calls.slice(1, 3), [
    "exec vitest run packages/core/src/schema.test.ts -t committed schema file",
    "build",
  ]);
});

test("--lint gives no marker when an example's build or the idle check fails", () => {
  for (const opts of [{ build: 2 }, { gate: 2 }]) {
    const failed = run("examples/a.yml", opts);
    assert.notEqual(failed.status, 0);
    assert.ok(!failed.calls.includes("marked"), failed.calls.join());
  }
});

test("lint and build give way only while a gate is in a browser step", () => {
  const of = (opts) => run("apps/studio/src/a.ts", opts).priority;
  const usual = of({});
  assert.deepEqual(of({ step: "studio" }), ["lint 19 2", "build 19 2"]);
  // Another step, and a name a stopped gate left with no lock held, change nothing.
  assert.deepEqual(of({ step: "units" }), usual);
  assert.deepEqual(of({ step: "studio", held: false }), usual);
});

test("the unit tests are the test files the change touched, never a package's whole tests (T3223)", () => {
  const vitest = (r) => r.calls.filter((c) => c.startsWith("exec vitest run"));
  const units = (changed, opts) => vitest(run(changed, { args: [], ...opts }));
  const snapshotTest = "packages/adapter-tanstack/src/generate.test.ts";
  // A source file, a package's own file, a shared file, a document: no unit tests. Lint's marker
  // always; the end marker only outside packages/ and examples/, where the gate's plan does not
  // ask for the generated-code snapshot.
  for (const [file, end] of [
    ["packages/cli/src/a.ts", false],
    ["packages/cli/package.json", false],
    ["pnpm-lock.yaml", true],
    ["vitest.config.ts", true],
    ["docs/a.md", true],
  ]) {
    const r = run(file, { args: [] });
    assert.equal(r.status, 0, file);
    assert.deepEqual(vitest(r), [], file);
    assert.match(r.out, /verify: no test file of the change to run: no unit tests/, file);
    assert.ok(r.calls.includes("marked"), `${file}: ${r.calls.join()}`);
    assert.equal(r.calls.includes("marked-tests"), end, `${file}: ${r.calls.join()}`);
    if (!end) assert.match(r.out, /lint's marker is written, the end marker is not/, file);
  }
  // A touched test file runs, alone; in an app too, with the caller's workers.
  const one = run("packages/cli/src/a.test.ts", { args: [] });
  assert.deepEqual(vitest(one), ["exec vitest run --maxWorkers=4 packages/cli/src/a.test.ts"]);
  assert.ok(!one.calls.includes("marked-tests"), "a package's test is not the snapshot's");
  const app = run("apps/studio/src/builder/b.test.ts", { args: ["--maxWorkers=4"] });
  assert.deepEqual(vitest(app), [
    "exec vitest run --maxWorkers=4 apps/studio/src/builder/b.test.ts",
  ]);
  assert.ok(app.calls.includes("marked-tests"), app.calls.join());
  // Four workers unless asked (T3219), two beside a running or waiting gate whatever was asked.
  assert.deepEqual(vitest(run("packages/cli/src/a.test.ts", { args: ["--maxWorkers=1"] })), [
    "exec vitest run --maxWorkers=1 packages/cli/src/a.test.ts",
  ]);
  assert.deepEqual(vitest(run("packages/cli/src/a.test.ts", { args: [], gate: 1 })), [
    "exec vitest run --maxWorkers=2 packages/cli/src/a.test.ts",
  ]);
  // The kebab spelling joined with = is a workers setting too: no second limit is added.
  assert.deepEqual(vitest(run("packages/cli/src/a.test.ts", { args: ["--max-workers=1"] })), [
    "exec vitest run --max-workers=1 packages/cli/src/a.test.ts",
  ]);
  assert.deepEqual(
    vitest(run("packages/cli/src/a.test.ts", { args: ["--max-workers=8", "-t", "x"], gate: 1 })),
    ["exec vitest run --maxWorkers=2 -t x packages/cli/src/a.test.ts"],
  );
  // A workers setting apart from its value, and a `--`, are refused before anything runs (exit 2).
  for (const args of [["--maxWorkers", "3"], ["--max-workers", "3"], ["--"], ["--maxWorkers"]]) {
    for (const gate of [0, 1]) {
      const r = run("packages/cli/src/a.test.ts", { args, gate });
      assert.equal(r.status, 2, `${args.join(" ")} gate ${gate}`);
      assert.deepEqual(vitest(r), [], args.join(" "));
      assert.ok(!r.calls.includes("marked-tests"), args.join(" "));
    }
  }
  // A committed change counts as an uncommitted one does.
  assert.deepEqual(units("packages/cli/src/a.test.ts", { commit: true }), [
    "exec vitest run --maxWorkers=4 packages/cli/src/a.test.ts",
  ]);
  // A touched snapshot runs the test beside it; one whose test is not there runs nothing.
  assert.deepEqual(units("packages/cli/src/__snapshots__/from.test.ts.snap"), [
    "exec vitest run --maxWorkers=4 packages/cli/src/from.test.ts",
  ]);
  assert.deepEqual(units("packages/cli/src/__snapshots__/gone.test.ts.snap"), []);
  // The generated-code snapshot's own test gives the end marker: when the change touched the
  // snapshot, and when the caller asks for it beside any change.
  const extra = [[snapshotTest, "// the snapshot's test\n"]];
  const touched = run("packages/adapter-tanstack/src/__snapshots__/generate.test.ts.snap", {
    args: [],
    extra,
  });
  assert.deepEqual(vitest(touched), [`exec vitest run --maxWorkers=4 ${snapshotTest}`]);
  assert.ok(touched.calls.includes("marked-tests"), touched.calls.join());
  const shard = run(
    "packages/adapter-tanstack/src/__snapshots__/generated/src/routes/index.tsx.snap",
    {
      args: [],
      extra,
    },
  );
  assert.deepEqual(vitest(shard), [`exec vitest run --maxWorkers=4 ${snapshotTest}`]);
  assert.ok(shard.calls.includes("marked-tests"), shard.calls.join());
  const asked = run("packages/cli/src/a.ts", { args: [], extra, envx: { VERIFY_SNAPSHOT: "1" } });
  assert.deepEqual(vitest(asked), [`exec vitest run --maxWorkers=4 ${snapshotTest}`]);
  assert.ok(asked.calls.includes("marked-tests"), asked.calls.join());
  // A test on the slow list stays CI's, by its whole path: one only named in a reason runs. A
  // script's own test is lint's.
  assert.deepEqual(units("packages/cli/src/slow.test.ts"), []);
  assert.deepEqual(
    units("packages/cli/src/a.test.ts", {
      extra: [
        [
          "scripts/slow-tests.txt",
          "packages/cli/src/slow.test.ts  slower than packages/cli/src/a.test.ts  by far\n",
        ],
      ],
    }),
    ["exec vitest run --maxWorkers=4 packages/cli/src/a.test.ts"],
  );
  assert.deepEqual(units("scripts/x.test.ts"), []);
  // A failing run gives no end marker.
  const marks = (opts) => run("apps/studio/src/a.test.ts", opts).calls.includes("marked-tests");
  assert.ok(marks({ args: [] }));
  assert.ok(!marks({ args: [], vitest: 1 }));
  // No origin/main: the changed files cannot be listed, so no unit tests and no end marker; lint
  // has read the whole tree and its marker is written.
  const noMain = run("apps/studio/src/a.test.ts", { args: [], main: false });
  assert.equal(noMain.status, 0);
  assert.match(
    noMain.out,
    /verify: the changed files cannot be listed: no unit tests and no end marker/,
  );
  assert.doesNotMatch(noMain.out, /the generated-code snapshot's test did not run here/);
  assert.deepEqual(vitest(noMain), []);
  assert.ok(noMain.calls.includes("lint"), noMain.calls.join());
  assert.ok(noMain.calls.includes("marked"), noMain.calls.join());
  assert.ok(!noMain.calls.includes("marked-tests"), noMain.calls.join());
  // A filtering argument gives no end marker; the = form of the workers keeps it.
  assert.ok(!marks({ args: ["-t", "x"] }));
  assert.ok(!marks({ args: ["123.test.ts"] }));
  assert.ok(!marks({ args: ["--dir=apps/studio"] }));
  assert.ok(!marks({ args: ["--maxWorkers", "4"] }));
  assert.ok(!marks({ args: ["--shard=1/2"] }));
  assert.ok(!marks({ args: ["apps/studio/src/b.test.ts"] }));
  assert.ok(marks({ args: ["--maxWorkers=4"] }));
  // The kebab spelling keeps it too.
  assert.ok(marks({ args: ["--max-workers=1"] }));
  // A name Git would quote is still read: an accent, a double quote.
  assert.deepEqual(units("packages/cli/src/café.test.ts"), [
    "exec vitest run --maxWorkers=4 packages/cli/src/café.test.ts",
  ]);
  assert.deepEqual(units('packages/cli/src/a"b.test.ts'), [
    'exec vitest run --maxWorkers=4 packages/cli/src/a"b.test.ts',
  ]);
});

// A fault Biome finds: a debugger statement.
const bad = "debugger;\n";
const lintBase = JSON.stringify({ scripts: { lint: "biome check . && true" } });

test("--lint batches long changed lists without splitting paths or marking a failed batch", () => {
  const files = [
    '-space " café\n.js',
    ...Array.from({ length: 650 }, (_, i) => `dir/${i}-${"a".repeat(220)}.js`),
  ];
  const passed = run(files, { base: lintBase });
  assert.equal(passed.status, 0, passed.err);
  assert.ok(passed.biomeBatches.length > 1, "Biome should receive more than one batch");
  assert.deepEqual(passed.biomeBatches.flat().sort(), files.map((file) => `./${file}`).sort());
  assert.ok(passed.calls.includes("marked"));
  const failed = run(files, { base: lintBase, biomeStatus: 1 });
  assert.notEqual(failed.status, 0);
  assert.ok(!failed.calls.includes("marked"));
});

test("--lint's Biome reads only the files changed against origin/main, committed or not (T2821, T3226)", () => {
  const extra = [["old.js", bad]];
  const opts = { biome: true, extra, base: lintBase, commit: true };
  const named = "exec biome check --files-ignore-unknown=true --no-errors-on-unmatched ./new.js";
  const clean = run("new.js", { ...opts, text: "export const a = 1;\n" });
  assert.equal(clean.status, 0, "a fault in an unchanged file does not stop it");
  assert.ok(clean.calls.includes(named), clean.calls.join("|"));
  assert.ok(clean.calls.includes("marked"), clean.calls.join("|"));
  assert.ok(!clean.calls.includes("lint"));
  const faulty = run("new.js", { ...opts, text: bad });
  assert.notEqual(faulty.status, 0, "a fault in a changed file stops it");
  // The marker is for the working copy: a fault not yet committed stops it too, in a new file and
  // in a changed one, and writes no marker.
  const fresh = run("new.js", { ...opts, commit: false, text: bad });
  assert.notEqual(fresh.status, 0, "a fault in a new file that is not committed stops it");
  assert.ok(fresh.calls.includes(named), fresh.calls.join("|"));
  assert.ok(!fresh.calls.includes("marked"), fresh.calls.join("|"));
  const edited = run("old.js", {
    ...opts,
    extra: [["old.js", "export const a = 1;\n"]],
    commit: false,
    text: bad,
  });
  assert.notEqual(edited.status, 0, "a fault in an edit that is not committed stops it");
  assert.ok(!edited.calls.includes("marked"), edited.calls.join("|"));
});

test("--lint passes when no changed file is one Biome reads (T2821)", () => {
  const r = run("docs/a.md", { biome: true, base: lintBase, commit: true, text: "# a\n" });
  assert.equal(r.status, 0);
  assert.ok(
    r.calls.includes(
      "exec biome check --files-ignore-unknown=true --no-errors-on-unmatched ./docs/a.md",
    ),
    r.calls.join("|"),
  );
});

test("--lint runs the whole of pnpm lint, and says so, when origin/main is not there (T2821)", () => {
  const r = run("new.js", {
    biome: true,
    main: false,
    extra: [["old.js", bad]],
    base: lintBase,
    commit: true,
    text: "export const a = 1;\n",
  });
  assert.notEqual(r.status, 0, "the whole tree is read: old.js fails");
  assert.match(r.out, /verify: lint on the whole tree/);
  assert.ok(r.calls.includes("lint"));
});

test("a full run waits for the load to fall below the cores, no longer than VERIFY_LOAD_WAIT, and not at 0 (T2821)", () => {
  const loadavg = join(tmpdir(), `smithable-verify-load-${process.pid}`);
  writeFileSync(loadavg, "999.00 1.00 1.00 1/100 1\n");
  try {
    const envx = { GATE_LOADAVG: loadavg, GATE_LOAD_POLL: "1" };
    const wait = run("docs/a.md", { args: [], envx: { ...envx, VERIFY_LOAD_WAIT: "2" } });
    assert.match(
      wait.out,
      /verify: load 999.00 on \d+ cores: waiting for it to fall below the cores, 2 seconds at most/,
    );
    assert.match(wait.out, /verify: went on after \d+ seconds, load 999.00\./);
    assert.equal(wait.status, 0);
    const off = run("docs/a.md", { args: [], envx: { ...envx, VERIFY_LOAD_WAIT: "0" } });
    assert.doesNotMatch(off.out, /waiting for it to fall/);
    const lint = run("docs/a.md", { envx });
    assert.doesNotMatch(lint.out, /waiting for it to fall/, "--lint does not wait");
  } finally {
    rmSync(loadavg, { force: true });
  }
});

test("verify.sh takes fnm's Node of CI's major when the shell has another (T5981)", () => {
  const major = Number(process.versions.node.split(".")[0]);
  const fnm = mkdtempSync(join(tmpdir(), "smithable-fnm-"));
  try {
    // A node that says it is the next major and otherwise is this one; the newest of two is taken.
    for (const version of ["9.0", "10.0"]) {
      const bin = join(fnm, "node-versions", `v${major + 1}.${version}`, "installation", "bin");
      mkdirSync(bin, { recursive: true });
      writeFileSync(
        join(bin, "node"),
        `#!/bin/sh\ncase "$2" in *versions.node*) echo ${major + 1} ;; *) exec "${process.execPath}" "$@" ;; esac\n`,
        { mode: 0o755 },
      );
    }
    // A newer one whose binary is gone is passed over.
    const broken = join(fnm, "node-versions", `v${major + 1}.11.0`, "installation", "bin");
    mkdirSync(broken, { recursive: true });
    symlinkSync(join(fnm, "gone"), join(broken, "node"));
    const r = run("packages/cli/src/a.ts", { node: String(major + 1), envx: { FNM_DIR: fnm } });
    assert.equal(r.status, 0, r.err);
    assert.match(
      r.out,
      new RegExp(`runs Node ${major}: using Node ${major + 1} from .*v${major + 1}\\.10\\.0`),
    );
  } finally {
    rmSync(fnm, { recursive: true, force: true });
  }
});

test("verify.sh asks first for CI's Node major and a worktree's own node_modules, and names the fix (T4195)", () => {
  const major = Number(process.versions.node.split(".")[0]);
  // No fnm folder to take another Node from.
  const other = run("packages/cli/src/a.ts", {
    node: String(major + 1),
    envx: { FNM_DIR: "/nonexistent" },
  });
  assert.equal(other.status, 1);
  assert.match(
    other.err,
    new RegExp(
      `runs Node ${major}, CI and .node-version say ${major + 1}: put Node ${major + 1} first on PATH`,
    ),
  );
  assert.deepEqual(other.calls, [], "nothing ran");
  const none = run("packages/cli/src/a.ts", { modules: "none" });
  assert.equal(none.status, 1);
  assert.match(
    none.err,
    /no node_modules of its own[\s\S]*"pnpm install --frozen-lockfile"[\s\S]*scripts\/prepare-worktree-deps\.sh/,
  );
  assert.deepEqual(none.calls, [], "nothing ran, and no install was tried");
  const link = run("packages/cli/src/a.ts", { modules: "link" });
  assert.equal(link.status, 1);
  assert.match(link.err, /link to another checkout's/);
  assert.deepEqual(link.calls, []);
  const same = run("packages/cli/src/a.ts");
  assert.equal(same.status, 0, same.err);
  // a version file with a v and a full version still names its major
  assert.equal(run("packages/cli/src/a.ts", { node: `v${major}.1.2` }).status, 0);
  // a repository with no .node-version (an older checkout) is not refused for it
  assert.equal(run("packages/cli/src/a.ts", { node: "" }).status, 0);
});

test("verify.sh never lets pnpm install: its own setting overrides an inherited one (T4195)", () => {
  for (const inherited of ["install", "prompt", "warn", "error", "false"]) {
    const r = run("packages/cli/src/a.ts", {
      envx: { PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN: inherited },
    });
    assert.equal(r.status, 0, r.err);
    assert.ok(r.deps.length > 0 && r.deps.every((d) => d === "false"), `${inherited}: ${r.deps}`);
  }
});

// The worktrees share one gate folder. The selected lint phase stops at a stub until released.
async function places(body, { scripts = false } = {}) {
  const root = mkdtempSync(join(tmpdir(), "smithable-places-"));
  const write = (file, text, mode = 0o644) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text, { mode });
  };
  const clean = Object.fromEntries(Object.entries(env).filter(([k]) => k !== "CI"));
  const runs = [];
  const start = (name, scriptChange = scripts) => {
    const dir = join(root, name);
    write(`${name}/scripts/verify.sh`, verify, 0o755);
    write(`${name}/scripts/gate.sh`, "#!/bin/sh\nexit 0\n", 0o755);
    write(
      `${name}/scripts/mark-verified.sh`,
      `#!/bin/sh\n[ "$1" != --lint ] || touch "${root}/${name}.marked"\necho tree\n`,
      0o755,
    );
    write(`${name}/scripts/embed.mjs`, "");
    write(`${name}/node_modules/.bin/biome`, "", 0o755);
    const hold = `echo $$ > "${root}/${name}.stub"
while [ ! -e "${root}/${name}.release" ] && [ -d "${root}" ]; do sleep 0.2; done
`;
    write(`${name}/bin/pnpm`, `#!/bin/sh\n${scripts ? "exit 0\n" : hold}`, 0o755);
    if (scripts) {
      write(
        `${name}/package.json`,
        JSON.stringify({
          scripts: { lint: "biome check . && true && node --test scripts/a.test.mjs" },
        }),
      );
      write(
        `${name}/bin/node`,
        `#!/bin/sh
[ "$1" = --test ] || exec "${process.execPath}" "$@"
echo "$(nice) $*" > "${root}/${name}.args"
${hold}`,
        0o755,
      );
    }
    // A commit that origin/main names too: nothing is changed, so --lint is the lint alone.
    for (const args of [
      ["init", "-q"],
      ["add", "-A"],
      ["commit", "-qm", "main"],
      ["update-ref", "refs/remotes/origin/main", "HEAD"],
    ]) {
      const git = ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@t", ...args];
      assert.equal(spawnSync("git", git, { env: clean }).status, 0, args.join(" "));
    }
    if (scripts) write(`${name}/${scriptChange ? "scripts/changed.mjs" : "docs/changed.md"}`, "");
    const child = spawn("bash", ["scripts/verify.sh", "--lint"], {
      cwd: dir,
      env: {
        ...clean,
        PATH: `${join(dir, "bin")}:${clean.PATH}`,
        GATE_HOME: root,
        SESSION: name,
        VERIFY_LINT_POLL: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    });
    const run = { child, out: "", done: new Promise((ok) => child.on("exit", ok)) };
    child.stdout.on("data", (d) => {
      run.out += d;
    });
    child.stderr.on("data", (d) => {
      run.out += d;
    });
    runs.push(run);
    return run;
  };
  const until = async (what) => {
    // Long: this runs beside everything else a machine does; it ends the moment the thing is there.
    for (let i = 0; i < 1200 && !what(); i++) await new Promise((ok) => setTimeout(ok, 100));
    assert.ok(what(), `not reached: ${runs.map((r) => r.out).join("|")}`);
  };
  // The stub's file is there before its number is in it.
  const stub = (name) => join(root, `${name}.stub`);
  const linting = (name) =>
    existsSync(stub(name)) && readFileSync(stub(name), "utf8").endsWith("\n");
  try {
    const a = start("a");
    if (scripts) {
      await until(() => linting("a"));
      const b = start("b");
      await until(() => b.out.includes("waiting for script tests"));
      assert.match(b.out, /held by: a in .*\(pid \d+/);
      assert.ok(!linting("b"), "script tests cannot start beside another runner");
      assert.equal(
        readFileSync(join(root, "a.args"), "utf8").trim(),
        "19 --test --test-concurrency=2 scripts/a.test.mjs",
      );
      await body({ a, b, root, write, until, linting, start });
      return;
    }
    const b = start("b");
    await until(() => linting("a") && linting("b"));
    const c = start("c");
    await until(() => c.out.includes("waiting for one of the 2 lint places"));
    assert.match(c.out, /held by: .*\ba in .*/);
    assert.ok(!linting("c"), "the third run does not lint while both places are held");
    await body({ a, b, c, root, write, until, linting });
  } finally {
    for (const name of ["a", "b", "c"]) write(`${name}.release`, "");
    await Promise.all(runs.map((r) => r.done));
    rmSync(root, { recursive: true, force: true });
  }
}

// Without flock (macOS) there is no queue to test.
const skip = spawnSync("flock", ["--version"]).status !== 0;

test("a third lint run waits its turn, says who holds the places, and finishes", { skip }, () =>
  places(async ({ a, c, write, until, linting }) => {
    write("a.release", "");
    await a.done;
    await until(() => linting("c"));
    write("c.release", "");
    assert.equal(await c.done, 0, c.out);
  }),
);

test("a killed run frees its place though its child lives on", { skip }, () =>
  places(async ({ a, root, until, linting }) => {
    const stub = Number(readFileSync(join(root, "a.stub"), "utf8"));
    a.child.kill("SIGKILL");
    await until(() => linting("c"));
    assert.doesNotThrow(() => process.kill(stub, 0), "the killed run's child is still there");
  }),
);

test(
  "script tests serialize, leave ordinary lint places free, and mark only after success",
  { skip },
  () =>
    places(
      async ({ a, b, root, write, until, linting, start }) => {
        const marked = (name) => existsSync(join(root, `${name}.marked`));
        assert.ok(!marked("a") && !marked("b"));
        const docs = start("c", false);
        await until(() => marked("c"));
        assert.equal(await docs.done, 0, docs.out);
        assert.ok(!linting("c"), "a documentation-only lint runs without script tests");
        assert.ok(!marked("a") && !marked("b"), "the other two still wait for their own results");
        write("a.release", "");
        assert.equal(await a.done, 0, a.out);
        assert.ok(marked("a"));
        await until(() => linting("b"));
        assert.ok(!marked("b"));
        write("b.release", "");
        assert.equal(await b.done, 0, b.out);
        assert.ok(marked("b"));
      },
      { scripts: true },
    ),
);

test("killing the script-test runner frees its place without writing a marker", { skip }, () =>
  places(
    async ({ a, b, root, write, until, linting }) => {
      const runner = Number(readFileSync(join(root, "a.stub"), "utf8"));
      process.kill(runner, "SIGKILL");
      assert.equal(await a.done, 1, a.out);
      assert.ok(!existsSync(join(root, "a.marked")));
      await until(() => linting("b"));
      write("b.release", "");
      assert.equal(await b.done, 0, b.out);
    },
    { scripts: true },
  ),
);

test("lint runs the scripts' tests only for a change to scripts, workflows or the package", () => {
  // The lint line's tests are written down, not run: a node of the test's own logs `--test`.
  const slow = ["merge-green", "pre-push", "verify"].map((n) => `scripts/${n}.test.mjs`).join(" ");
  const files = `scripts/a.test.mjs ${slow} scripts/z.test.mjs`;
  const lint = `biome check . && echo checks >> calls && node --test ${files}`;
  const node = `#!/bin/sh\n[ "$1" != --test ] || { echo "ran $*" >> calls; exit 0; }\nexec "${process.execPath}" "$@"\n`;
  const ran = (changed, main = true, envx = {}) => {
    const extra = [["bin/node", node]];
    const r = run(changed, {
      base: JSON.stringify({ scripts: { lint } }),
      extra,
      exec: ["bin/node"],
      main,
      envx,
    });
    assert.equal(r.status, 0, r.err);
    assert.ok(r.calls.includes("marked"), r.err);
    if (main) assert.ok(r.calls.includes("checks"), String(changed));
    return r.calls.find((c) => c.startsWith("ran "));
  };
  for (const changed of [
    "packages/cli/src/thing.ts",
    "docs/a.md",
    "examples/barbers/smithable.yml",
  ])
    assert.equal(ran(changed), undefined, changed);
  // Studio's walk, its checks and the fixtures are none of what the three drive (T5676).
  for (const changed of [
    "scripts/test-studio.mjs",
    "scripts/studio-look-checks.mjs",
    "scripts/fixtures/custom-code/smithable.yml",
  ])
    assert.equal(
      ran(changed),
      "ran --test --test-concurrency=2 scripts/a.test.mjs scripts/z.test.mjs",
      changed,
    );
  for (const changed of [
    "scripts/thing.sh",
    "scripts/new-thing.mjs",
    "scripts/release-checks.mjs",
    "scripts/test-studio-helper.mjs",
    "scripts/merge-green.sh",
    "scripts/verify.test.mjs",
    ".github/workflows/x.yml",
    ".githooks/pre-push",
    "pnpm-lock.yaml",
    // One script they drive beside the walk is enough.
    ["scripts/test-studio.mjs", "scripts/merge-green.sh"],
  ])
    assert.equal(ran(changed), `ran --test --test-concurrency=2 ${files}`, String(changed));
  assert.equal(ran("docs/a.md", false), `ran --test --test-concurrency=2 ${files}`);
  assert.equal(
    ran("scripts/changed.mjs", true, { GATE_HOME: "missing-gate-folder", CI: "" }),
    `ran --test --test-concurrency=2 ${files}`,
  );
  // The tests are left out only as the lint line's one last part: another shape would run them always.
  const real = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
  assert.match(
    real.scripts.lint,
    /^biome check \. && (?:(?!node --test).)+ && node --test [^&|;]*$/,
  );
});
