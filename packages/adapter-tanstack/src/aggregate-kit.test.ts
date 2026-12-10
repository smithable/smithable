// The kit's one chart calculation (T2895, after T2880): every chart's buckets, count and sum as
// before, an average the mean of the numbers present, no records apart from a total of 0.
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
type Aggregate = {
  measure: string;
  buckets: { key: string; value: number | null }[];
  records: number;
};
type Grouping<R> =
  | { by: "period"; date: (row: R) => unknown; period: string; timeZone: string; inside?: boolean }
  | { by: "choice"; choice: (row: R) => unknown; values: readonly string[] };
const { aggregate } = (await import(path)) as {
  aggregate: <R>(
    rows: R[],
    measure: "count" | "sum" | "average",
    value: (row: R) => unknown,
    group: Grouping<R>,
  ) => Aggregate;
};

type Row = { day: string; status: string | null; amount: number | null };
const rows: Row[] = [
  { day: "2026-03-02", status: "open", amount: 2 },
  { day: "2026-03-10", status: "open", amount: 8 },
  { day: "2026-03-20", status: "open", amount: null },
  { day: "2026-01-15", status: "done", amount: null },
  { day: "", status: null, amount: 4 },
];
const amount = (r: Row) => r.amount;
const byStatus: Grouping<Row> = {
  by: "choice",
  choice: (r) => r.status,
  values: ["done", "open", "held"],
};
const byMonth = (inside = false): Grouping<Row> => ({
  by: "period",
  date: (r) => r.day,
  period: "month",
  timeZone: "UTC",
  inside,
});

test("a grouped average over 2, 8 and a missing number is 5; a value with no number has no bar", () => {
  expect(aggregate(rows, "average", amount, byStatus)).toEqual({
    measure: "average",
    buckets: [{ key: "open", value: 5 }],
    records: 4,
  });
});

test("count and sum keep the choice's order, leave out a record with no value and a value no record has", () => {
  expect(aggregate(rows, "count", () => 1, byStatus).buckets).toEqual([
    { key: "done", value: 1 },
    { key: "open", value: 3 },
  ]);
  expect(aggregate(rows, "sum", amount, byStatus).buckets).toEqual([
    { key: "done", value: 0 },
    { key: "open", value: 10 },
  ]);
});

test("by a date: the window ends at the latest record's month; an empty month is 0, or missing for an average", () => {
  const six = aggregate(rows, "sum", amount, byMonth()).buckets;
  expect(six.map((b) => b.key)).toEqual([
    "2025-10",
    "2025-11",
    "2025-12",
    "2026-01",
    "2026-02",
    "2026-03",
  ]);
  expect(six.map((b) => b.value)).toEqual([0, 0, 0, 0, 0, 10]);
  expect(aggregate(rows, "average", amount, byMonth(true)).buckets).toEqual([
    { key: "2026-01", value: null },
    { key: "2026-02", value: null },
    { key: "2026-03", value: 5 },
  ]);
  const weeks = aggregate(rows, "count", () => 1, {
    ...byMonth(),
    period: "week",
  } as Grouping<Row>).buckets;
  expect(weeks).toHaveLength(8);
  expect(weeks.at(-1)).toEqual({ key: "2026-03-16", value: 1 });
});

test("signed numbers add as they are: a bucket may be below zero", () => {
  const signed: Row[] = [
    { day: "2026-03-01", status: "open", amount: -7 },
    { day: "2026-03-02", status: "open", amount: 3 },
    { day: "2026-03-03", status: "done", amount: 4 },
  ];
  expect(aggregate(signed, "sum", amount, byStatus).buckets).toEqual([
    { key: "done", value: 4 },
    { key: "open", value: -4 },
  ]);
  expect(aggregate(signed, "average", amount, byStatus).buckets[1]).toEqual({
    key: "open",
    value: -2,
  });
});

test("no records reads apart from a total of 0", () => {
  expect(aggregate([], "sum", amount, byMonth())).toEqual({
    measure: "sum",
    buckets: [],
    records: 0,
  });
  expect(aggregate([], "count", () => 1, byStatus)).toEqual({
    measure: "count",
    buckets: [],
    records: 0,
  });
  const zero = aggregate(
    [{ day: "2026-03-01", status: "open", amount: 0 }],
    "sum",
    amount,
    byStatus,
  );
  expect(zero).toEqual({ measure: "sum", buckets: [{ key: "open", value: 0 }], records: 1 });
});

test("every chart of a dashboard calls the one aggregate, a reference's choice through the viewer's own list", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Billing }
models:
  Invoice:
    fields: { total: money, status: draft | sent, issuedOn: date, customer: Customer }
  Customer:
    fields: { name: text, segment: small | large }
pages:
  invoices: { crud: Invoice }
  customers: { crud: Customer }
  overview:
    dashboard:
      monthly: { average: Invoice.total, by: issuedOn }
      perStatus: { average: Invoice.total, by: status }
      perSegment: { count: Invoice, by: customer.segment }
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
  expect(route).not.toMatch(/by(Period|Value)\(/);
  expect(route).toContain(
    'monthly: aggregate(invoices, "average", (row) => row.total, { by: "period", date: (row) => row.issuedOn, period: "month", timeZone: "UTC" })',
  );
  expect(route).toContain(
    'perStatus: aggregate(invoices, "average", (row) => row.total, { by: "choice", choice: (row) => row.status, values: ["draft", "sent"] })',
  );
  expect(route).toContain('invoiced: aggregate(invoices, "sum", (row) => row.total,');
  // The referred records as the viewer may read them, before grouping.
  expect(route).toContain("perSegment: await customerData.list(viewer).then((referred) =>");
  expect(route).toContain(
    'return aggregate(invoices, "count", () => 1, { by: "choice", choice: (row) => perSegmentOf.get(row.customerId as number), values: ["small", "large"] })',
  );
  expect(route).toContain("bars={data.monthly.buckets}");
});
