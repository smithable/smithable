// The kit's grouped figures for a dashboard chart (T2880): an average per bar is the mean of its
// numbers, a missing one left out; counts and sums are what they were.
import {
  type AuthIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// The kit as the generated apps get it: a template file, outside this package's build.
const path: string = "../templates/src/kit/aggregate.ts";
type Bars = { key: string; value: number | null }[];
const kit = (await import(path)) as {
  byValue: <R>(
    rows: R[],
    choice: (row: R) => unknown,
    value: (row: R) => number | null,
    values: readonly string[],
    mean?: boolean,
  ) => Bars;
  byPeriod: <R>(
    rows: R[],
    date: (row: R) => unknown,
    value: (row: R) => number | null,
    period: string,
    timeZone: string,
    inside?: boolean,
    mean?: boolean,
  ) => Bars;
};
const { byPeriod, byValue } = kit;

type Row = { day: string; status: string; amount: number | null };
const rows: Row[] = [
  { day: "2026-03-02", status: "open", amount: 2 },
  { day: "2026-03-10", status: "open", amount: 8 },
  { day: "2026-03-20", status: "open", amount: null },
  { day: "2026-02-05", status: "done", amount: null },
];
const amount = (row: Row) => (row.amount === null ? null : Number(row.amount));
const total = (row: Row) => Number(row.amount) || 0;

test("a grouped average by a choice is the mean of the numbers; a value with none is left out", () => {
  expect(byValue(rows, (r) => r.status, amount, ["open", "done"], true)).toEqual([
    { key: "open", value: 5 },
  ]);
  expect(byValue(rows, (r) => r.status, total, ["open", "done"])).toEqual([
    { key: "open", value: 10 },
    { key: "done", value: 0 },
  ]);
  expect(
    byValue(
      rows,
      (r) => r.status,
      () => 1,
      ["open", "done"],
    ),
  ).toEqual([
    { key: "open", value: 3 },
    { key: "done", value: 1 },
  ]);
});

test("a grouped average by a period is the mean; a period with no number is empty, not 0", () => {
  const months = byPeriod(rows, (r) => r.day, amount, "month", "UTC", true, true);
  expect(months).toEqual([
    { key: "2026-02", value: null },
    { key: "2026-03", value: 5 },
  ]);
  expect(byPeriod(rows, (r) => r.day, total, "month", "UTC", true)).toEqual([
    { key: "2026-02", value: 0 },
    { key: "2026-03", value: 10 },
  ]);
});

test("an average chart asks the kit for a mean and leaves a missing number out; a sum does not", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Billing }
models:
  Invoice:
    fields: { total: money, status: draft | sent, issuedOn: date }
pages:
  invoices: { crud: Invoice }
  overview:
    dashboard:
      monthly: { average: Invoice.total, by: issuedOn }
      perStatus: { average: Invoice.total, by: status }
      invoiced: { sum: Invoice.total, by: issuedOn }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles:\n  admin: all\n",
    },
    ir,
  ).auth as AuthIR;
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() });
  const route = files.find((f) => f.path === "src/routes/overview/index.tsx")?.content ?? "";
  const mean =
    "(row) => (row.total === null || row.total === undefined ? null : Number(row.total))";
  expect(route).toContain(`(row) => row.issuedOn, ${mean}, "month", "UTC", false, true)`);
  expect(route).toContain(`(row) => row.status, ${mean}, ["draft", "sent"], true)`);
  expect(route).toContain(
    '(row) => row.issuedOn, (row) => Number(row.total) || 0, "month", "UTC")',
  );
});
