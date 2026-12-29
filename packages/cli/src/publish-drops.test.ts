import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OWN_COLUMNS } from "@smithable/core";
import { afterAll, expect, test } from "vitest";
import { sayDrops } from "./publish-drops.js";
import { specOf } from "./spec-of.js";

// No history here, so no labels of a commit: the spec's own names are said.
const dir = mkdtempSync(join(tmpdir(), "smithable-says-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const spec = (fields: string) =>
  specOf({
    spec: `smithable: 0.1\napp:\n  name: Shop\nmodels:\n  Customer:\n    fields:\n${fields}`,
  });
const says = (fields: string, columns: string[]) =>
  sayDrops(
    dir,
    "HEAD",
    spec(fields),
    columns.map((column) => ({ table: "customers", column })),
  );
const snake = (name: string) => name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);

test("what the app keeps beside the fields is said in words, each thing once (T6505)", () => {
  const own = Object.values(OWN_COLUMNS).flatMap((columns) => Object.keys(columns).map(snake));
  expect(says("      name: string!\n", own)).toEqual([
    "the owners of customers",
    "the trash of customers",
    "the show dates of customers",
    "the marks on customers that wait for payment",
  ]);
});

test("a field that has such a name is said as the field it is", () => {
  expect(says("      payHeldAt: datetime\n      name: string!\n", ["pay_held_at", "name"])).toEqual(
    ["the pay held at values on customers", "the name values on customers"],
  );
});

test("without the trash itself, what goes of it is said as it is", () => {
  expect(says("      name: string!\n", ["deleted_by", "deleted_with"])).toEqual([
    "who put customers in the trash",
    "what customers went to the trash with",
  ]);
});

test("where the model is not known, a column may be a field: its name is said", () => {
  const lost = ["pay_held_at", "owner_id", "deleted_at"].map((column) => ({
    table: "shops",
    column,
  }));
  for (const ir of [undefined, spec("      name: string!\n")])
    expect(sayDrops(dir, "HEAD", ir, lost)).toEqual([
      "the pay held at values on shops records",
      "the owner id values on shops records",
      "the trash of shops records",
    ]);
});
