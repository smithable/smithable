import { type AuthIR, OWN_COLUMNS, type SpecIR, validateAuth, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// Core refuses a field named as a column the app keeps itself (OWN_COLUMNS): the list there must be
// the columns the schema writes, no more and no fewer.
const EVERY = ["id", "createdAt", "updatedAt"];

function columns(flags: string, signIn: boolean, rest = "") {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Shop, currency: EUR }\nmodels:\n  Item: { ${flags}fields: { name: string!, total: money! } }\npages:\n  items: { crud: Item }\n${rest}`,
  }).ir as SpecIR;
  const text = `smithableAuth: 0.1\n${signIn ? "signIn: { providers: [google] }\ndefaultAccess: shared\n" : "signIn: none\n"}`;
  const auth = validateAuth({ path: "smithable.auth.yml", text }, ir).auth as AuthIR;
  const schema = generateApp(ir, { smithableVersion: "0.0.0", auth }).find(
    (f) => f.path === "src/db/schema.ts",
  )?.content as string;
  const table = schema.slice(schema.indexOf("export const items = "));
  const own = [
    ...table.slice(0, table.indexOf("\n}")).matchAll(/^ {2,4}(\w+): (?:text|integer)\(/gm),
  ]
    .map((m) => m[1] as string)
    .filter((c) => !["name", "total", ...EVERY].includes(c));
  return own.sort();
}

const keys = (part: keyof typeof OWN_COLUMNS) => Object.keys(OWN_COLUMNS[part]).sort();

test("the columns a model has beside its fields are the ones core refuses as a field's name", () => {
  expect(columns("", false)).toEqual([]);
  expect(columns("", true)).toEqual(keys("owner"));
  expect(columns("trash: true, ", false)).toEqual(keys("trash"));
  expect(columns("window: true, ", false)).toEqual(keys("window"));
  const pay = `payments:\n  fee: { on: Item, amount: total, when: created, description: "Item {name}" }\n`;
  expect(columns("", false, pay)).toEqual(keys("heldByPayment"));
});
