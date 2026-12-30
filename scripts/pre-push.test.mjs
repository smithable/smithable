import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, test } from "node:test";
import { checkWalks, importsOf, walkFiles, walkRecord } from "./walk-record.mjs";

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

function scratch(noPush = false) {
  const dir = scratchDir("pre-push-");
  const bin = join(dir, "bin");
  mkdirSync(bin);
  writeFileSync(
    join(bin, "docker"),
    `#!/usr/bin/env bash
case "$1" in
  info) [ -z "$FAKE_DOWN" ] ;;
  run)
    [ -z "$FAKE_LEAK" ] || { echo "leak found" >&2; exit 1; }
    if [ -n "$FAKE_SCAN_TOKEN" ]; then
      for arg in "$@"; do
        if [[ "$arg" == --log-opts=* ]]; then read -r -a log_opts <<< "\${arg#--log-opts=}"; fi
      done
      patch=$(git log -p "\${log_opts[@]}" --) || exit 1
      if grep -Fq -- "+$FAKE_SCAN_TOKEN" <<< "$patch"; then echo "fixture token found" >&2; exit 1; fi
    fi ;;
esac
`,
  );
  chmodSync(join(bin, "docker"), 0o755);
  // The hook asks GitHub nothing (T3223): a call would leave this note.
  writeFileSync(join(bin, "gh"), '#!/usr/bin/env bash\necho "$*" >> "$GH_LOG"\n');
  chmodSync(join(bin, "gh"), 0o755);
  writeFileSync(
    join(dir, "reader-families"),
    "zorblax q\nquux q\ngpt q\nclaude p\nopus p\n@approver quux\n",
  );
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
    FAKE_SCAN_TOKEN: "",
    GH_LOG: join(dir, "gh.log"),
    SMITHABLE_READS: dir,
  };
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
  // Every commit here names its model and task (T3449), unless a test says NO_SIGN.
  writeFileSync(
    join(work, ".githooks", "commit-msg"),
    `#!/usr/bin/env bash
[ -n "$NO_SIGN" ] || git interpret-trailers --in-place --trailer "Co-Authored-By: Claude Opus 5.5 <t@example.invalid>" --trailer "Task: T1" "$1"
`,
  );
  chmodSync(join(work, ".githooks", "commit-msg"), 0o755);
  for (const script of [
    "mark-verified.sh",
    "walk-record.mjs",
    "commit-model.sh",
    "push-branch.sh",
    "lane-scope.mjs",
    "sensitive-read.mjs",
    "sensitive-paths.txt",
  ])
    cpSync(join(repoRoot, "scripts", script), join(work, "scripts", script));
  writeFileSync(join(work, "code.ts"), "export const a = 1;\n");
  const publishBase = noPush
    ? "git update-ref refs/remotes/origin/main HEAD"
    : "git push -q origin main 2>&1";
  const r = run(`git remote add origin ../origin.git && git add -A && git commit -q -m base &&
    ${publishBase} && git config core.hooksPath .githooks && git switch -q -c c/x`);
  assert.equal(r.status, 0, r.stderr);
  return { work, run, ghLog: env.GH_LOG };
}

test("the HTTPS push still runs and obeys the pre-push secret scan", () => {
  const { run } = scratch();
  const setup = run(`
    git remote set-url --push origin git@github.com:fixture/repo.git &&
    git config url."file://${"$"}(realpath ../origin.git)".insteadOf https://github.com/fixture/repo.git &&
    printf '\\nnew line\\n' >> code.ts &&
    git commit -qam change &&
    bash scripts/mark-verified.sh --lint`);
  assert.equal(setup.status, 0, setup.stdout + setup.stderr);
  const refused = run("bash scripts/push-branch.sh", { FAKE_LEAK: "1" });
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr, /secret scan found something/);
  const pushed = run(
    "bash scripts/push-branch.sh && git --git-dir=../origin.git rev-parse refs/heads/c/x && git rev-parse HEAD",
  );
  assert.equal(pushed.status, 0, pushed.stdout + pushed.stderr);
  const [remoteHead, localHead] = pushed.stdout.trim().split("\n");
  assert.equal(remoteHead, localHead);
});

test("lint marker reports working-tree differences without exposing paths and the hook checks the commit (T4016)", () => {
  for (const kind of ["clean", "ignored", "untracked", "tracked"]) {
    const { run } = scratch(true);
    assert.equal(
      run(
        "echo '*.ignored' > .gitignore && git add .gitignore && echo 'export const a = 2;' > code.ts && git commit -qam change",
      ).status,
      0,
    );
    if (kind === "ignored") run("echo private > secret.ignored");
    if (kind === "untracked") run("echo private > secret-untracked.ts");
    if (kind === "tracked") run("echo private >> code.ts");
    const marked = run("scripts/mark-verified.sh --lint");
    assert.equal(marked.status, 0, marked.stderr);
    assert.doesNotMatch(marked.stderr, /secret|code\.ts|private/);
    if (kind === "untracked") assert.match(marked.stderr, /nonignored untracked files/);
    else if (kind === "tracked") assert.match(marked.stderr, /tracked changes differ/);
    else assert.doesNotMatch(marked.stderr, /differs from HEAD/);
    if (kind === "tracked" || kind === "untracked")
      assert.match(marked.stderr, /git status --short/);
    const checked = run(
      'printf "refs/heads/c/x %s refs/heads/c/x %s\\n" "$(git rev-parse HEAD)" "$(git rev-parse origin/main)" | .githooks/pre-push origin dummy',
    );
    if (kind === "tracked" || kind === "untracked") {
      assert.notEqual(checked.status, 0);
      assert.match(checked.stderr, /lint has not passed on this tree/);
      assert.match(checked.stderr, /clean worktree.*git status --short/);
      assert.doesNotMatch(checked.stderr, /secret|code\.ts|private|commit everything/);
    } else assert.equal(checked.status, 0, checked.stderr);
  }
});

test("a code change is refused until lint is marked on its tree; the units are not asked for (T3223)", () => {
  const { run, ghLog } = scratch();
  run("echo 'export const a = 2;' > code.ts && git commit -qam change");
  let r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /lint has not passed on this tree/);
  assert.match(r.stderr, /Run: scripts\/verify\.sh --lint/);
  // A tag on that commit is refused as the branch is.
  r = run("git tag v0 && git push -q origin v0");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /lint has not passed on this tree/);
  assert.equal(run("scripts/mark-verified.sh --lint").status, 0);
  // Lint's record alone, and no record of the units: the push goes, to a branch and as a tag.
  r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
  assert.doesNotMatch(r.stderr, /unit tests|warning/);
  r = run("git tag v1 && git push -q origin v1");
  assert.equal(r.status, 0, r.stderr);
  // Whether the branch has a pull request is not looked up.
  assert.ok(!existsSync(ghLog), "gh was called");
});

test("Rule A accepts an eligible branch without a lint marker and still scans for secrets", () => {
  const { run } = scratch();
  const added = run(
    "mkdir -p apps/studio/src && touch apps/studio/src/widget.ts && git add . && git commit -qm change",
  );
  assert.equal(added.status, 0, added.stderr);
  const option = { SMITHABLE_RULE_A: "1" };
  assert.match(run("git push -q origin c/x", { ...option, FAKE_LEAK: "1" }).stderr, /secret scan/);
  const pushed = run("git push -q origin c/x", option);
  assert.equal(pushed.status, 0, pushed.stderr);
  assert.match(pushed.stderr, /hosted CI must lint and build this head/);
  assert.match(run("git push -q origin HEAD:refs/tags/v1", option).stderr, /lint has not passed/);
  for (const path of ["apps/studio/src/session.ts", "packages/core/src/item.ts", "docs/ai.md"]) {
    const changed = run(
      `git switch -q -C restricted origin/c/x && mkdir -p "$(dirname ${path})" && touch ${path} && git add . && git commit -qm restricted`,
    );
    assert.equal(changed.status, 0, changed.stderr);
    const rejected = run("git push -q origin restricted", option);
    assert.notEqual(rejected.status, 0, path);
    assert.match(rejected.stderr, /lint has not passed/, path);
  }
});

test("a run before an amend does not stand for the amended tree", () => {
  const { run } = scratch();
  run(
    "echo 'export const a = 11;' > code.ts && git commit -qam change && scripts/mark-verified.sh",
  );
  run("echo 'export const a = 12;' > code.ts && git commit -qa --amend --no-edit");
  const r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /lint has not passed on this tree/);
});

test("verify.sh's or a gate's marker stands for lint's", () => {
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
  // Main merged into a head nobody pushed: the first parent's lint record carries through it.
  run(`git switch -q -c c/y main~1 && echo y > y.ts && git add -A && git commit -qm y &&
    scripts/mark-verified.sh --lint && git merge -q --no-edit main`);
  r = run("git push -q origin c/y");
  assert.equal(r.status, 0, r.stderr);
  // With no lint record on that head either, the merge is refused until lint passes on its tree.
  run(`git switch -q -c c/z main~1 && echo z > z.ts && git add -A && git commit -qm z &&
    git merge -q --no-edit main`);
  r = run("git push -q origin c/z");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /lint has not passed on this tree/);
  run("scripts/mark-verified.sh --lint");
  r = run("git push -q origin c/z");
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

test("the scan includes lines written when resolving a merge", () => {
  const { run } = scratch();
  const token = "fixture-merge-scan-token";
  assert.equal(
    run(`echo 'branch' > code.ts && git commit -qam branch && scripts/mark-verified.sh &&
      git push -q origin c/x && git switch -q main && echo 'main' > code.ts &&
      git commit -qam main && scripts/mark-verified.sh && git push -q origin main &&
      git switch -q c/x`).status,
    0,
  );
  const merge = run("git merge --no-edit main");
  assert.notEqual(merge.status, 0);
  assert.match(merge.stdout, /CONFLICT/);
  assert.equal(
    run(`echo '${token}' > code.ts && git add code.ts && git commit -qm merge`).status,
    0,
  );

  const push = run("git push -q origin c/x", { FAKE_SCAN_TOKEN: token });
  assert.notEqual(push.status, 0);
  assert.match(push.stderr, /fixture token found/);
  assert.match(push.stderr, /secret scan found something/);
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

test("a changed walk is pushed with no run here, and told how to run it on GitHub (T4790)", () => {
  const { run } = scratch();
  run(`printf 'import "./x";\nimport { step } from "./flow.mjs";\n' > scripts/test-apps.mjs &&
    echo 'export const step = 1;' > scripts/flow.mjs && git add -A && git commit -qm walk &&
    scripts/mark-verified.sh`);
  let r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /scripts\/flow\.mjs has changes no run has passed with yet/);
  assert.match(r.stderr, /Once pushed: scripts\/ci-one\.sh "<an example[^"]*" --ref/);
  assert.match(r.stderr, /Walk-not-run: <reason>/);

  const passed = (ran) =>
    run(`node -e 'import("./scripts/walk-record.mjs").then((m) =>
      m.walkRecord("scripts/test-apps.mjs", process.cwd())("${ran}"))'`);
  assert.equal(passed("booking").status, 0);
  run("git commit -q --allow-empty -m again && scripts/mark-verified.sh");
  r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /scripts\/flow\.mjs: this content passed a run \(booking\)/);

  // A later change to the walk needs its own run; the trailer covers the content it was made with.
  run(
    "echo 'export const step = 2;' > scripts/flow.mjs && git commit -qam two && scripts/mark-verified.sh",
  );
  assert.match(run("git push -q origin c/x").stderr, /no run has passed with yet/);
  run("git commit -q --allow-empty -m 'two, not run' -m 'Walk-not-run: no room for it here'");
  r = run("git push -q origin c/x");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /not run, Walk-not-run: no room for it here/);
  assert.doesNotMatch(r.stderr, /no run has passed with yet/);
  run(
    "echo 'export const step = 3;' > scripts/flow.mjs && git commit -qam three && scripts/mark-verified.sh",
  );
  assert.match(run("git push -q origin c/x").stderr, /no run has passed with yet/);
});

test("the walks' files are what their entries import, without the support they stand on", () => {
  const files = (entry) =>
    walkFiles(entry, (path) => {
      const file = join(repoRoot, path);
      return existsSync(file) ? readFileSync(file, "utf8") : undefined;
    });
  assert.deepEqual(files("scripts/test-apps.mjs").sort(), [
    "scripts/ask-dictation-harness.mjs",
    "scripts/feature-pairs.mjs",
    "scripts/held-route.mjs",
    "scripts/hero-contrast.mjs",
    "scripts/sign-in-checks.mjs",
    "scripts/spec-coverage.mjs",
    "scripts/test-apps-commit.mjs",
    "scripts/test-apps-first-load.mjs",
    "scripts/test-apps-sweep.mjs",
    "scripts/test-apps.mjs",
    "scripts/upgrade-flow.mjs",
    "scripts/whole-in-window.mjs",
  ]);
  const studio = files("scripts/test-studio.mjs");
  for (const file of ["test-studio", "studio-look-checks", "test-public-look", "first-look-checks"])
    assert.ok(studio.includes(`scripts/${file}.mjs`), file);
  assert.ok(!studio.includes("scripts/ports.mjs"));
  // A bare import and one from the folder above count too.
  const made = {
    "a/b.mjs": `import "./c.mjs";\nawait import("../d.mjs");\nimport { e } from './e.mjs';`,
    "a/c.mjs": "",
    "a/e.mjs": "",
    "d.mjs": "",
  };
  assert.deepEqual(
    walkFiles("a/b.mjs", (path) => made[path]),
    ["a/b.mjs", "a/c.mjs", "d.mjs", "a/e.mjs"],
  );
});

test("an import counts only as code (T4790)", () => {
  const source = [
    'import a from "./a.mjs"; // import "./no1.mjs"',
    '/* from "./no2.mjs"',
    ' import "./no3.mjs" */ export { b } from "./b.mjs";',
    `const said = 'import "./no4.mjs"' + "from './no5.mjs'";`,
    `const text = \`import "./no6.mjs" \${await import("./c.mjs")} \${\`from "./no7.mjs" \${"}"}\`} // \`;`,
    `const odd = /["'\`/]/.test(said) ? 4 / 2 : 1 / 1;`,
    'const url = "https://example.invalid/"; import("./d.mjs");',
    "await import(`./e.mjs`);",
    'import f from "./it\\"s.mjs";',
  ].join("\n");
  assert.deepEqual(
    importsOf(source).filter((name) => name.length === 7),
    ["./a.mjs", "./b.mjs", "./c.mjs", "./d.mjs", "./e.mjs"],
  );
  assert.ok(!importsOf(source).some((name) => name.includes("no")));
  // Every script here is read to its end: what a looser look finds more is written in a text.
  for (const name of readdirSync(join(repoRoot, "scripts"))) {
    if (!name.endsWith(".mjs") || name.endsWith(".test.mjs")) continue;
    const text = readFileSync(join(repoRoot, "scripts", name), "utf8");
    const all = [...text.matchAll(/^(?:import|export)\b[^;]*?\bfrom\s*"(\.[^"]+\.mjs)";/gm)];
    const read = importsOf(text);
    for (const [, from] of all) assert.ok(read.includes(from), `${name}: ${from}`);
  }
});

test("a pass is noted for the file and the walk that ran, not for its content elsewhere (T4790)", () => {
  const { run } = scratch();
  const dir = run("pwd").stdout.trim();
  run(`git commit -q --allow-empty -m base && git tag base &&
    echo 'import "./one.mjs";' > scripts/test-apps.mjs && echo 'import "./two.mjs";' > scripts/test-studio.mjs &&
    echo 'export const step = 1;' > scripts/one.mjs && cp scripts/one.mjs scripts/two.mjs &&
    git add -A && git commit -qm walks`);
  const ran = () =>
    checkWalks("base", "HEAD", dir)
      .filter((f) => f.ran)
      .map((f) => f.file)
      .sort();
  walkRecord("scripts/test-apps.mjs", dir)("crm");
  assert.deepEqual(ran(), ["scripts/one.mjs", "scripts/test-apps.mjs"]);
  walkRecord("scripts/test-studio.mjs", dir)("Studio");
  assert.equal(ran().length, 4);
  // A note from before it named its file and walk says nothing.
  run("rm -r .git/verified/walk && mkdir -p .git/verified/walk");
  run(
    "printf 'crm\\t2026-01-01T00:00:00.000Z\\n' > .git/verified/walk/$(git hash-object scripts/one.mjs)",
  );
  assert.deepEqual(ran(), []);
});

test("the pair apps are asked for when their file or pairFlow changes, and only then (T6084)", () => {
  const { run } = scratch();
  const dir = run("pwd").stdout.trim();
  const write = (file, text) => writeFileSync(join(dir, "scripts", file), text);
  const apps = (flow, rest) =>
    write(
      "test-apps.mjs",
      `import "./feature-pairs.mjs";\nasync function pairFlow(name) {\n  return ${flow};\n}\n${rest}\n`,
    );
  const pairsFile = (more) =>
    write("feature-pairs.mjs", `export const variants = ["pair-a", "pair-b"];\n${more}\n`);
  const asked = (change) => {
    change();
    run("git add -A && git commit -qm change");
    const needs = checkWalks("HEAD~1", "HEAD", dir).flatMap((f) => f.pairs ?? []);
    return [...new Set(needs)];
  };
  apps(1, "");
  pairsFile("");
  run("git add -A && git commit -qm base");
  assert.deepEqual(
    asked(() => apps(1, "// another step")),
    [],
  );
  assert.deepEqual(
    asked(() => apps(2, "// another step")),
    ["pair-a", "pair-b"],
  );
  assert.deepEqual(
    asked(() => pairsFile("// a check")),
    ["pair-a", "pair-b"],
  );
  // The pre-push says so, also for content that passed here.
  run("scripts/mark-verified.sh");
  assert.match(run("git push -q origin c/x").stderr, /scripts\/ci-one\.sh pair-a --ref/);
  // A change after a line that starts with a brace inside a text is still pairFlow's.
  const braced = (last) => apps(`\`\n}\n\` + ${last}`, "");
  asked(() => braced(1));
  assert.deepEqual(
    asked(() => braced(2)),
    ["pair-a", "pair-b"],
  );
  // A copy in a comment is read for neither: the runs are asked for.
  asked(() => apps(1, ""));
  asked(() => apps(1, "/*\nasync function pairFlow(name) {\n}\n*/"));
  assert.deepEqual(
    asked(() => apps(2, "/*\nasync function pairFlow(name) {\n}\n*/")),
    ["pair-a", "pair-b"],
  );
  assert.match(
    asked(() => pairsFile('/*\nexport const variants = ["pair-a"];\n*/'))[0],
    /not read/,
  );
  // A comment beside an entry is no part of its name (T6864).
  const commented = 'export const variants = [\n  "pair-a", // one\n  /* two */ "pair-b",\n];';
  assert.deepEqual(
    asked(() => write("feature-pairs.mjs", `${commented}\n`)),
    ["pair-a", "pair-b"],
  );
  // A list not read whole, and a pair file taken away, ask for one no job has.
  for (const list of [
    "make()",
    `["pair-a", 'pair-b']`,
    `["pair-a", ...more]`,
    `["pair-/* note */a"]`,
    `["pair-a", /* empty */, "pair-b"]`,
  ])
    assert.match(
      asked(() => write("feature-pairs.mjs", `export const variants = ${list};\n`))[0],
      /not read/,
      list,
    );
  assert.match(
    asked(() => {
      rmSync(join(dir, "scripts/feature-pairs.mjs"));
      write("test-apps.mjs", "// no pairs\n");
    })[0],
    /not read/,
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
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /scripts\/st\u00e9g\.mjs has changes no run has passed with yet/);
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

test("a Co-Authored-By line may name a model on the outside list; the same name elsewhere is refused (T3449)", () => {
  const { run, work } = scratch();
  const words = join(dirname(work), "words.txt");
  writeFileSync(words, "zorblax\n");
  const extra = { PRE_PUSH_WORDS_FILE: words };
  const by = "Co-Authored-By: Zorblax 6.3 <t@example.invalid>\nTask: T12";
  const commit = (n, subject, body) =>
    run(
      `echo 'export const a = ${n};' > code.ts && git commit -qa -m '${subject}' -m '${body}' && scripts/mark-verified.sh`,
      { NO_SIGN: "1" },
    );
  commit(21, "a fix", by);
  let r = run("git push -q origin c/x", extra);
  assert.equal(r.status, 0, r.stderr);
  commit(22, "a fix zorblax asked for", by);
  r = run("git push -q origin c/x", extra);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /names a reviewer or review tool \("zorblax"\)/);
  run("git reset -q --hard HEAD~1");
  commit(23, "a fix", `${by}\nRead-by: Zorblax`);
  assert.match(run("git push -q origin c/x", extra).stderr, /names a reviewer/);
  run("git reset -q --hard HEAD~1");
  // A line that only looks like the trailer, in the text.
  commit(24, "a fix", `Co-Authored-By: zorblax found it\n\nAnd fixed.\n\n${by}`);
  assert.match(run("git push -q origin c/x", extra).stderr, /names a reviewer/);
});

test("a commit whose last paragraph lacks its model or its task is refused, with the lines to add (T3449)", () => {
  const { run } = scratch();
  let n = 30;
  const push = (body, env = {}) => {
    n++;
    run(
      `git switch -q -c s/${n} main && echo 'export const a = ${n};' > code.ts && git commit -qa -m change -m "$BODY" && scripts/mark-verified.sh`,
      { NO_SIGN: "1", BODY: body, ...env },
    );
    return run(`git push -q origin s/${n}`);
  };
  const by = "Co-Authored-By: Claude Opus 5.5 <t@example.invalid>";
  for (const [body, lacks] of [
    ["No trailers at all.", "the model"],
    ["Task: T12", "the model"],
    ["Co-Authored-By: Claude <t@example.invalid>\nTask: T12", "the model"],
    ["Co-Authored-By: Claude 5.5 <t@example.invalid>\nTask: T12", "the model"],
    ["Co-Authored-By: A Person <p@example.invalid>\nTask: T12", "the model"],
    // Any word with a number is no model, nor is a family, a tool or a version under another's name.
    ["Co-Authored-By: Person 2 <p@example.invalid>\nTask: T12", "the model"],
    ["Co-Authored-By: GPT 6.2 <t@example.invalid>\nTask: T12", "the model"],
    // The provider's spelling needs a known family after the version (T4416).
    ["Co-Authored-By: GPT-6.1 <t@example.invalid>\nTask: T12", "the model"],
    ["Co-Authored-By: GPT-6.1 Nobody <t@example.invalid>\nTask: T12", "the model"],
    ["Co-Authored-By: Claude Quux 6.3 <t@example.invalid>\nTask: T12", "the model"],
    ["Co-Authored-By: Claude Opus <t@example.invalid>\nTask: T12", "the model"],
    // A line with no model hides nothing beside one that names it.
    [`${by}\nCo-Authored-By: Claude <t@example.invalid>\nTask: T12`, "the model"],
    [by, "its task"],
    [`${by}\nTask: the hook`, "its task"],
    // In the text, not in the last paragraph.
    [`${by}\nTask: T12\n\nAnd one more thing.`, "the model"],
  ]) {
    const r = push(body);
    assert.notEqual(r.status, 0, body);
    assert.match(r.stderr, new RegExp(`does not name ${lacks}`), body);
    assert.match(r.stderr, /Co-Authored-By: Claude Opus 5\.5 <.*\n {2}Task: T1234/);
  }
  for (const body of [
    `${by}\nTask: T12`,
    "Signed-off-by: A Person <p@example.invalid>\nCo-Authored-By: Quux 6.3 <t@example.invalid>\nTask: T12, T13\nSession: https://example.invalid/x",
    `Co-Authored-By: A Person <p@example.invalid>\n${by}\nTask: T12`,
    // The provider's own spelling of a known family (T4416).
    "Co-Authored-By: GPT-6.1 Quux <t@example.invalid>\nTask: T12",
  ]) {
    const r = push(body);
    assert.equal(r.status, 0, r.stderr);
  }
  // A bot's commit passes; an edit made on GitHub's site is somebody's work.
  assert.match(push("x", { GIT_COMMITTER_EMAIL: "noreply@github.com" }).stderr, /the model/);
  assert.equal(push("x", { GIT_AUTHOR_EMAIL: "1+dep[bot]@users.noreply.github.com" }).status, 0);
});

test("a commit before the last one is asked too, a merge git makes by itself is not, one with a hand's work is (T3449)", () => {
  const { run } = scratch();
  const bare = { NO_SIGN: "1" };
  run("echo 'export const a = 50;' > code.ts && git commit -qam first", bare);
  run(
    "echo 'export const a = 51;' > code.ts && git commit -qam second && scripts/mark-verified.sh",
  );
  let r = run("git push -q origin c/x");
  assert.notEqual(r.status, 0);
  assert.match(
    r.stderr,
    new RegExp(
      `message of ${run("git rev-parse --short HEAD~1").stdout.trim()} does not name the model`,
    ),
  );
  run(`git switch -q main && echo m > m.ts && git add -A && git commit -qm main2 && scripts/mark-verified.sh && git push -q origin main
git switch -q -c c/m main~1 && echo y > y.ts && git add -A && git commit -qm y`);
  run("git merge -q --no-edit main && scripts/mark-verified.sh", bare);
  r = run("git push -q origin c/m");
  assert.equal(r.status, 0, r.stderr);
  run("git switch -q -c c/h main~1 && echo h > h.ts && git add -A && git commit -qm h");
  run(
    "git merge -q --no-commit main && echo slipped > h.ts && git add -A && git commit -qm merge && scripts/mark-verified.sh",
    bare,
  );
  r = run("git push -q origin c/h");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /does not name the model/);
  // GitHub made that same merge itself: its own, never asked.
  run("git commit -q --amend --no-edit", { ...bare, GIT_COMMITTER_EMAIL: "noreply@github.com" });
  r = run("git push -q origin c/h");
  assert.equal(r.status, 0, r.stderr);
  // A commit the remote already has is not asked again.
  run("git switch -q -c c/o main && git commit -q --allow-empty -m old", bare);
  run(
    "git -C ../origin.git fetch -q ../work c/o:c/o && git fetch -q && echo 'export const a = 52;' > code.ts && git commit -qam new && scripts/mark-verified.sh",
  );
  r = run("git push -q origin c/o");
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
