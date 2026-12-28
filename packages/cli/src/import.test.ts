import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { validateAuth, validateSpec } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { BETA } from "./beta.js";
import { databasePath } from "./database.js";
import { insertImport, prepareImport } from "./import.js";
import { tempDir } from "./test-dir.js";

const ir = validateSpec({
  path: "smithable.yml",
  text: "smithable: 0.1\napp: { name: CRM }\nmodels:\n  Customer: { fields: { name: string! } }\n",
}).ir;
if (!ir) throw new Error("the spec does not read");
const refusals = (dir: string) =>
  prepareImport(
    dir,
    { kind: "import-records", model: "Customer", source: { text: "name\nAcme\n" } } as never,
    ir,
  ).refusals.map((r) => r.message);

test("a hosted project with test data only takes no records from a file", () => {
  const dir = tempDir("import-");
  mkdirSync(join(dir, "data", ".smithable"), { recursive: true });
  const refused =
    "Test hosting only: this project may hold fictional data alone, so records from a file are refused until real data is switched on.";
  writeFileSync(join(dir, BETA), JSON.stringify({ data: "test" }));
  expect(refusals(dir)).toContain(refused);
  writeFileSync(join(dir, BETA), JSON.stringify({ data: "live" }));
  expect(refusals(dir)).not.toContain(refused);
});

test("the dry run finds used and repeated values in the importing owner's live records", () => {
  const { ir: spec } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Inventory }
models:
  Item:
    trash: true
    fields:
      code: { type: string!, unique: owner }
`,
  });
  const { auth } = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\n",
    },
    spec,
  );
  if (!spec || !auth) throw new Error("the fixture spec does not read");
  const dir = tempDir("import-unique-");
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  try {
    db.exec(`
      CREATE TABLE items (id INTEGER PRIMARY KEY, code TEXT, owner_id TEXT, deleted_at INTEGER);
      CREATE UNIQUE INDEX item_code ON items(owner_id, code) WHERE deleted_at IS NULL;
      INSERT INTO items VALUES (1, 'Used', 'one', NULL), (2, 'Used', 'two', NULL),
        (3, 'Archived', 'one', 5), (4, 'Other', 'two', NULL);
    `);
    const preview = prepareImport(
      dir,
      {
        kind: "import-records",
        model: "Item",
        source: { text: "Item number\nUsed\nNew\nArchived\nNew\nOther\n" },
        map: { "Item number": "code" },
        dryRun: true,
      },
      spec,
      undefined,
      auth,
      "one",
    );
    expect(preview.refusals).toEqual([
      { line: 2, column: "Item number", message: "This value is already taken." },
      { line: 5, column: "Item number", message: "This value is repeated from line 3." },
    ]);
    expect(db.prepare("SELECT count(*) AS n FROM items").get()?.n).toBe(4);
  } finally {
    db.close();
  }
});

test.each([
  { zone: "Europe/Helsinki", day: "2026-12-04" },
  { zone: undefined, day: "2026-12-03" },
])("the app's day fills omitted and blank dates in preview and insert ($zone)", ({ zone, day }) => {
  const { ir: spec } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Inventory${zone ? `, timezone: ${zone}` : ""} }
models:
  Item:
    fields: { name: string!, addedOn: date! = TODAY() }
`,
  });
  const { auth } = validateAuth({
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: none\n",
  });
  if (!spec || !auth) throw new Error("the fixture spec does not read");
  const dir = tempDir("import-today-");
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  const now = Date.parse("2026-12-03T22:30:00Z");
  const clock = vi.spyOn(Date, "now").mockReturnValue(now);
  try {
    vi.stubEnv("TZ", "Pacific/Auckland");
    db.exec(
      "CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT NOT NULL, added_on TEXT NOT NULL, created_at INTEGER, updated_at INTEGER)",
    );
    const prepare = (text: string) =>
      prepareImport(
        dir,
        {
          kind: "import-records",
          model: "Item",
          source: { text },
          map: {},
          dryRun: false,
        },
        spec,
      );
    const omitted = prepare("name\nRack\n");
    const present = prepare("name,addedOn\nBike,\nBell,2026-12-01\n");
    expect(omitted.refusals).toEqual([]);
    expect(present.refusals).toEqual([]);
    expect(omitted.shown).toContain(`"addedOn":"${day}"`);
    expect(present.shown).toContain(`"addedOn":"${day}"`);
    expect(present.shown).toContain('"addedOn":"2026-12-01"');
    expect(db.prepare("SELECT count(*) AS n FROM items").get()?.n).toBe(0);
    const insertedAt = now + 86_400_000;
    clock.mockReturnValue(insertedAt);
    insertImport(dir, omitted, spec, auth, null);
    insertImport(dir, present, spec, auth, null);
    expect(db.prepare("SELECT name, added_on, created_at FROM items ORDER BY id").all()).toEqual([
      { name: "Rack", added_on: day, created_at: insertedAt },
      { name: "Bike", added_on: day, created_at: insertedAt },
      { name: "Bell", added_on: "2026-12-01", created_at: insertedAt },
    ]);
  } finally {
    vi.unstubAllEnvs();
    clock.mockRestore();
    db.close();
  }
});

test("an import counts the places and the times the database holds and its own rows", () => {
  const { ir: spec, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Lab, timezone: Europe/Helsinki }
models:
  Item:
    fields: { name: string!, most: int! = 1 }
  Loan:
    trash: true
    fields: { item: Item!, person: string!, status: { type: out | back, default: out } }
    capacity: { per: item, max: item.most, where: { status: out } }
  Vet:
    fields: { name: string! }
    schedule: { hours: { mon-fri: "09:00-17:00" }, gap: 10 }
  Visit:
    fields: { vet: Vet!, startsAt: datetime!, minutes: int! = 30 }
    occupies: { resource: vet, starts: startsAt, duration: minutes }
`,
  });
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  if (!spec) throw new Error("the fixture spec does not read");
  const dir = tempDir("import-places-");
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  const clock = vi.spyOn(Date, "now").mockReturnValue(Date.parse("2026-12-25T08:00:00Z"));
  try {
    db.exec(`
      CREATE TABLE items (id INTEGER PRIMARY KEY, name TEXT, most INTEGER);
      CREATE TABLE loans (id INTEGER PRIMARY KEY, item_id INTEGER, person TEXT, status TEXT, deleted_at INTEGER);
      CREATE TABLE vets (id INTEGER PRIMARY KEY, name TEXT);
      CREATE TABLE visits (id INTEGER PRIMARY KEY, vet_id INTEGER, starts_at INTEGER, minutes INTEGER);
      INSERT INTO items VALUES (1, 'Lent', 1), (2, 'Free', 1), (3, 'Two', 2);
      INSERT INTO loans VALUES (1, 1, 'Ann', 'out', NULL), (2, 2, 'Bo', 'back', NULL), (3, 2, 'Cy', 'out', 5);
      INSERT INTO vets VALUES (1, 'Jukka'), (2, 'Anna');
      INSERT INTO visits VALUES (1, 1, ${Date.parse("2027-01-12T08:00:00Z")}, 30);
    `);
    const refused = (model: string, text: string) =>
      prepareImport(
        dir,
        { kind: "import-records", model, source: { text }, map: {}, dryRun: true } as never,
        spec,
      ).refusals.map((r) => `${r.line} ${r.message}`);
    // Lent already; the second of two for one place; one that takes none; two where two may.
    expect(
      refused(
        "Loan",
        "item,person,status\nLent,Di,out\nFree,Ed,\nFree,Flo,out\nFree,Gus,back\nTwo,Hal,out\nTwo,Ida,out\n",
      ),
    ).toEqual(["2 No places left in this item.", "4 No places left in this item."]);
    // 10:00 in Helsinki is held until 10:30 and the gap after it.
    expect(
      refused(
        "Visit",
        "vet,startsAt\nJukka,2027-01-12T10:30\nJukka,2027-01-12T10:40\nAnna,2027-01-12T10:00\nAnna,2027-01-12T10:15\nAnna,2026-01-12T10:00\nAnna,2026-01-12T10:00\n",
      ),
    ).toEqual(["2 This time of the vet is taken.", "5 This time of the vet is taken."]);
  } finally {
    clock.mockRestore();
    db.close();
  }
});
