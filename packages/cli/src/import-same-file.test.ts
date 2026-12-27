// An app's own export read by both imports, the list's Import and the terminal's, with one result:
// the same columns left out, the same records named, the same values.
import { mkdirSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { generateApp } from "@smithable/adapter-tanstack";
import { type AuthIR, parseCsv, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { insertImport, prepareImport } from "./import.js";
import { tempDir } from "./test-dir.js";

// csv-read.ts is core's csv.ts, copied into each app (scripts/embed.mjs).
vi.mock("./csv-read", () => import("../../core/src/csv.js"));

// The kit as the generated apps get it: template files, outside this package's build.
const kitPath = (file: string): string => `../../adapter-tanstack/templates/src/kit/${file}.ts`;
type Lookup = (field: string, name: string) => number | "several" | undefined;
type Field = { name: string };
const { planImport, convertCell } = (await import(kitPath("import"))) as {
  planImport(
    ui: object,
    header: string[],
    rows: number,
  ): {
    columns: { column: string; field: Field; at: number }[];
    ignored: string[];
    workedOut: string[];
    refusals: unknown[];
  };
  convertCell(
    field: Field,
    cell: string,
    lookup: Lookup,
    timeZone?: string,
  ): { value?: unknown; problem?: string };
};
const { csvOf } = (await import(kitPath("csv"))) as {
  csvOf(ui: object, rows: object[], timeZone?: string): string;
};
const { nameOf, titleOf } = (await import(kitPath("format"))) as Record<string, unknown>;
const { finder } = await import("../../core/src/csv.js");

const zone = "Europe/Helsinki";
const ir = validateSpec({
  path: "smithable.yml",
  text: `smithable: 0.1
app: { name: Flats, timezone: ${zone} }
models:
  Building: { fields: { name: string! } }
  Flat:
    trash: true
    namedBy: [building, number]
    fields: { building: Building!, number: string! }
  Fault:
    fields:
      number: { type: int!, sequence: true }
      flat: Flat!
      title: string!
      cost: money
      twice: { type: money, formula: 'cost * 2' }
      at: datetime
      urgent: bool
      stage: { type: "new | done", by: app, default: new }
pages:
  faults: { crud: Fault }
`,
}).ir as SpecIR;
const auth = validateAuth(
  { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth });
/** A piece of a generated file, run with stand-ins for what it imports. */
const run = <T>(path: string, piece: RegExp, using: Record<string, unknown>): T => {
  const code = piece.exec(files.find((f) => f.path === path)?.content ?? "")?.[1];
  const js = stripTypeScriptTypes(`const it = ${code}`).replace("const it = ", "return ");
  return new Function(...Object.keys(using), js)(...Object.values(using)) as T;
};

/** Two buildings with a flat 1101 each, one flat of a number of its own, and its namesake in the trash. */
const flats = [
  { id: 1, building: { name: "North" }, number: "1101" },
  { id: 2, building: { name: "South" }, number: "1101" },
  { id: 3, building: { name: "South" }, number: "7" },
];
const flatName = run<(row: object) => string>(
  "src/generated/flat.name.ts",
  /export (function flatName[\s\S]*?^\})/m,
  { nameOf, titleOf },
);
const faultUi = run<object>(
  "src/generated/fault.ts",
  /export const faultUi: RecordUi<FaultRow> = (\{[\s\S]*?^\});/m,
  { withFaultFormulas: (row: object) => row, faultDefaults: {} },
);
const titles = { from: () => ({ where: () => ({ all: () => flats.map(titled) }) }) };
const titled = (f: (typeof flats)[number]) => ({ id: f.id, title: f.number });
const appLookup = run<(viewer: null) => Promise<Lookup>>(
  "src/generated/fault.import.server.ts",
  /^(async function lookup[\s\S]*?^\})/m,
  {
    finder,
    db: { select: () => titles },
    schema: { flats: {} },
    flatData: {
      readable: () => undefined,
      options: async () => flats.map((f) => ({ value: f.id, label: flatName(f) })),
    },
  },
);

function project() {
  const dir = tempDir("import-same-");
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  db.exec(`
    CREATE TABLE buildings (id INTEGER PRIMARY KEY, name TEXT);
    CREATE TABLE flats (id INTEGER PRIMARY KEY, building_id INTEGER, number TEXT, deleted_at INTEGER);
    CREATE TABLE faults (id INTEGER PRIMARY KEY, number INTEGER NOT NULL UNIQUE, flat_id INTEGER NOT NULL, title TEXT NOT NULL, cost INTEGER, at INTEGER, urgent INTEGER, stage TEXT DEFAULT 'new', created_at INTEGER, updated_at INTEGER);
    CREATE TABLE sequences (key TEXT PRIMARY KEY, last INTEGER NOT NULL);
    INSERT INTO buildings VALUES (1, 'North'), (2, 'South');
    INSERT INTO flats VALUES (1, 1, '1101', NULL), (2, 2, '1101', NULL), (3, 2, '7', NULL), (4, 2, '7', 5), (5, 1, '9', 5);
  `);
  const prepare = (text: string, map: Record<string, string> = {}) =>
    prepareImport(
      dir,
      { kind: "import-records", model: "Fault", source: { text }, map, dryRun: false } as never,
      ir,
    );
  return { dir, db, prepare };
}

/** What the app's Import reads of a file: the columns it leaves out, and each row or its problem. */
async function read(text: string) {
  const [header = [], ...lines] = parseCsv(text);
  const plan = planImport(faultUi, header, lines.length);
  const lookup = await appLookup(null);
  return {
    ...plan,
    rows: lines.map((cells) =>
      Object.fromEntries(
        plan.columns.map(({ field, at }) => {
          const { value, problem } = convertCell(field, cells[at] ?? "", lookup, zone);
          return [
            field.name.replace(/Id$/, ""),
            problem ?? (value instanceof Date ? value.getTime() : value),
          ];
        }),
      ),
    ),
  };
}

test("both imports read an app's own export alike", async () => {
  const at = new Date("2026-11-05T12:30:00Z");
  const text = csvOf(
    faultUi,
    [
      {
        number: 4,
        flat: flats[1],
        title: "Tap",
        cost: 1250,
        twice: 2500,
        at,
        urgent: true,
        stage: "done",
      },
      {
        number: 5,
        flat: flats[2],
        title: "=Door",
        cost: null,
        twice: null,
        at: null,
        urgent: false,
        stage: "new",
      },
    ].map((r) => ({ ...r, flat: { ...r.flat, $name: flatName(r.flat as object) } })),
    zone,
  );
  expect(text).toContain("South · 1101");
  const { db, dir, prepare } = project();
  try {
    const app = await read(text);
    const terminal = prepare(text);
    expect([app.refusals, terminal.refusals]).toEqual([[], []]);
    expect(app.workedOut).toEqual(["Number", "Twice", "Stage"]);
    expect(terminal.shown).toContain("Left out (the app fills them itself): Number, Twice, Stage.");
    expect(app.rows).toEqual([
      { flat: 2, title: "Tap", cost: 1250, at: at.getTime(), urgent: true },
      { flat: 3, title: "=Door", cost: null, at: null, urgent: false },
    ]);
    // As the terminal stores them.
    insertImport(dir, terminal, ir, auth, null);
    const stored = db
      .prepare("SELECT flat_id AS flat, title, cost, at, urgent FROM faults ORDER BY id")
      .all();
    expect(stored.map((r) => ({ ...r, urgent: Boolean(r.urgent) }))).toEqual(app.rows);
    // What the app fills is its default, as in a record made in the app.
    expect(db.prepare("SELECT DISTINCT stage FROM faults").all()).toEqual([{ stage: "new" }]);
  } finally {
    db.close();
  }
});

test("a record is named in full or by its title alone, one in the trash by neither", async () => {
  const { db, prepare } = project();
  const cells = ["South · 1101", "south · 7", "7", "1101", "9", "North · 9", "West · 1"];
  const file = (cell: string) => `Flat,Title\n${cell},Tap\n`;
  try {
    const app = [];
    for (const cell of cells) app.push((await read(file(cell))).rows[0]?.flat);
    expect(app).toEqual([
      2,
      3,
      3,
      expect.stringMatching(/1101/),
      expect.stringMatching(/9/),
      expect.stringMatching(/North · 9/),
      expect.stringMatching(/West · 1/),
    ]);
    const terminal = cells.map((cell) => {
      const { rows, refusals } = prepare(file(cell));
      return refusals[0]?.message ?? rows[0]?.flat;
    });
    expect(terminal).toEqual([
      2,
      3,
      3,
      'More than one flat is called "1101" (numbers 1, 2); make the names unique first.',
      'There is no flat called "9".',
      'There is no flat called "North · 9".',
      'There is no flat called "West · 1".',
    ]);
  } finally {
    db.close();
  }
});

test("a file's own values are kept when their columns are named for what the app fills", () => {
  const { db, dir, prepare } = project();
  try {
    const kept = prepare("No,Flat,Title,Stage\n,7,Door,new\n1,7,Tap,done\n", {
      No: "number",
      Stage: "stage",
    });
    expect(kept.refusals).toEqual([]);
    insertImport(dir, kept, ir, auth, null);
    expect(db.prepare("SELECT number, stage FROM faults ORDER BY id").all()).toEqual([
      { number: 2, stage: "new" },
      { number: 1, stage: "done" },
    ]);
  } finally {
    db.close();
  }
});
