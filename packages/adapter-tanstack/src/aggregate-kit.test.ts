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
type Tallied = { key: unknown; part?: unknown; records: number; total: number; count: number };
const { aggregate, average, chart, sum } = (await import(path)) as {
  sum: <R>(rows: R[], value: (row: R) => unknown) => number | null;
  average: <R>(rows: R[], value: (row: R) => unknown) => number | null;
  chart: (
    groups: Tallied[],
    measure: "count" | "sum" | "average",
    by:
      | { by: "period"; period: string; timeZone: string; inside?: boolean }
      | { by: "choice"; values: readonly string[] },
    series?: readonly string[],
    at?: Date,
  ) => Aggregate;
  aggregate: <R>(
    rows: R[],
    measure: "count" | "sum" | "average",
    value: (row: R) => unknown,
    group: Grouping<R>,
    series?: { of: (row: R) => unknown; values: readonly string[] },
    at?: Date,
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

test("a worked-out number without a value leaves its bar without one; a stored one that is none counts as empty", () => {
  const holding = (value: unknown): Row[] => [
    { day: "2026-03-01", status: "open", amount: 4 },
    { day: "2026-03-02", status: "open", amount: value as number },
    { day: "2026-03-03", status: "done", amount: 6 },
  ];
  const sums = (value: unknown, measure: "sum" | "average") =>
    aggregate(holding(value), measure, amount, byStatus).buckets.map((b) => b.value);
  expect(sums(Number.NaN, "sum")).toEqual([6, null]);
  expect(sums(null, "sum")).toEqual([6, 4]);
  expect(sums(Number.POSITIVE_INFINITY, "sum")).toEqual([6, 4]);
  expect(sum(holding(Number.NaN), amount)).toBeNull();
  expect(sum(holding(null), amount)).toBe(10);
  expect(average(holding(Number.NaN), amount)).toBeNull();
  expect(average(holding(null), amount)).toBe(5);
  expect(average(holding(Number.POSITIVE_INFINITY), amount)).toBe(5);
  expect(sums(Number.POSITIVE_INFINITY, "average")).toEqual([6, 4]);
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

test("one record dated a year ahead leaves the bars as they are; only with every record ahead do they end there", () => {
  const today = new Date("2026-12-25T12:00:00Z");
  const visit = (day: string, status = "open"): Row => ({ day, status, amount: 1 });
  const visits = [
    "11-03",
    "11-10",
    "11-11",
    "11-24",
    "12-01",
    "12-08",
    "12-15",
    "12-21",
    "12-24",
  ].map((day) => visit(`2026-${day}`));
  const ahead = visit("2027-12-29", "held");
  const bars = (some: Row[], period: string, more: { inside?: boolean; at?: Date } = {}) =>
    aggregate(
      some,
      "count",
      () => 1,
      { ...byMonth(more.inside), period } as Grouping<Row>,
      undefined,
      more.at ?? today,
    ).buckets;
  for (const period of ["week", "month", "quarter", "year"]) {
    const usual = bars(visits, period);
    expect(usual.at(-1)?.value, period).toBeGreaterThan(0);
    expect(bars([...visits, ahead], period), period).toEqual(usual);
  }
  expect(bars([...visits, ahead], "week").at(-1)).toEqual({ key: "2026-12-21", value: 2 });
  // As the database adds them up; and a series value only the one ahead has is not named.
  const split = chart(
    [...visits, ahead].map((v) => ({ key: v.day, part: v.status, records: 1, total: 1, count: 1 })),
    "count",
    { by: "period", period: "month", timeZone: "UTC" },
    ["open", "held"],
    today,
  );
  expect(split).toMatchObject({ series: ["open"] });
  expect(split.buckets.at(-1)).toEqual({ key: "2026-12", value: 5, parts: { open: 5 } });
  // Later in today's own month is not after it; in the app's time zone, today may be next year's.
  expect(bars([...visits, visit("2026-12-31")], "month").at(-1)?.value).toBe(6);
  const eve = new Date("2026-12-31T23:30:00Z");
  const january = [...visits, visit("2027-01-02")];
  expect(bars(january, "month", { at: eve }).at(-1)?.key).toBe("2026-12");
  expect(
    aggregate(
      january,
      "count",
      () => 1,
      { ...byMonth(), timeZone: "Europe/Mariehamn" } as Grouping<Row>,
      undefined,
      eve,
    ).buckets.at(-1),
  ).toEqual({ key: "2027-01", value: 1 });
  // Every record ahead: up to the newest. A dashboard's chosen period: from its first to its last.
  expect(bars([ahead, visit("2027-11-02")], "month").map((b) => b.value)).toEqual([
    0, 0, 0, 0, 1, 1,
  ]);
  expect(bars([...visits, ahead], "month", { inside: true })).toHaveLength(14);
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

test("records added up by the database chart as the records themselves do (T5263)", () => {
  // The same records grouped as a data module's tally groups them: a moment by its quarter of an
  // hour, in milliseconds.
  type Sale = { at: Date; status: string | null; kind: string | null; amount: number | null };
  const some = <T>(values: readonly T[], i: number) => values[i % values.length] as T;
  const sales: Sale[] = Array.from({ length: 900 }, (_, i) => ({
    // Around the days' and months' ends of a zone half an hour off the hour.
    at: new Date(Date.UTC(2025, 10, 1) + i * 7 * 3_600_000 + (i % 97) * 61_000),
    status: some(["open", "done", null, "gone", ""], i * 7),
    kind: some(["a", "b", null, "old"], i * 3),
    amount: some([null, 0, 5, -3, 12], i * 11),
  }));
  const tally = (key: (s: Sale) => unknown, part: (s: Sale) => unknown): Tallied[] => {
    const groups = new Map<string, Tallied>();
    for (const sale of sales) {
      const at = JSON.stringify([key(sale), part(sale)]);
      const group = groups.get(at) ?? {
        key: key(sale),
        part: part(sale),
        records: 0,
        total: 0,
        count: 0,
      };
      group.records++;
      group.total += sale.amount ?? 0;
      group.count += sale.amount === null ? 0 : 1;
      groups.set(at, group);
    }
    return [...groups.values()];
  };
  const quarter = (s: Sale) => Math.floor(s.at.getTime() / 900_000) * 900_000;
  const amountOf = (s: Sale) => s.amount;
  const kinds = { of: (s: Sale) => s.kind, values: ["a", "b", "c"] };
  const values = ["done", "open", "held"];
  // A count is given as the query gives it: every record one.
  const counted = (groups: Tallied[]) =>
    groups.map((g) => ({ ...g, total: g.records, count: g.records }));
  for (const measure of ["count", "sum", "average"] as const) {
    const of = (groups: Tallied[]) => (measure === "count" ? counted(groups) : groups);
    for (const series of [undefined, kinds]) {
      const part = series ? series.of : () => null;
      expect(
        chart(of(tally((s) => s.status, part)), measure, { by: "choice", values }, series?.values),
      ).toEqual(
        aggregate(
          sales,
          measure,
          amountOf,
          { by: "choice", choice: (s) => s.status, values },
          series,
        ),
      );
      for (const timeZone of ["UTC", "Asia/Kolkata", "Europe/Mariehamn", "America/St_Johns"])
        for (const period of ["week", "month", "quarter", "year"])
          for (const inside of [false, true])
            expect(
              chart(
                of(tally(quarter, part)),
                measure,
                { by: "period", period, timeZone, inside },
                series?.values,
              ),
            ).toEqual(
              aggregate(
                sales,
                measure,
                amountOf,
                { by: "period", date: (s) => s.at, period, timeZone, inside },
                series,
              ),
            );
    }
  }
});

test("every chart of a dashboard is added up in the query, a reference's choice through what the viewer may read", () => {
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
    'monthly: await invoiceData.tally(viewer, { key: schema.invoices.issuedOn, value: schema.invoices.total }).then((found) => chart(found, "average", { by: "period", period: "month", timeZone: "UTC" })),',
  );
  expect(route).toContain(
    'perStatus: await invoiceData.tally(viewer, { key: schema.invoices.status, value: schema.invoices.total }).then((found) => chart(found, "average", { by: "choice", values: ["draft", "sent"] })),',
  );
  // The referred records as the viewer may read them: another's choice counts nowhere.
  expect(route).toContain(
    "perSegment: await Promise.all([invoiceData.tally(viewer, { key: schema.invoices.customerId }), customerData.tally(viewer, { key: schema.customers.id, part: schema.customers.segment })])",
  );
  expect(route).toContain(
    'return chart(found.map((g) => ({ ...g, key: perSegmentOf.get(g.key) })), "count", { by: "choice", values: ["small", "large"] });',
  );
  expect(route).not.toContain(".list(viewer)");
  // Under the viewer's own read, a refusal the list's own.
  for (const model of ["invoice", "customer"]) {
    const data = files.find((x) => x.path === `src/generated/${model}.server.ts`)?.content ?? "";
    expect(data).toMatch(
      /async tally\(.*\n {4}if \(readScope\(.*"none"\) throw new AccessDenied\(viewer !== null\);/,
    );
    expect(data).toContain(`.where(and(${model}Data.readable(viewer), where))\n      .groupBy(`);
  }
  expect(route).toContain("bars={data.monthly.buckets}");
});

test("a computed total is no column: only its tiles read the records, and the others do not (T5263)", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Billing }
models:
  Invoice:
    fields: { hours: int!, rate: int!, total: { type: int, formula: hours * rate }, status: draft | sent, sentAt: datetime, dueOn: date }
pages:
  invoices: { crud: Invoice }
  overview:
    dashboard:
      owed: { sum: Invoice.total, where: { status: sent } }
      hours: { average: Invoice.hours, where: { status: sent } }
      sent: { count: Invoice, where: { status: sent } }
      newest: { list: Invoice, where: { status: sent }, limit: 4 }
      late: { list: Invoice, when: dueOn, limit: 3 }
      sending: { list: Invoice, when: sentAt }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: "smithableAuth: 0.1\nsignIn: none\n" },
    ir,
  ).auth as AuthIR;
  const route =
    generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() }).find(
      (f) => f.path === "src/routes/overview/index.tsx",
    )?.content ?? "";
  expect(route.match(/invoiceData\.list\(viewer\)/g)).toHaveLength(1);
  const sent = 'eq(schema.invoices.status, "sent")';
  const week = '{ amount: 7, unit: "day" }, "UTC"';
  for (const tile of [
    'owed: sum(invoices.filter((row) => row.status === "sent"), (row) => row.total),',
    `hours: await invoiceData.tally(viewer, { value: schema.invoices.hours }, ${sent}).then(([all]) => (all?.count ? all.total / all.count : null)),`,
    `sent: invoiceData.count(viewer, ${sent}) ?? 0,`,
    `newest: await invoiceData.list(viewer, ${sent}, 4),`,
    // The query settles the order and the first few; what is after the span is left out here.
    `late: due(await invoiceData.list(viewer, isNotNull(schema.invoices.dueOn), 3, asc(schema.invoices.dueOn)), (row) => row.dueOn, ${week}).slice(0, 3)`,
    `sending: due(await invoiceData.list(viewer, isNotNull(schema.invoices.sentAt), 5, asc(schema.invoices.sentAt)), (row) => row.sentAt, ${week}).slice(0, 5)`,
  ])
    expect(route).toContain(tile);
});

test("a moment counts on the day it is in the app's time zone, the days the clocks change too", () => {
  // Clocks that change at two, at midnight (Havana), by half an hour (Lord Howe), and never.
  for (const timeZone of [
    "Europe/Mariehamn",
    "America/New_York",
    "America/Havana",
    "Australia/Lord_Howe",
    "Asia/Kolkata",
  ]) {
    const calendar = new Intl.DateTimeFormat("en-CA", { timeZone, dateStyle: "short" });
    const moments = Array.from(
      { length: 366 * 48 },
      (_, i) => new Date(Date.UTC(2026, 0, 1) + i * 1_800_000),
    );
    const weeks = new Map<string, number>();
    for (const at of moments) {
      const day = new Date(`${calendar.format(at)}T00:00:00Z`);
      day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
      const monday = day.toISOString().slice(0, 10);
      weeks.set(monday, (weeks.get(monday) ?? 0) + 1);
    }
    const { buckets } = aggregate(moments, "count", () => 1, {
      by: "period",
      date: (at) => at,
      period: "week",
      timeZone,
      inside: true,
    });
    expect(
      buckets.map((b) => [b.key, b.value]),
      timeZone,
    ).toEqual([...weeks]);
  }
});
