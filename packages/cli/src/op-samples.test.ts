// A field made required asks the project's sample records too, before anything is written.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import { validateSamples, validateSpec } from "@smithable/core";
import { beforeEach, expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { generate } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));
beforeEach(() => vi.mocked(generate).mockClear());

const spec = `smithable: 0.1
app: { name: Garage }
models:
  Owner:
    fields:
      name: string!
  Car:
    fields:
      plate: string!
      paint: string
      doors: int
      code: string unique
      photo: picture
      manual: file
      keeper: Owner
pages:
  cars: { crud: Car }
  owners: { crud: Owner }
`;
const cars = `# The cars of the demo.
- plate: ABC 123
  paint: red # its first
- { plate: DEF 456 }
- plate: GHI 789
  paint:
`;

/** A garage with these sample cars, and a database whose one car has this paint. */
function project(samples = cars, paint: string | null = "blue", text = spec) {
  const dir = tempDir("smithable-op-samples-");
  writeFileSync(join(dir, "smithable.yml"), text);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  mkdirSync(join(dir, "samples"));
  writeFileSync(join(dir, "samples", "Car.yml"), samples);
  writeFileSync(join(dir, "samples", "Owner.yml"), "- name: Maja\n");
  ensureRepository(dir);
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const { table } = columnOf("Car", "id");
  db.exec(
    `CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, plate TEXT, paint TEXT, doors INTEGER, code TEXT, photo TEXT, manual TEXT, keeper_id INTEGER)`,
  );
  db.prepare(`INSERT INTO "${table}" VALUES (1, 'ABC 123', ?, 4, 'a', 'x', 'x', 1)`).run(paint);
  db.close();
  return dir;
}
const run = async (dir: string, name: string, args: Record<string, unknown>) => {
  const io = captureIo();
  const code = await runOperation(dir, io, name, args, { yes: true });
  return { code, said: io.stdout + io.stderr };
};
const change = (dir: string, field: string, type: string, samples?: string) =>
  run(dir, "changeField", { model: "Car", field, type, ...(samples ? { samples } : {}) });
const read = (dir: string, file = "samples/Car.yml") => readFileSync(join(dir, file), "utf8");

test("a field made required is refused in words while the samples lack it, and nothing is written", async () => {
  const dir = project();
  const says =
    "2 records in samples/Car.yml have no paint. Say what they get when making it required: changeField Car paint ... --samples <value>.";
  const { code, said } = await change(dir, "paint", "string!");
  expect(code).toBe(1);
  expect(said).toBe(`${says}\n`);
  // The same by the text of the spec.
  const text = spec.replace("paint: string", "paint: string!");
  expect((await run(dir, "editSpec", { text })).said).toBe(`${says}\n`);
  expect(read(dir, "smithable.yml")).toBe(spec);
  expect(generate).not.toHaveBeenCalled();
});

test("records and samples without a value are said at once", async () => {
  const { said } = await change(project(cars, null), "paint", "string!");
  expect(said).toContain("1 car has no paint. Fill it in");
  expect(said).toContain("2 records in samples/Car.yml have no paint.");
});

test("the samples without a value get the one the change says, and the rest of the file stays", async () => {
  const dir = project();
  const { code, said } = await change(dir, "paint", "string!", "silver");
  expect(code, said).toBe(0);
  expect(read(dir)).toBe(`# The cars of the demo.
- plate: ABC 123
  paint: red # its first
- { plate: DEF 456, paint: silver }
- plate: GHI 789
  paint: silver
`);
  expect(git(dir, ["status", "--porcelain"]).out.trim()).toBe("");
  const { ir } = validateSpec({ path: "smithable.yml", text: read(dir, "smithable.yml") });
  if (!ir) throw new Error("no spec");
  const files = [
    { path: "samples/Owner.yml", text: read(dir, "samples/Owner.yml") },
    { path: "samples/Car.yml", text: read(dir) },
  ];
  expect(validateSamples(files, ir).diagnostics).toEqual([]);
});

test("a value is written as its field's kind, and one that does not fit is refused", async () => {
  const dir = project();
  expect((await change(dir, "doors", "int!", "many")).said).toContain(
    'The sample records cannot get "many" in Car.doors: it takes a whole number.',
  );
  expect((await change(dir, "keeper", "Owner!", "Nils")).said).toContain(
    'The sample records cannot get that keeper: samples/Owner.yml has no record called "Nils".',
  );
  expect(read(dir)).toBe(cars);
  expect((await change(dir, "doors", "int!", "5")).code).toBe(0);
  expect(read(dir)).toContain("{ plate: DEF 456, doors: 5 }");
  expect((await change(dir, "keeper", "Owner!", "Maja")).code).toBe(0);
  expect(read(dir)).toContain("{ plate: DEF 456, doors: 5, keeper: Maja }");
});

test("where one value cannot stand in every sample, it says what to do instead", async () => {
  const dir = project();
  expect((await change(dir, "code", "string! unique")).said).toContain(
    "Write one for each in that file before making it required.",
  );
  expect((await change(dir, "code", "string! unique", "x")).said).toContain(
    "No two records may have the same code",
  );
  expect((await change(dir, "photo", "picture!")).said).toContain("Write one for each");
  expect((await change(dir, "manual", "file!")).said).toContain(
    'Sample records cannot have a document or a sound, so leave manual optional (without "!").',
  );
  expect(read(dir)).toBe(cars);
});

test("a default, samples that have the value, and a field already required ask nothing", async () => {
  const dir = project("- { plate: ABC 123, paint: red }\n");
  expect((await change(dir, "paint", "string!")).code).toBe(0);
  expect((await change(dir, "doors", "int! = 4")).code).toBe(0);
  expect((await change(dir, "plate", "text!")).code).toBe(0);
  // Without its default, the samples need the value after all.
  expect((await change(dir, "doors", "int!")).said).toContain(
    "1 record in samples/Car.yml has no doors.",
  );
});

test("the samples are asked as a list of changes leaves them", async () => {
  const dir = project("- { plate: ABC 123, colour: red }\n");
  const operations = [
    { op: "renameField", args: { model: "Car", from: "paint", to: "hue" } },
    { op: "renameModel", args: { from: "Car", to: "Vehicle" } },
    { op: "changeField", args: { model: "Vehicle", field: "hue", type: "string!" } },
  ];
  expect((await run(dir, "batch", { operations })).said).toContain(
    "1 record in samples/Vehicle.yml has no hue.",
  );
  Object.assign(operations[2]?.args ?? {}, { samples: "green" });
  // The migration that generating would run: the data check looks for the records after it.
  vi.mocked(generate).mockImplementationOnce(async () => {
    const db = new DatabaseSync(databasePath(dir));
    const { table, column } = columnOf("Car", "paint");
    const to = columnOf("Vehicle", "hue");
    db.exec(`ALTER TABLE "${table}" RENAME COLUMN "${column}" TO "${to.column}"`);
    db.exec(`ALTER TABLE "${table}" RENAME TO "${to.table}"`);
    db.close();
    return 0;
  });
  const { code, said } = await run(dir, "batch", { operations });
  expect(code, said).toBe(0);
  expect(read(dir, "samples/Vehicle.yml")).toBe("- { plate: ABC 123, colour: red, hue: green }\n");
  expect(() => read(dir)).toThrow();
});

test("the samples holding a choice value that goes are left empty where the choice may be (T5766)", async () => {
  const dir = project(
    "- { plate: ABC 123, paint: red }\n- { plate: DEF 456, paint: blue }\n",
    "red",
    spec.replace("paint: string", "paint: { type: red | blue, default: none }"),
  );
  const args = { model: "Car", field: "paint", type: "blue | green" };
  // The refusal says that they may be left empty, and saying so is then taken.
  expect((await run(dir, "changeField", args)).said).toContain("red= to leave them empty");
  const { code, said } = await run(dir, "changeField", { ...args, renames: ["red="] });
  expect(code, said).toBe(0);
  expect(read(dir)).toBe("- { plate: ABC 123 }\n- { plate: DEF 456, paint: blue }\n");
});
