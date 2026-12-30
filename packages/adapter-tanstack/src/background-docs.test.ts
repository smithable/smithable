import { expect, test } from "vitest";
import code from "../../../docs/site/code.md?raw";
import imports from "../../../docs/site/import.md?raw";
import timers from "../../../docs/site/timers.md?raw";

// What a generated app does not do again, or take back, by itself is said on the page about it:
// a hook that a stop skipped, a time in the hour that comes twice, what an import sent.

/** The text under one "## " heading. */
const section = (page: string, heading: string) =>
  page.split(`\n## ${heading}\n`)[1]?.split("\n## ")[0] ?? "";

test("Hooks says that a stop skips a hook, and where work that must not be lost goes", () => {
  expect(section(code, "Hooks")).toMatch(
    /app stops .*hook is not run later.*\(outgoing\.md\).*\(timers\.md\)/,
  );
});

test("a clock timer's section says what the autumn clock change does", () => {
  expect(section(timers, "2. On a clock")).toMatch(/autumn.*hour comes twice.*runs once/);
});

test("an import's undo says that what was sent stays sent, and what waits still goes", () => {
  expect(section(imports, "Take it back")).toMatch(/stays sent.*waiting in the outbox/);
});
