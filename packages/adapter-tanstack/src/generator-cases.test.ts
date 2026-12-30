import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// Shapes richer drafts write (C's experiment 1, Opus via Claude Code), each of which generated
// code that did not type-check.
const spec = `smithable: 0.1
app: { name: Shop }
models:
  Invoice:
    fields:
      number: string!
      due: date!
      lines: Line[]
      payments: Payment[]
      total: { type: money, formula: SUM(lines.amount) }
      paid: { type: money, formula: SUM(payments.amount) }
      balance: { type: money, formula: total - paid }
  Line:
    fields: { invoice: Invoice!, amount: money! }
  Payment:
    fields: { invoice: Invoice!, amount: money! }
  Tool:
    fields: { name: string!, available: bool = true }
actions:
  lendOut: { on: Tool, when: { available: true }, set: { available: false } }
  takeBack: { on: Tool, when: { available: false }, set: { available: true } }
pages:
  invoices: { crud: Invoice }
  due: { calendar: Invoice }
  tools: { crud: Tool, actions: [lendOut, takeBack] }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
const file = (path: string) => files.find((f) => f.path === path)?.content ?? "";

test("a formula built only from other formulas reads the row it is given", () => {
  expect(file("src/generated/invoice.formulas.ts")).toMatch(/balance: \(r: Row\)/);
});

test("a condition on a yes/no field is a boolean either way", () => {
  expect(file("src/generated/actions/lend-out.ts")).toContain("return row.available === true;");
  expect(file("src/generated/actions/take-back.ts")).toContain("return !row.available;");
});

test("a seed whose dated samples are all dates imports no instant conversion", () => {
  const seed = file("src/db/seed.ts");
  // The calendar brings the zoned helpers in; only the instant conversion stays out.
  expect(seed).toContain('import { wallTime } from "#/kit/zoned";');
  expect(seed).not.toContain("instantOf");
});

test("a sample file that is an empty list seeds nothing for its model (Drizzle refuses an insert of no rows)", () => {
  const app = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
    samples: { Tool: [] },
  });
  const seed = app.find((f) => f.path === "src/db/seed.ts")?.content ?? "";
  expect(seed).not.toContain("schema.tools");
  expect(seed).not.toContain("values([\n    ])");
  // The other models still get their rows.
  expect(seed).toContain("db.insert(schema.invoices)");
  // Every model empty: a seed with nothing to import.
  const empty = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth,
    content: emptyContent(),
    samples: { Tool: [], Invoice: [], Line: [], Payment: [] },
  });
  const none = empty.find((f) => f.path === "src/db/seed.ts")?.content ?? "";
  expect(none).not.toContain("import { db }");
  expect(none).not.toContain("import * as schema");
});

test("the seed of a ring checks its references at the end; without samples there is nothing to check", () => {
  const ring = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Library }
models:
  Copy:
    fields: { barcode: string!, currentLoan: Loan }
  Loan:
    fields: { copy: Copy! }
pages:
  copies: { crud: Copy }
`,
  }).ir as SpecIR;
  const seed = (samples?: Record<string, never[]>) =>
    generateApp(ring, { smithableVersion: "0.0.0", auth, content: emptyContent(), samples }).find(
      (f) => f.path === "src/db/seed.ts",
    )?.content ?? "";
  // scripts/fixtures/rings runs such a seed against a database.
  expect(seed()).toContain("tx.run(sql`pragma defer_foreign_keys = on`);");
  expect(seed()).not.toMatch(/ \n/);
  expect(seed({ Copy: [], Loan: [] })).not.toMatch(/import|db\./);
  // No copies, so no loans of them either; no loans, and the copies have no current one.
  expect(seed({ Copy: [] })).not.toMatch(/import|db\./);
  expect(seed({ Loan: [] })).toContain('{ barcode: "COP-1001", currentLoanId: null },');
  expect(seed({ Loan: [] })).not.toContain("schema.loans");
  // Samples that refer to others are left out where those are not there; here none refers.
  expect(seed()).toContain('addSamples("all", ["copies", "loans"], () => {');
  expect(seed({ Loan: [] })).not.toContain("addSamples");
  // Nothing refers in a ring: as before.
  expect(file("src/db/seed.ts")).not.toContain("defer_foreign_keys");
});
