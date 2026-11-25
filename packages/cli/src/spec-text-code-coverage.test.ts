import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { specTextExamples } from "./spec-text-code-cases.js";

test("every example with spec and auth has a spec-text case file", () => {
  const suffix = ".test.ts";
  const files = readdirSync(join(import.meta.dirname, "spec-text-code"))
    .filter((name) => name.endsWith(suffix))
    .map((name) => name.slice(0, -suffix.length));
  expect(files.sort()).toEqual(specTextExamples().sort());
});
