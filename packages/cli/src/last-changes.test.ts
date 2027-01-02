import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { git } from "./git.js";
import { lastChanges } from "./last-changes.js";
import { tempDir } from "./test-dir.js";

/** A project whose spec went through these texts, one change each. */
function project(...texts: [subject: string, spec: string][]) {
  const dir = tempDir("smithable-last-changes-");
  git(dir, ["init", "-q"]);
  for (const [subject, spec] of texts) {
    writeFileSync(join(dir, "smithable.yml"), spec);
    git(dir, ["add", "smithable.yml"]);
    expect(git(dir, ["commit", "-q", "-m", `smithable: ${subject}`]).ok).toBe(true);
  }
  return dir;
}

test("Smith is told the values the newest changes took away (T7333)", () => {
  const dir = project(
    ["start of history", "urgency: low | normal | high | urgent\n"],
    ["Issues: make it an urgency", "urgency: canWait | soon | now\n"],
    ["Issues: add a due date", "urgency: canWait | soon | now\ndueDate: date\n"],
  );
  const told = lastChanges(dir);
  expect(told).toContain(
    "- urgency: low | normal | high | urgent\n+ urgency: canWait | soon | now",
  );
  expect(told.indexOf("add a due date")).toBeLessThan(told.indexOf("make it an urgency"));
});

test("a change that was undone is not one of them, and an untouched app has none", () => {
  const dir = project(["start of history", "a: 1\n"]);
  expect(lastChanges(dir)).toBe("");
  const other = project(["start of history", "a: 1\n"], ["Two", "a: 2\n"]);
  git(other, ["revert", "--no-edit", "HEAD"]);
  expect(lastChanges(other)).toBe("");
  expect(lastChanges(tempDir("smithable-no-history-"))).toBe("");
});

test("a large change is cut, and says so", () => {
  const dir = project(
    ["start of history", "a: 1\n"],
    ["Many", Array.from({ length: 200 }, (_, n) => `field${n}: ${"x".repeat(400)}`).join("\n")],
  );
  const told = lastChanges(dir);
  expect(told).toContain("more lines)");
  expect(told.length).toBeLessThan(2_500);
});
