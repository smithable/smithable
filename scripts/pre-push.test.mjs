import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { walkFiles, walkRecord } from "./walk-record.mjs";

/** A new folder under the system's temporary one, removed when the test that made it ends, failed or not. */
const made = [];
function scratchDir(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  made.push(dir);
  return dir;
}
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
});

// The push guard (.githooks/pre-push, scripts/mark-verified.sh) in a scratch clone with a bare
// origin. A stand-in docker answers for the scan: FAKE_DOWN makes Docker absent, FAKE_LEAK a finding.
const repoRoot = join(import.meta.dirname, "..");
const ci = `on:
  pull_request:
    paths-ignore:
      # plain docs: begin
      - "docs/design/**/*.md"
      - "*.md"
      # plain docs: end
`;

function scratch() {
  const dir = scratchDir("pre-push-");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "docker"),
    `#!/usr/bin/env bash
case "$1" in
  info) [ -z "$FAKE_DOWN" ] ;;
  run) [ -z "$FAKE_LEAK" ] || { echo "leak found" >&2; exit 1; } ;;
esac
`,
  );
  chmodSync(join(bin, "docker"), 0o755);
  // The pull requests of the pushed branch: GH_DRAFTS is what the lookup prints, a line each.
  writeFileSync(
    join(bin, "gh"),
    `#!/usr/bin/env bash
echo "$*" >> "$GH_LOG"
[ -z "$GH_DOWN" ] || exit 1
[ -z "$GH_DRAFTS" ] || echo "$GH_DRAFTS"
`,
  );
  chmodSync(join(bin, "gh"), 0o755);
  const work = join(dir, "work");
  const env = {
    ...process.env,
    PATH: `${bin}:${process.env.PATH}`,
    GIT_AUTHOR_NAME: "t",
    GIT_AUTHOR_EMAIL: "t@example.invalid",
    GIT_COMMITTER_NAME: "t",
    GIT_COMMITTER_EMAIL: "t@example.invalid",
    FAKE_DOWN: "",
    FAKE_LEAK: "",
    GH_DOWN: "",
    GH_DRAFTS: "false",
    GH_LOG: join(dir, "gh.log"),
    GH_REPO: "",
    // A gate home without the gate's lock file: the heavy-job check is off unless a test makes one.
    GATE_HOME: join(dir, "gate"),
  };
  mkdirSync(join(dir, "gate"));
  delete env.GIT_DIR;
  delete env.GIT_INDEX_FILE;
  const run = (script, extra = {}) =>
    spawnSync("bash", ["-c", script], { cwd: work, env: { ...env, ...extra }, encoding: "utf8" });
  spawnSync("git", ["init", "-q", "--bare", "-b", "main", join(dir, "origin.git")], { env });
  spawnSync("git", ["init", "-q", "-b", "main", work], { env });
  mkdirSync(join(work, ".github", "workflows"), { recursive: true });
  mkdirSync(join(work, "scripts"));
  writeFileSync(join(work, ".github", "workflows", "ci.yml"), ci);
  writeFileSync(join(work, ".github", "gitleaks.toml"), "[extend]\nuseDefault = true\n");
  cpSync(join(repoRoot, ".githooks"), join(work, ".githooks"), { recursive: true });
  for (const script of ["mark-verified.sh", "walk-record.mjs", "walk-guard.mjs"])
    cpSync(join(repoRoot, "scripts", script), join(work, "scripts", script));
  writeFileSync(join(work, "code.ts"), "export const a = 1;\n");
  const r = run(`git remote add origin ../origin.git && git add -A && git commit -q -m base &&
    git push -q origin main 2>&1 && git config core.hooksPath .githooks && git switch -q -c c/x`);
  assert.equal(r.status, 0, r.stderr);
  return { work, run, dir, env };
}

test("a code change is refused until lint and the units are marked on its tree", () => {
  const { run } = scratch();
  run("echo 'export const a = 2;' > code.ts && git commit -qam change");
  let r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /lint has not passed on this tree/);
  assert.match(r.stderr, /Run: scripts\/verify\.sh --lint/);
  assert.equal(run("scripts/mark-verified.sh --lint").status, 0);
  r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /the unit tests have no passing run on this tree/);
  assert.match(r.stderr, /Run: scripts\/verify\.sh --maxWorkers=4/);
  assert.equal(run("scripts/mark-verified.sh").status, 0);
  assert.equal(run("git push -q origin c/x").status, 0);
});

test("beside a heavy job the units are left to CI, and lint is still asked for (T2837)", (t) => {
  const { run, dir, env } = scratch();
  // The gate's lock file, held by nobody, and a real walk process, seen in /proc.
  writeFileSync(join(dir, "gate", ".gate-lock"), "");
  mkdirSync(join(dir, "w", "scripts"), { recursive: true });
  writeFileSync(join(dir, "w", "scripts", "test-apps.mjs"), "setTimeout(() => {}, 60000);\n");
  const walk = spawn("node", ["scripts/test-apps.mjs"], {
    cwd: join(dir, "w"),
    env,
    stdio: "ignore",
  });
  t.after(() => walk.kill());
  run("echo 'export const a = 3;' > code.ts && git commit -qam change");
  let r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /lint has not passed on this tree/);
  assert.equal(run("scripts/mark-verified.sh --lint").status, 0);
  r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
  assert.match(
    r.stderr,
    /the unit tests are left to CI's units job for c\/x: .*test-apps\.mjs runs outside the queue \(pid \d+\)/,
  );
});

test("a run before an amend does not stand for the amended tree", () => {
  const { run } = scratch();
  run(
    "echo 'export const a = 11;' > code.ts && git commit -qam change && scripts/mark-verified.sh",
  );
  run(
    "echo 'export const a = 12;' > code.ts && git commit -qa --amend --no-edit && scripts/mark-verified.sh --lint",
  );
  const r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /the unit tests have no passing run/);
});

test("the units' record is asked only of a branch with an open pull request that is not a draft", () => {
  const { run } = scratch();
  run(
    "echo 'export const a = 14;' > code.ts && git commit -qam change && scripts/mark-verified.sh --lint",
  );
  assert.notEqual(run("git push -q origin c/x").status, 0);
  assert.notEqual(run("git push -q origin c/x", { GH_DRAFTS: "true\nfalse" }).status, 0);
  for (const [branch, env] of [
    ["c/none", { GH_DRAFTS: "" }],
    ["c/draft", { GH_DRAFTS: "true" }],
  ]) {
    const r = run(`git push -q origin c/x:${branch}`, env);
    assert.equal(r.status, 0, r.stderr);
    assert.doesNotMatch(r.stderr, /warning/);
  }
  let r = run("git push -q origin c/x:c/offline", { GH_DOWN: "1" });
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /warning: gh could not say/);
  assert.match(run('cat "$GH_LOG"').stdout, /--head c\/offline /);
  r = run("git tag v1 && git push -q origin v1");
  assert.equal(r.status, 0, r.stderr);
});

test("without lint's record a branch with no pull request is refused too", () => {
  const { run } = scratch();
  run("echo 'export const a = 15;' > code.ts && git commit -qam change");
  const r = run("git push -q origin c/x", { GH_DRAFTS: "" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /lint has not passed/);
});

test("with the test marker the push goes", () => {
  const { run } = scratch();
  run("echo 'export const a = 9;' > code.ts && git commit -qam change");
  assert.equal(run("scripts/mark-verified.sh").status, 0);
  const r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /warning/);
});

test("the marker is for the files as they will be committed, before the commit", () => {
  const { run } = scratch();
  run("echo 'export const a = 3;' > code.ts && echo new > new.ts");
  assert.equal(run("scripts/mark-verified.sh").status, 0);
  run("git add -A && git commit -qm change");
  const r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
});

test("only the gate's marker says a gate passed", () => {
  const { run } = scratch();
  const gated = 'test -e ".git/verified/gate/$(git rev-parse "HEAD^{tree}")"';
  run("echo 'export const a = 10;' > code.ts && git commit -qam change");
  assert.equal(run("scripts/mark-verified.sh").status, 0);
  assert.notEqual(run(gated).status, 0);
  assert.equal(run("scripts/mark-verified.sh --gate").status, 0);
  assert.equal(run(gated).status, 0);
  assert.equal(run("git push -q origin c/x").status, 0);
});

test("a run whose files changed under it writes no marker", () => {
  const { run } = scratch();
  const before = run("scripts/mark-verified.sh --tree").stdout.trim();
  run("echo 'export const a = 4;' > code.ts && git commit -qam change");
  const r = run(`scripts/mark-verified.sh ${before}`);
  assert.notEqual(r.status, 0);
  assert.notEqual(run("git push -q origin c/x").status, 0);
});

test("plain documents alone need no marker; a document beside code does", () => {
  const { run } = scratch();
  run("mkdir -p docs/design && echo note > docs/design/a.md && echo readme > README.md");
  run("git add -A && git commit -qm docs");
  assert.equal(run("git push -q origin c/x").status, 0);
  run("echo 'export const a = 5;' > code.ts && echo more >> README.md && git commit -qam mixed");
  assert.notEqual(run("git push -q origin c/x").status, 0);
});

test("a merge of main into a pushed head needs no new marker; other merges do", () => {
  const { run } = scratch();
  run("echo 'export const a = 6;' > code.ts && git commit -qam change && scripts/mark-verified.sh");
  assert.equal(run("git push -q origin c/x").status, 0);
  run(`git switch -q main && echo other > other.ts && git add -A && git commit -qm main2 &&
    git push -q --no-verify origin main && git switch -q c/x && git merge -q --no-edit main`);
  let r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
  run(`git switch -q -c side main~1 && echo side > side.ts && git add -A && git commit -qm side &&
    git switch -q c/x && git merge -q --no-edit side`);
  r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0);
  // Main merged into a head nobody pushed, with lint's record alone: its units never ran.
  run(`git switch -q -c c/y main~1 && echo y > y.ts && git add -A && git commit -qm y &&
    scripts/mark-verified.sh --lint && git merge -q --no-edit main`);
  assert.notEqual(run("git push -q origin c/y").status, 0);
  // A draft needs lint alone, and the first parent's lint record is enough for it.
  r = run("git push -q origin c/y:c/y-draft", { GH_DRAFTS: "true" });
  assert.equal(r.status, 0, r.stderr);
  // A merge onto a head nobody pushed is its own tree: its conflicts' answers ran nowhere.
  run(
    "git reset -q --hard HEAD~1 && scripts/mark-verified.sh && git merge -q --no-edit main && scripts/mark-verified.sh --lint",
  );
  assert.notEqual(run("git push -q origin c/y").status, 0);
  run("scripts/mark-verified.sh");
  r = run("git push -q origin c/y");
  assert.equal(r.status, 0, r.stderr);
});

test("the scan refuses on a finding or without Docker, even with a marker", () => {
  const { run } = scratch();
  run("echo 'export const a = 7;' > code.ts && git commit -qam change && scripts/mark-verified.sh");
  let r = run("git push -q origin c/x", { FAKE_LEAK: "1" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /secret scan found something/);
  r = run("git push -q origin c/x", { FAKE_DOWN: "1" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /needs Docker/);
  assert.equal(run("git push -q origin c/x").status, 0);
});

test("a branch is deleted without the checks", () => {
  const { run } = scratch();
  run("echo 'export const a = 8;' > code.ts && git commit -qam change && scripts/mark-verified.sh");
  assert.equal(run("git push -q origin c/x").status, 0);
  assert.equal(run("git push -q origin :c/x", { FAKE_DOWN: "1" }).status, 0);
});

test("prepare turns the hook on only on the maintainers' machine and never in CI", () => {
  const { work, run } = scratch();
  run("git config --unset core.hooksPath");
  const home = scratchDir("home-");
  const prepare = (extra) =>
    spawnSync("node", [join(repoRoot, "scripts", "git-hooks.mjs")], {
      cwd: work,
      env: { ...process.env, HOME: home, CI: "", ...extra },
      encoding: "utf8",
    });
  assert.equal(prepare().status, 0);
  assert.equal(run("git config --get core.hooksPath").stdout.trim(), "");
  mkdirSync(join(home, "repos", ".session-scripts"), { recursive: true });
  assert.equal(prepare({ CI: "true" }).status, 0);
  assert.equal(run("git config --get core.hooksPath").stdout.trim(), "");
  assert.equal(prepare().status, 0);
  assert.equal(run("git config --get core.hooksPath").stdout.trim(), ".githooks");
});

test("a changed walk needs a passing run of that content, or the trailer with a reason", () => {
  const { run } = scratch();
  run(`printf 'import "./x";\nimport { step } from "./flow.mjs";\n' > scripts/test-apps.mjs &&
    echo 'export const step = 1;' > scripts/flow.mjs && git add -A && git commit -qm walk &&
    scripts/mark-verified.sh`);
  let r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0, "a lint and unit mark does not stand in for a run");
  assert.match(r.stderr, /scripts\/flow\.mjs has changes with no passing run/);
  assert.match(r.stderr, /Run: pnpm test:apps:one/);
  assert.match(r.stderr, /Walk-not-run: <reason>/);

  const passed = (ran) =>
    run(`node -e 'import("./scripts/walk-record.mjs").then((m) =>
      m.walkRecord("scripts/test-apps.mjs", process.cwd())("${ran}"))'`);
  assert.equal(passed("booking").status, 0);
  r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /scripts\/flow\.mjs: this content passed a run \(booking\)/);

  // A later change to the walk needs its own run; the trailer covers the content it was made with.
  run(
    "echo 'export const step = 2;' > scripts/flow.mjs && git commit -qam two && scripts/mark-verified.sh",
  );
  assert.notEqual(run("git push -q origin c/x").status, 0);
  run("git commit -q --allow-empty -m 'two, not run' -m 'Walk-not-run: no room for it here'");
  r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /not run, Walk-not-run: no room for it here/);
  run(
    "echo 'export const step = 3;' > scripts/flow.mjs && git commit -qam three && scripts/mark-verified.sh",
  );
  assert.notEqual(run("git push -q origin c/x").status, 0);
});

test("the walks' files are what their entries import, without the support they stand on", () => {
  const files = (entry) =>
    walkFiles(entry, (path) => {
      const file = join(repoRoot, path);
      return existsSync(file) ? readFileSync(file, "utf8") : undefined;
    });
  assert.deepEqual(files("scripts/test-apps.mjs").sort(), [
    "scripts/test-apps-first-load.mjs",
    "scripts/test-apps.mjs",
    "scripts/upgrade-flow.mjs",
  ]);
  const studio = files("scripts/test-studio.mjs");
  for (const file of ["test-studio", "studio-look-checks", "test-public-look", "first-look-checks"])
    assert.ok(studio.includes(`scripts/${file}.mjs`), file);
  assert.ok(!studio.includes("scripts/ports.mjs"));
  // A bare import and one from the folder above count too.
  const made = {
    "a/b.mjs": 'import "./c.mjs";\nawait import("../d.mjs");',
    "a/c.mjs": "",
    "d.mjs": "",
  };
  assert.deepEqual(
    walkFiles("a/b.mjs", (path) => made[path]),
    ["a/b.mjs", "a/c.mjs", "d.mjs"],
  );
});

test("a walk outside a Git clone passes without a note", () => {
  const dir = scratchDir("walk-");
  writeFileSync(join(dir, "walk.mjs"), "");
  const before = process.env.GIT_CEILING_DIRECTORIES;
  process.env.GIT_CEILING_DIRECTORIES = tmpdir();
  try {
    walkRecord("walk.mjs", dir)("walk");
  } finally {
    if (before === undefined) delete process.env.GIT_CEILING_DIRECTORIES;
    else process.env.GIT_CEILING_DIRECTORIES = before;
  }
});

test("a walk file with letters beyond ASCII in its name is not passed over", () => {
  const { run } = scratch();
  run(`printf 'import "./x";\\nimport "./st\u00e9g.mjs";\\n' > scripts/test-apps.mjs &&
    echo '' > 'scripts/st\u00e9g.mjs' && git add -A && git commit -qm walk && scripts/mark-verified.sh`);
  const r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /scripts\/st\u00e9g\.mjs has changes with no passing run/);
});

test("a file over 100 MB is refused before the scan, a smaller one is not", () => {
  const { run } = scratch();
  run("head -c 2000 /dev/zero > big.bin && git add big.bin && git commit -qm big");
  const r = run("git push -q origin c/x", { PRE_PUSH_MAX_BYTES: "1000" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /a file is over 100 MB, which GitHub refuses: big\.bin/);
  assert.doesNotMatch(r.stderr, /secret scan/);
  const ok = run("git push -q origin c/x", { PRE_PUSH_MAX_BYTES: "3000", FAKE_DOWN: "1" });
  assert.match(ok.stderr, /needs Docker/, "past the size check, the scan is next");
});

test("a tag that points straight at a big blob is refused too", () => {
  const { run } = scratch();
  run("head -c 2000 /dev/zero | git hash-object -w --stdin > /dev/null");
  const blob = run("head -c 2000 /dev/zero | git hash-object -w --stdin").stdout.trim();
  run(`git tag -a bigtag -m t ${blob} && git push -q origin c/x 2>/dev/null; true`);
  const r = run("git push -q origin bigtag", { PRE_PUSH_MAX_BYTES: "1000" });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /a file is over 100 MB/);
});

test("a commit message that names a word on the outside list is refused, unless it carries Names-ok", () => {
  const { run, work } = scratch();
  const words = join(dirname(work), "words.txt");
  writeFileSync(words, "# a comment\n\nzorblax\n");
  const extra = { PRE_PUSH_WORDS_FILE: words };
  run(
    "echo 'export const a = 11;' > code.ts && git commit -qam 'read by Zorblax, fixed' && scripts/mark-verified.sh",
  );
  let r = run("git push -q origin c/x", extra);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /names a reviewer or review tool \("Zorblax"\)/);
  assert.equal(
    run("git push -q origin c/x", { PRE_PUSH_WORDS_FILE: join(work, "none.txt") }).status,
    0,
  );
  run(
    "git switch -q -c c/y main && echo 'export const a = 12;' > code.ts && git commit -qam 'zorblaxes are fine' && scripts/mark-verified.sh",
  );
  assert.equal(run("git push -q origin c/y", extra).status, 0, "a longer word is not the word");
  run(
    "git switch -q -c c/z main && echo 'export const a = 13;' > code.ts && scripts/mark-verified.sh",
  );
  run("git commit -q -am 'zorblax said so' -m 'Names-ok: the product has a zorblax feature'");
  r = run("git push -q origin c/z", extra);
  assert.equal(r.status, 0, r.stderr);
});

test("the outside list is read as literal words, and a Names-ok without a reason does not pass", () => {
  const { run, work } = scratch();
  const words = join(dirname(work), "words.txt");
  writeFileSync(words, "zor.lax\n");
  const extra = { PRE_PUSH_WORDS_FILE: words };
  let r;
  run("echo 'export const a = 14;' > code.ts && scripts/mark-verified.sh");
  run("git commit -q -am 'zorxlax is not the word' -m 'Names-ok:  '");
  assert.equal(run("git push -q origin c/x", extra).status, 0, "a dot is not a wildcard");
  run("echo 'export const a = 15;' > code.ts && scripts/mark-verified.sh");
  run("git commit -q -am 'zor.lax said so' -m 'Names-ok:  '");
  r = run("git push -q origin c/x", extra);
  assert.notEqual(r.status, 0, "a blank reason is no reason");
  assert.match(r.stderr, /names a reviewer or review tool \("zor\.lax"\)/);
  run("git reset -q --hard HEAD~1");
  run("echo 'export const a = 16;' > code.ts && scripts/mark-verified.sh");
  run("git commit -q -am 'Names-ok: zor.lax in the subject is no trailer' -m 'body'");
  r = run("git push -q origin c/x", extra);
  assert.notEqual(r.status, 0, "a subject is not a trailer");
  assert.match(r.stderr, /names a reviewer/);
  run("git reset -q --hard HEAD~1");
  run(
    "echo 'export const a = 17;' > code.ts && git commit -qam 'clean' && scripts/mark-verified.sh",
  );
  run("chmod 000 ../words.txt");
  r = run("git push -q origin c/x", extra);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /cannot be read/);
});
