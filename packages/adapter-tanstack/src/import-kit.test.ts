// The kit's import planner with the person's choice of columns (T2900, the import design's step 1):
// a renamed header, repeated column names, an ignored column, a forged choice and a required field
// left out, and the request without a choice reading the headers as before. Then a column's whole
// name before the loose match, the columns the app works out, and one date order per column.
import { LANGUAGES } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";

// csv-read.ts is core's csv.ts, copied into each app (scripts/embed.mjs).
vi.mock("./csv-read", () => import("../../core/src/csv.js"));

const display = vi.hoisted(() => ({ language: "en" }));
vi.mock("../templates/src/kit/words.ts", async (original) => {
  const words = Object.fromEntries(
    await Promise.all(
      LANGUAGES.map(async (language) => {
        const path: string = `../templates/src/kit/words/${language}.ts`;
        const { w } = (await import(path)) as { w: Record<string, unknown> };
        return [language, w] as const;
      }),
    ),
  );
  return {
    ...(await original<object>()),
    w: new Proxy({}, { get: (_, key: string) => words[display.language]?.[key] }),
  };
});

// The kit as the generated apps get it: a template file, outside this package's build.
const path: string = "../templates/src/kit/import.ts";
type Field = { name: string; label: string; kind: string; required: boolean; computed?: boolean };
type Plan = {
  columns: { column: string; field: Field; at: number }[];
  ignored: string[];
  workedOut: string[];
  refusals: { line: number; column?: string; message: string }[];
  mapping: (string | null)[];
};
const formatsPath: string = "../templates/src/kit/formats.ts";
const { FORMATS } = (await import(formatsPath)) as { FORMATS: { date: string } };
const formatPath: string = "../templates/src/kit/format.ts";
const { dayText } = (await import(formatPath)) as {
  dayText: (day: string, shown: { month: "short" | "long"; year: true }) => string;
};
const { convertCell, planImport, plainDate } = (await import(path)) as {
  convertCell: (field: Field, text: string, lookup: () => undefined) => unknown;
  plainDate: (text: string) => string | undefined;
  planImport: (
    model: { fields: Field[] },
    header: string[],
    rows: number,
    mapping?: (string | null)[],
  ) => Plan;
};

const order = {
  fields: [
    { name: "number", label: "Number", kind: "text", required: true },
    { name: "total", label: "Total", kind: "money", required: false },
    { name: "note", label: "Note", kind: "text", required: false },
    { name: "sum", label: "Sum", kind: "money", required: false, computed: true },
  ],
};
const filled = (plan: Plan) => plan.columns.map((c) => [c.at, c.field.name]);

test("without a choice the headers decide, and the plan says the field each column fills", () => {
  const plan = planImport(order, ["Number", "Amount", "Total"], 2);
  expect(filled(plan)).toEqual([
    [0, "number"],
    [2, "total"],
  ]);
  expect(plan.ignored).toEqual(["Amount"]);
  expect(plan.mapping).toEqual(["number", null, "total"]);
  expect(plan.refusals).toEqual([]);
});

test("a renamed header fills the field chosen for it", () => {
  const plan = planImport(order, ["Order no", "Amount"], 2, ["number", "total"]);
  expect(filled(plan)).toEqual([
    [0, "number"],
    [1, "total"],
  ]);
  expect(plan.refusals).toEqual([]);
});

test("repeated column names are told apart by place: one fills a field, the other is ignored", () => {
  // Without a choice the second "Total" is refused as a second column for the same field.
  expect(planImport(order, ["Number", "Total", "Total"], 1).refusals).toHaveLength(1);
  const plan = planImport(order, ["Number", "Total", "Total"], 1, ["number", null, "total"]);
  expect(filled(plan)).toEqual([
    [0, "number"],
    [2, "total"],
  ]);
  expect(plan.ignored).toEqual(["Total"]);
  expect(plan.refusals).toEqual([]);
  // Both chosen for the same field: refused, as two headers naming it are.
  expect(
    planImport(order, ["Number", "Total", "Total"], 1, ["number", "total", "total"]).refusals,
  ).toEqual([{ line: 1, column: "Total", message: 'Two columns fill "Total".' }]);
});

test("an ignored column fills nothing, even when its header names a field", () => {
  const plan = planImport(order, ["Number", "Note"], 1, ["number", null]);
  expect(filled(plan)).toEqual([[0, "number"]]);
  expect(plan.ignored).toEqual(["Note"]);
  expect(plan.mapping).toEqual(["number", null]);
});

test("a forged choice is refused: a field the model lacks, one a file cannot fill, a choice of another width", () => {
  expect(planImport(order, ["Number", "X"], 1, ["number", "owner"]).refusals).toEqual([
    {
      line: 1,
      column: "X",
      message: "This column is set to fill a field the file cannot fill.",
    },
  ]);
  expect(planImport(order, ["Number", "X"], 1, ["number", "sum"]).refusals).toEqual([
    { line: 1, column: "X", message: '"Sum" cannot be filled from a file.' },
  ]);
  const short = planImport(order, ["Number", "X"], 1, ["number"]);
  expect(short.refusals).toEqual([
    { line: 1, message: "The columns chosen do not fit this file: choose them again." },
  ]);
  expect(short.columns).toEqual([]);
});

test("a required field left out is a file error, whatever the headers say", () => {
  expect(planImport(order, ["Number", "Total"], 1, [null, "total"]).refusals).toEqual([
    { line: 1, message: 'No column fills "Number", which every record needs.' },
  ]);
});

const rate = { name: "vatRate", label: "VAT %", kind: "decimal", required: false };
const vat = { name: "vat", label: "VAT", kind: "money", required: false };

test.each([
  ["the sign's field first", [rate, vat]],
  ["the sign's field last", [vat, rate]],
])("two labels that differ only by a sign are told apart, %s", (_order, fields) => {
  const named = (...header: string[]) =>
    planImport({ fields }, header, 1).columns.map((c) => [c.column, c.field.name]);
  expect(named("VAT")).toEqual([["VAT", "vat"]]);
  expect(named("vat %")).toEqual([["vat %", "vatRate"]]);
  expect(named("VAT", "VAT %")).toEqual([
    ["VAT", "vat"],
    ["VAT %", "vatRate"],
  ]);
  expect(named("VAT %", "VAT")).toEqual([
    ["VAT %", "vatRate"],
    ["VAT", "vat"],
  ]);
});

test("a column fills the field with its label before another field with its name", () => {
  const total = { name: "total", label: "Sum", kind: "money", required: false };
  const grand = { name: "grand", label: "Total", kind: "money", required: false };
  expect(filled(planImport({ fields: [total, grand] }, ["Sum", "Total"], 1))).toEqual([
    [0, "total"],
    [1, "grand"],
  ]);
});

test("the loose match still finds a field, also by a label the export put an apostrophe before", () => {
  expect(filled(planImport({ fields: [rate] }, ["vat_rate"], 1))).toEqual([[0, "vatRate"]]);
  const plus = { name: "added", label: "+ Stock", kind: "int", required: false };
  const minus = { name: "taken", label: "- Stock", kind: "int", required: false };
  expect(filled(planImport({ fields: [plus, minus] }, ["'- Stock", "'+ Stock"], 1))).toEqual([
    [0, "taken"],
    [1, "added"],
  ]);
  // A header with no letter or digit in it is no loose name of anything.
  const share = { name: "share", label: "%", kind: "decimal", required: false };
  expect(planImport({ fields: [share] }, ["#", "%"], 1)).toMatchObject({
    ignored: ["#"],
    mapping: [null, "share"],
  });
});

test("a column of a field the app works out is left out and said, with a choice of columns too", () => {
  const header = ["Number", "Total", "Sum", "Other"];
  const plan = planImport(order, header, 1);
  expect(plan.refusals).toEqual([]);
  expect(plan.workedOut).toEqual(["Sum"]);
  expect(plan.ignored).toEqual(["Other"]);
  expect(plan.mapping).toEqual(["number", "total", null, null]);
  // The choice sent back as previewed says the same; another field may be chosen for the column.
  expect(planImport(order, header, 1, plan.mapping)).toEqual(plan);
  const chosen = planImport(order, header, 1, ["number", null, "total", null]);
  expect(chosen.workedOut).toEqual([]);
  expect(filled(chosen)).toEqual([
    [0, "number"],
    [2, "total"],
  ]);
});

afterEach(() => {
  FORMATS.date = "day-month";
  display.language = "en";
});

test("a date in numbers is read in the app's order alone, one with the month's name in either", () => {
  expect(plainDate("12/8/2026")).toBe("2026-08-12");
  expect(plainDate("25.12.2026")).toBe("2026-12-25");
  expect(plainDate("12/25/2026")).toBeUndefined();
  FORMATS.date = "month-day";
  expect(plainDate("12/8/2026")).toBe("2026-12-08");
  expect(plainDate("12/25/2026")).toBe("2026-12-25");
  expect(plainDate("25/12/2026")).toBeUndefined();
  for (const order of ["day-month", "month-day"]) {
    FORMATS.date = order;
    for (const text of ["Nov 5, 2026", "November 5 2026", "5 Nov 2026", "5. nov 2026", "2026-11-5"])
      expect(plainDate(text), `${text}, ${order}`).toBe("2026-11-05");
    expect(plainDate("Feb 30, 2026")).toBeUndefined();
  }
});

test.each(LANGUAGES)("dates written by an app in %s can be imported", (language) => {
  display.language = language;
  for (const order of ["day-month", "month-day"]) {
    FORMATS.date = order;
    for (const month of ["short", "long"] as const) {
      for (let n = 1; n <= 12; n++) {
        const day = `2026-${String(n).padStart(2, "0")}-09`;
        const shown = dayText(day, { month, year: true });
        expect(plainDate(shown), shown).toBe(day);
      }
    }
  }
});

test("the importer reads localized month names and yes/no words independently of the app language", () => {
  expect(plainDate("9 MAJ 2026")).toBe("2026-05-09");
  expect(plainDate("9 okt. 2026")).toBe("2026-10-09");
  expect(plainDate("9 Sept 2026")).toBe("2026-09-09");
  expect(plainDate("31 juni 2026")).toBeUndefined();
  const field = { name: "ready", label: "Ready", kind: "bool", required: false };
  for (const text of [" YES ", "JA", "true", "1", "x", "y", "j"])
    expect(
      convertCell(field, text, () => undefined),
      text,
    ).toEqual({ value: true });
  for (const text of [" NO ", "NEJ", "false", "0", "n"])
    expect(
      convertCell(field, text, () => undefined),
      text,
    ).toEqual({ value: false });
  expect(convertCell(field, "maybe", () => undefined)).toHaveProperty("problem");
});

// The server side, with the app's database, the activity log and the mail mode stood in.
const activity = vi.hoisted(() => ({ get: vi.fn(), audit: vi.fn(() => 7) }));
vi.mock("drizzle-orm", () => ({ and() {}, desc() {}, eq() {}, gt() {}, sql() {} }));
vi.mock("#/db", () => {
  // Every step of a statement gives the statement; nothing is found.
  const statement: Record<string, () => unknown> = { get: activity.get, run: () => undefined };
  for (const step of ["select", "from", "where", "orderBy", "limit", "update", "set"])
    statement[step] = () => statement;
  return { db: { ...statement, transaction: (work: (tx: unknown) => unknown) => work(statement) } };
});
vi.mock("#/db/schema", () => ({ auditLog: {} }));
vi.mock("../templates/src/kit/audit.server", () => ({ audit: activity.audit }));
vi.mock("../templates/src/kit/log.server", () => ({ log: { warn() {}, info() {}, error() {} } }));
vi.mock("../templates/src/kit/mail", () => ({ mailMode: () => undefined }));

type Answer = Plan & { count: number; digest?: string; undo?: number };
const serverPath: string = "../templates/src/kit/import.server.ts";
const { importRows, importItems, undoImport } = (await import(serverPath)) as {
  importRows: (o: Record<string, unknown>) => Promise<Answer>;
  importItems: (
    viewer: unknown,
    model: string,
    items: unknown[],
    create: (item: unknown) => { row: { id: number }; after: () => Promise<void> },
  ) => Promise<unknown>;
  undoImport: (o: Record<string, unknown>) => Promise<unknown>;
};
const admin = { id: "u1", role: "admin" };

test("undo retries a blocked batch by record and writes one summary", async () => {
  const accessPath: string = "../templates/src/kit/access.ts";
  const { Conflict } = await import(accessPath);
  const now = new Date();
  activity.get.mockReturnValueOnce({
    model: "Order",
    who: "u2",
    at: now,
    details: { ids: [1, 2, 3] },
  });
  activity.audit.mockClear();
  const removeMany = vi.fn(async (_who, ids: number[]) => {
    if (ids.includes(2)) throw new Conflict("in-use:2");
    return { deleted: ids.length, skipped: 0 };
  });
  const options = {
    viewer: admin,
    ui: { model: "Order", label: "Order", ...order },
    remove: { roles: ["admin"], owner: true },
    id: 21,
    trash: true,
    rows: (ids: number[]) =>
      ids.map((id) => ({ id, title: `Order ${id}`, createdAt: now, updatedAt: now })),
    removeMany,
  };
  expect(await undoImport(options)).toEqual({
    undone: 2,
    changed: 0,
    kept: [],
    blocked: ['"Order 2" was kept because it is still in use.'],
  });
  expect(removeMany.mock.calls.map(([, ids]) => ids)).toEqual([[1, 2, 3], [1], [2], [3]]);
  expect(activity.audit).toHaveBeenCalledTimes(1);
  expect(activity.audit).toHaveBeenCalledWith(
    expect.anything(),
    admin,
    expect.objectContaining({
      action: "import undone",
      details: expect.objectContaining({ undone: 2, blocked: 1 }),
    }),
  );
  activity.get.mockReturnValueOnce({ model: "Order", who: "u2", at: now, details: { ids: [1] } });
  await expect(undoImport({ ...options, viewer: { id: "u3", role: "member" } })).rejects.toThrow(
    "There is no such import.",
  );
  expect(removeMany).toHaveBeenCalledTimes(4);
  expect(activity.audit).toHaveBeenCalledTimes(1);
});

test.each([
  ["key:1", "key:1", "admin", true],
  ["key:1", "key:2", "admin", false],
  ["key:1", "u1", "admin", false],
  ["u1", "key:1", "admin", false],
  ["u2", "u1", "admin", true],
  ["u2", "u1", "staff", false],
  ["u2", "u2", "staff", true],
] as const)(
  "undo from %s by %s (%s) follows the import identity",
  async (who, id, role, allowed) => {
    const now = new Date();
    activity.get.mockReturnValueOnce({ model: "Order", who, at: now, details: { ids: [1] } });
    const rows = vi.fn(() => [{ id: 1, title: "Order 1", createdAt: now, updatedAt: now }]);
    const result = undoImport({
      viewer: { id, role },
      ui: { model: "Order", label: "Order", ...order },
      remove: { roles: ["admin"], owner: true },
      id: 22,
      trash: true,
      rows,
      removeMany: async () => ({ deleted: 1, skipped: 0 }),
    });
    if (allowed) await expect(result).resolves.toMatchObject({ undone: 1 });
    else {
      await expect(result).rejects.toThrow("There is no such import.");
      expect(rows).not.toHaveBeenCalled();
    }
  },
);

test.each([{ visible: [] }, { visible: [1] }])(
  "an incomplete view ($visible) preserves the entire undo for a reader",
  async ({ visible }) => {
    const now = new Date();
    const line = { model: "Order", who: "u2", at: now, details: { ids: [1, 2] } };
    activity.audit.mockClear();
    const removeMany = vi.fn(async (_who, ids: number[]) => ({ deleted: ids.length, skipped: 0 }));
    const rows = (ids: number[], readable: number[]) => {
      const records = ids.filter((id) => readable.includes(id));
      if (records.length !== ids.length) return undefined;
      return records.map((id) => ({ id, title: `Order ${id}`, createdAt: now, updatedAt: now }));
    };
    const options = {
      viewer: admin,
      ui: { model: "Order", label: "Order", ...order },
      remove: { roles: ["admin"], owner: true },
      id: 23,
      trash: true,
      removeMany,
    };
    activity.get.mockReturnValueOnce(line);
    await expect(
      undoImport({ ...options, rows: (ids: number[]) => rows(ids, visible) }),
    ).rejects.toThrow("There is no such import.");
    expect(removeMany).not.toHaveBeenCalled();
    expect(activity.audit).not.toHaveBeenCalled();

    activity.get.mockReturnValueOnce(line);
    const result = await undoImport({ ...options, rows: (ids: number[]) => rows(ids, [1, 2]) });
    expect(result).toMatchObject({ undone: 2 });
    expect(activity.audit).toHaveBeenCalledTimes(1);
  },
);

const run = (made: unknown[], o: Record<string, unknown>) =>
  importRows({
    viewer: admin,
    ui: { model: "Order", label: "Order", ...order },
    access: { roles: ["admin"] },
    remove: { roles: ["admin"] },
    schema: { safeParse: (data: unknown) => ({ success: true, data }) },
    create: (_viewer: unknown, values: unknown) => {
      made.push(values);
      return { row: { id: made.length }, after: async () => {} };
    },
    lookup: async () => () => undefined,
    file: "orders.csv",
    ...o,
  });

test("a 5,000-row import lets a timer run at least every 100 ms", async () => {
  const rows = [["Number"], ...Array.from({ length: 5_000 }, (_, i) => [`A-${i}`])];
  let created = 0;
  let now = 0;
  const clock = vi.spyOn(performance, "now").mockImplementation(() => now);
  let lastTick = 0;
  let longestGap = 0;
  const tick = () => {
    longestGap = Math.max(longestGap, now - lastTick);
    lastTick = now;
    timer = setImmediate(tick);
  };
  let timer = setImmediate(tick);
  try {
    const answer = await run([], {
      rows,
      dryRun: false,
      create: () => {
        const id = ++created;
        // Model database work on a controlled clock, with real event-loop turns for the timer.
        if (id % 10 === 0) now++;
        return { row: { id }, after: async () => {} };
      },
    });
    expect(answer).toMatchObject({ count: 5_000, refusals: [] });
    expect(created).toBe(5_000);
    expect(Math.max(longestGap, now - lastTick)).toBeLessThanOrEqual(100);
  } finally {
    clearImmediate(timer);
    clock.mockRestore();
  }
});

test("preview reports a used value and a repeated value against the selected column", async () => {
  const made: unknown[] = [];
  const preview = await run(made, {
    rows: [["Reference"], ["Taken"], ["New"], ["New"]],
    dryRun: true,
    mapping: ["number"],
    unique: (_viewer: unknown, values: { number: string }) => [
      { fields: ["number"], key: values.number, taken: values.number === "Taken" },
    ],
  });
  expect(preview.count).toBe(1);
  expect(preview.refusals).toMatchObject([
    { line: 2, column: "Reference" },
    { line: 4, column: "Reference", message: "This value is repeated from line 3." },
  ]);
  expect(preview.refusals[0]?.message).toBe("Another order already has this number.");
  expect(made).toEqual([]);
});
const rows = [
  ["Order no", "Note"],
  ["A-1", "first"],
  ["A-2", "second"],
];

test("an import with a choice of columns goes in only with its preview's digest", async () => {
  const made: unknown[] = [];
  const mapping = ["number", null];
  const preview = await run(made, { rows, dryRun: true, mapping });
  expect(preview.count).toBe(2);
  expect(made).toEqual([]);
  // Another choice than the one previewed, a made-up digest, or none: nothing goes in.
  for (const sent of [
    { mapping: ["number", "note"], digest: preview.digest },
    { mapping, digest: "0".repeat(64) },
    { mapping },
    { digest: preview.digest },
  ]) {
    const refused = await run(made, { rows, dryRun: false, ...sent });
    expect(refused.count).toBe(0);
    expect(made).toEqual([]);
    // A refused import does not hand out the digest that would let the next one in.
    expect(refused.digest).toBeUndefined();
  }
  const changed = await run(made, {
    rows: [...rows, ["A-3", "third"]],
    dryRun: false,
    mapping,
    digest: preview.digest,
  });
  expect(changed.refusals).toEqual([
    {
      line: 0,
      message: "The file or its columns changed after the preview: look at the preview again.",
    },
  ]);
  const done = await run(made, { rows, dryRun: false, mapping, digest: preview.digest });
  expect(done.count).toBe(2);
  expect(made).toEqual([{ number: "A-1" }, { number: "A-2" }]);
});

test("the request without a choice of columns still goes in by its headers, digest or none", async () => {
  const made: unknown[] = [];
  const old = [
    ["Number", "Note"],
    ["B-1", "x"],
  ];
  const done = await run(made, { rows: old, dryRun: false });
  expect(done.count).toBe(1);
  expect(made).toEqual([{ number: "B-1", note: "x" }]);
  expect(done.mapping).toEqual(["number", "note"]);
});

test("a required field left out writes nothing", async () => {
  const made: unknown[] = [];
  const preview = await run(made, { rows, dryRun: true, mapping: [null, "note"] });
  const done = await run(made, {
    rows,
    dryRun: false,
    mapping: [null, "note"],
    digest: preview.digest,
  });
  expect(done.count).toBe(0);
  expect(done.refusals).toEqual([
    { line: 1, message: 'No column fills "Number", which every record needs.' },
  ]);
  expect(made).toEqual([]);
});

test("a visitor imports nothing, even where anyone may add the records one at a time", async () => {
  const made: unknown[] = [];
  await expect(
    run(made, { viewer: null, access: { roles: [], public: true }, rows, dryRun: false }),
  ).rejects.toThrow();
  await expect(
    run(made, { viewer: null, access: { roles: [], public: true }, rows, dryRun: true }),
  ).rejects.toThrow();
  expect(made).toEqual([]);
});

test("a visitor imports no list through the API either", async () => {
  let made = 0;
  await expect(
    importItems(null, "Order", [{ number: "A-1" }], () => ({
      row: { id: ++made },
      after: async () => {},
    })),
  ).rejects.toThrow();
  expect(made).toBe(0);
});

const visits = {
  model: "Visit",
  label: "Visit",
  fields: [
    { name: "day", label: "Day", kind: "date", required: false },
    { name: "at", label: "At", kind: "datetime", required: false },
    { name: "note", label: "Note", kind: "text", required: false },
  ],
};
const dated = (made: unknown[], rows: string[][], o: Record<string, unknown> = {}) =>
  run(made, { ui: visits, rows, dryRun: true, timeZone: "UTC", ...o });

test("a date column with a date that fits only the other order is a problem, and none of it is read", async () => {
  const made: unknown[] = [];
  const mixed = [["Day"], ["12/8/2026"], [""], ["12/25/2026"], ["12/26/2026"]];
  const preview = await dated(made, mixed);
  expect(preview.count).toBe(0);
  expect(preview.refusals).toEqual([
    {
      line: 4,
      column: "Day",
      message:
        '"12/25/2026" has the month first, and this app reads the day first. No date in this column is read: write them all as 2026-12-25, or set the column to Ignore.',
    },
  ]);
  // Sent anyway, nothing goes in; with the column set to Ignore, the rest does.
  const sent = { dryRun: false, mapping: preview.mapping, digest: preview.digest };
  expect((await dated(made, mixed, sent)).count).toBe(0);
  expect(made).toEqual([]);
  expect((await dated(made, mixed, { mapping: [null] })).refusals).toEqual([]);

  // The same file fits an app that writes the month first, and there the other order is refused.
  FORMATS.date = "month-day";
  expect((await dated(made, mixed, { dryRun: false })).count).toBe(4);
  expect(made.slice(0, 3)).toEqual([{ day: "2026-12-08" }, { day: null }, { day: "2026-12-25" }]);
  const dayFirst = await dated(made, [["Day"], ["8/12/2026"], ["25/12/2026"]]);
  expect(dayFirst.count).toBe(0);
  expect(dayFirst.refusals).toMatchObject([{ line: 3, column: "Day" }]);
});

test("a column of dates and times settles its order the same way, each column by itself", async () => {
  const made: unknown[] = [];
  const rows = [
    ["Day", "At"],
    ["12/8/2026", "12/8/2026 14:30"],
    ["13/8/2026", "12/25/2026 2:30 PM"],
  ];
  const preview = await dated(made, rows);
  expect(preview.count).toBe(0);
  expect(preview.refusals).toMatchObject([{ line: 3, column: "At" }]);
  const instants = await dated(
    made,
    [["At"], ["2026-12-25T14:30:00Z"], ["12/8/2026 2:30 PM"], ["Dec 25, 2026 14:30"]],
    { dryRun: false },
  );
  expect(instants.refusals).toEqual([]);
  expect(made).toEqual([
    { at: new Date("2026-12-25T14:30:00Z") },
    { at: new Date("2026-08-12T14:30:00Z") },
    { at: new Date("2026-12-25T14:30:00Z") },
  ]);
});

test("a date that fits neither order is its own row's problem, and the rest go in", async () => {
  const made: unknown[] = [];
  const done = await dated(made, [["Day"], ["31/2/2026"], ["12/8/2026"]], { dryRun: false });
  expect(done.refusals).toEqual([{ line: 2, column: "Day", message: "Not a date." }]);
  expect(made).toEqual([{ day: "2026-08-12" }]);
});

test("the preview and the import say which columns the app works out", async () => {
  const made: unknown[] = [];
  const own = [
    ["Number", "Total", "Note", "Sum"],
    ["C-1", "12.50", "x", "99.00"],
  ];
  const preview = await run(made, { rows: own, dryRun: true });
  expect(preview).toMatchObject({ count: 1, workedOut: ["Sum"], ignored: [], refusals: [] });
  const sent = { dryRun: false, mapping: preview.mapping, digest: preview.digest };
  expect(await run(made, { rows: own, ...sent })).toMatchObject({ count: 1, workedOut: ["Sum"] });
  expect(made).toEqual([{ number: "C-1", total: 1250, note: "x" }]);
});

test("a column of a field the app fills is left out and said, and still refused when chosen", () => {
  const number = { name: "number", label: "Number", kind: "int", required: true, byApp: true };
  const title = { name: "title", label: "Title", kind: "string", required: true };
  const own = planImport({ fields: [number, title] }, ["Number", "Title"], 1);
  expect(own).toMatchObject({ workedOut: ["Number"], refusals: [], mapping: [null, "title"] });
  // The preview's own choice, sent back.
  expect(planImport({ fields: [number, title] }, ["Number", "Title"], 1, own.mapping)).toEqual(own);
  expect(
    planImport({ fields: [number, title] }, ["Number", "Title"], 1, ["number", "title"]).refusals,
  ).toEqual([{ line: 1, column: "Number", message: '"Number" cannot be filled from a file.' }]);
});
