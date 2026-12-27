// What a payment's `paid.set` stores (docs/design/payments.md §3.1): the generated entry itself is
// run, with the app's own formulas, on a transaction that gives a record as the database does, its
// lists only when they are asked for (T5293).
import { stripTypeScriptTypes } from "node:module";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";

const LINES = [
  { id: 1, invoiceId: 7, quantity: 2, unitPrice: 5000 },
  { id: 2, invoiceId: 7, quantity: 1, unitPrice: 2550 },
];
const STORED = { id: 7, note: "a", status: "sent", paidAmount: null, summary: null };

/** The app's module as a function of what it imports, giving what it exports. */
function load(code: string, exported: string[], given: Record<string, unknown>) {
  const body = stripTypeScriptTypes(code)
    .replace(/^import [^;]*;$/gm, "")
    .replace(/^export /gm, "");
  return new Function(...Object.keys(given), `${body}; return { ${exported.join(", ")} };`)(
    ...Object.values(given),
  );
}

/** What a payment of 125.50 for the invoice stores on it, and what its entry answers. */
function paid(set: string, entry = "amount: total, when: { status: sent }", trash = false) {
  const checked = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Bills, currency: EUR }
models:
  Invoice:
    fields:
      note: string
      status: { type: sent | paid, default: sent }
      fee: { type: money, default: 0 }
      paidAmount: money
      summary: string
      lines: InvoiceLine[]
      total: { type: money, formula: SUM(lines.amount) }
      double: { type: money, formula: total * 2 }
  InvoiceLine:
    ${trash ? "trash: true\n    " : ""}fields:
      invoice: Invoice!
      quantity: decimal! = 1
      unitPrice: money!
      amount: { type: money, formula: "ROUND(quantity * unitPrice, 2)" }
payments:
  pay: { on: Invoice, ${entry}, paid: { set: ${set} } }
pages:
  invoices: { crud: Invoice }
`,
  });
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const ir = checked.ir as SpecIR;
  const text = "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n";
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth: validateAuth({ path: "smithable.auth.yml", text }, ir).auth as AuthIR,
    content: emptyContent(),
  });
  const file = (path: string) => files.find((f) => f.path === path)?.content as string;
  const { F } = load(file("src/kit/formula.ts"), ["F"], {
    app: { timeZone: "UTC", locale: "en" },
  });
  const line = load(
    file("src/generated/invoice-line.formulas.ts"),
    ["invoiceLineFormulas", "withInvoiceLineFormulas"],
    { F },
  );
  const invoice = load(
    file("src/generated/invoice.formulas.ts"),
    ["invoiceFormulas", "withInvoiceFormulas"],
    { F, ...line },
  );
  const code = file("src/generated/payments.server.ts");
  let stored: Record<string, unknown> | undefined;
  const where = { where: () => ({ get: () => ({ ...STORED }), run: () => undefined }) };
  const tx = {
    select: () => ({ from: () => where }),
    query: {
      invoices: {
        findFirst: ({ with: lists }: { with?: Record<string, unknown> }) => ({
          sync: () => ({ ...STORED, ...(lists?.lines ? { lines: LINES } : {}) }),
        }),
      },
    },
    update: () => ({
      set: (values: Record<string, unknown>) => {
        stored = values;
        return where;
      },
    }),
  };
  const { PAYMENT_ENTRIES } = load(code, ["PAYMENT_ENTRIES"], {
    F,
    fits: (condition: Record<string, unknown>, row: Record<string, unknown>) =>
      Object.entries(condition).every(([name, want]) => row[name] === want),
    eq: () => undefined,
    schema: { invoices: {}, invoiceLines: {} },
    invoices: {},
    ...line,
    ...invoice,
  });
  return { answer: PAYMENT_ENTRIES.pay.paid(tx, 7, 12550), stored, code };
}

test("a payment stores a total it is told to: the record is read with the lists it is added up from", () => {
  const { answer, stored } = paid("{ status: paid, paidAmount: (total) }");
  expect(answer).toBe(true);
  expect(stored).toEqual({ status: "paid", paidAmount: 12550 });
  // Through another computed field, and beside a stored one.
  expect(paid("{ paidAmount: (double) }").stored).toEqual({ paidAmount: 25100 });
  expect(paid('{ summary: (note & " " & total) }').stored).toEqual({ summary: "a 125.5" });
});

test("a payment's formula may add up a list itself", () => {
  expect(paid("{ paidAmount: (SUM(lines.amount)) }").stored).toEqual({ paidAmount: 12550 });
});

test("the total is read for a payment of a stored amount too, and without what is in the trash", () => {
  const { stored, code } = paid("{ paidAmount: (total) }", "amount: fee, when: created", true);
  expect(stored).toEqual({ payHeldAt: null, paidAmount: 12550 });
  expect(code).toContain("with: { lines: { where: (t, { isNull }) => isNull(t.deletedAt) } }");
});

test("a payment that adds nothing up reads the bare record", () => {
  const { stored, code } = paid("{ status: paid, summary: (note) }", "amount: fee, when: created");
  expect(stored).toEqual({ payHeldAt: null, status: "paid", summary: "a" });
  expect(code).not.toContain("findFirst");
});
