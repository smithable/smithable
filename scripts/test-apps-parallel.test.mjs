import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

const here = new URL(".", import.meta.url).pathname;

// A copy of the runner beside a fake scripts/test-apps.mjs: an example named flaky-* fails its
// first run and passes its second, bad-* always fails, the rest pass; each run is logged with a time.
function runner(examples, env = {}) {
  const dir = mkdtempSync(join(tmpdir(), "parallel-"));
  mkdirSync(join(dir, "scripts"));
  for (const f of readdirSync(here).filter((n) => n.endsWith(".mjs") && !n.endsWith(".test.mjs")))
    copyFileSync(join(here, f), join(dir, "scripts", f));
  for (const e of examples) mkdirSync(join(dir, "examples", e), { recursive: true });
  writeFileSync(
    join(dir, "scripts/test-apps.mjs"),
    `import { appendFileSync, existsSync, writeFileSync } from "node:fs";
const e = process.argv[2];
const seen = "${dir}/seen-" + e;
const first = !existsSync(seen);
writeFileSync(seen, "x");
appendFileSync("${dir}/log", e + (first ? " 1 " : " 2 ") + Date.now() + "\\n");
await new Promise((r) => setTimeout(r, e === "slow" ? 1500 : 100));
process.exit(e.startsWith("bad") || (e.startsWith("flaky") && first) ? 1 : 0);
`,
  );
  execFileSync("git", ["init", "-q"], { cwd: dir });
  let out;
  let code = 0;
  try {
    out = execFileSync("node", ["scripts/test-apps-parallel.mjs"], {
      cwd: dir,
      env: { ...process.env, TEST_APPS_CONCURRENCY: "2", ...env },
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (error) {
    out = `${error.stdout}${error.stderr}`;
    code = error.status;
  }
  const log = readFileSync(join(dir, "log"), "utf8")
    .trim()
    .split("\n")
    .map((l) => l.split(" ").slice(0, 2).join(" "));
  rmSync(dir, { recursive: true, force: true });
  return { out, code, log };
}

test("a failed app's second run takes its slot at once, not after every first run (T2242)", () => {
  // One slot: the second run comes before the next app's first (it used to come after all of them).
  const { out, code, log } = runner(["flaky-a", "ok-b", "ok-c"], { TEST_APPS_CONCURRENCY: "1" });
  assert.equal(code, 0);
  assert.match(out, /Running flaky-a once more/);
  assert.match(out, /Passed on a second run .*: flaky-a/);
  assert.deepEqual(log, [
    "flaky-a 1",
    "flaky-a 2",
    "ok-b 1",
    "ok-c 1",
    "pair-merge-split 1",
    "pair-merge-copy 1",
    "pair-split-copy 1",
  ]);
});

test("a real failure fails twice and stops; more than two failures get no second run for the rest", () => {
  const two = runner(["bad-a", "ok-b"]);
  assert.notEqual(two.code, 0);
  assert.match(two.out, /Running bad-a once more/);
  assert.match(two.out, /Failed: bad-a/);
  const many = runner(["bad-a", "bad-b", "bad-c", "ok-d"]);
  assert.notEqual(many.code, 0);
  assert.match(many.out, /No second run for 1 of 3 failed apps/);
  // Completion order varies with two slots: compare the names, and count the second runs.
  const failed = many.out
    .match(/Failed: (.*)/)[1]
    .split(", ")
    .sort();
  assert.deepEqual(failed, ["bad-a", "bad-b", "bad-c"]);
  assert.equal(many.log.filter((l) => l.endsWith(" 2")).length, 2);
});
