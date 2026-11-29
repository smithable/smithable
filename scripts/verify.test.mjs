import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const verify = readFileSync(fileURLToPath(new URL("./verify.sh", import.meta.url)), "utf8");
const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_")));

// verify.sh in a repository of its own, with pnpm, the gate and the marker standing in.
function run(changed, { gate = 0, build = 0 } = {}) {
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
      '#!/bin/sh\n[ "$1" != --lint ] || echo marked >> calls\necho tree\n',
      0o755,
    );
    write("scripts/embed.mjs", "");
    write("bin/pnpm", `#!/bin/sh\necho "$*" >> calls\n[ "$1" != build ] || exit ${build}\n`, 0o755);
    write("packages/cli/src/from.test.ts", 'await create(dir, quiet, "barbers", {});\n');
    write("packages/cli/src/other.test.ts", "// nothing from a starter\n");
    write(".gitignore", "calls\n");
    git("init", "-q");
    git("add", "-A");
    git("commit", "-qm", "main");
    git("update-ref", "refs/remotes/origin/main", "HEAD");
    write(changed, "x\n");
    const r = spawnSync("bash", ["scripts/verify.sh", "--lint"], {
      cwd: dir,
      env: { ...env, PATH: `${join(dir, "bin")}:${env.PATH}` },
      encoding: "utf8",
    });
    const calls = join(dir, "calls");
    return {
      status: r.status,
      calls: existsSync(calls) ? readFileSync(calls, "utf8").trim().split("\n") : [],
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

test("--lint gives no marker when the build fails, and leaves both to CI beside a gate", () => {
  const failed = run("apps/studio/src/a.ts", { build: 2 });
  assert.notEqual(failed.status, 0);
  assert.deepEqual(failed.calls, ["lint", "build"]);
  assert.deepEqual(run("examples/a.yml", { gate: 1 }).calls, ["lint", "marked"]);
});
