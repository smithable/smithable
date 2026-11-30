import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { part, running } from "./weekly-report.mjs";

const start = (n) => `property start 2026-01-04T21:00:00.000Z ${n}`;
const done = (n) => `property done 2026-01-04T21:05:00.000Z ${n}`;

test("a cut log names the property it was on", () => {
  const log = [start("a > one"), done("a > one"), start("a > two")].join("\n");
  assert.deepEqual(running(log), ["a > two (since 2026-01-04T21:00:00.000Z)"]);
  const cut = part("core", "cancelled", log);
  assert.equal(cut.kind, "cut");
  assert.match(cut.text.join("\n"), /cut short.*\n\nIt was on:\n\n- a > two/);
});

test("a failed property is a failure, also in a job cancelled afterwards", () => {
  const log = `${start("a > one")}\nError: Property failed after 3 tests\n{ seed: 7, path: "2" }`;
  for (const conclusion of ["failure", "cancelled"]) {
    const failed = part("core", conclusion, log);
    assert.equal(failed.kind, "failed");
    assert.match(failed.text.join("\n"), /Property failed[\s\S]*seed: 7/);
  }
});

test("a part that ran out of its own time is cut, and an earlier ✗ of the type check is not lost", () => {
  const out = `${start("a > one")}\nweekly: out of time`;
  assert.equal(part("core", "failure", out).kind, "cut");
  const typed = part("typecheck", "failure", `✗ run 1 (crm): addField\n${done("r1")}\n${out}`);
  assert.equal(typed.kind, "failed");
  assert.match(typed.text.join("\n"), /✗ run 1/);
});

test("a job that stopped before any property is not reported as cut", () => {
  assert.equal(part("cli", "failure", "ERR_PNPM_OUTDATED_LOCKFILE").kind, "failed");
  assert.match(part("cli", "failure", undefined).text.join("\n"), /No log/);
});

test("the issue's kind is cut only when every part that did not succeed was cut", () => {
  const dir = mkdtempSync(join(tmpdir(), "weekly-report-"));
  const run = (jobs) => {
    writeFileSync(join(dir, "jobs.json"), JSON.stringify(jobs));
    const args = [join(import.meta.dirname, "weekly-report.mjs"), "jobs.json", "logs", "body.md"];
    const kind = execFileSync(process.execPath, args, { cwd: dir, encoding: "utf8" }).trim();
    return [kind, readFileSync(join(dir, "body.md"), "utf8")];
  };
  try {
    mkdirSync(join(dir, "logs"));
    writeFileSync(join(dir, "logs/properties-core.log"), start("core > x"));
    const cut = { name: "properties (core)", conclusion: "cancelled" };
    const [kind, body] = run([cut, { name: "properties (cli)", conclusion: "success" }]);
    assert.equal(kind, "cut");
    assert.match(body, /core > x/);
    assert.doesNotMatch(body, /cli/);
    assert.equal(run([cut, { name: "properties (rest)", conclusion: "failure" }])[0], "failed");
    assert.equal(run([{ name: "seed", conclusion: "failure" }])[0], "failed");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// A property file no part runs would be silently left out of the weekly run.
test("every property file is run by one part of the weekly workflow", () => {
  const root = join(import.meta.dirname, "..");
  const yml = readFileSync(join(root, ".github/workflows/weekly.yml"), "utf8");
  const filters = [...yml.matchAll(/^\s+filters: (.+)$/gm)].flatMap((m) =>
    m[1].trim().split(/\s+/),
  );
  const files = execFileSync("git", ["ls-files", "packages", "apps"], {
    cwd: root,
    encoding: "utf8",
  })
    .split("\n")
    .filter((f) => /\/src\/.*\.test\.ts$/.test(f) && f.includes("properties"));
  assert.ok(files.length >= 6);
  for (const file of files) assert.equal(filters.filter((f) => file.startsWith(f)).length, 1, file);
});
