// The kit's import planner with the person's choice of columns (T2900, the import design's step 1):
// a renamed header, repeated column names, an ignored column, a forged choice and a required field
// left out, and the request without a choice reading the headers as before.
import { expect, test, vi } from "vitest";

// csv-read.ts is core's csv.ts, copied into each app (scripts/embed.mjs).
vi.mock("./csv-read", () => import("../../core/src/csv.js"));

// The kit as the generated apps get it: a template file, outside this package's build.
const path: string = "../templates/src/kit/import.ts";
type Field = { name: string; label: string; kind: string; required: boolean; computed?: boolean };
type Plan = {
  columns: { column: string; field: Field; at: number }[];
  ignored: string[];
  refusals: { line: number; column?: string; message: string }[];
  mapping: (string | null)[];
};
const { planImport } = (await import(path)) as {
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

// The server side, with the app's database, the activity log and the mail mode stood in.
vi.mock("drizzle-orm", () => ({ and() {}, eq() {}, sql() {} }));
vi.mock("#/db", () => ({ db: {} }));
vi.mock("#/db/schema", () => ({ auditLog: {} }));
vi.mock("../templates/src/kit/audit.server", () => ({ audit: () => 7 }));
vi.mock("../templates/src/kit/log.server", () => ({ log: { warn() {}, info() {}, error() {} } }));
vi.mock("../templates/src/kit/mail", () => ({ mailMode: () => undefined }));

type Answer = Plan & { count: number; digest?: string; undo?: number };
const serverPath: string = "../templates/src/kit/import.server.ts";
const { importRows, importItems } = (await import(serverPath)) as {
  importRows: (o: Record<string, unknown>) => Promise<Answer>;
  importItems: (
    viewer: unknown,
    model: string,
    items: unknown[],
    create: (item: unknown) => Promise<{ id: number }>,
  ) => Promise<unknown>;
};
const admin = { id: "u1", role: "admin" };
const run = (made: unknown[], o: Record<string, unknown>) =>
  importRows({
    viewer: admin,
    ui: { model: "Order", label: "Order", ...order },
    access: { roles: ["admin"] },
    remove: { roles: ["admin"] },
    schema: { safeParse: (data: unknown) => ({ success: true, data }) },
    create: async (_viewer: unknown, values: unknown) => {
      made.push(values);
      return { id: made.length };
    },
    lookup: async () => () => undefined,
    file: "orders.csv",
    ...o,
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
    importItems(null, "Order", [{ number: "A-1" }], async () => ({ id: ++made })),
  ).rejects.toThrow();
  expect(made).toBe(0);
});
