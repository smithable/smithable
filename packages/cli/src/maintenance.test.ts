import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { STACK_PINS_HASH, STACK_PROFILE } from "@smithable/adapter-tanstack";
import { expect, test } from "vitest";
import { generate, hashFile } from "./generate.js";
import { maintenanceInfo, templateKitRevision } from "./maintenance.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { VERSION } from "./version.js";

test("unknown and old template versions do not claim a current deployed kit", () => {
  const dir = tempDir("maintenance-");
  expect(maintenanceInfo(dir).status).toBe("Generation metadata unavailable");
  writeFileSync(
    join(dir, "smithable.lock"),
    JSON.stringify({ smithable: VERSION, stackProfile: STACK_PROFILE.id }),
  );
  expect(maintenanceInfo(dir).status).toContain("Template revision unknown");
  writeFileSync(
    join(dir, "smithable.lock"),
    JSON.stringify({ smithable: VERSION, stackProfile: STACK_PROFILE.id, kitRevision: "old" }),
  );
  expect(maintenanceInfo(dir).status).toContain("differs");
  writeFileSync(
    join(dir, "smithable.lock"),
    JSON.stringify({
      smithable: VERSION,
      stackProfile: STACK_PROFILE.id,
      kitRevision: templateKitRevision,
    }),
  );
  expect(maintenanceInfo(dir).status).toContain(
    VERSION === "0.0.0" ? "Development version" : "Recorded versions match",
  );
  expect(maintenanceInfo(dir).upgrade).toBeUndefined();
});

test("a legacy lock records the current pins on generation and reports a later difference", async () => {
  const dir = tempDir("maintenance-pins-");
  const lock = join(dir, "smithable.lock");
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Shared }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(lock, JSON.stringify({ stackProfile: STACK_PROFILE.id }));
  expect(maintenanceInfo(dir).generatedPins).toBeUndefined();
  expect(maintenanceInfo(dir).pinsNotice).toBeUndefined();
  writeFileSync(lock, JSON.stringify({ stackProfile: STACK_PROFILE.id, stackPinsHash: "unknown" }));
  expect(maintenanceInfo(dir).generatedPins).toBeUndefined();
  expect(maintenanceInfo(dir).pinsNotice).toBeUndefined();
  const legacy = captureIo();
  expect(await generate(dir, legacy, { tools: false, force: false })).toBe(0);
  expect(legacy.stdout).not.toContain("Stack pins changed");
  const generated = JSON.parse(readFileSync(lock, "utf8"));
  expect(generated.stackPinsHash).toBe(STACK_PINS_HASH);

  writeFileSync(lock, JSON.stringify({ ...generated, stackPinsHash: "a".repeat(64) }));
  const recordPath = join(dir, ".smithable/files.json");
  const record = JSON.parse(readFileSync(recordPath, "utf8")) as {
    files: { path: string; sha256: string }[];
  };
  const recordedLock = record.files.find((file) => file.path === "smithable.lock");
  expect(recordedLock).toBeDefined();
  if (recordedLock) recordedLock.sha256 = hashFile(lock);
  writeFileSync(recordPath, JSON.stringify(record));
  expect(maintenanceInfo(dir).pinsNotice).toBe("Stack pins changed since this project's lock.");
  const changed = captureIo();
  expect(await generate(dir, changed, { tools: false, force: false })).toBe(0);
  expect(changed.stdout.split("\n")).toContain("Stack pins changed since this project's lock.");
  expect(maintenanceInfo(dir).pinsNotice).toBeUndefined();
});
