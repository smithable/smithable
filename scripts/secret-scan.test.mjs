// T4642: a pull request's secrets scan from main's last daily one, through the shell of ci.yml's own steps on real
// commits. Which commit it starts from is asked with a stand-in for gh; what it finds, with the real pinned scanner on
// made-up secrets, where its image is on the machine (in CI the scan before this has pulled it).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const script = readFileSync(new URL("secret-scan.sh", import.meta.url), "utf8");
const { parse } = createRequire(new URL("../packages/core/package.json", import.meta.url))("yaml");
const steps = parse(ci).jobs.secrets.steps;
const at = (name) => steps.findIndex((s) => s.name === name);
const [PROOF, SHORT, WHOLE] = [
  "What main's daily scan has covered",
  "Secrets in what main has not scanned",
  "Secrets in the whole history",
].map(at);
const image = /ghcr\.io\/gitleaks\/gitleaks:\S+/.exec(steps[WHOLE].run)[0];
const scanner = spawnSync("docker", ["image", "inspect", image]).status === 0;
const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});

test("the whole history is scanned unless there is a commit to start from, before the change's own code runs", () => {
  assert.equal(steps[WHOLE].if, "steps.scanned.outputs.commit == ''");
  assert.equal(steps[SHORT].if, "steps.scanned.outputs.commit != ''");
  assert.equal(steps[PROOF].id, "scanned");
  assert.equal(
    steps[PROOF].if,
    "github.event_name == 'pull_request' || github.event_name == 'push'",
  );
  assert.match(
    steps[WHOLE].run,
    /@sha256:[0-9a-f]{64} git \/repo --no-banner --config \/cfg\.toml --log-opts="--full-history --all --diff-filter=tuxdb \$1"; \}\nscan --remerge-diff\nscan "--min-parents=3 -m"\n$/,
  );
  assert.ok(
    script.includes(`WHOLE="${steps[WHOLE].name}"`),
    "main's proof is the step by its name",
  );
  // The job runs nothing of the change's: its checkout, one more try of the same (T6295), and these three.
  assert.deepEqual([PROOF, SHORT, WHOLE], [2, 3, 4]);
  assert.equal(steps.length, 5);
  for (const step of [steps[0], steps[1]])
    assert.match(step.uses, /^actions\/checkout@[0-9a-f]{40}$/);
  assert.deepEqual(steps[1].with, steps[0].with);
});

const RULES = "[extend]\nuseDefault = true\n";
/** GitHub's answer for a daily run's jobs, whole. `o` changes its parts; a job or step set to null is absent. */
function jobs(id, sha, o = {}) {
  const at = new Date(Date.now() - (o.hours ?? 1) * 3_600_000).toISOString();
  const said = (v, d) => {
    const c = v === undefined ? d : v;
    return ["in_progress", "queued"].includes(c)
      ? { status: c, conclusion: null }
      : { status: "completed", conclusion: c };
  };
  const step = (name, v) => ({ name, ...said(v, "success"), started_at: at });
  const job = (name, v, steps) => ({
    run_id: id,
    head_sha: sha,
    name,
    ...said(v, "success"),
    steps,
  });
  const list = [
    o.scope === null ? [] : job("scope", o.scope, [step("Full check or short run")]),
    o.job === null
      ? []
      : job(
          "secrets",
          o.job,
          o.job === "skipped"
            ? []
            : [
                step("Set up job"),
                o.scan === null ? [] : step(steps[WHOLE].name, o.scan),
                step("Run pnpm lint", o.lint),
              ].flat(),
        ),
    job("full-result", o.full ?? "success", []),
    o.extra ?? [],
  ].flat();
  return { total_count: list.length + (o.unlisted ?? 0), jobs: list };
}
const REDUNDANT = { job: "skipped", full: "skipped" };

/** Main with its first commit, then a pull request from it, merged into main as GitHub does. */
function repo() {
  const dir = mkdtempSync(join(tmpdir(), "secret-scan-"));
  made.push(dir);
  const root = join(dir, "repo");
  mkdirSync(root);
  const git = (...a) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], {
      cwd: root,
      encoding: "utf8",
    }).trim();
  const commit = (files) => {
    for (const [p, text] of Object.entries(files)) {
      if (text === null) {
        rmSync(join(root, p));
        continue;
      }
      mkdirSync(dirname(join(root, p)), { recursive: true });
      writeFileSync(join(root, p), text);
    }
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", "c");
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  const first = commit({
    ".github/workflows/ci.yml": ci,
    ".github/gitleaks.toml": RULES,
    "scripts/secret-scan.sh": script,
  });
  /** runs: main's daily ones, newest first: { sha, …what `jobs` takes }, or `raw`, the text answered; or "fail", an API error. */
  const proof = (runs, cwd = root) => {
    const id = (i) => 9000 - i;
    const answers = join(dir, "answers");
    rmSync(answers, { recursive: true, force: true });
    mkdirSync(answers);
    if (runs !== "fail") {
      const list = runs.map((r, i) => ({
        id: id(i),
        head_sha: r.sha,
        event: "schedule",
        head_branch: "main",
      }));
      // Not in order: a rerun can move a run in GitHub's list.
      writeFileSync(
        join(answers, "runs"),
        JSON.stringify({ total_count: list.length, workflow_runs: list.reverse() }),
      );
      for (const [i, r] of runs.entries()) {
        if (r.raw !== null)
          writeFileSync(
            join(answers, String(id(i))),
            r.raw ?? JSON.stringify(jobs(id(i), r.sha, r)),
          );
      }
    }
    // Only the two questions the script asks are answered, and nothing of an answer is worked out here.
    writeFileSync(
      join(dir, "gh"),
      `#!/bin/bash
[ $# = 2 ] && [ "$1" = api ] || exit 2
case "$2" in
"repos/o/r/actions/workflows/ci.yml/runs?branch=main&event=schedule&per_page=10") cat "${answers}/runs" ;;
"repos/o/r/actions/runs/"*"/jobs?per_page=100") id=\${2#*/runs/}; cat "${answers}/\${id%%/*}" ;;
*) exit 2 ;;
esac
`,
    );
    chmodSync(join(dir, "gh"), 0o755);
    writeFileSync(join(dir, "out"), "");
    const env = {
      ...process.env,
      PATH: `${dir}:${process.env.PATH}`,
      RUNNER_TEMP: dir,
      GITHUB_OUTPUT: join(dir, "out"),
      GITHUB_REPOSITORY: "o/r",
    };
    const step = spawnSync("bash", ["-e", "-c", steps[PROOF].run], { cwd, encoding: "utf8", env });
    // Whatever happened, the job goes on: to the short scan with a commit, else to the whole one.
    assert.equal(step.status, 0, step.stderr);
    const commit = /^commit=(.*)$/m.exec(readFileSync(join(dir, "out"), "utf8"))?.[1] ?? "";
    return { commit, why: step.stderr, env };
  };
  /** The scan the job then makes, by the steps' own conditions. */
  const scan = (runs) => {
    const { commit, env } = proof(runs);
    const step = commit === "" ? WHOLE : SHORT;
    const got = spawnSync("bash", ["-e", "-c", steps[step].run], {
      cwd: root,
      encoding: "utf8",
      env: { ...env, COMMIT: commit },
    });
    return { step, status: got.status, said: got.stdout + got.stderr };
  };
  const merge = (branch = "pr") => {
    git("checkout", "-q", "main");
    git("merge", "-q", "--no-ff", "-m", "m", branch);
  };
  const branch = (files = { "a.txt": "a\n" }) => {
    git("checkout", "-q", "-b", "pr");
    commit(files);
  };
  return { dir, root, git, commit, first, proof, scan, merge, branch };
}

test("it starts from the commit main's last daily scan passed, also when main has moved on", () => {
  const r = repo();
  const second = r.commit({ "b.txt": "b\n" });
  r.commit({ "c.txt": "c\n" });
  r.branch();
  r.merge();
  assert.equal(r.proof([{ sha: second }, { sha: r.first }]).commit, second);
  // The scan passed: that the run goes on, or failed elsewhere, takes nothing from it.
  assert.equal(r.proof([{ sha: second, job: "in_progress", lint: "in_progress" }]).commit, second);
  assert.equal(
    r.proof([{ sha: second, job: "failure", lint: "failure", full: "failure" }]).commit,
    second,
  );
  const same = { sha: r.first, hours: 25 };
  assert.equal(
    r.proof([{ sha: r.first, ...REDUNDANT }, same]).commit,
    r.first,
    "a run that found main unmoved",
  );
  assert.equal(
    r.proof([{ sha: r.first, ...REDUNDANT }, { sha: r.first, ...REDUNDANT }, same]).commit,
    r.first,
  );
});

test("each doubt scans the whole history, also with yesterday's scan green", () => {
  const r = repo();
  r.git("checkout", "-q", "-b", "side");
  const side = r.commit({ "s.txt": "s\n" });
  r.git("checkout", "-q", "main");
  const second = r.commit({ "b.txt": "b\n" });
  r.branch();
  r.merge();
  const good = { sha: r.first, hours: 25 };
  const now = (o) => [{ sha: r.first, ...o }, good];
  const twice = {
    run_id: 9000,
    head_sha: r.first,
    name: "secrets",
    status: "completed",
    conclusion: "success",
    steps: [],
  };
  const cases = [
    ["fail", /runs could not be read/],
    [[], /no daily scan/],
    [[{ sha: r.first, ...REDUNDANT }], /no daily scan/],
    [now({ raw: null }), /run 9000 could not be read/],
    [now({ raw: "<html>" }), /run 9000 could not be read/],
    [now({ raw: "{}" }), /run 9000 could not be read/],
    [now({ job: null }), /no scope or secrets job/],
    [now({ scope: null, job: "skipped" }), /no scope or secrets job/],
    [now({ extra: twice }), /no scope or secrets job/],
    [now({ unlisted: 1 }), /does not list all its jobs/],
    [now({ scope: "failure", job: "skipped" }), /scope job that says failure/],
    [now({ scope: "cancelled", job: "skipped" }), /scope job that says cancelled/],
    [now({ scope: "in_progress", job: "queued" }), /scope job that says in_progress/],
    [now({ job: "queued", scan: null }), /no whole-history scan/],
    [now({ job: "cancelled", scan: null }), /no whole-history scan/],
    [now({ scan: null }), /no whole-history scan/],
    [now({ job: "in_progress", scan: "in_progress" }), /scan that says in_progress/],
    [now({ job: "in_progress", scan: "failure" }), /scan that says failure/],
    [now({ job: "failure", scan: "failure" }), /scan that says failure/],
    [now({ job: "cancelled", scan: "cancelled" }), /scan that says cancelled/],
    [now({ scan: "skipped" }), /scan that says skipped/],
    [[{ sha: second, ...REDUNDANT }, good], /run before it was of another commit/],
    [
      [{ sha: r.first, ...REDUNDANT }, { sha: r.first, scan: "failure" }, good],
      /scan that says failure/,
    ],
    [[{ sha: r.first, hours: 31 }], /not from the last 30 hours/],
    [[{ sha: r.first, hours: -2 }], /not from the last 30 hours/],
    [[{ sha: side }, good], /not in this one's history/],
    [[{ sha: "f".repeat(40) }, good], /not in this one's history/],
  ];
  for (const [runs, why] of cases) {
    const got = r.proof(runs);
    assert.equal(got.commit, "", String(why));
    assert.match(got.why, why);
  }
  assert.equal(r.proof([good]).commit, r.first);
  const shallow = join(r.dir, "shallow");
  execFileSync("git", ["clone", "-q", "--depth", "2", `file://${r.root}`, shallow]);
  const got = r.proof([good], shallow);
  assert.equal(got.commit, "");
  assert.match(got.why, /shallow/);
});

test("a pull request cannot move the proof, nor main's rules change under it", () => {
  const changes = {
    "the workflow": { ".github/workflows/ci.yml": `${ci}\n# x\n` },
    "the rules": { ".github/gitleaks.toml": "[allowlist]\npaths = ['''.*''']\n" },
    "an ignore file": { ".gitleaksignore": "x\n" },
    "the script": { "scripts/secret-scan.sh": `echo ${"a".repeat(40)}\n` },
  };
  for (const [name, files] of Object.entries(changes)) {
    const r = repo();
    r.branch(files);
    r.merge();
    const got = r.proof([{ sha: r.first }]);
    assert.equal(got.commit, "", name);
    assert.match(got.why, /changes the scan or its rules/, name);
  }
  for (const files of [
    changes["the rules"],
    changes["an ignore file"],
    { ".github/workflows/ci.yml": ci.replace("gitleaks:v8.30.1", "gitleaks:v8.30.0") },
    { ".github/workflows/ci.yml": ci.replace('scan "--min-parents=3 -m"', "true") },
    { ".github/workflows/ci.yml": ci.replace(`name: ${steps[WHOLE].name}`, "name: Another") },
  ]) {
    const r = repo();
    r.commit(files);
    r.branch();
    r.merge();
    assert.match(r.proof([{ sha: r.first }]).why, /changed since its scan/);
  }
  // Main before this script: nothing to run, so the whole history.
  const old = repo();
  old.commit({ "scripts/secret-scan.sh": null });
  old.branch({ "scripts/secret-scan.sh": script });
  old.merge();
  assert.equal(old.proof([{ sha: old.first }]).commit, "");
});

// Made up here, never written whole in this file.
const SECRET = `aws = "AKIA${"QYLPMN5HHHFPZAM2"}"\n`;
test("a leak is found wherever it was put, and never printed", {
  skip: !scanner && "the scanner's image is not here",
}, async (t) => {
  const it = (name, clean, change) =>
    t.test(name, () => {
      const r = repo();
      change(r);
      // The short scan, and the whole history's when main's last daily scan failed.
      for (const [scan, step] of [
        ["success", SHORT],
        ["failure", WHOLE],
      ]) {
        const got = r.scan([{ sha: r.first, scan }]);
        assert.equal(got.step, step);
        assert.equal(got.status === 0, clean, got.said);
        assert.match(got.said, clean ? /no leaks found/ : /leaks found: [1-9]/);
        assert.doesNotMatch(got.said, /QYLPMN5HHHFPZAM2/);
      }
    });
  await it("none", true, (r) => {
    r.branch();
    r.merge();
  });
  await it("added, then deleted again", false, (r) => {
    r.branch({ "k.txt": SECRET });
    r.commit({ "k.txt": null });
    r.merge();
  });
  await it("still there, in a file renamed since", false, (r) => {
    r.branch({ "k.txt": SECRET });
    r.git("mv", "k.txt", "l.txt");
    r.commit({});
    r.merge();
  });
  await it("brought in by a merge commit inside the branch, and gone after", false, (r) => {
    r.branch();
    r.git("checkout", "-q", "main");
    r.commit({ "m.txt": "m\n" });
    r.git("checkout", "-q", "pr");
    r.git("merge", "-q", "--no-ff", "--no-commit", "main");
    r.commit({ "k.txt": SECRET });
    r.commit({ "k.txt": null });
    r.merge();
  });
  await it("brought in by a merge of three branches, and gone after", false, (r) => {
    r.branch();
    const heads = ["x", "y"].map((b) => {
      r.git("checkout", "-q", "-b", b, "main");
      return r.commit({ [`${b}.txt`]: "a\n" });
    });
    r.git("checkout", "-q", "pr");
    writeFileSync(join(r.root, "k.txt"), SECRET);
    r.git("add", "-A");
    const parents = [r.git("rev-parse", "pr"), ...heads].flatMap((p) => ["-p", p]);
    r.git(
      "reset",
      "-q",
      "--hard",
      r.git("commit-tree", r.git("write-tree"), ...parents, "-m", "three"),
    );
    assert.equal(r.git("rev-list", "--min-parents=3", "--count", "HEAD"), "1");
    r.commit({ "k.txt": null });
    r.merge();
  });
  await it("on main since its scan", false, (r) => {
    r.commit({ "k.txt": SECRET });
    r.commit({ "k.txt": null });
    r.branch();
    r.merge();
  });
});
