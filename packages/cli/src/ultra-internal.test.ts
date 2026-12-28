// ultra is an internal example (T2716): never offered, never picked from a description, still
// reachable by name.

import { existsSync } from "node:fs";
import { join } from "node:path";
import { closestStarter } from "@smithable/ai";
import { expect, test } from "vitest";
import { run } from "./cli.js";
import { INTERNAL_STARTERS, OFFERED_STARTERS, STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

test("ultra is a starter by name only: not offered, not in the unknown-starter list, not picked", async () => {
  expect(INTERNAL_STARTERS).toEqual(["ultra"]);
  expect(Object.keys(STARTERS)).toContain("ultra");
  expect(Object.keys(OFFERED_STARTERS)).not.toContain("ultra");
  const unknown = captureIo();
  expect(await run(["new", "x", "--starter", "nope"], unknown)).toBe(2);
  expect(unknown.stderr).not.toContain("ultra");
  for (const description of [
    "a best of everything app with every page, section, setting and media",
    "an internal example that uses every feature",
    "invoices and customers",
  ])
    expect(closestStarter(description, OFFERED_STARTERS)).not.toBe("ultra");
});

test("smithable new --starter ultra still makes the app", async () => {
  const dir = join(tempDir("smithable-ultra-"), "app");
  const io = captureIo();
  expect(await run(["new", dir, "--starter", "ultra"], io), io.stderr).toBe(0);
  expect(existsSync(join(dir, "smithable.yml"))).toBe(true);
  // The largest example: 6 s where nothing else runs, past the usual limit on a busy machine.
}, 120_000);
