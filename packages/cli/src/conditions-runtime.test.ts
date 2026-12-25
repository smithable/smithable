// One condition (`where`, `when`, `while`, `locked`, `required`) is evaluated by several
// hand-written checks. Here one table of cases runs through each of them, the generated ones taken
// from a generated app's own code, so that each answers a case alike (T5079).
import { stripTypeScriptTypes } from "node:module";
import { DatabaseSync } from "node:sqlite";
import { generateApp } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  emptyContent,
  explainAccess,
  type SpecIR,
  validateAuth,
  validateSamples,
  validateSpec,
} from "@smithable/core";
import { describe, expect, test } from "vitest";

type Want = string | boolean | string[];
type Value = string | boolean | null;

/** The person signed in, where a condition names them. */
const ME = "u1";

function build(spec: string, auth: string) {
  const checked = validateSpec({ path: "smithable.yml", text: spec });
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const ir = checked.ir as SpecIR;
  const signIn = validateAuth({ path: "smithable.auth.yml", text: auth }, ir);
  expect(signIn.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const rules = signIn.auth as AuthIR;
  const files = generateApp(ir, {
    smithableVersion: "0.0.0",
    auth: rules,
    content: emptyContent(),
  });
  const file = (path: string) => {
    const content = files.find((f) => f.path === path)?.content;
    if (content === undefined) throw new Error(`No generated file ${path}.`);
    return content;
  };
  return { ir, auth: rules, file };
}

/** The one piece of generated code a pattern captures; a generator that changed its shape says so. */
function taken(code: string, pattern: RegExp): string {
  const found = pattern.exec(code)?.[1];
  if (found === undefined) throw new Error(`Not in the generated code: ${pattern}`);
  return found;
}

/** A generated expression over one record (and the viewer), run. */
const run = (expression: string, name: string, row: object): boolean =>
  Boolean(
    new Function(name, "viewer", `return ${stripTypeScriptTypes(expression)};`)(row, { id: ME }),
  );

/** The app kit's `fits`, from the generated app: record rules (server and form) and payments. */
function kitFits(file: (path: string) => string) {
  const source = taken(file("src/kit/model.ts"), /^export (function fits\([\s\S]*?^\})/m);
  return new Function(`${stripTypeScriptTypes(source)}; return fits;`)() as (
    condition: Record<string, Want>,
    row: object,
  ) => boolean;
}

/** The Drizzle condition on `field` in the first line holding `anchor`, asked of SQLite. */
function sql(code: string, anchor: string, field: string, value: Value): boolean {
  const line = code.split("\n").find((l) => l.includes(anchor)) ?? "";
  const call = new RegExp(
    `(eq|inArray)\\((schema\\.\\w+\\.${field}), (true|false|"[^"]*"|\\[[^\\]]*\\])\\)`,
  ).exec(line);
  if (!call) throw new Error(`No condition on ${field} in the line with ${anchor}.`);
  const orEmpty = line.includes(`or(${call[0]}, isNull(${call[2]}))`);
  // As Drizzle writes them: eq is `=`, inArray is `in`, a yes/no is stored as 1 or 0.
  const stored = (v: Value) => (typeof v === "boolean" ? Number(v) : v);
  const wanted = [JSON.parse(call[3] as string)].flat().map(stored);
  const is = call[1] === "eq" ? "v = ?" : `v IN (${wanted.map(() => "?").join(", ")})`;
  const test = orEmpty ? `(${is} OR v IS NULL)` : is;
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE t (v)");
  db.prepare("INSERT INTO t VALUES (?)").run(stored(value));
  const found = db.prepare(`SELECT 1 FROM t WHERE ${test}`).get(...wanted);
  db.close();
  return found !== undefined;
}

// Stored fields: every check takes them.

const storedApp = (where: string) =>
  build(
    `smithable: 0.1
app: { name: Cases, currency: EUR }
models:
  Room:
    fields: { name: string!, limit: int! = 2 }
    schedule: { hours: { mon-fri: "09:00-17:00" } }
  Item:
    fields:
      room: Room!
      startsAt: datetime!
      price: money
      note: string
      status: { type: draft | open | done, default: none }
      flag: bool
      memo: { type: string, locked: ${where}, required: ${where} }
    capacity: { per: room, max: room.limit, where: ${where} }
  Visit:
    fields: { room: Room!, startsAt: datetime!, minutes: int!, status: { type: draft | open | done, default: none }, flag: bool }
    occupies: { resource: room, starts: startsAt, duration: minutes, while: ${where} }
actions:
  touch: { on: Item, when: ${where}, set: { note: x } }
timers:
  nudge: { on: Item, at: startsAt, where: ${where} }
  daily: { every: day, at: "08:00", on: Item, where: ${where}, run: touch }
outgoing:
  nudged: { when: nudge, to: mail, recipient: admin }
  moved: { when: Item changed, where: ${where}, to: mail, recipient: admin }
payments:
  pay: { on: Item, amount: price, when: ${where}, paid: { set: { note: paid } } }
pages:
  home: { route: /, landing: { open: { records: Item, where: ${where} } } }
  items: { crud: Item }
  visits: { crud: Visit }
  overview: { dashboard: { shown: { list: Item, where: ${where} } } }
`,
    `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
public: { pages: [home], read: [Room, { Item: { where: ${where} } }] }
`,
  );

/** Each check's answer for a record whose `field` is `value`, under the condition `field: want`. */
function storedChecks(
  app: ReturnType<typeof build>,
  field: "status" | "flag",
  want: Want,
  value: Value,
) {
  const { ir, auth, file } = app;
  const row = { [field]: value };
  const item = file("src/generated/item.server.ts");
  const timers = file("src/generated/timers.server.ts");
  const visit = file("src/generated/visit.server.ts");

  // Sample data: two records of a room that takes one. Counted, the second is one too many.
  const record = `- { room: 1, startsAt: 2026-01-12T09:00${value === null ? "" : `, ${field}: ${JSON.stringify(value)}`} }\n`;
  const samples = validateSamples(
    [
      { path: "samples/Room.yml", text: "- { name: A, limit: 1 }\n" },
      { path: "samples/Item.yml", text: record + record },
    ],
    ir,
  );
  const explained = explainAccess(
    ir,
    auth,
    { values: row },
    { kind: "model", model: "Item" },
    "read",
  ).verdict;

  return {
    // SQL
    "public read (SQL)": sql(item, 'scope === "public"', field, value),
    "capacity count (SQL)": sql(item, "values.roomId), ", field, value),
    "lowering a capacity (SQL)": sql(
      file("src/generated/room.server.ts"),
      "const booked",
      field,
      value,
    ),
    "timer's due records (SQL)": sql(timers, "const rows = (only?", field, value),
    "time taken (SQL)": sql(visit, "const booked", field, value),
    // Code over a record already read
    "capacity's change check": run(
      taken(item, /const counted = \(r: [^)]*\) => (.*);$/m),
      "r",
      row,
    ),
    "holds its time": run(taken(visit, /const holdsTime = \(row: [^)]*\) => (.*);$/m), "row", row),
    "action's when": run(
      taken(file("src/generated/actions/touch.ts"), /function touchFits[\s\S]*?return (.*);$/m),
      "row",
      row,
    ),
    "timer's record again": run(taken(timers, /if \(!\((.*)\)\) continue;$/m), "row", row),
    outgoing: run(
      taken(file("src/generated/outgoing.server.ts"), /fits: \(r\) => (.*),$/m),
      "r",
      row,
    ),
    "record rules and payments (kit)": kitFits(file)({ [field]: want }, row),
    "landing section's filter": run(
      taken(file("src/routes/index.tsx"), /items\.filter\(\(row\) => (.*)\)\.slice/),
      "row",
      row,
    ),
    "dashboard's filter": run(
      taken(file("src/routes/overview/index.tsx"), /items\.filter\(\(row\) => (.*)\), 5\)/),
      "row",
      row,
    ),
    // The engine's own, over values given in words
    "access explained": explained === "allowed",
    "sample data's count": samples.diagnostics.some((d) => d.code === "over-capacity"),
  };
}

interface Stored {
  field: "status" | "flag";
  want: Want;
  value: Value;
  fits: boolean;
}

/** Every check's answer the same. */
const all = (answers: object, fits: boolean) =>
  Object.fromEntries(Object.keys(answers).map((check) => [check, fits]));

const list = ["draft", "open"];
const STORED: Stored[] = [
  // A choice: one value.
  { field: "status", want: "open", value: "open", fits: true },
  { field: "status", want: "open", value: "done", fits: false },
  { field: "status", want: "open", value: null, fits: false },
  { field: "status", want: "open", value: "", fits: false },
  // A choice: one of a list.
  { field: "status", want: list, value: "draft", fits: true },
  { field: "status", want: list, value: "open", fits: true },
  { field: "status", want: list, value: "done", fits: false },
  { field: "status", want: list, value: null, fits: false },
  { field: "status", want: list, value: "", fits: false },
  // Yes/no.
  { field: "flag", want: true, value: true, fits: true },
  { field: "flag", want: true, value: false, fits: false },
  { field: "flag", want: true, value: null, fits: false },
  { field: "flag", want: false, value: false, fits: true },
  { field: "flag", want: false, value: true, fits: false },
  // Left empty is no.
  { field: "flag", want: false, value: null, fits: true },
];

describe("a condition on stored fields answers alike everywhere", () => {
  const apps = new Map<string, ReturnType<typeof build>>();
  test.each(STORED)("$field wants $want, holds $value", ({ field, want, value, fits }) => {
    const where = `{ ${field}: ${JSON.stringify(want)} }`;
    const app = apps.get(where) ?? storedApp(where);
    apps.set(where, app);
    const answers = storedChecks(app, field, want, value);
    expect(answers).toEqual(all(answers, fits));
  });
});

// Computed fields and references: only an action's when, record rules (computed only) and payments
// may name them.

const loadedApp = (where: string, computed: boolean) =>
  build(
    `smithable: 0.1
app: { name: Cases, currency: EUR }
models:
  Item:
    fields:
      price: money
      note: string
      assignee: User
      title: { type: string, formula: note }
      big: { type: bool, formula: price > 10 }
      memo: ${computed ? `{ type: string, locked: ${where}, required: ${where} }` : "string"}
actions:
  touch: { on: Item, when: ${where}, set: { note: x } }
payments:
  pay: { on: Item, amount: price, when: ${where}, paid: { set: { note: paid } }, refund: { by: [admin], when: ${where} } }
pages:
  items: { crud: Item }
`,
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  );

type Field = "title" | "big" | "assignee";

function loadedChecks(
  app: ReturnType<typeof build>,
  field: Field,
  want: Want,
  value: Value,
): Record<string, boolean> {
  const { ir, auth, file } = app;
  const reference = field === "assignee";
  // A record as it is stored has a reference's key and no computed field; loaded, it has both.
  const stored: Record<string, Value> = reference ? { assigneeId: value } : {};
  const loaded: Record<string, Value> = reference ? stored : { [field]: value };
  const payments = file("src/generated/payments.server.ts");
  const condition = JSON.parse(taken(payments, /^ {4}when: (\{.*\}),$/m)) as Record<string, Want>;
  const refund = JSON.parse(taken(payments, /^ {4}refund: (\{.*\}),$/m)).when as typeof condition;
  const fits = kitFits(file);
  // The record a part of the payment's entry checks: the one its formulas are worked out on, or the stored row.
  const checked = (part: "paid" | "due" | "read") => {
    const body = taken(
      payments,
      new RegExp(`^ {4}${part}\\(tx, record[^)]*\\) \\{\\n([\\s\\S]*?)^ {4}\\},$`, "m"),
    );
    const name = part === "read" ? "row" : taken(body, /if \(!fits\(\{.*\}, (\w+)\)\)/);
    return (part === "read"
      ? /return row && withItemFormulas\(row\);/
      : new RegExp(`const ${name} = withItemFormulas\\(`)
    ).test(body)
      ? loaded
      : stored;
  };
  return {
    "action's when": run(
      taken(file("src/generated/actions/touch.ts"), /function touchFits[\s\S]*?return (.*);$/m),
      "row",
      loaded,
    ),
    "payment offered": fits(condition, loaded),
    "payment booked": fits(condition, checked("paid")),
    "pay link": fits(condition, checked("due")),
    "refund offered": fits(refund, loaded),
    "refund asked": fits(refund, checked("read")),
    ...(reference ? {} : { "record rules (kit)": fits({ [field]: want }, loaded) }),
    "access explained":
      explainAccess(
        ir,
        auth,
        { as: "admin", values: { [field]: reference && value === ME ? "ME()" : value } },
        { kind: "action", action: "touch" },
        "run",
      ).verdict === "allowed",
  };
}

interface Loaded {
  field: Field;
  want: Want;
  value: Value;
  fits: boolean;
}

const LOADED: Loaded[] = [
  // Computed text.
  { field: "title", want: "x", value: "x", fits: true },
  { field: "title", want: "x", value: "z", fits: false },
  { field: "title", want: "x", value: "", fits: false },
  { field: "title", want: "x", value: null, fits: false },
  { field: "title", want: ["x", "y"], value: "y", fits: true },
  { field: "title", want: ["x", "y"], value: null, fits: false },
  // Empty text where the condition wants it, and no value, which is the same.
  { field: "title", want: "", value: "", fits: true },
  { field: "title", want: "", value: null, fits: true },
  { field: "title", want: "", value: "x", fits: false },
  { field: "title", want: ["", "x"], value: null, fits: true },
  // Computed yes/no.
  { field: "big", want: true, value: true, fits: true },
  { field: "big", want: true, value: null, fits: false },
  { field: "big", want: false, value: true, fits: false },
  { field: "big", want: false, value: false, fits: true },
  { field: "big", want: false, value: null, fits: true },
  // A reference.
  { field: "assignee", want: "none", value: null, fits: true },
  { field: "assignee", want: "none", value: ME, fits: false },
  { field: "assignee", want: "any", value: ME, fits: true },
  { field: "assignee", want: "any", value: null, fits: false },
  // A payment may not name the person signed in: see below.
  { field: "assignee", want: "ME()", value: ME, fits: true },
  { field: "assignee", want: "ME()", value: "u2", fits: false },
  { field: "assignee", want: "ME()", value: null, fits: false },
  { field: "assignee", want: "not ME()", value: "u2", fits: true },
  { field: "assignee", want: "not ME()", value: null, fits: true },
  { field: "assignee", want: "not ME()", value: ME, fits: false },
];

/** A condition naming the person signed in, which no payment takes. */
function meChecks(want: string, value: Value): Record<string, boolean> {
  const where = `{ assignee: ${JSON.stringify(want)} }`;
  const { ir, auth, file } = build(
    `smithable: 0.1
app: { name: Cases }
models:
  Item: { fields: { note: string, assignee: User } }
actions:
  touch: { on: Item, when: ${where}, set: { note: x } }
pages:
  items: { crud: Item }
`,
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  );
  return {
    "action's when": run(
      taken(file("src/generated/actions/touch.ts"), /function touchFits[\s\S]*?return (.*);$/m),
      "row",
      { assigneeId: value },
    ),
    "access explained":
      explainAccess(
        ir,
        auth,
        { as: "admin", values: { assignee: value === ME ? "ME()" : value } },
        { kind: "action", action: "touch" },
        "run",
      ).verdict === "allowed",
  };
}

describe("a condition on computed fields and references answers alike everywhere", () => {
  test.each(LOADED)("$field wants $want, holds $value", ({ field, want, value, fits }) => {
    const me = typeof want === "string" && want.includes("ME()");
    const answers = me
      ? meChecks(want, value)
      : loadedChecks(
          loadedApp(`{ ${field}: ${JSON.stringify(want)} }`, field !== "assignee"),
          field,
          want,
          value,
        );
    expect(answers).toEqual(all(answers, fits));
  });
});

// Numbers and dates, empty or not, are never a condition, so no check has to agree on them.
test.each([
  "{ count: 0 }",
  '{ count: "" }',
  "{ day: 2026-01-01 }",
  '{ day: "" }',
  '{ total: "0" }',
])("a number or a date is refused in a condition: %s", (where) => {
  const { diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Cases }
models:
  Item: { fields: { note: string, count: int, day: date, total: { type: int, formula: count * 2 } } }
actions:
  touch: { on: Item, when: ${where}, set: { note: x } }
pages:
  items: { crud: Item }
`,
  });
  expect(diagnostics.filter((d) => d.severity === "error")).not.toEqual([]);
});

test("the No of a list's yes/no filter finds the records left empty too", () => {
  const { file } = build(
    `smithable: 0.1
app: { name: Cases }
models:
  Item: { fields: { name: string!, flag: bool, sure: bool! } }
pages:
  items: { crud: Item, filters: [flag, sure] }
`,
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: shared\n",
  );
  const page = file("src/routes/items/index.tsx");
  type Test = (value: Value) => boolean;
  /** The records of a yes, a no and an empty one that the page's own line for the filter keeps. */
  const found = (field: string, asked?: string) => {
    const line = taken(page, new RegExp(`^ *(data\\.f\\?\\.${field} === .*),$`, "m"));
    const test = new Function("data", "schema", "eq", "or", "isNull", `return ${line};`)(
      { f: { [field]: asked } },
      { items: {} },
      // As SQL answers: an empty value equals nothing.
      (_: unknown, wanted: Value): Test =>
        (value) =>
          value !== null && value === wanted,
      (...tests: Test[]): Test =>
        (value) =>
          tests.some((one) => one(value)),
      (): Test => (value) => value === null,
    ) as Test | undefined;
    return [true, false, null].filter((value) => !test || test(value));
  };
  expect(found("flag", "true")).toEqual([true]);
  expect(found("flag", "false")).toEqual([false, null]);
  expect(found("flag")).toEqual([true, false, null]);
  // A required one is never empty, and asks as before.
  expect(found("sure", "false")).toEqual([false]);
});
