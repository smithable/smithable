import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { applyOperation } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { generate, readRecord } from "./generate.js";
import { git } from "./git.js";
import { runOperation } from "./op.js";
import { withProjectWrites } from "./project-writes.js";
import { canRedo, redo } from "./redo.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoLatest } from "./undo.js";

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

const stub = "src/custom/queries/lately.ts";
const contract = "src/generated/queries/lately.ts";
const record = ".smithable/files.json";

function project() {
  const dir = tempDir("smithable-query-stub-");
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
  const read = (suffix: string) => readFileSync(join(dir, `smithable${suffix}.yml`), "utf8");
  function edit(name: string, args: Parameters<typeof applyOperation>[2]) {
    const result = applyOperation(
      { spec: read(""), auth: read(".auth"), content: read(".content"), ux: read(".ux") },
      name,
      args,
    );
    if (!result.ok) throw new Error(result.message);
    writeFileSync(join(dir, "smithable.yml"), result.files.spec);
  }
  return {
    dir,
    edit,
    add: () => edit("addQuery", { query: "lately", returns: "Order" }),
    remove: () => edit("editSpec", { path: ["queries"], value: null }),
    async generate(expected = 0, force = false) {
      const io = captureIo();
      expect(await generate(dir, io, { tools: false, force }), io.stderr).toBe(expected);
      return io;
    },
  };
}

test("removes a query stub it created and regenerates it when the query returns", async () => {
  const app = project();
  app.add();
  await app.generate();
  const original = readFileSync(join(app.dir, stub));
  expect(readRecord(app.dir).files).not.toHaveProperty(stub);
  expect(readRecord(app.dir).contractStubs?.[stub]).toMatch(/^[a-f0-9]{64}$/);

  app.remove();
  await app.generate();
  expect(existsSync(join(app.dir, contract))).toBe(false);
  expect(existsSync(join(app.dir, stub))).toBe(false);

  app.add();
  await app.generate();
  expect(readFileSync(join(app.dir, stub))).toEqual(original);
});

test.each(["edited", "legacy"])(
  "preserves an %s query stub and identifies the remedy",
  async (kind) => {
    const app = project();
    app.add();
    await app.generate();
    if (kind === "edited") {
      const original = readFileSync(join(app.dir, stub), "utf8");
      writeFileSync(join(app.dir, stub), `${original}// Authored implementation.\n`);
    } else {
      const { files } = readRecord(app.dir);
      writeFileSync(join(app.dir, record), JSON.stringify({ files }));
      // A generation while the query is still active must not grant proof retroactively.
      await app.generate();
    }
    const before = readFileSync(join(app.dir, stub));
    const recorded = readFileSync(join(app.dir, record));
    app.remove();

    const io = await app.generate(1, true);
    expect(io.stderr).toContain(stub);
    expect(io.stderr).toContain("restore the custom declaration in smithable.yml");
    expect(readFileSync(join(app.dir, stub))).toEqual(before);
    expect(readFileSync(join(app.dir, record))).toEqual(recorded);
    expect(existsSync(join(app.dir, contract))).toBe(true);
  },
);

test("names a legacy stub whose query contract has already gone", async () => {
  const app = project();
  app.add();
  await app.generate();
  const { files } = readRecord(app.dir);
  delete files[contract];
  writeFileSync(join(app.dir, record), JSON.stringify({ files }));
  rmSync(join(app.dir, contract));
  app.remove();

  const original = readFileSync(join(app.dir, stub));
  expect((await app.generate(1)).stderr).toContain(stub);
  expect(readFileSync(join(app.dir, stub))).toEqual(original);
});

test("cleans up a generated custom action stub when its contract disappears", async () => {
  const app = project();
  const action = "src/custom/actions/refresh-cache.ts";
  const actionContract = "src/generated/actions/refresh-cache.ts";
  const existingAction = "src/custom/actions/schedule-follow-ups.ts";
  app.edit("addAction", {
    action: "refreshCache",
    input: { count: "int!" },
    output: { count: "int!" },
  });
  await app.generate();
  expect(existsSync(join(app.dir, actionContract))).toBe(true);
  expect(existsSync(join(app.dir, action))).toBe(true);

  app.edit("editSpec", { path: ["actions", "refreshCache"], value: null });
  await app.generate();
  expect(existsSync(join(app.dir, actionContract))).toBe(false);
  expect(existsSync(join(app.dir, action))).toBe(false);
  expect(existsSync(join(app.dir, existingAction))).toBe(true);
});

test("a later failure rolls back stub deletion, its contract and provenance", async () => {
  const app = project();
  app.add();
  await app.generate();
  app.remove();
  const before = [stub, contract, record].map((path) => readFileSync(join(app.dir, path)));
  const io = captureIo();

  const result = await withProjectWrites(app.dir, io, async (writes) => {
    if (await generate(app.dir, io, { tools: false, force: false, writes })) return 1;
    if (existsSync(join(app.dir, stub))) throw new Error("The generated stub was not removed.");
    return 1;
  });
  expect(result).toBe(1);
  expect(io.stderr).toContain("The command's file changes were undone.");
  expect(io.stderr).not.toContain("The generated stub was not removed.");
  expect([stub, contract, record].map((path) => readFileSync(join(app.dir, path)))).toEqual(before);
});

async function checkpointedProject() {
  const app = project();
  await app.generate();
  for (const args of [
    ["init", "-q"],
    ["config", "user.name", "Integration Test"],
    ["config", "user.email", "test@example.invalid"],
    ["add", "-A"],
    ["commit", "--quiet", "-m", "smithable: Test project"],
  ]) {
    const result = git(app.dir, args);
    expect(result.ok, result.out).toBe(true);
  }
  return app;
}

test.each([
  { label: "queries section", path: ["queries"], keepOther: false },
  { label: "named query", path: ["queries", "lately"], keepOther: true },
])(
  "undo and redo of removing the $label restore and remove the stub",
  async ({ path, keepOther }) => {
    const app = await checkpointedProject();
    async function add(query: string) {
      const io = captureIo();
      expect(
        await runOperation(app.dir, io, "addQuery", { query, returns: "Order" }, { yes: true }),
        io.stderr,
      ).toBe(0);
    }
    await add("lately");
    if (keepOther) await add("other");
    const original = readFileSync(join(app.dir, stub));
    let io = captureIo();
    expect(
      await runOperation(app.dir, io, "editSpec", { path, value: null }, { yes: true }),
      io.stderr,
    ).toBe(0);
    expect(existsSync(join(app.dir, stub))).toBe(false);

    io = captureIo();
    expect(await undoLatest(app.dir, io), io.stderr).toBe(0);
    expect(readFileSync(join(app.dir, stub))).toEqual(original);
    expect(readRecord(app.dir).contractStubs?.[stub]).toBeDefined();
    expect(canRedo(app.dir)).toBe(true);

    io = captureIo();
    expect(await redo(app.dir, io), io.stderr).toBe(0);
    expect(existsSync(join(app.dir, stub))).toBe(false);
    expect(existsSync(join(app.dir, contract))).toBe(false);
    expect(readRecord(app.dir).contractStubs?.[stub]).toBeUndefined();
    expect(existsSync(join(app.dir, "src/custom/queries/other.ts"))).toBe(keepOther);
  },
);

test("redo is not offered for a whole saved file of the spec, and refuses it", async () => {
  const app = await checkpointedProject();
  const original = readFileSync(join(app.dir, "smithable.yml"));
  const edited = captureIo();
  expect(
    await runOperation(
      app.dir,
      edited,
      "editSpec",
      { text: `${original}# Saved in Code.\n` },
      { yes: true },
    ),
    edited.stderr,
  ).toBe(0);
  expect(await undoLatest(app.dir, captureIo())).toBe(0);
  expect(canRedo(app.dir)).toBe(false);

  const io = captureIo();
  expect(await redo(app.dir, io)).toBe(1);
  expect(io.stderr).toContain("This change cannot be redone");
  expect(readFileSync(join(app.dir, "smithable.yml"))).toEqual(original);
});
