// T4837: which checks run before the merge and which after it, through ci.yml's own conditions and shell: the
// scope step on real commits, and the two jobs that report, for every result that can reach them.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

const { parse } = createRequire(new URL("../packages/core/package.json", import.meta.url))("yaml");
const text = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const { on, jobs, concurrency } = parse(text(".github/workflows/ci.yml"));
const SHORT = ["scope", "secrets", "policy", "lint", "build", "units"];
/** The jobs that do the short checks' work: `units` only says how its parts ended. */
const WORK = ["secrets", "policy", "lint", "build", "units-part"];
const RULES = ["lane-scope.mjs", "sensitive-read.mjs", "sensitive-paths.txt", "speech-paths.mjs"];
const made = [];
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});
const scratch = () => {
  const dir = mkdtempSync(join(tmpdir(), "ci-lane-"));
  made.push(dir);
  return dir;
};
const bash = (script, env, cwd) =>
  spawnSync("bash", ["-e", "-c", script], {
    cwd,
    encoding: "utf8",
    env: { PATH: process.env.PATH, ...env },
  });

/** A run's place in GitHub's line: ci.yml's own expression, whose operators mean the same in JavaScript. */
function place(run) {
  const [, before, expression] = /^(.*?)\$\{\{ (.*) \}\}$/.exec(concurrency.group);
  const github = { ref: "refs/heads/main", run_id: "10", run_attempt: "1", event: {}, ...run };
  github.event = { pull_request: {}, ...github.event };
  const format = (words, value) => words.replace("{0}", value);
  return before + new Function("github", "format", `return ${expression}`)(github, format);
}

/** The scope step's outputs for a pull request that writes `files`, merged into main as GitHub does. */
function scope(files, { main = {}, ...env } = {}) {
  const dir = scratch();
  const git = (...args) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
      cwd: dir,
      encoding: "utf8",
    }).trim();
  const commit = (all) => {
    for (const [path, content] of Object.entries(all)) {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      if (content === null) rmSync(join(dir, path));
      else writeFileSync(join(dir, path), content);
    }
    git("add", "-A");
    git("commit", "-q", "-m", "x");
  };
  git("init", "-q", "-b", "main");
  commit({
    ...Object.fromEntries(RULES.map((f) => [`scripts/${f}`, text(`scripts/${f}`)])),
    ...main,
  });
  const base = git("rev-parse", "HEAD");
  git("switch", "-q", "-c", "change");
  commit(files);
  git("switch", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "merge", "change");
  const [out, summary] = ["out", "summary"].map((f) => join(scratch(), f));
  const temp = join(dir, "temporary");
  mkdirSync(temp);
  for (const f of [out, summary]) writeFileSync(f, "");
  const step = jobs.scope.steps.find((s) => s.id === "scope");
  const run = bash(
    step.run,
    {
      GITHUB_EVENT_NAME: "pull_request",
      GITHUB_OUTPUT: out,
      GITHUB_STEP_SUMMARY: summary,
      BASE: base,
      FULL_CI: "false",
      LABELLED: "false",
      FORK: "false",
      WIDE_LANE: "true",
      TMPDIR: temp,
      ...env,
    },
    dir,
  );
  assert.equal(run.status, 0, run.stdout + run.stderr);
  const said = Object.fromEntries(
    readFileSync(out, "utf8")
      .split("\n")
      .filter((line) => /^\w+=\w*$/.test(line))
      .map((line) => line.split("=")),
  );
  return { ...said, summary: readFileSync(summary, "utf8"), temporary: readdirSync(temp) };
}

const ORDINARY = { "apps/studio/src/App.tsx": "x", "packages/core/src/ir.ts": "x" };

test("the scope step leaves no temporary rules directory", () => {
  assert.deepEqual(scope(ORDINARY).temporary, []);
  const refused = scope(ORDINARY, { main: { "scripts/lane-scope.mjs": "process.exit(1);\n" } });
  assert.equal(refused.lane, "false");
  assert.deepEqual(refused.temporary, []);
});

test("an ordinary change is in the lane only while the variable is exactly true", () => {
  const said = scope(ORDINARY);
  assert.equal(said.lane, "true");
  assert.deepEqual([said.basics, said.full, said.studio], ["true", "false", "true"]);
  for (const WIDE_LANE of ["", "false", "TRUE", "1"])
    assert.equal(scope(ORDINARY, { WIDE_LANE }).lane, "false", WIDE_LANE);
});

test("a label, a fork and the full check for every engine change keep a change out", () => {
  const labelled = scope(ORDINARY, { LABELLED: "true" });
  assert.deepEqual([labelled.lane, labelled.full], ["false", "true"]);
  assert.equal(scope(ORDINARY, { FORK: "true" }).lane, "false");
  assert.equal(scope(ORDINARY, { FULL_CI: "true" }).lane, "false");
  assert.equal(scope(ORDINARY, { BASE: "f".repeat(40) }).lane, "false");
});

test("one path that stays out keeps the whole change out, and is named", () => {
  for (const path of [
    "packages/core/src/auth.ts",
    "packages/adapter-tanstack/src/pages/legal.ts",
    ".github/workflows/one.yml",
    "examples/crm/package.json",
    "pnpm-lock.yaml",
    "packages/core/schema/smithable.schema.json",
    "scripts/embed.mjs",
    "scripts/fixtures/custom-code/package.json",
    "scripts/fixtures/custom-code/tsconfig.json",
    ".githooks/pre-push",
    "packages/core/src/theme-schema.ts",
    "packages/core/src/sections/outgoing/when.ts",
    "packages/adapter-tanstack/src/payments.ts",
    "packages/adapter-tanstack/templates/src/kit/PushChoices.tsx",
    "packages/cli/src/privacy-review.ts",
    "examples/crm/smithable.auth.yml",
  ]) {
    const said = scope({ ...ORDINARY, [path]: "x" });
    assert.equal(said.lane, "false", path);
    assert.ok(said.summary.includes(`Not in the wide lane: ${path} (`), said.summary);
  }
  const checks = { "scripts/test-studio.mjs": "x", "scripts/studio-chat-checks.mjs": "x" };
  assert.equal(scope({ ...ORDINARY, ...checks }).lane, "true");
});

test("a name git writes in quotes stays out: no rule would match it", () => {
  const said = scope({ ...ORDINARY, "packages/core/src/auth-å.ts": "x" });
  assert.equal(said.lane, "false");
  assert.match(said.summary, /a name that cannot be judged/);
});

test("a removed or moved file counts by the path it had", () => {
  const main = { "packages/core/src/auth.ts": "the same content, long enough to be a move\n" };
  const [[path, content]] = Object.entries(main);
  assert.equal(scope({ [path]: null }, { main }).lane, "false");
  assert.equal(scope({ [path]: null, "packages/core/src/a.ts": content }, { main }).lane, "false");
});

test("main's rules decide, never the pull request's; without them nothing is in the lane", () => {
  const said = scope({ "scripts/lane-scope.mjs": 'console.log("true");\n' });
  assert.equal(said.lane, "false");
  const main = { "scripts/sensitive-paths.txt": "# nothing\n" };
  const none = scope(ORDINARY, { main });
  assert.equal(none.lane, "false");
  assert.match(none.summary, /could not be judged/);
});

test("a push to main while the lane is on, the daily run and a run by hand check everything", () => {
  for (const GITHUB_EVENT_NAME of ["push", "workflow_dispatch"]) {
    const said = scope(ORDINARY, { GITHUB_EVENT_NAME, BASE: "" });
    assert.deepEqual([said.full, said.basics, said.lane], ["true", "true", "false"]);
    // Studio's smoke test is in no part of the full check: after a merge it always runs.
    assert.equal(said.studio, String(GITHUB_EVENT_NAME === "push"));
  }
  assert.deepEqual(on.push, { branches: ["main"] });
  // One run after a merge at a time, none cut off, apart from the daily run's group.
  assert.equal(place({ event_name: "push" }), "ci-after-merge");
  assert.equal(place({ event_name: "schedule" }), "ci-refs/heads/main");
  assert.match(
    concurrency["cancel-in-progress"],
    /^\$\{\{ github\.event_name == 'pull_request' \}\}$/,
  );
});

test("a push to main while the lane is closed runs the short checks and nothing longer (T5514)", () => {
  for (const WIDE_LANE of ["", "false", "TRUE", "1"]) {
    const said = scope(ORDINARY, { GITHUB_EVENT_NAME: "push", BASE: "", WIDE_LANE });
    assert.deepEqual(
      [said.basics, said.full, said.studio, said.speech, said.lane],
      ["true", "false", "false", "false", "false"],
      WIDE_LANE,
    );
  }
  // The daily run and one by hand never ask the variable.
  const hand = { GITHUB_EVENT_NAME: "workflow_dispatch", BASE: "", WIDE_LANE: "false" };
  assert.equal(scope(ORDINARY, hand).full, "true");
  assert.equal(jobs.scope.if, undefined, "no push is skipped");
  assert.match(
    jobs.site.if,
    /&& \(github\.event_name != 'push' \|\| needs\.scope\.outputs\.full == 'true'\) &&/,
  );
  for (const name of WORK)
    assert.equal(jobs[name].if, "needs.scope.outputs.basics == 'true'", name);
});

test("a run started again after a merge has its own place in the line, a pull request's does not (T5066)", () => {
  const push = { event_name: "push", run_id: "11" };
  const again = place({ ...push, run_attempt: "2" });
  // Neither the run of a newer merge nor another run started again is in it.
  assert.equal(again, "ci-rerun-11");
  assert.notEqual(again, place({ ...push, run_id: "12", run_attempt: "2" }));
  assert.equal(place({ ...push, run_attempt: "10" }), again);
  for (const event_name of ["schedule", "workflow_dispatch"])
    assert.equal(place({ event_name, run_id: "13", run_attempt: "2" }), "ci-rerun-13");
  // An older commit's run, started again, still gives way to a newer push of the pull request.
  const pull = { event_name: "pull_request", event: { pull_request: { number: 7 } } };
  assert.equal(place({ ...pull, run_attempt: "2" }), "ci-7");
  assert.equal(place(pull), "ci-7");
});

test("every run of a pull request reports check, also one a label started", () => {
  assert.match(
    jobs.check.if,
    /^\$\{\{ !cancelled\(\) && github\.event_name == 'pull_request' \}\}$/,
  );
  assert.ok(on.pull_request.types.includes("labeled"));
  // Which label it was decides nothing: the labels the pull request has do, in the scope step.
  assert.doesNotMatch(text(".github/workflows/ci.yml"), /github\.event\.(label\b|action)/);
  assert.match(concurrency.group, /github\.event\.pull_request\.number \|\| github\.ref \}\}$/);
});

test("the short checks are jobs of their own that always run, the long ones wait for the lane's word", () => {
  for (const name of WORK) {
    assert.equal(jobs[name].needs, "scope", name);
    assert.equal(jobs[name].if, "needs.scope.outputs.basics == 'true'", name);
  }
  assert.deepEqual(jobs["short-result"].needs, SHORT);
  for (const name of ["site", "studio-smoke"])
    assert.match(jobs[name].if, / && needs\.scope\.outputs\.lane != 'true'$/, name);
  for (const name of [
    "short-result",
    "site",
    "studio-smoke",
    "full-plan",
    "full-apps",
    "full-studio",
  ])
    assert.ok(jobs["full-result"].needs.includes(name), name);
  const commands = (name) => jobs[name].steps.map((s) => s.run ?? "").join("\n");
  assert.match(commands("lint"), /^pnpm lint$/m);
  assert.match(commands("build"), /^pnpm build$/m);
  assert.match(commands("site"), /^pnpm site$/m);
});

/** A reporting job's own shell, with `results` for the jobs it needs (success unless named). */
function report(name, results = {}, outputs = {}) {
  const all = Object.fromEntries(jobs[name].needs.map((n) => [n, results[n] ?? "success"]));
  const value = (expression) =>
    expression
      .replace(/\$\{\{ join\(needs\.\*\.result, ' '\) \}\}/, Object.values(all).join(" "))
      .replace(/\$\{\{ needs\.([\w-]+)\.result \}\}/, (_, n) => all[n] ?? assert.fail(n))
      .replace(/\$\{\{ needs\.scope\.outputs\.(\w+) \}\}/, (_, n) => outputs[n] ?? "")
      .replace(/\$\{\{ github\.event_name \}\}/, outputs.event ?? "pull_request")
      .replace(/\$\{\{ github\.event\.pull_request\.head.* \}\}/, outputs.fork ?? "false");
  // The one that judges; `check` names the commit of main it was built with before it.
  const step = jobs[name].steps.find((s) => s.env);
  const env = Object.fromEntries(Object.entries(step.env).map(([k, v]) => [k, value(v)]));
  assert.ok(!Object.values(env).join().includes("${{"));
  return bash(step.run, { ...env, GITHUB_STEP_SUMMARY: "/dev/null" }).status === 0;
}
const NOT_GREEN = ["failure", "cancelled", "skipped"];

test("short-result is green only when every short check ended in success", () => {
  assert.equal(report("short-result"), true);
  for (const name of SHORT)
    for (const result of NOT_GREEN)
      assert.equal(report("short-result", { [name]: result }), false, `${name} ${result}`);
});

test("the unit tests are divided over two jobs, and units is green only when both passed (T5239)", () => {
  const { strategy, steps } = jobs["units-part"];
  // Each part once, and the count from the list itself: a part left out would be tests that nobody runs.
  assert.deepEqual(strategy, { "fail-fast": false, matrix: { part: [1, 2] } });
  assert.match(
    steps.at(-1).run,
    /^pnpm test --shard=\$\{\{ matrix\.part \}\}\/\$\{\{ strategy\.job-total \}\}$/,
  );
  assert.deepEqual(jobs.units.needs, ["scope", "units-part"]);
  // It reports a failed part, and is not skipped with it.
  assert.match(
    jobs.units.if,
    /^\$\{\{ !cancelled\(\) && needs\.scope\.outputs\.basics == 'true' \}\}$/,
  );
  assert.equal(report("units"), true);
  for (const result of NOT_GREEN)
    assert.equal(report("units", { "units-part": result }), false, result);
});

test("full-result after a merge asks for every long check, Studio's smoke test and the site too", () => {
  const push = { event: "push" };
  assert.equal(report("full-result", {}, push), true);
  for (const name of [
    "short-result",
    "site",
    "studio-smoke",
    "full-plan",
    "full-apps",
    "full-studio",
  ])
    for (const result of ["failure", "cancelled"])
      assert.equal(report("full-result", { [name]: result }, push), false, `${name} ${result}`);
  for (const name of ["site", "studio-smoke", "full-plan"])
    assert.equal(report("full-result", { [name]: "skipped" }, push), false, name);
  // A labelled pull request without a Studio change, and the daily run, have no smoke test to wait for.
  for (const event of ["pull_request", "schedule"])
    assert.equal(report("full-result", { "studio-smoke": "skipped" }, { event }), true, event);
});

test("check asks for the site and Studio's smoke test outside the lane, and not in it", () => {
  const ran = { "after-merge": "skipped", "full-result": "skipped" };
  const studio = { studio: "true", lane: "false" };
  assert.equal(report("check", ran, studio), true);
  assert.equal(report("check", { ...ran, "studio-smoke": "skipped" }, { lane: "false" }), true);
  for (const result of NOT_GREEN)
    for (const name of ["scope", "short-result", "site", "studio-smoke"])
      if (name !== "scope" || result !== "skipped")
        assert.equal(
          report("check", { ...ran, [name]: result }, studio),
          false,
          `${name} ${result}`,
        );
  const later = { site: "skipped", "studio-smoke": "skipped", "full-result": "skipped" };
  const lane = { studio: "true", lane: "true" };
  assert.equal(report("check", later, lane), true);
  assert.equal(report("check", later, studio), false);
  for (const result of NOT_GREEN)
    for (const name of ["short-result", "after-merge"])
      assert.equal(report("check", { ...later, [name]: result }, lane), false, `${name} ${result}`);
  // A full run that was ordered and failed; and a fork's engine change, as before.
  assert.equal(report("check", { ...ran, "full-result": "failure" }, studio), false);
  assert.equal(report("check", ran, { ...studio, engine: "true", fork: "true" }), false);
  // Ordered and skipped, as for a labelled fork that changes no engine file: no pass either.
  const ordered = { ...studio, full: "true" };
  assert.equal(report("check", { "after-merge": "skipped" }, ordered), true);
  assert.equal(report("check", ran, ordered), false);
  assert.equal(report("check", ran, { ...ordered, fork: "true" }), false);
});

// Johan, 2026-12-26: a release of smithable.ai is started by hand only (docs/ci.md), so no workflow or script here
// asks another repository for one, a green full check of main included.
test("nothing in this repository starts a release of smithable.ai", () => {
  const root = new URL("..", import.meta.url);
  const files = execFileSync("git", ["ls-files", ".github", "scripts"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => /\.(ya?ml|sh|mjs|js|ts)$/.test(f) && !/\.test\./.test(f));
  assert.ok(files.includes(".github/workflows/ci.yml") && files.includes("scripts/merge-green.sh"));
  const starts =
    /CLOUD_RELEASE_TOKEN|\bimages\.yml\b|repository_dispatch|repos\/[^\s"'`]*\/dispatches/;
  const lines = files.flatMap((f) =>
    text(f)
      .split("\n")
      .filter((line) => starts.test(line))
      .map((line) => `${f}: ${line.trim()}`),
  );
  assert.deepEqual(lines, []);
  assert.match("gh workflow run images.yml --repo smithable/smithable-cloud --ref main", starts);
});

// T6295: a short fault at GitHub is tried again, and nothing that tests the change is.
const whole = (step) =>
  step.uses?.startsWith("actions/checkout@") && String(step.with?.["fetch-depth"]).includes("0");

test("only a checkout, an upload tried again and figures to read may fail without failing their job", () => {
  const allowed = Object.entries(jobs).flatMap(([job, { steps = [], ...rest }]) => {
    assert.equal(rest["continue-on-error"], undefined, job);
    return steps
      .filter((step) => step["continue-on-error"] !== undefined && !whole(step))
      .map((step) => `${job}: ${step.id ?? step.name}`);
  });
  assert.deepEqual(allowed, [
    "full-apps: spec1",
    "full-apps: spec2",
    "full-studio: Save burst timings",
  ]);
});

test("a lost upload of the spec checks is tried under new names, and all three lost is red", () => {
  const uploads = jobs["full-apps"].steps.filter((step) =>
    step.with?.name?.startsWith("spec-checks-"),
  );
  assert.equal(uploads.length, 3);
  assert.equal(new Set(uploads.map((step) => step.with.name)).size, 3);
  for (const step of uploads) {
    assert.equal(step.uses, uploads[0].uses);
    assert.deepEqual({ ...step.with, name: "" }, { ...uploads[0].with, name: "" });
    assert.equal(step.with["if-no-files-found"], "error");
    assert.ok(step["timeout-minutes"] <= 2);
  }
  assert.equal(uploads[0].if, undefined);
  assert.equal(uploads[1].if, `steps.${uploads[0].id}.outcome == 'failure'`);
  assert.equal(uploads[2].if, `steps.${uploads[1].id}.outcome == 'failure'`);
  assert.equal(uploads[2]["continue-on-error"], undefined);
});

test("every checkout of the whole history has a limit and one more try", () => {
  const seen = [];
  for (const [name, job] of Object.entries(jobs)) {
    const at = (job.steps ?? []).flatMap((step, i) => (whole(step) ? [i] : []));
    if (!at.length) continue;
    seen.push(name);
    assert.deepEqual(at, [0, 1], name);
    const [first, second] = job.steps;
    assert.equal(second.if, `steps.${first.id}.outcome == 'failure'`, name);
    assert.equal(first.if, undefined, name);
    assert.equal(first["continue-on-error"], true, name);
    assert.equal(second["continue-on-error"], undefined, name);
    assert.equal(second.uses, first.uses, name);
    assert.deepEqual(second.with, first.with, name);
    assert.ok(first["timeout-minutes"] + second["timeout-minutes"] < job["timeout-minutes"], name);
  }
  assert.deepEqual(seen, [
    "scope",
    "secrets",
    "policy",
    "lint",
    "build",
    "units-part",
    "site",
    "full-plan",
  ]);
});
