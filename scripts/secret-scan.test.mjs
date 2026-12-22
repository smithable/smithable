// T4627: the fast lane's secrets scan. Which commit it may start from is asked with a fake gh; what it finds, with
// the real pinned scanner on made-up secrets, where its image is already on the machine (CI's own scan pulls it).
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";

const ci = readFileSync(new URL("../.github/workflows/ci.yml", import.meta.url), "utf8");
const image = /ghcr\.io\/gitleaks\/gitleaks:\S+/.exec(ci)[0];
const scanner = spawnSync("docker", ["image", "inspect", image]).status === 0;
const made = [];
after(() => {
  for (const d of made) rmSync(d, { recursive: true, force: true });
});
// Made up here, never written whole in this file.
const SECRET = `aws = "AKIA${"QYLPMN5HHHFPZAM2"}"\n`;

function repo() {
  const dir = mkdtempSync(join(tmpdir(), "secret-scan-"));
  made.push(dir);
  const at = join(dir, "repo");
  mkdirSync(at);
  const git = (...a) =>
    execFileSync("git", ["-c", "user.name=t", "-c", "user.email=t@example.invalid", ...a], {
      cwd: at,
      encoding: "utf8",
    }).trim();
  const commit = (files, m = "c") => {
    for (const [p, text] of Object.entries(files)) {
      if (text === null) rmSync(join(at, p));
      else {
        mkdirSync(dirname(join(at, p)), { recursive: true });
        writeFileSync(join(at, p), text);
      }
    }
    git("add", "-A");
    git("commit", "-q", "--allow-empty", "-m", m);
    return git("rev-parse", "HEAD");
  };
  git("init", "-q", "-b", "main");
  mkdirSync(join(at, "scripts"));
  cpSync(new URL("secret-scan.sh", import.meta.url), join(at, "scripts/secret-scan.sh"));
  commit({
    ".github/workflows/ci.yml": ci,
    ".github/gitleaks.toml": "[extend]\nuseDefault = true\n",
    "a.txt": "a\n",
  });
  const run = (trusted, runs, env = {}) => {
    // runs: [id, sha, conclusion of lint-build-units], newest first; "fail" is an API error.
    writeFileSync(
      join(dir, "gh"),
      runs === "fail"
        ? "#!/bin/bash\nexit 1\n"
        : `#!/bin/bash\ncase "$2" in\n*/workflows/ci.yml/runs*) printf '%s\\n' ${runs.map(([id, sha]) => `'${id} ${sha}'`).join(" ")} ;;\n${runs.map(([id, , c]) => `*/runs/${id}/jobs*) echo ${c === "success"} ;;`).join("\n")}\nesac\n`,
    );
    chmodSync(join(dir, "gh"), 0o755);
    return spawnSync("bash", ["scripts/secret-scan.sh", trusted], {
      cwd: at,
      encoding: "utf8",
      env: { ...process.env, PATH: `${dir}:${process.env.PATH}`, GITHUB_REPOSITORY: "o/r", ...env },
    });
  };
  const base = (trusted, runs) => run(trusted, runs, { SCAN_BASE_ONLY: "1" }).stdout.trim();
  return { at, git, commit, run, base };
}

test("the scan starts from main's newest commit whose whole history was scanned", () => {
  const r = repo();
  const one = r.git("rev-parse", "HEAD");
  const two = r.commit({ "b.txt": "b\n" });
  const three = r.commit({ "c.txt": "c\n" });
  assert.equal(
    r.base(three, [
      [2, two, "success"],
      [1, one, "success"],
    ]),
    two,
  );
  assert.equal(
    r.base(three, [
      [2, two, "failure"],
      [1, one, "success"],
    ]),
    one,
  );
});

test("no proof, no short cut: the whole history", () => {
  const r = repo();
  const one = r.git("rev-parse", "HEAD");
  r.git("checkout", "-q", "-b", "side");
  const side = r.commit({ "s.txt": "s\n" });
  r.git("checkout", "-q", "main");
  const main = r.commit({ "b.txt": "b\n" });
  assert.equal(r.base(main, "fail"), "", "an API error");
  assert.equal(r.base(main, []), "", "no run");
  assert.equal(r.base(main, [[1, one, "cancelled"]]), "", "a cancelled scan");
  assert.equal(r.base(main, [[1, side, "success"]]), "", "not on main");
  assert.equal(r.base(main, [[1, "f".repeat(40), "success"]]), "", "a commit that is not here");
  const rules = r.commit({ ".github/gitleaks.toml": "[extend]\nuseDefault = true\n# other\n" });
  assert.equal(r.base(rules, [[1, main, "success"]]), "", "other rules");
  const pin = r.commit({
    ".github/workflows/ci.yml": ci.replace("gitleaks:v8.30.1", "gitleaks:v8.30.0"),
  });
  assert.equal(r.base(pin, [[1, rules, "success"]]), "", "another scanner");
  const ignore = r.commit({ ".gitleaksignore": "x\n" });
  assert.equal(r.base(ignore, [[1, pin, "success"]]), "", "an ignore file");
  const shallow = join(r.at, "../shallow");
  execFileSync("git", ["clone", "-q", "--depth", "1", `file://${r.at}`, shallow]);
  const got = spawnSync("bash", ["scripts/secret-scan.sh", "HEAD"], {
    cwd: shallow,
    encoding: "utf8",
    env: { ...process.env, SCAN_BASE_ONLY: "1", GITHUB_REPOSITORY: "o/r" },
  });
  assert.match(got.stderr, /a shallow clone/);
  assert.equal(got.stdout.trim(), "");
});

test("a leak is found wherever the change put it", {
  skip: !scanner && "the scanner's image is not here",
}, async (t) => {
  const start = () => {
    const r = repo();
    const main = r.git("rev-parse", "HEAD");
    r.git("checkout", "-q", "-b", "pr");
    return { ...r, main, go: () => r.run(main, [[1, main, "success"]]) };
  };
  const merge = (r) => {
    r.git("checkout", "-q", "main");
    r.git("merge", "-q", "--no-ff", "-m", "m", "pr");
  };
  await t.test("nothing to find passes", () => {
    const r = start();
    r.commit({ "b.txt": "b\n" });
    merge(r);
    const got = r.go();
    assert.equal(got.status, 0, got.stderr);
  });
  await t.test("added, then deleted again in the same change", () => {
    const r = start();
    r.commit({ "k.txt": SECRET });
    r.commit({ "k.txt": null });
    merge(r);
    const got = r.go();
    assert.notEqual(got.status, 0);
    assert.doesNotMatch(got.stdout + got.stderr, /QYLPMN5HHHFPZAM2/, "never printed");
  });
  await t.test(
    "still there, behind the comment that silences the scanner, and with the change's own rules",
    () => {
      const r = start();
      r.commit({
        "k.txt": SECRET.replace("\n", " # gitleaks:allow\n"),
        ".github/gitleaks.toml": "[allowlist]\npaths = ['''.*''']\n",
      });
      merge(r);
      assert.notEqual(r.go().status, 0);
    },
  );
  await t.test("brought in by the merge commit itself", () => {
    const r = start();
    r.commit({ "b.txt": "b\n" });
    r.git("checkout", "-q", "main");
    r.git("merge", "-q", "--no-ff", "--no-commit", "pr");
    r.commit({ "k.txt": SECRET }, "m");
    r.commit({ "k.txt": null });
    assert.notEqual(r.go().status, 0);
  });
});
