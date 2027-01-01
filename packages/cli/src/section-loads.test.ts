import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "vitest";
import { generate } from "./generate.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

test("a load file beside a section of your own is used from the next generate, until it is gone", async () => {
  const dir = tempDir("smithable-section-load-");
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const route = async () => {
    const io = captureIo();
    expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
    return readFileSync(join(dir, "src/routes/index.tsx"), "utf8");
  };
  write(
    "smithable.yml",
    `smithable: 0.1
app: { name: Loans }
models:
  Rate: { fields: { percent: decimal! } }
pages:
  home:
    route: /
    landing:
      hero:
      repayment: { custom: RepaymentChart }
`,
  );
  write("smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n");
  const before = await route();
  expect(before).not.toContain("load.server");

  const load = "src/custom/sections/RepaymentChart.load.server.ts";
  const text = "export const load = async () => [1, 2];\n";
  write(load, text);
  // Another file of the project's own beside it, by whatever name, is not one.
  write("src/custom/sections/RepaymentChart.server.ts", "export const rates = [];\n");
  expect(await route()).toContain('from "#/custom/sections/RepaymentChart.load.server"');
  expect(readFileSync(join(dir, load), "utf8")).toBe(text);

  rmSync(join(dir, load));
  expect(await route()).toBe(before);
});

test("a load file beside a page of your own is used the same way", async () => {
  const dir = tempDir("smithable-page-load-");
  mkdirSync(join(dir, "src/custom/pages"), { recursive: true });
  writeFileSync(
    join(dir, "smithable.yml"),
    "smithable: 0.1\napp: { name: Loans }\npages:\n  planner: { custom: Planner }\n",
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [planner] }\n",
  );
  writeFileSync(
    join(dir, "src/custom/pages/Planner.load.server.ts"),
    "export const load = async () => [1, 2];\n",
  );
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  const route = readFileSync(join(dir, "src/routes/planner/index.tsx"), "utf8");
  expect(route).toContain('from "#/custom/pages/Planner.load.server"');
});
