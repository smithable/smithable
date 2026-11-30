import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { generate } from "./generate.js";
import { captureIo } from "./test-io.js";

const roots: string[] = [];
afterAll(() => {
  for (const root of roots) rmSync(root, { recursive: true, force: true });
});

function project(map: string) {
  const dir = mkdtempSync(join(tmpdir(), "smithable-generate-map-"));
  roots.push(dir);
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Workshop }\npages:\n  home:\n    route: /\n    landing:\n      contact: {}\n",
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, "smithable.context.yml"), `smithableContext: 0.1\nmap: ${map}\n`);
  return dir;
}

test.each([
  [
    '{ kind: frame, frame: "https://maps.example.com/?q={pluscode}&k={key}", key: SESSION_SECRET }',
    "MAP_",
  ],
  [
    '{ kind: frame, frame: "https://maps.example.com/?q={pluscode}&k={key}", key: "MAP_A; globalThis.x" }',
    "MAP_",
  ],
  ['{ kind: frame, frame: "https://*.example.com/?q={pluscode}" }', "named host"],
  ['{ kind: frame, frame: "http://maps.example.com/?q={pluscode}" }', "named host"],
])("generate refuses a map that is not valid (%s), and writes no app", async (map, words) => {
  const dir = project(map);
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false })).toBe(1);
  expect(io.stderr).toContain(words);
  expect(existsSync(join(dir, "src/generated/map-key.ts"))).toBe(false);
  expect(existsSync(join(dir, "src/routes/__root.tsx"))).toBe(false);
});
