// The sample data where a table already has a record of the developer's own (T6875): what refers to samples
// that table did not get is left out with a word, and the rest goes in.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

// A database of its own: the sample data goes only into empty tables.
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "own-records-"));

test("one table added by hand: its bills and their dishes are left out, the recipes go in", async () => {
  const { db } = await import("#/db");
  const schema = await import("#/db/schema");
  const said = vi.spyOn(console, "log").mockImplementation(() => {});
  db.insert(schema.tables).values({ name: "By the window" }).run();
  await import("#/db/seed");
  expect(db.select().from(schema.tables).all()).toMatchObject([{ name: "By the window" }]);
  expect(db.select().from(schema.bills).all()).toEqual([]);
  expect(db.select().from(schema.dishes).all()).toEqual([]);
  expect(db.select().from(schema.recipes).all()).not.toEqual([]);
  expect(db.select().from(schema.steps).all()).not.toEqual([]);
  expect(said.mock.calls.map(([line]) => String(line).split(":")[0])).toEqual([
    "Left out the sample bills",
    "Left out the sample dishes",
  ]);
});
