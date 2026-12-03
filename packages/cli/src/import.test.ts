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
