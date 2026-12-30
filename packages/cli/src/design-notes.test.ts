import { readdirSync, readFileSync } from "node:fs";
import { MIGRATIONS } from "@smithable/core";
import { expect, test } from "vitest";

// What two design notes say about updates, held to the code: a change that makes one of these
// sentences untrue fails here, and writes the note anew.
const note = (path: string) =>
  readFileSync(new URL(`../../../docs/${path}`, import.meta.url), "utf8");

test("ARCHITECTURE.md says no spec migration is written for as long as none is", () => {
  expect(note("ARCHITECTURE.md").includes("no spec migration is written yet")).toBe(
    MIGRATIONS.length === 0,
  );
});

test("custom-code-surface.md says @deprecated is not read for as long as no command reads it", () => {
  const reads = readdirSync(new URL(".", import.meta.url), { recursive: true, encoding: "utf8" })
    .filter((file) => file.endsWith(".ts") && !/\.(test|gen)\.ts$/.test(file))
    .some((file) => /deprecated/i.test(readFileSync(new URL(file, import.meta.url), "utf8")));
  expect(
    note("design/custom-code-surface.md").includes(
      "neither the check nor `smithable upgrade` reads the mark",
    ),
  ).toBe(!reads);
});
