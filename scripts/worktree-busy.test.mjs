import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const gate = here("./gate.sh");
// The machine's own work must not hold these gates up, as in gate-idle.test.mjs: not its load
// (T2817), not the folders left in its /tmp (with an old one there gate.sh reads every process's
// open files, half a minute on a quiet machine: T3281, T3694), not its boot's clean-up.
process.env.GATE_LOAD_WAIT = "0";
const ownTmp = mkdtempSync(join(tmpdir(), "smithable-worktree-busy-tmp-"));
process.env.TMPDIR = ownTmp;
process.on("exit", () => rmSync(ownTmp, { recursive: true, force: true }));
const ownBin = join(ownTmp, "bin");
mkdirSync(ownBin);
writeFileSync(join(ownBin, "systemctl"), "#!/bin/sh\necho active\n", { mode: 0o755 });
process.env.PATH = `${ownBin}:${process.env.PATH}`;
// Only to end a test that hangs: a loaded machine must never reach it.
const HANG = 300_000;
const env = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith("GIT_") && k !== "SMITHABLE_BUSY_PIDS"),
);

// The mark names a process by /proc, so there is nothing to test without it.
const options = { skip: !existsSync("/proc/self/stat") };

// A repository with the hook on, and one linked worktree of it, as a session's.
function repository(t) {
  const dir = mkdtempSync(join(tmpdir(), "smithable-busy-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const main = join(dir, "main");
  const wt = join(dir, "wt");
  const home = join(dir, "home");
  const git = (cwd, ...args) =>
    spawnSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      cwd,
      env,
      encoding: "utf8",
    });
  const ok = (cwd, ...args) => {
    const r = git(cwd, ...args);
    assert.equal(r.status, 0, `${args.join(" ")}: ${r.stderr}`);
    return r.stdout.trim();
  };
  mkdirSync(join(main, ".githooks"), { recursive: true });
  mkdirSync(join(main, "scripts"));
  copyFileSync(
    here("../.githooks/reference-transaction"),
    join(main, ".githooks/reference-transaction"),
  );
  chmodSync(join(main, ".githooks/reference-transaction"), 0o755);
  copyFileSync(here("./worktree-busy.sh"), join(main, "scripts/worktree-busy.sh"));
  ok(main, "init", "-q", "-b", "main");
  ok(main, "add", "-A");
  ok(main, "commit", "-qm", "one");
  ok(main, "config", "core.hooksPath", ".githooks");
  ok(main, "worktree", "add", "-q", "-b", "work", wt);
  // GATE_RUN runs a command of the test's while the gate holds the worktree.
  const during = (cwd, script) =>
    spawnSync("bash", [gate], {
      cwd,
      env: { ...env, GATE_HOME: home, SESSION: "t", GATE_RUN: script },
      encoding: "utf8",
      timeout: HANG,
    });
  return { main, wt, git, ok, during };
}

// What another session's shell would run: not a child of the holder, as far as the hook can tell.
const other = "SMITHABLE_BUSY_PIDS= git -c user.name=t -c user.email=t@t";

test(
  "while a gate runs on a worktree, a commit, a new branch and a stash there are refused",
  options,
  (t) => {
    const { wt, ok, during } = repository(t);
    const head = ok(wt, "rev-parse", "HEAD");
    for (const command of ["commit -q --allow-empty -m two", "switch -c next", "stash"]) {
      writeFileSync(join(wt, "scripts/worktree-busy.sh"), "\n", { flag: "a" });
      const r = during(wt, `${other} ${command}`);
      assert.notEqual(r.status, 0, command);
      assert.match(r.stderr, /refused: gate\.sh \(session t\), pid \d+ is running/, command);
      assert.equal(ok(wt, "rev-parse", "HEAD"), head, command);
      assert.equal(ok(wt, "branch", "--show-current"), "work", command);
      ok(wt, "checkout", "-q", "--", ".");
    }
  },
);

test("the gate's own commands, a fetch and other worktrees are not refused", options, (t) => {
  const { main, wt, git, during } = repository(t);
  const own = during(wt, "git -c user.name=t -c user.email=t@t commit -q --allow-empty -m own");
  assert.equal(own.status, 0, own.stderr);
  const fetch = during(wt, `${other} fetch -q . main:refs/remotes/origin/main`);
  assert.equal(fetch.status, 0, fetch.stderr);
  const elsewhere = during(wt, `cd '${main}' && ${other} commit -q --allow-empty -m main`);
  assert.equal(elsewhere.status, 0, elsewhere.stderr);
  // A gate in the main checkout marks nothing.
  const shared = during(main, `${other} branch from-main`);
  assert.equal(shared.status, 0, shared.stderr);
  const marks = join(git(wt, "rev-parse", "--absolute-git-dir").stdout.trim(), "smithable-busy");
  assert.deepEqual(readdirSync(marks), [], "the gate took its mark with it");
  assert.equal(git(wt, "commit", "-q", "--allow-empty", "-m", "after").status, 0);
});

test("a merge's mark stops others, not the merge that works there", options, (t) => {
  const { wt } = repository(t);
  const script = `. scripts/worktree-busy.sh; busy_mark 'merge-green.sh #1 (session t)'
    ${other} commit -q --allow-empty -m other && exit 1
    SMITHABLE_BUSY_PIDS= SMITHABLE_BUSY_IGNORE=merge-green.sh git -c user.name=t -c user.email=t@t commit -q --allow-empty -m merge`;
  const run = spawnSync("bash", ["-c", script], { cwd: wt, env, encoding: "utf8" });
  assert.equal(run.status, 0, run.stderr);
  assert.match(run.stderr, /refused: merge-green\.sh #1/);
});

test("the mark goes as the gate ends, and one whose process is gone is ignored", options, (t) => {
  const { wt, ok } = repository(t);
  const marks = join(ok(wt, "rev-parse", "--absolute-git-dir"), "smithable-busy");
  const run = spawnSync(
    "bash",
    ["-c", `. scripts/worktree-busy.sh; busy_mark x; ls '${marks}'; busy_unmark`],
    { cwd: wt, env, encoding: "utf8" },
  );
  assert.match(run.stdout, /^\d+\n$/);
  assert.deepEqual(readdirSync(marks), []);
  // A killed holder leaves its file; so does a reboot, after which the pid may be another's.
  writeFileSync(join(marks, "999999999"), "gone 1\ngate.sh (session t)\n");
  writeFileSync(join(marks, "999999998"), "\ngate.sh (session t)\n");
  writeFileSync(join(marks, String(process.pid)), "another-boot 1\ngate.sh (session t)\n");
  ok(wt, "commit", "-q", "--allow-empty", "-m", "two");
  assert.ok(existsSync(join(marks, "999999999")), "ignored, not needing to be cleared");
});
