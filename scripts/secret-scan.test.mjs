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
const steps = parse(ci).jobs["lint-build-units"].steps;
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
  assert.equal(steps[PROOF].if, "github.event_name == 'pull_request'");
  assert.match(
    steps[WHOLE].run,
    /@sha256:[0-9a-f]{64} git \/repo --no-banner --config \/cfg\.toml$/,
  );
  assert.ok(
    script.includes(`WHOLE="${steps[WHOLE].name}"`),
    "main's proof is the step by its name",
  );
  const setup = steps.findIndex((s) => s.uses === "./.github/actions/setup");
  assert.ok([PROOF, SHORT, WHOLE].every((i) => i > 0 && i < setup));
});

const RULES = "[extend]\nuseDefault = true\n";
/** Main with `scanned` commits, then a pull request from it. `go` runs the job's steps on it merged into main. */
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
  /** runs: main's scheduled ones, newest first: { sha, says, hours }; or "fail", an API error. */
  const proof = (runs, cwd = root) => {
    const line = (r, i) =>
      `${i + 1} ${r.sha} ${new Date(Date.now() - (r.hours ?? 1) * 3_600_000).toISOString()}`;
    writeFileSync(
      join(dir, "gh"),
      runs === "fail"
        ? "#!/bin/bash\nexit 1\n"
        : `#!/bin/bash\ncase "$2" in\n*"/workflows/ci.yml/runs?branch=main&event=schedule&status=completed&"*) printf '%s\\n' ${runs.map((r, i) => `'${line(r, i)}'`).join(" ")} ;;\n${runs.map((r, i) => `*/runs/${i + 1}/jobs*) ${r.says === "fail" ? "exit 1" : `echo '${r.says ?? "success"}'`} ;;`).join("\n")}\n*) exit 1 ;;\nesac\n`,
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
  const scan = (runs) => {
    const { commit, env } = proof(runs);
    assert.notEqual(commit, "");
    return spawnSync("bash", ["-e", "-c", steps[SHORT].run], {
      cwd: root,
      encoding: "utf8",
      env: { ...env, COMMIT: commit },
    });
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
  assert.equal(
    r.proof([
      { sha: second, says: "skipped" },
      { sha: r.first, hours: 25 },
    ]).commit,
    r.first,
    "a run that found main unmoved",
  );
});

test("each doubt scans the whole history", () => {
  const r = repo();
  r.git("checkout", "-q", "-b", "side");
  const side = r.commit({ "s.txt": "s\n" });
  r.git("checkout", "-q", "main");
  r.branch();
  r.merge();
  const good = { sha: r.first };
  const cases = [
    ["fail", /could not be read/],
    [[], /no daily scan/],
    [[{ ...good, says: "skipped" }], /no daily scan/],
    [[{ ...good, says: "fail" }, good], /run 1 could not be read/],
    [[{ ...good, says: "failure" }, good], /says: failure/],
    [[{ ...good, says: "cancelled" }, good], /says: cancelled/],
    [[{ ...good, says: "no scan" }, good], /says: no scan/],
    [[{ ...good, hours: 31 }], /over 30 hours old/],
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
      const got = r.scan([{ sha: r.first }]);
      assert.equal(got.status === 0, clean, got.stdout + got.stderr);
      assert.match(got.stdout + got.stderr, clean ? /no leaks found/ : /leaks found: [1-9]/);
      assert.doesNotMatch(got.stdout + got.stderr, /QYLPMN5HHHFPZAM2/);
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
  await it("on main since its scan", false, (r) => {
    r.commit({ "k.txt": SECRET });
    r.commit({ "k.txt": null });
    r.branch();
    r.merge();
  });
});
