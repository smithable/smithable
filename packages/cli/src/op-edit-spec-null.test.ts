import { cpSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";
import { op, runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./generate.js")>();
  return {
    ...actual,
    generate: (
      dir: string,
      io: Parameters<typeof actual.generate>[1],
      flags: Parameters<typeof actual.generate>[2],
    ) => actual.generate(dir, io, { ...flags, tools: false }),
  };
});

// editSpec's help: "--value null takes the part away" (T4197). The command line has only words.
test("op editSpec --path … --value null takes the part away", async () => {
  const dir = tempDir("smithable-edit-null-");
  cpSync(fileURLToPath(new URL("../../../examples/crm", import.meta.url)), dir, {
    recursive: true,
  });
  const specPath = join(dir, "smithable.yml");
  // The CRM without its saved query, timer and mail: these tests add their own.
  writeFileSync(
    specPath,
    readFileSync(specPath, "utf8")
      .replace(/^queries:\n[\s\S]*?(?=^pages:)/m, "")
      .replace(/^ {6}quiet: .*\n/m, ""),
  );
  rmSync(join(dir, "src/custom/queries"), { recursive: true, force: true });
  const spec = () => readFileSync(join(dir, "smithable.yml"), "utf8");
  const added = captureIo();
  expect(
    await runOperation(
      dir,
      added,
      "addQuery",
      { query: "lately", returns: "Order" },
      { yes: true },
    ),
    added.stderr,
  ).toBe(0);
  expect(spec()).toContain("lately");
  const io = captureIo();
  expect(
    await op(dir, io, "editSpec", ["--path", "queries", "--value", "null"], { yes: true }),
    io.stderr,
  ).toBe(0);
  expect(spec()).not.toContain("lately");
});

test("a file that says null is still text, not removal", async () => {
  const dir = tempDir("smithable-edit-null-file-");
  cpSync(fileURLToPath(new URL("../../../examples/crm", import.meta.url)), dir, {
    recursive: true,
  });
  const file = join(dir, "null.txt");
  writeFileSync(file, "null");
  const io = captureIo();
  await op(dir, io, "editSpec", ["--path", "app,description", "--value", `@${file}`], {
    yes: true,
  });
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toMatch(/description: "?null"?/);
});

test("the last --value decides: a bare null overridden by a file that says null is text", async () => {
  const dir = tempDir("smithable-edit-null-last-");
  cpSync(fileURLToPath(new URL("../../../examples/crm", import.meta.url)), dir, {
    recursive: true,
  });
  const file = join(dir, "null.txt");
  writeFileSync(file, "null");
  const io = captureIo();
  await op(
    dir,
    io,
    "editSpec",
    ["--path", "app,description", "--value", "null", "--value", `@${file}`],
    { yes: true },
  );
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toMatch(/description: "?null"?/);
});

test("the value the parser takes decides, in both orders of a repeated --value", async () => {
  const run = async (words: (file: string) => string[]) => {
    const dir = tempDir("smithable-edit-null-order-");
    cpSync(fileURLToPath(new URL("../../../examples/crm", import.meta.url)), dir, {
      recursive: true,
    });
    const file = join(dir, "null.txt");
    writeFileSync(file, "null");
    const io = captureIo();
    await op(dir, io, "editSpec", ["--path", "app,description", ...words(file)], { yes: true });
    return readFileSync(join(dir, "smithable.yml"), "utf8");
  };
  // typed null wins when it is last: the part goes
  expect(await run((f) => ["--value", `@${f}`, "--value", "null"])).not.toContain(
    "Lightweight CRM",
  );
  // a file that says null wins when it is last: the text null
  expect(await run((f) => ["--value", "null", "--value", `@${f}`])).toMatch(
    /description: "?null"?/,
  );
});
