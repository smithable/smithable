// T4838: which of main's commits a full run says it covers, on a real history with GitHub's answers stood in for,
// and that ci.yml puts it where it can be read.
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test } from "node:test";
import { fileURLToPath } from "node:url";

const { parse } = createRequire(new URL("../packages/core/package.json", import.meta.url))("yaml");
const { jobs } = parse(
  readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8"),
);
const script = fileURLToPath(new URL("covered-range.mjs", import.meta.url));
const dir = mkdtempSync(join(tmpdir(), "covered-range-"));
after(() => rmSync(dir, { recursive: true, force: true }));
const git = (...args) =>
  execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@t", ...args], {
    cwd: dir,
    encoding: "utf8",
  }).trim();
const commit = (subject) => {
  git("commit", "-q", "--allow-empty", "-m", subject);
  return git("rev-parse", "HEAD");
};
git("init", "-q", "-b", "main");
const [a, b, c] = ["a", "b", "c"].map(commit);
// A merge: its branch's own commit is not one of main's.
git("switch", "-q", "-c", "change");
const inside = commit("inside");
git("switch", "-q", "main");
git("merge", "-q", "--no-ff", "-m", "d", "change");
const d = git("rev-parse", "HEAD");
const e = commit("e `code`");

// GitHub, as far as the script asks: a run's jobs by its id, "broken" for an answer that is none.
writeFileSync(
  join(dir, "gh"),
  `#!${process.execPath}
const answers = JSON.parse(process.env.ANSWERS);
const path = process.argv[3];
const answer = answers[path.match(/runs\\/(\\d+)\\/jobs/)?.[1] ?? "runs"];
if (!answer) { console.error("HTTP 502"); process.exit(1); }
console.log(JSON.stringify(answer));
`,
);
chmodSync(join(dir, "gh"), 0o755);

// For the deadline cases, Git still uses the real history. GitHub either spends part of the shared
// budget answering the run list or stalls until its subprocess deadline, regardless of host load.
const deadlineFixture = join(dir, "deadline.mjs");
writeFileSync(
  deadlineFixture,
  `import childProcess from "node:child_process";
import { syncBuiltinESMExports } from "node:module";
const { execFileSync } = childProcess;
let now = 0;
Date.now = () => now;
childProcess.execFileSync = (command, args, options) => {
  if (command !== "gh") return execFileSync(command, args, options);
  console.error("deadline " + JSON.stringify([options.timeout, options.killSignal]));
  if (process.env.STALL === "all" || args[1].includes("/jobs")) {
    now += options.timeout;
    throw new Error("GitHub timed out");
  }
  now += 1000;
  return JSON.stringify(JSON.parse(process.env.ANSWERS).runs);
};
syncBuiltinESMExports();
`,
);

/** Each run: its commit, what its full-result says (undefined: it has none) and what else it is. */
function range(runs, { before = d, readable = true, stall = "", limit } = {}) {
  const answers = {};
  if (readable)
    answers.runs = {
      workflow_runs: runs.map(([head_sha, , more], id) => ({
        id: id + 1,
        head_sha,
        event: "push",
        status: "completed",
        conclusion: "success",
        ...more,
      })),
    };
  for (const [id, [, result]] of runs.entries())
    if (result !== "broken")
      answers[id + 1] = { jobs: result ? [{ name: "full-result", conclusion: result }] : [] };
  const summary = join(dir, "summary");
  writeFileSync(summary, "");
  const args = stall ? ["--import", deadlineFixture, script] : [script];
  const run = spawnSync(process.execPath, args, {
    cwd: dir,
    encoding: "utf8",
    env: {
      PATH: `${dir}:${process.env.PATH}`,
      GITHUB_REPOSITORY: "o/r",
      GITHUB_STEP_SUMMARY: summary,
      ANSWERS: JSON.stringify(answers),
      BEFORE: before,
      STALL: stall,
      ...(limit ? { COVERED_RANGE_MS: String(limit) } : {}),
    },
    timeout: 120_000,
  });
  assert.ifError(run.error);
  assert.equal(run.status, 0, run.stderr);
  return { said: run.stdout.trim(), errors: run.stderr, summary: readFileSync(summary, "utf8") };
}

test("a run covers from the last commit a run has tested, green or red", () => {
  assert.equal(range([[d, "success"]]).said, `${d}..${e}`);
  assert.equal(range([[d, "failure"]]).said, `${d}..${e}`);
  // The nearest one, wherever GitHub lists it, and whatever started it.
  const mixed = [
    [a, "success"],
    [c, "success", { event: "schedule" }],
    [b, "success"],
  ];
  assert.equal(range(mixed).said, `${c}..${e}`);
});

test("it reaches back past a run that was replaced, cancelled, still goes or tested nothing", () => {
  const { said, summary } = range([
    [d, undefined, { conclusion: "cancelled" }],
    [c, "success", { status: "in_progress", conclusion: null }],
    [b, "skipped"],
    [a, "success"],
  ]);
  assert.equal(said, `${a}..${e}`);
  // Every commit of main's in the range, by hash and with its subject; none of a merged branch's.
  assert.deepEqual(summary.match(/^[0-9a-f]{40} .*$/gm), [
    `${e} e \`code\``,
    `${d} d`,
    `${c} c`,
    `${b} b`,
  ]);
});

test("a push that started nothing is not even asked about", () => {
  const { said, errors } = range([
    [d, "broken", { conclusion: "skipped" }],
    [c, "success"],
  ]);
  assert.equal(said, `${c}..${e}`);
  assert.equal(errors, "");
});

test("neither a run of its own commit nor one of another history counts", () => {
  const own = [
    [e, "success"],
    [inside, "success"],
    [d, "success", { event: "pull_request" }],
    [b, "success"],
  ];
  assert.equal(range(own).said, `${b}..${e}`);
});

test("what cannot be read is not claimed", () => {
  // A run that cannot be read has covered nothing.
  assert.equal(
    range([
      [d, "broken"],
      [c, "success"],
    ]).said,
    `${c}..${e}`,
  );
  // No list, or no run in it: what the push brought, or the one commit.
  assert.equal(range([], { readable: false, before: c }).said, `${c}..${e}`);
  assert.equal(range([], { before: b }).said, `${b}..${e}`);
  for (const before of ["", "0".repeat(40), inside, "x; true"])
    assert.equal(range([], { before }).said, `${d}..${e}`);
});

test("a GitHub that does not answer in time gives the short range, however many runs there are", () => {
  // A hundred runs on earlier commits: asked one after the other, each would have to be waited for.
  const many = Array.from({ length: 100 }, (_, i) => [[a, b, c][i % 3], "success"]);
  for (const stall of ["all", "jobs"]) {
    const { said, errors } = range(many, { stall, limit: 1500 });
    assert.equal(said, `${d}..${e}`);
    assert.match(errors, /main's runs could not be read/);
    const deadlines = [...errors.matchAll(/^deadline (.*)$/gm)].map(([, line]) => JSON.parse(line));
    const first = [1500, "SIGKILL"];
    assert.deepEqual(deadlines, stall === "all" ? [first] : [first, [500, "SIGKILL"]], stall);
  }
});

test("ci.yml names the range in a job of every full run on main, and it holds nothing up", () => {
  const step = jobs.scope.steps.find((s) => s.id === "covers");
  const main =
    "github.ref == 'refs/heads/main' && github.event_name != 'pull_request' && steps.scope.outputs.full == 'true'";
  assert.equal(step.if, main);
  assert.equal(jobs.scope.outputs.covers, `\${{ steps.covers.outputs.range }}`);
  assert.equal(jobs.covers.name, `covers \${{ needs.scope.outputs.covers }}`);
  assert.equal(jobs.covers.if, "needs.scope.outputs.covers != ''");
  for (const [name, job] of Object.entries(jobs))
    assert.ok(![job.needs].flat().includes("covers"), `${name} waits for covers`);
  // A script that fails leaves the range out and the run going.
  const out = join(dir, "out");
  writeFileSync(out, "");
  const run = spawnSync("bash", ["-e", "-c", step.run], {
    cwd: dir,
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: out },
  });
  assert.equal(run.status, 0);
  assert.equal(readFileSync(out, "utf8"), "range=\n");
  // One that answers is taken as it is.
  const well = join(dir, "well");
  mkdirSync(well);
  writeFileSync(join(well, "node"), `#!/bin/bash\necho ${d}..${e}\n`);
  chmodSync(join(well, "node"), 0o755);
  writeFileSync(out, "");
  const env = { PATH: `${well}:${process.env.PATH}`, GITHUB_OUTPUT: out };
  assert.equal(spawnSync("bash", ["-e", "-c", step.run], { cwd: dir, env }).status, 0);
  assert.equal(readFileSync(out, "utf8"), `range=${d}..${e}\n`);
  // Nor does one that never ends: it is stopped well inside the job's own time, and the run goes on.
  const [, limit] = /timeout -k 5 (\d+) node scripts\/covered-range\.mjs/.exec(step.run) ?? [];
  assert.ok(Number(limit) + 5 <= (jobs.scope["timeout-minutes"] * 60) / 2, `limit ${limit}`);
  // It ends for no signal but the last, and what it started goes on and holds the step's output. Tried with this
  // machine's `timeout` and with one that stops the script alone, as the runner's does.
  const own = '#!/bin/bash\nshift 3; "$@" & sleep 1; kill -9 $!; exit 137\n';
  for (const [name, timeout] of Object.entries({ stuck: undefined, alone: own })) {
    const path = join(dir, name);
    mkdirSync(path);
    writeFileSync(join(path, "node"), "#!/bin/bash\ntrap '' TERM\nsleep 20 & sleep 20; sleep 20\n");
    chmodSync(join(path, "node"), 0o755);
    if (timeout) {
      writeFileSync(join(path, "timeout"), timeout);
      chmodSync(join(path, "timeout"), 0o755);
    }
    writeFileSync(out, "");
    const from = Date.now();
    const stopped = spawnSync("bash", ["-e", "-c", step.run.replace(`-k 5 ${limit}`, "-k 1 1")], {
      cwd: dir,
      env: { PATH: `${path}:${process.env.PATH}`, GITHUB_OUTPUT: out },
      stdio: "ignore",
      timeout: 30_000,
    });
    assert.equal(stopped.status, 0, name);
    assert.equal(readFileSync(out, "utf8"), "range=\n");
    assert.ok(Date.now() - from < 15_000, `${name}: ${Date.now() - from} ms`);
  }
});
