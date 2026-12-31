// A field or a model renamed or taken out in smithable.yml by hand: only its operation says what
// becomes of the values, so generate and every operation stop before anything is written.
import { mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { generateApp } from "@smithable/adapter-tanstack";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { generate, generateProject } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { handEdits } from "./hand-edits.js";
import * as shell from "./io.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import * as tree from "./tree-files.js";
import { loadSpec } from "./validate.js";

const SPEC = `smithable: 0.1
app: { name: Repairs }
models:
  Fault:
    fields:
      title: string!
      place: string
  Part:
    fields:
      name: string!
      fault: Fault
pages:
  faults: { crud: Fault }
  parts: { crud: Part }
`;
const RENAMED = SPEC.replace("place: string", "location: string");
const REMOVED = SPEC.replace("      place: string\n", "");
const MODEL_RENAMED = SPEC.replaceAll("Part", "Piece");
const MODEL_REMOVED = SPEC.replace(/ {2}Part:[\s\S]*?(?=pages:)/, "").replace(
  "  parts: { crud: Part }\n",
  "",
);

const columns = (...names: string[]) =>
  Object.fromEntries(
    ["id", ...names, "created_at", "updated_at"].map((name) => [
      name,
      { name, type: "text", autoincrement: name === "id" },
    ]),
  );
const SNAPSHOT = {
  tables: {
    faults: { name: "faults", columns: columns("title", "place", "owner_id") },
    parts: { name: "parts", columns: columns("name", "fault_id") },
    // The kit's own: never named.
    audit_log: { name: "audit_log", columns: { id: { autoincrement: true }, created_at: {} } },
  },
};

/** A project whose newest migration is SPEC's, with this smithable.yml committed and one fault. */
function project(text: string): string {
  const dir = tempDir("smithable-hand-edits-");
  const files: Record<string, string> = {
    "smithable.yml": text,
    "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\n",
    ".gitignore": "data/\n",
    "drizzle/0000_start.sql": "",
    "drizzle/meta/_journal.json": JSON.stringify({ entries: [{ idx: 0, tag: "0000_start" }] }),
    "drizzle/meta/0000_snapshot.json": JSON.stringify(SNAPSHOT),
  };
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  db.exec(
    "CREATE TABLE faults (id INTEGER PRIMARY KEY, title TEXT, place TEXT); INSERT INTO faults VALUES (1, 'Lamp', 'Hall')",
  );
  db.close();
  ensureRepository(dir);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "By hand"]);
  return dir;
}
const place = (dir: string) => {
  const db = new DatabaseSync(databasePath(dir), { readOnly: true });
  try {
    return db.prepare("SELECT place FROM faults").get();
  } finally {
    db.close();
  }
};
const untouched = (dir: string) => {
  expect(git(dir, ["status", "--porcelain"]).out.trim()).toBe("");
  expect(place(dir)).toEqual({ place: "Hall" });
};

test("generate by hand signals the dev server only after publishing a new migration", async () => {
  const dir = project(SPEC.replace("place: string", "place: string\n      code: string"));
  const io = captureIo();
  const added = "0001_code";
  const journal = "meta/_journal.json";
  const signalled: string[] = [];
  const mark = tree.markChanged;
  vi.spyOn(tree, "markChanged").mockImplementation((path) => {
    expect(readFileSync(join(dir, "drizzle", journal), "utf8")).toContain(added);
    expect(readFileSync(join(dir, "drizzle", `${added}.sql`), "utf8")).toContain("ADD COLUMN");
    signalled.push(path);
    mark(path);
  });
  vi.spyOn(shell, "exec").mockReturnValue(0);
  vi.spyOn(shell, "execQuiet").mockImplementation((_command, args) => {
    const out = join(dir, args[args.indexOf("--out") + 1] as string);
    const list = JSON.parse(readFileSync(join(out, journal), "utf8"));
    if (list.entries.length === 1) {
      list.entries.push({ idx: 1, tag: added, when: Date.now() });
      writeFileSync(join(out, journal), JSON.stringify(list));
      writeFileSync(join(out, `${added}.sql`), "ALTER TABLE faults ADD COLUMN code text;");
      writeFileSync(join(out, "meta/0001_snapshot.json"), JSON.stringify(SNAPSHOT));
    }
    return 0;
  });
  try {
    const run = () => generateProject(dir, io, { tools: true, force: false, installed: true });
    expect(await run(), io.stderr).toBe(0);
    expect(signalled).toEqual([join(dir, "src/db/index.ts")]);
    expect(await run(), io.stderr).toBe(0);
    expect(signalled).toHaveLength(1);
  } finally {
    vi.restoreAllMocks();
  }
});

const CASES: [string, string, string][] = [
  ["a field renamed", RENAMED, "smithable op renameField Fault <old> <new>"],
  ["a field taken out", REMOVED, "smithable op removeField Fault <field>"],
  [
    "a value made a reference",
    SPEC.replace("place: string", "place: Part"),
    "smithable op changeField Fault place <type>",
  ],
  [
    "a reference made a list",
    SPEC.replace("fault: Fault", "fault: Fault[]").replace("place: string", "place: Part"),
    "smithable op changeField Part fault <type>",
  ],
  ["a model renamed", MODEL_RENAMED, "smithable op renameModel <old> <new>"],
  ["a model taken out", MODEL_REMOVED, "smithable op editSpec"],
];

test.each(CASES)(
  "%s by hand: generate names the operation and writes nothing",
  async (_, text, op) => {
    const dir = project(text);
    const io = captureIo();
    expect(await generate(dir, io, { tools: true, force: true })).toBe(1);
    expect(io.stderr).toContain(op);
    untouched(dir);
  },
);

test.each(CASES)("%s by hand: the next operation does the same", async (_, text, op) => {
  const dir = project(text);
  const io = captureIo();
  const args = { model: "Fault", field: "note", type: "string" };
  expect(await runOperation(dir, io, "addField", args, { yes: true })).toBe(1);
  expect(io.stderr).toContain(op);
  untouched(dir);
});

test("without records of its own the project is refused too: a published app may have them", async () => {
  const dir = project(RENAMED);
  const live = tempDir("smithable-hand-edits-live-");
  renameSync(join(dir, "data"), join(live, "data"));
  const io = captureIo();
  expect(await generate(dir, io, { tools: true, force: false })).toBe(1);
  const args = { model: "Fault", field: "note", type: "string" };
  expect(await runOperation(dir, io, "addField", args, { yes: true })).toBe(1);
  expect(io.stderr.match(/changed by hand/g)).toHaveLength(2);
  expect(git(dir, ["status", "--porcelain"]).out.trim()).toBe("");
  expect(place(live)).toEqual({ place: "Hall" });
});

/** The part of a model's module that says what its fields are, as generate writes it. */
const moduleOf = (...fields: [name: string, kind: string, computed?: true][]) =>
  `export const faultUi: RecordUi<FaultRow> = {\n  fields: [\n${fields
    .map(
      ([name, kind, computed]) =>
        `    {\n      name: "${name}",\n      label: "The ${name}",\n      kind: "${kind}",\n      required: false,\n${computed ? "      computed: true,\n" : ""}      get: (row) => row.${name},\n    },\n`,
    )
    .join("")}  ],\n};\n`;
const generated = (dir: string, text: string) => {
  mkdirSync(join(dir, "src/generated"), { recursive: true });
  writeFileSync(join(dir, "src/generated/fault.ts"), text);
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "Generated"]);
};
test.each([
  // Both an integer to the database, which could not tell: 8 would be read as 0.08.
  ["int", "money"],
  ["money", "int"],
  ["string", "int"],
  ["datetime", "date"],
  ["choice", "int"],
  ["files", "file"],
])(
  "a field made %s into %s by hand: generate names changeField and writes nothing",
  async (from, to) => {
    const dir = project(SPEC.replace("place: string", `place: ${to}`));
    generated(dir, moduleOf(["title", "string"], ["place", from]));
    const io = captureIo();
    expect(await generate(dir, io, { tools: true, force: true })).toBe(1);
    expect(io.stderr).toContain(`Fault.place was ${from === "choice" ? "a choice" : from}`);
    expect(io.stderr).toContain("smithable op changeField Fault place <type>");
    untouched(dir);
  },
);

test.each(['name:"place"', 'name:\n        "place"', '"name" : "place"'])(
  "generate protects an existing integer when its generated metadata uses %s",
  async (layout) => {
    const dir = project(SPEC.replace("place: string", "place: money"));
    generated(
      dir,
      moduleOf(["title", "string"], ["place", "int"]).replace('name: "place"', layout),
    );
    const io = captureIo();
    expect(await generate(dir, io, { tools: true, force: true })).toBe(1);
    expect(io.stderr).toContain("Fault.place was int and is now money");
    untouched(dir);
  },
);

test("generate refuses ambiguous prior field metadata without writing", async () => {
  const dir = project(SPEC.replace("place: string", "place: money"));
  generated(
    dir,
    moduleOf(["title", "string"], ["place", "int"]).replace(
      'kind: "int"',
      'kind: "int", kind: "money"',
    ),
  );
  const io = captureIo();
  expect(await generate(dir, io, { tools: true, force: true })).toBe(1);
  expect(io.stderr).toContain("The previous field types for Fault could not be verified");
  untouched(dir);
});

test("generate refuses when metadata for a saved integer is missing", async () => {
  const dir = project(SPEC.replace("place: string", "place: money"));
  const snapshot = structuredClone(SNAPSHOT);
  snapshot.tables.faults.columns.place = { name: "place", type: "integer", autoincrement: false };
  writeFileSync(join(dir, "drizzle/meta/0000_snapshot.json"), JSON.stringify(snapshot));
  generated(dir, moduleOf(["title", "string"]));
  const io = captureIo();
  expect(await generate(dir, io, { tools: true, force: true })).toBe(1);
  expect(io.stderr).toContain("The previous field types for Fault could not be verified");
  untouched(dir);
});

test("what a field was is read however its module is laid out", async () => {
  const row = (name: string, kind: string, rest = "") =>
    `{ name: '${name}', label: 'It\\'s { ${name}', kind: '${kind}', required: false${rest} }`;
  const inside = `, columns: [${row("place", "string")}]`;
  const text = `export const faultUi = { fields: [${row("title", "string", inside)}, ${row("place", "int")}] };\n`;
  const dir = project(SPEC.replace("place: string", "place: money"));
  generated(dir, text);
  const { ir } = loadSpec(dir, captureIo());
  expect(handEdits(dir, ir as NonNullable<typeof ir>)).toContain("Fault.place was int");
});

test("a value put where a reference was, and a reference where a value was, are not read as each other", () => {
  for (const [from, was, field, kind] of [
    ["placeId", "relation", "placeId: money", "a reference"],
    ["placeId", "int", "place: Part", "a value"],
  ] as const) {
    const dir = project(SPEC.replace("place: string", field));
    generated(dir, moduleOf(["title", "string"], [from, was]));
    const { ir } = loadSpec(dir, captureIo());
    expect(handEdits(dir, ir as NonNullable<typeof ir>)).toContain(
      `Fault.${was === "relation" ? "place" : from} was ${kind}, and`,
    );
  }
});

test("generated model and user references allow addField and protect their saved columns", async () => {
  const original = SPEC.replace(
    "place: string",
    "place: string\n      part: Part\n      assignee: User",
  );
  const dir = project(original);
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn:\n  providers: [email]\ndefaultAccess: shared\n",
  );
  writeFileSync(
    join(dir, "smithable.content.yml"),
    "smithableContent: 0.1\nlanguage: en\nlanguages: [sv]\n",
  );
  const io = captureIo();
  const { ir, auth, content } = loadSpec(dir, io);
  if (!ir || !auth || !content) throw new Error(io.stderr);
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
  const fault = files.find((file) => file.path === "src/generated/fault.ts");
  if (!fault) throw new Error("Missing generated Fault module");
  const snapshot = structuredClone(SNAPSHOT);
  snapshot.tables.faults.columns.part_id = {
    name: "part_id",
    type: "integer",
    autoincrement: false,
  };
  snapshot.tables.faults.columns.assignee_id = {
    name: "assignee_id",
    type: "text",
    autoincrement: false,
  };
  writeFileSync(join(dir, "drizzle/meta/0000_snapshot.json"), JSON.stringify(snapshot));
  generated(dir, fault.content);

  const add = captureIo();
  let checks = 0;
  expect(
    await runOperation(
      dir,
      add,
      "addField",
      { model: "Fault", field: "note", type: "string" },
      {
        yes: false,
        projectCheck: () => ++checks < 2,
      },
    ),
  ).toBe(1);
  expect(add.stderr).toContain("before this request could write");
  untouched(dir);

  for (const [ref, to] of [
    ["part: Part", "partId: int"],
    ["assignee: User", "assigneeId: string"],
  ] as const) {
    writeFileSync(join(dir, "smithable.yml"), original.replace(ref, to));
    const edited = loadSpec(dir, captureIo()).ir;
    if (!edited) throw new Error(`Invalid fixture for ${to}`);
    const [name] = ref.split(":");
    const [replacement] = to.split(":");
    expect(handEdits(dir, edited)).toContain(
      `Fault.${name} was a reference, and Fault.${replacement} would read what is saved in it as a value`,
    );
  }
});

test("a type whose values stay as they are stored may be changed by hand", async () => {
  for (const [from, to, computed] of [
    ["string", "text"],
    ["string", "email"],
    ["choice", "string"],
    ["bool", "int"],
    ["money", "money"],
    // Nothing is kept of a formula.
    ["money", "int", true],
  ] as [string, string, true?][]) {
    const dir = project(SPEC.replace("place: string", `place: ${to}`));
    generated(dir, moduleOf(["title", "string"], ["place", from, computed as true]));
    const { ir } = loadSpec(dir, captureIo());
    expect(handEdits(dir, ir as NonNullable<typeof ir>), `${from} to ${to}`).toBeUndefined();
  }
});

const REQUIRED: [string, string][] = [
  ["a text", "floor: string!"],
  ["a reference", "part: Part!"],
  // The app's code gives this default, the database has none.
  ["a date and time with a default", "seenAt: datetime! = NOW()"],
];
test.each(REQUIRED)(
  "%s put in as required by hand: generate names addField and writes nothing",
  async (_, field) => {
    const dir = project(SPEC.replace("place: string", `place: string\n      ${field}`));
    const io = captureIo();
    expect(await generate(dir, io, { tools: true, force: false })).toBe(1);
    expect(io.stderr).toContain(`smithable op addField Fault ${field.split(":")[0]} <type>`);
    untouched(dir);
  },
);

test("a required field with no default is asked about while the records are only in a published app", async () => {
  const dir = project(SPEC);
  const live = tempDir("smithable-hand-edits-live-");
  renameSync(join(dir, "data"), join(live, "data"));
  const add = async (type: string, yes = false) => {
    const io = captureIo();
    let asked = 0;
    const flags = { yes, projectCheck: () => ++asked < 2 };
    const args = { model: "Fault", field: "floor", type };
    expect(await runOperation(dir, io, "addField", args, flags)).toBe(1);
    return io.stderr;
  };
  const said = await add("string!");
  expect(said).toContain("If a published app already has faults, they have no value for it");
  expect(said).toContain("Fault.floor is required and has no default.");
  expect(said).toContain("--yes");
  // A default worked out as a record is made gives the ones already there nothing.
  const late = await add("datetime! = NOW()");
  expect(late).toContain(
    "worked out as a record is made, does not reach the records already there",
  );
  expect(late).toContain("give it a fixed default");
  // Said yes to, optional, or with a default: on to the writing, where this test stops it.
  expect(await add("string!", true)).toContain("before this request could write");
  expect(await add("string")).toContain("before this request could write");
  expect(await add("string! = ground")).toContain("before this request could write");
  expect(git(dir, ["status", "--porcelain"]).out.trim()).toBe("");
  expect(place(live)).toEqual({ place: "Hall" });
});

test("the way back is open: an operation that puts the old name in again, and no rename", async () => {
  const dir = project(REMOVED);
  const io = captureIo();
  // Stopped where it would write: past the check, before the tools.
  let asked = 0;
  const flags = { yes: true, projectCheck: () => ++asked < 2 };
  const again = { model: "Fault", field: "place", type: "string" };
  expect(await runOperation(dir, io, "addField", again, flags)).toBe(1);
  expect(io.stderr).toContain("before this request could write");
  expect(io.stderr).not.toContain("changed by hand");
  const renamed = project(RENAMED);
  const said = captureIo();
  const args = { model: "Fault", from: "location", to: "place" };
  expect(await runOperation(renamed, said, "renameField", args, { yes: true })).toBe(1);
  expect(said.stderr).toContain("changed by hand");
  untouched(renamed);
});

test("what the spec still has, what is new, and a project without a migration are let through", () => {
  const spec = (dir: string) => {
    const { ir } = loadSpec(dir, captureIo());
    if (!ir) throw new Error("not read");
    return ir;
  };
  const same = project(SPEC);
  expect(spec(same).models).toHaveLength(2);
  expect(handEdits(same, spec(same))).toBeUndefined();
  const more = project(
    SPEC.replace(
      "      place: string\n",
      "      place: string\n      note: text\n      state: string! = open\n",
    ),
  );
  expect(handEdits(more, spec(more))).toBeUndefined();
  const fresh = tempDir("smithable-hand-edits-");
  expect(handEdits(fresh, spec(more))).toBeUndefined();
  expect(readFileSync(join(same, "smithable.yml"), "utf8")).toBe(SPEC);
});

test("the type a field had is read however its module is written, and when it was taken away", () => {
  for (const spoil of [
    (path: string) => writeFileSync(path, readFileSync(path, "utf8").replaceAll("\n", "\r\n")),
    // Laid out by another tool.
    (path: string) =>
      writeFileSync(path, readFileSync(path, "utf8").replaceAll("  ", "    ").replaceAll('"', "'")),
    (path: string) => rmSync(path),
  ]) {
    const dir = project(SPEC.replace("place: string", "place: money"));
    generated(dir, moduleOf(["title", "string"], ["place", "int"]));
    spoil(join(dir, "src/generated/fault.ts"));
    const { ir } = loadSpec(dir, captureIo());
    expect(handEdits(dir, ir as NonNullable<typeof ir>)).toContain(
      "Fault.place was int and is now money",
    );
  }
});
