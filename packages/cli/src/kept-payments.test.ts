// The payments made stay when the last entry under payments goes (payments.md §3.3): the schema
// holds their tables for as long as the newest migration has them, and never for an app without.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";
import { generate } from "./generate.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const SPEC = `smithable: 0.1
app: { name: Orders, currency: EUR }
models:
  Order:
    fields: { title: string!, price: money!, sent: bool }
pages:
  orders: { crud: Order }
`;
const PAID = `${SPEC}payments:\n  orderPayment: { on: Order, amount: price, when: { sent: true } }\n`;

const table = (...columns: string[]) => ({
  columns: Object.fromEntries(columns.map((name) => [name, { name }])),
});

/** The schema generated for the spec, on a project whose newest migration has these tables. */
async function schema(spec: string, tables?: Record<string, unknown>): Promise<string> {
  const dir = tempDir("smithable-kept-payments-");
  writeFileSync(join(dir, "smithable.yml"), spec);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  if (tables) {
    const meta = join(dir, "drizzle", "meta");
    mkdirSync(meta, { recursive: true });
    writeFileSync(
      join(meta, "_journal.json"),
      JSON.stringify({ entries: [{ idx: 0, tag: "0000_start" }] }),
    );
    writeFileSync(join(meta, "0000_snapshot.json"), JSON.stringify({ tables }));
  }
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  return readFileSync(join(dir, "src/db/schema.ts"), "utf8");
}
const named = (module: string) =>
  [...module.matchAll(/sqliteTable\(\s*"(payment[^"]*)"/g)].map((m) => m[1]);

const KEPT = {
  payments: table("id", "entry", "record", "amount", "provider_mode"),
  payment_refunds: table("id", "payment_id", "amount"),
};

test("without an entry the payments' tables stay as they were, once a migration has them", async () => {
  const kept = await schema(SPEC, KEPT);
  expect(named(kept)).toEqual(["payments", "payment_refunds"]);
  const paid = await schema(PAID, KEPT);
  const block = (module: string) =>
    /export const payments = [\s\S]*?\n\);\n\nexport const paymentRefunds = [\s\S]*?\n\}\);/.exec(
      module,
    )?.[0];
  expect(block(kept)).toBeDefined();
  expect(block(kept)).toBe(block(paid));
  for (const used of ["uniqueIndex", "index", "sql"])
    expect(kept).toMatch(new RegExp(`^import \\{.*\\b${used}\\b.*\\} from "drizzle-orm`, "m"));
});

test("an app that never had payments gets no such tables, nor does a model of that name", async () => {
  expect(named(await schema(SPEC))).toEqual([]);
  expect(named(await schema(SPEC, { orders: table("id", "title", "price") }))).toEqual([]);
  const own = SPEC.replaceAll("Order", "Payment").replace("orders: {", "payments: {");
  expect(named(await schema(own, { payments: table("id", "title", "price") }))).toEqual([
    "payments",
  ]);
});
