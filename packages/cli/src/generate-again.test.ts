import { cpSync, existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { expect, test, vi } from "vitest";
import { customize } from "./customize.js";
import { generate } from "./generate.js";
import { git } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { loadSpec } from "./validate.js";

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

type Output = ReturnType<typeof captureIo>;
const repo = resolve(import.meta.dirname, "../../..");
const quiet = { out: () => {}, err: () => {} };
const examples = readdirSync(join(repo, "examples")).filter((name) =>
  existsSync(join(repo, "examples", name, "smithable.yml")),
);

const texts = (dir: string) =>
  new Map(
    readdirSync(dir, { recursive: true, withFileTypes: true })
      .filter((f) => f.isFile())
      .map((f) => join(f.parentPath, f.name))
      .filter((path) => !/^\/(\.git|node_modules|data)\//.test(path.slice(dir.length)))
      .map((path) => [path.slice(dir.length + 1), readFileSync(path, "utf8")] as const),
  );

/** The files that generating once more changes, with no change of the spec in between. */
async function differing(dir: string): Promise<string[]> {
  const before = texts(dir);
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  const after = texts(dir);
  return [...new Set([...before.keys(), ...after.keys()])].filter(
    (path) => before.get(path) !== after.get(path),
  );
}

// An operation writes the file of one's own after the rest is decided, so what depends on that file
// being there would come only the next time.
test.each(examples)(
  "%s: generated again, nothing differs, whatever was added last",
  async (name) => {
    const dir = tempDir("smithable-again-");
    cpSync(join(repo, "examples", name), dir, { recursive: true });
    const first = captureIo();
    expect(await generate(dir, first, { tools: false, force: false }), first.stderr).toBe(0);
    for (const args of [
      ["init", "--quiet"],
      ["config", "user.name", "Smithable Test"],
      ["config", "user.email", "test@example.invalid"],
      ["add", "-A"],
      ["commit", "--quiet", "-m", "smithable: Test project"],
    ])
      expect(git(dir, args).ok, args[0]).toBe(true);
    expect(await differing(dir)).toEqual([]);

    const { ir } = loadSpec(dir, quiet);
    if (!ir) throw new Error(`${name} does not load`);
    const model = ir.models[0]?.name;
    const landing = ir.pages.find((p) => p.pattern.kind === "landing")?.id;
    const list = ir.pages.find((p) => p.pattern.kind === "crud")?.id;
    const op = (operation: string, args: Parameters<typeof runOperation>[3]) =>
      [operation, (io: Output) => runOperation(dir, io, operation, args, { yes: true })] as const;
    const steps: (readonly [string, (io: Output) => Promise<number>])[] = [
      op("addCustomPage", { page: "again", component: "Again" }),
      op("addIncoming", { name: "againCall", custom: true, signed: true }),
      ...(landing ? [op("addSection", { page: landing, section: "again", custom: "Again" })] : []),
      ...(model
        ? [
            op("addAction", { action: "againAction", input: { record: `${model}!` } }),
            op("addQuery", { query: "againQuery", returns: model }),
          ]
        : []),
      ...(list ? [["customize", (io: Output) => customize(dir, io, `page:${list}`)] as const] : []),
    ];
    for (const [step, run] of steps) {
      const io = captureIo();
      expect(await run(io), `${step}: ${io.stderr}`).toBe(0);
      expect(await differing(dir), step).toEqual([]);
    }
  },
  120_000,
);
