// The sample data of a ring where a table already has a record of the developer's own (T6875): it goes in
// all at once, so all of it is left out, with a word.
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, vi } from "vitest";

// A database of its own: the sample data goes only into empty tables.
process.env.DATA_DIR = mkdtempSync(join(tmpdir(), "own-records-"));

test("one copy added by hand: no samples go in, and the seed says so", async () => {
  const { db } = await import("#/db");
  const schema = await import("#/db/schema");
  const said = vi.spyOn(console, "log").mockImplementation(() => {});
  // The first sample loan is of the first copy, which is not there.
  db.insert(schema.copies).values({ id: 100, barcode: "MINE" }).run();
  await import("#/db/seed");
  expect(db.select().from(schema.copies).all()).toMatchObject([{ barcode: "MINE" }]);
  for (const table of [schema.loans, schema.crates, schema.remarks])
    expect(db.select().from(table).all()).toEqual([]);
  expect(said.mock.calls.map(([line]) => String(line).split(":")[0])).toEqual([
    "Left out all the samples",
  ]);
  expect(db.$client.inTransaction).toBe(false);
});
