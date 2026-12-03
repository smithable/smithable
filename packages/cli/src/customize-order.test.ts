import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { expect, test, vi } from "vitest";
import { customize } from "./customize.js";
import { generate } from "./generate.js";
import { withProjectMutation } from "./project-mutation.js";
import { tempDir } from "./test-dir.js";

vi.mock(import("./generate.js"), () => ({
  hashFile: vi.fn(),
  readRecord: () => ({ files: {} }),
  generate: vi.fn(async () => 0),
}));

test("customizing a page waits for the current project writer before creating the custom file", async () => {
  const dir = tempDir("smithable-customize-order-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields: { title: string! }
pages:
  tasks: { crud: Task }
`,
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  const routes = join(dir, "src", "routes", "tasks");
  mkdirSync(routes, { recursive: true });
  writeFileSync(join(routes, "index.tsx"), "export const Route = {};\n");
  const path = join(dir, "src", "custom", "pages", "tasks.tsx");
  const held = Promise.withResolvers<void>();
  const entered = Promise.withResolvers<void>();
  const first = withProjectMutation(dir, async () => {
    entered.resolve();
    await held.promise;
  });

  await entered.promise;
  const io = { out: vi.fn(), err: vi.fn() };
  const second = customize(dir, io, "page:tasks");
  await setImmediate();
  const wroteWhileHeld = existsSync(path);
  const generatedWhileHeld = vi.mocked(generate).mock.calls.length;
  held.resolve();
  await first;
  expect(await second, io.err.mock.calls.flat().join("")).toBe(0);
  expect(existsSync(path)).toBe(true);
  expect(wroteWhileHeld).toBe(false);
  expect(generatedWhileHeld).toBe(0);
});
