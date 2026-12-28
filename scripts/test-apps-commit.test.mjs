import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { commitIn } from "./test-apps-commit.mjs";

/** Runs `check` with a new repository, on a machine where Git finds no identity. */
function withoutIdentity(check) {
  const root = mkdtempSync(join(tmpdir(), "smithable-commit-"));
  const before = { ...process.env };
  try {
    for (const name of Object.keys(process.env))
      if (/^(GIT_|EMAIL$|XDG_CONFIG_HOME$)/.test(name)) delete process.env[name];
    const home = join(root, "home");
    const dir = join(root, "app");
    mkdirSync(home);
    mkdirSync(dir);
    Object.assign(process.env, {
      HOME: home,
      GIT_CONFIG_GLOBAL: "/dev/null",
      GIT_CONFIG_SYSTEM: "/dev/null",
    });
    const git = (...args) => spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(git("init", "-q").status, 0);
    // Git may make an identity up from the machine's name; here it must not.
    assert.equal(git("config", "user.useConfigOnly", "true").status, 0);
    assert.notEqual(git("commit", "-q", "--allow-empty", "-m", "none").status, 0);
    check(dir, git);
  } finally {
    for (const name of Object.keys(process.env)) if (!(name in before)) delete process.env[name];
    Object.assign(process.env, before);
    rmSync(root, { recursive: true, force: true });
  }
}

test("commits without an identity configured, and leaves none behind", () => {
  withoutIdentity((dir, git) => {
    commitIn(dir, ["-q", "--allow-empty", "-m", "first"]);
    writeFileSync(join(dir, "a.txt"), "one\n");
    git("add", "-A");
    commitIn(dir, ["-q", "-m", "second"]);
    writeFileSync(join(dir, "a.txt"), "two\n");
    commitIn(dir, ["-qam", "third"]);
    assert.equal(git("log", "--format=%s").stdout, "third\nsecond\nfirst\n");
    assert.equal(git("show", "HEAD:a.txt").stdout, "two\n");
    assert.equal(git("config", "user.email").stdout, "");
  });
});

test("a commit that fails throws, or is returned with check: false", () => {
  withoutIdentity((dir) => {
    assert.throws(() => commitIn(dir, ["-q", "-m", "nothing"]), /git commit -q -m nothing failed/);
    assert.notEqual(commitIn(dir, ["-q", "-m", "nothing"], { check: false }).status, 0);
  });
});

test("test-apps.mjs commits only through the helper", () => {
  const script = readFileSync(new URL("test-apps.mjs", import.meta.url), "utf8");
  assert.equal(script.match(/\["commit"|^\s*"commit",$/gm), null);
  assert.equal(script.match(/\bcommitIn\(/g)?.length, 5);
});
