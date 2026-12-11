import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const verify = readFileSync(fileURLToPath(new URL("./verify.sh", import.meta.url)), "utf8");
const biomeBin = fileURLToPath(new URL("../node_modules/.bin/biome", import.meta.url));
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));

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
    envx = {},
    extra = [],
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
    write("scripts/slow-tests.txt", "packages/cli/src/slow.test.ts  a slow one\n");
    // The gate's own folder, so that what runs on this machine does not reach the test.
    write("gate-home/.gate-lock", "");
    if (step) write("gate-home/.gate-lock.step", `${step}\n`);
    write(
      "bin/pnpm",
      `#!/bin/sh\necho "$*" >> calls\necho "$1 $(nice) \${BIOME_THREADS:-all}" >> priority\n[ "$1" != build ] || exit ${build}\n[ "$1" != exec ] || exit ${vitest}\n`,
      0o755,
    );
    write("packages/cli/src/from.test.ts", 'await create(dir, quiet, "barbers", {});\n');
    write("packages/cli/src/other.test.ts", "// nothing from a starter\n");
    write(".gitignore", "calls\npriority\ngate-home\n");
    // biome: the real Biome answers `pnpm exec biome` and `pnpm lint`, over files of the test's own (T2821).
    if (biome) {
      write("biome.json", '{"vcs":{"enabled":true,"clientKind":"git","useIgnoreFile":true}}');
      write(
        "bin/pnpm",
        `#!/bin/sh\necho "$*" >> calls\nif [ "$1" = exec ] && [ "$2" = biome ]; then shift 2; exec "${biomeBin}" "$@"; fi\n[ "$1" != lint ] || exec "${biomeBin}" check .\n`,
        0o755,
      );
    }
    for (const [file, content] of extra) write(file, content);
    if (base) write("package.json", base);
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "main");
    if (main) git("update-ref", "refs/remotes/origin/main", "HEAD");
    write(changed, text);
    if (commit) {
      git("add", changed);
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
    const calls = join(dir, "calls");
    return {
      status: r.status,
      out: r.stdout,
      priority: existsSync(priority) ? readFileSync(priority, "utf8").trim().split("\n") : [],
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

test("--lint builds for a Studio change and runs the starter tests for an example change", () => {
  assert.deepEqual(run("docs/a.md").calls, ["lint", "marked"]);
  assert.deepEqual(run("apps/studio/src/a.ts").calls, ["lint", "build", "marked"]);
  assert.deepEqual(run("examples/barbers/smithable.yml").calls, [
    "lint",
    "build",
    "exec vitest run packages/cli/src/from.test.ts",
    "marked",
  ]);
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

test("--lint gives no marker when a starter test or the idle check fails", () => {
  for (const opts of [{ vitest: 1 }, { gate: 2 }]) {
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

test("the unit tests are those of the touched packages, and a shared file runs the lot", () => {
  const units = (changed, opts) =>
    run(changed, { args: [], ...opts }).calls.filter((c) => c.startsWith("exec vitest run"));
  assert.deepEqual(units("packages/cli/src/a.ts"), ["exec vitest run packages/cli/src/"]);
  // A file outside src in a package, and an app, count too; two packages give two filters.
  assert.deepEqual(units("packages/cli/package.json"), ["exec vitest run packages/cli/src/"]);
  assert.deepEqual(
    run("packages/cli/src/a.ts", { args: ["--maxWorkers=4"] }).calls.filter((c) =>
      c.startsWith("exec vitest run"),
    ),
    ["exec vitest run --maxWorkers=4 packages/cli/src/"],
  );
  // The root package.json is a shared file only when its dependency fields change (T2744).
  const base = JSON.stringify({ scripts: { a: "1" }, dependencies: { x: "1" } });
  const root = (next) =>
    run("package.json", { args: [], base, text: JSON.stringify(next) }).calls.filter((c) =>
      c.startsWith("exec vitest run"),
    );
  assert.deepEqual(root({ scripts: { a: "2" }, dependencies: { x: "1" } }), []);
  assert.deepEqual(root({ scripts: { a: "1" }, dependencies: { x: "2" } }), ["exec vitest run"]);
  assert.deepEqual(
    root({ scripts: { a: "1" }, dependencies: { x: "1" }, engines: { node: "24" } }),
    ["exec vitest run"],
  );
  assert.deepEqual(units("package.json"), ["exec vitest run"]); // not JSON: counted as changed
  // Nothing under a package: no unit tests, and the marker is still written.
  const docs = run("docs/a.md", { args: [] });
  assert.deepEqual(
    docs.calls.filter((c) => c.startsWith("exec vitest run")),
    [],
  );
  assert.ok(docs.calls.includes("marked-tests"), docs.calls.join());
  // A failing unit run gives no test marker.
  assert.ok(!run("packages/cli/src/a.ts", { args: [], vitest: 1 }).calls.includes("marked-tests"));
  // No origin/main: the list cannot be trusted as a branch's, but git still lists the working tree.
  const noMain = run("packages/cli/src/a.ts", { args: [], main: false });
  assert.equal(noMain.status, 0);
  assert.ok(noMain.calls.includes("marked-tests"), noMain.calls.join());
  // A shared file runs every package; a filtering argument gives no test marker.
  assert.deepEqual(
    run("pnpm-lock.yaml", { args: [] }).calls.filter((c) => c.startsWith("exec vitest run")),
    ["exec vitest run"],
  );
  assert.ok(!run("packages/cli/src/a.ts", { args: ["-t", "x"] }).calls.includes("marked-tests"));
  assert.ok(
    !run("packages/cli/src/a.ts", { args: ["123.test.ts"] }).calls.includes("marked-tests"),
  );
  assert.ok(
    !run("packages/cli/src/a.ts", { args: ["--dir=packages/cli"] }).calls.includes("marked-tests"),
  );
  assert.ok(
    !run("packages/cli/src/a.ts", { args: ["--maxWorkers", "4"] }).calls.includes("marked-tests"),
  );
  assert.ok(
    !run("packages/cli/src/a.ts", { args: ["--shard=1/2"] }).calls.includes("marked-tests"),
  );
  assert.ok(
    !run("packages/cli/src/a.ts", { args: ["packages/cli/src/a.test.ts"] }).calls.includes(
      "marked-tests",
    ),
  );
  assert.ok(
    run("packages/cli/src/a.ts", { args: ["--maxWorkers=4"] }).calls.includes("marked-tests"),
  );
  // A name Git would quote is still read.
  assert.deepEqual(units("packages/cli/src/café.ts"), ["exec vitest run packages/cli/src/"]);
});

// A fault Biome finds: a debugger statement.
const bad = "debugger;\n";
const lintBase = JSON.stringify({ scripts: { lint: "biome check . && true" } });

test("--lint's Biome reads only the files changed against origin/main (T2821)", () => {
  const extra = [["old.js", bad]];
  const opts = { biome: true, extra, base: lintBase, commit: true };
  const clean = run("new.js", { ...opts, text: "export const a = 1;\n" });
  assert.equal(clean.status, 0, "a fault in an unchanged file does not stop it");
  assert.ok(
    clean.calls.includes("exec biome check --changed --since=origin/main --no-errors-on-unmatched"),
    clean.calls.join("|"),
  );
  assert.ok(!clean.calls.includes("lint"));
  const faulty = run("new.js", { ...opts, text: bad });
  assert.notEqual(faulty.status, 0, "a fault in a changed file stops it");
});

test("--lint passes when no changed file is one Biome reads (T2821)", () => {
  const r = run("docs/a.md", { biome: true, base: lintBase, commit: true, text: "# a\n" });
  assert.equal(r.status, 0);
  assert.ok(
    r.calls.includes("exec biome check --changed --since=origin/main --no-errors-on-unmatched"),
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
