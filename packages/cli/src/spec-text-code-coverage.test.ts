import { readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { specTextShards } from "./spec-text-code/shards.js";
import { specTextExamples } from "./spec-text-code-cases.js";

test("every example with spec and auth belongs to exactly one spec-text shard", () => {
  const suffix = ".test.ts";
  const files = readdirSync(join(import.meta.dirname, "spec-text-code"))
    .filter((name) => name.endsWith(suffix))
    .map((name) => name.slice(0, -suffix.length));
  expect(files.sort()).toEqual(Object.keys(specTextShards).sort());
  expect(Object.values(specTextShards).flat().sort()).toEqual(specTextExamples().sort());
});
