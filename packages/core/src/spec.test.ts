import { describe, expect, test } from "vitest";
import { LineCounter, parseDocument } from "yaml";
import { closedLists } from "./closed-lists.js";
import { validateSpec } from "./spec.js";

const valid = {
  ...import.meta.glob("./__fixtures__/valid/*.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob("../../../examples/*/smithable.yml", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
};
const invalid = import.meta.glob("./__fixtures__/invalid/*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
});

describe("valid specs", () => {
  test.each(Object.entries(valid))("%s", (path, text) => {
    const result = validateSpec({ path, text });
    // Notes are advice (docs/design/advice.md), not problems: a starter may carry some.
    expect(result.diagnostics.filter((d) => d.severity !== "note")).toEqual([]);
    expect(result.ir).toMatchSnapshot();
  });
});

describe("invalid specs report each error on the line marked '# expect: <code>'", () => {
  test.each(Object.entries(invalid))("%s", (path, text) => {
    const result = validateSpec({ path, text });
    expect(result.ir).toBeUndefined();
    const actual = result.diagnostics.map((d) => `line ${d.line}: ${d.code}`).sort();
    expect(actual).toEqual(expectedDiagnostics(text));
  });
});

// Nothing else may speak of a field that is written: not that it is missing, nor that it is no date,
// nor what follows from that. Every field of the examples in turn, since each is used in other ways.
describe("a field whose type cannot be read is one error, on its own line", () => {
  const examples = Object.entries(valid).filter(([path]) => path.includes("/examples/"));
  test.each(examples)("%s", (path, text) => {
    const { models = {} } = parseDocument(text).toJS() as {
      models?: Record<string, { fields: object }>;
    };
    const wrong = Object.entries(models).flatMap(([model, { fields }]) =>
      Object.keys(fields).flatMap((field) => {
        const at = ["models", model, "fields", field];
        const doc = parseDocument(text);
        doc.setIn(at, 7);
        const edited = doc.toString();
        const lines = new LineCounter();
        const value = parseDocument(edited, { lineCounter: lines }).getIn(at, true);
        const { line } = lines.linePos((value as { range: [number] }).range[0]);
        const said = validateSpec({ path, text: edited }).diagnostics;
        const right =
          said.length === 1 && said[0]?.line === line && said[0].code === "invalid-field";
        return right ? [] : [{ field: `${model}.${field}`, line, said }];
      }),
    );
    expect(wrong).toEqual([]);
  });
});

test("the Booking starter's About page shows the week's sessions as a calendar", () => {
  const path = "../../../examples/booking/smithable.yml";
  const { ir } = validateSpec({ path, text: valid[path] as string });
  const about = ir?.pages.find((page) => page.id === "about");
  expect(about?.sections.find((section) => section.name === "week")).toEqual({
    name: "week",
    kind: "records",
    model: "Session",
    view: "calendar",
    starts: "startsAt",
  });
});

test("booking's classType: 7 is said once, though a list, a name, filters and a mail use it", () => {
  const text = valid["../../../examples/booking/smithable.yml"] as string;
  const edited = text.replace(/classType: ClassType!/, "classType: 7");
  expect(edited).not.toBe(text);
  expect(validateSpec({ path: "smithable.yml", text: edited }).diagnostics).toMatchObject([
    {
      message: 'Field "Session.classType" needs a type, like "string" or "int!".',
      line: edited.split("\n").findIndex((l) => l.includes("classType: 7")) + 1,
    },
  ]);
});

test("diagnostics carry a message, a column and the file path", () => {
  const [diagnostic] = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp:\n  name: X\nmodels:\n  Customer:\n    fields:\n      name: strng\n",
  }).diagnostics;
  expect(diagnostic).toEqual({
    severity: "error",
    code: "unknown-type",
    message: 'Field "Customer.name": Unknown field type "strng".',
    hint: 'Did you mean "string"?',
    file: "smithable.yml",
    line: 7,
    column: 13,
  });
});

test("navigation defaults to every page in declaration order", () => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: X }\nmodels:\n  A: { fields: { n: string } }\npages:\n  b: { crud: A }\n  a: { crud: A }\n",
  });
  expect(ir?.navigation).toEqual([{ name: "main", pages: ["b", "a"] }]);
  expect(ir?.pages.map((p) => p.route)).toEqual(["/b", "/a"]);
});

function expectedDiagnostics(text: string): string[] {
  return text
    .split("\n")
    .flatMap((line, i) => {
      const codes = /# expect: (.+)$/.exec(line)?.[1];
      return codes ? codes.split(",").map((code) => `line ${i + 1}: ${code.trim()}`) : [];
    })
    .sort();
}

test("an app's currency is an ISO 4217 code, with the nearest one suggested", () => {
  const app = (currency: string) =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp:\n  name: Shop\n  currency: ${currency}\n`,
    });
  expect(app("SEK").diagnostics).toEqual([]);
  expect(app("SEK").ir?.app.currency).toBe("SEK");
  const [wrong] = app("EUO").diagnostics;
  expect(wrong).toMatchObject({ code: "invalid-currency", hint: 'Did you mean "EUR"?' });
  // Three letters are not enough: a code no country uses is refused too.
  expect(app("ABC").diagnostics.map((d) => d.code)).toEqual(["invalid-currency"]);
  expect(app("eur").diagnostics[0]?.hint).toBe('Did you mean "EUR"?');
});

test("an app's time zone is one the runtime knows, with the nearest one suggested", () => {
  const app = (timezone: string) =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp:\n  name: Shop\n  timezone: ${timezone}\n`,
    });
  expect(app("Europe/Mariehamn").ir?.app.timezone).toBe("Europe/Mariehamn");
  expect(app("UTC").diagnostics).toEqual([]);
  expect(app("Europe/Marieham").diagnostics[0]).toMatchObject({
    code: "invalid-timezone",
    hint: 'Did you mean "Europe/Mariehamn"?',
  });
  expect(app("Nowhere/At-all").diagnostics.map((d) => d.code)).toEqual(["invalid-timezone"]);
});

test("a time zone that is an offset works, with a warning to name a place", () => {
  const app = (timezone: string) =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp:\n  name: Shop\n  timezone: "${timezone}"\n`,
    });
  for (const offset of ["+03:00", "-05:00", "+0300", "+03"]) {
    const { ir, diagnostics } = app(offset);
    expect(ir?.app.timezone).toBe(offset);
    expect(diagnostics).toMatchObject([
      {
        severity: "warning",
        code: "timezone-offset",
        line: 4,
        message: expect.stringContaining(`"${offset}"`),
        hint: expect.stringContaining("Name a place"),
      },
    ]);
  }
  for (const zone of ["UTC", "Europe/Kyiv"]) {
    expect(app(zone).ir?.app.timezone).toBe(zone);
    expect(app(zone).diagnostics).toEqual([]);
  }
});

test("a double quote in a formula's text is explained where the spec is validated", () => {
  const { diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1\napp: { name: Shop }\nmodels:\n  Item:\n    fields:\n      name: string\n      label: { type: string, formula: '"say ""hi""" & name' }\n`,
  });
  expect(diagnostics).toMatchObject([
    { severity: "error", hint: expect.stringContaining("cannot hold a double quote") },
  ]);
});

test("a currency counted in thousandths works, with a warning that amounts keep two decimals", () => {
  const app = (currency: string) =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp:\n  name: Shop\n  currency: ${currency}\n`,
    });
  const kuwait = app("KWD");
  expect(kuwait.ir?.app.currency).toBe("KWD");
  expect(kuwait.diagnostics).toMatchObject([
    {
      severity: "warning",
      code: "currency-decimals",
      line: 4,
      message: expect.stringContaining("KWD counts in thousandths"),
      hint: expect.stringContaining('"decimal" field'),
    },
  ]);
  for (const currency of ["EUR", "JPY", "ISK"]) expect(app(currency).diagnostics).toEqual([]);
});

describe("advice: notes with the operation that does what they say", () => {
  const read = (models: string, pages = "  cases: { crud: SupportCase }\n") =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp:\n  name: Support\nmodels:\n${models}pages:\n${pages}`,
    });
  const notes = (r: ReturnType<typeof validateSpec>) =>
    r.diagnostics.filter((d) => d.severity === "note").map((d) => [d.code, d.line, d.fix]);

  test("a model others refer to with no list back; a crud page with a choice and no filters", () => {
    const r = read(
      "  SupportCase:\n    fields:\n      subject: string!\n      status: open | closed\n  Message:\n    fields:\n      content: text!\n      supportCase: SupportCase!\n",
    );
    expect(r.ir).toBeDefined();
    expect(notes(r)).toEqual([
      [
        "list-back",
        5,
        { op: "addField", args: { model: "SupportCase", field: "messages", type: "Message[]" } },
      ],
      ["filters-possible", 14, { op: "setFilters", args: { page: "cases", fields: ["status"] } }],
    ]);
    // Notes are advice: the spec is valid, and errors hide them.
    expect(r.diagnostics.some((d) => d.severity === "error")).toBe(false);
  });

  test("nothing to say when the list, the filters and the trash are there", () => {
    const r = read(
      "  SupportCase:\n    trash: true\n    fields:\n      subject: string!\n      status: open | closed\n      messages: Message[]\n  Message:\n    trash: true\n    fields:\n      content: text!\n      supportCase: SupportCase!\n",
      "  cases: { crud: SupportCase, filters: [status] }\n",
    );
    expect(notes(r)).toEqual([]);
  });

  test("a required reference from a model without a trash to one with", () => {
    const r = read(
      "  SupportCase:\n    trash: true\n    fields:\n      subject: string!\n      messages: Message[]\n  Message:\n    fields:\n      content: text!\n      supportCase: SupportCase!\n",
    );
    expect(notes(r)).toEqual([
      ["trash-together", 10, { op: "setTrash", args: { model: "Message", trash: true } }],
    ]);
  });

  describe("a record locked by a condition, and the list it sums", () => {
    const LOCKED = "{ type: string!, locked: { status: approved } }";
    const weeks = ({
      title = LOCKED,
      days = "Day[]",
      actions = "",
      sum = "      hours: { type: decimal, formula: SUM(days.hours) }\n",
      hours = "decimal!",
      week = "Week!",
      day = "",
    } = {}) =>
      validateSpec({
        path: "smithable.yml",
        text: `smithable: 0.1\napp: { name: Hours }\nmodels:\n  Week:\n    fields:\n      title: ${title}\n      status: { type: draft | approved, by: app }\n      approvedAt: { type: datetime, by: app }\n      days: ${days}\n${sum}  Day:\n${day}    fields:\n      week: ${week}\n      hours: ${hours}\n${actions}pages:\n  weeks: { crud: Week, filters: [status] }\n`,
      });
    const said = (r: ReturnType<typeof validateSpec>) => {
      expect(r.ir).toBeDefined();
      return r.diagnostics.map((d) => [d.severity, d.code, d.line, d.message, d.fix]);
    };
    const note = (changes: string) => [
      [
        "note",
        "lock-not-lines",
        6,
        `A condition locks title of Week, but not its days: whoever may add, change or delete a Day still can, and that changes ${changes}.`,
        {
          op: "setFieldRules",
          args: { model: "Week", field: "days", locked: { status: "approved" } },
        },
      ],
    ];

    test("the sum may still change: a note, with the operation that closes the list too", () => {
      expect(said(weeks())).toEqual(note("hours"));
      // A sum inside a larger formula, and two sums of one list: one note.
      const sum =
        "      pay: { type: decimal, formula: 'ROUND(SUM(days.hours) * 2, 1)' }\n      hours: { type: decimal, formula: SUM(days.hours) }\n";
      expect(said(weeks({ sum }))).toEqual(note("pay and hours"));
    });

    test("none without the sum, or without a lock by a condition", () => {
      expect(said(weeks({ sum: "" }))).toEqual([]);
      expect(said(weeks({ title: "string!" }))).toEqual([]);
      expect(said(weeks({ title: "{ type: string!, locked: true }" }))).toEqual([]);
    });

    test("none when the list is closed in the same states; a note when it is in others", () => {
      const closed = (when: string) => `{ type: "Day[]", locked: { ${when} } }`;
      const ir = weeks({ days: closed("status: approved") });
      expect(said(ir)).toEqual([]);
      expect(ir.ir && closedLists(ir.ir)).toMatchObject([
        {
          parent: { name: "Week" },
          list: { name: "days" },
          child: { name: "Day" },
          back: { name: "week" },
          when: { status: "approved" },
        },
      ]);
      // One value as a list of it is the same state.
      expect(said(weeks({ days: closed("status: [approved]") }))).toEqual([]);
      expect(said(weeks({ days: closed("status: draft") }))).toEqual([
        [
          "note",
          "lines-lock-differs",
          9,
          "The days of Week are closed while status is draft, but its title is locked while status is approved: in between, only one of them can change.",
          undefined,
        ],
      ]);
    });

    test("a list closed from the start is refused: it could never be filled", () => {
      const said = weeks({ days: '{ type: "Day[]", locked: true }' }).diagnostics;
      expect(said.filter((d) => d.severity === "error").map((d) => [d.line, d.message])).toEqual([
        [
          9,
          'Field "Week.days" would be closed from the start, so nothing could be added to it: write the condition it is closed in, e.g. locked: { status: sent }.',
        ],
      ]);
    });

    test("an action that adds to a closed list is noted, unless its when leaves the state out", () => {
      const days = '{ type: "Day[]", locked: { status: approved } }';
      const add = (when: string) =>
        said(
          weeks({
            days,
            actions: `actions:\n  addDay:\n    on: Week\n${when}    add: { Day: { hours: 1 } }\n`,
          }),
        ).filter(([, code]) => code === "action-adds-to-closed");
      expect(add("")).toMatchObject([
        [
          "note",
          "action-adds-to-closed",
          16,
          expect.stringContaining(
            "addDay adds to the days of Week also while they are closed (status is approved).",
          ),
          undefined,
        ],
      ]);
      expect(add("    when: { status: draft }\n")).toEqual([]);
      expect(add("    when: { status: [draft, approved] }\n")).toHaveLength(1);
    });

    test("none when the lines are fixed once made and their capacity closes the rest", () => {
      const capacity = (more = "") =>
        `    capacity: { per: week, max: 100, closes: week.approvedAt, cancelUntil: week.approvedAt${more} }\n`;
      const hours = "{ type: decimal!, locked: true }";
      const day = capacity(", closesChanges: true");
      const notes = (r: ReturnType<typeof validateSpec>) =>
        said(r).filter(([, code]) => code === "lock-not-lines");
      expect(notes(weeks({ hours, day }))).toEqual([]);
      expect(
        notes(weeks({ hours, day: capacity(), week: "{ type: Week!, locked: true }" })),
      ).toEqual([]);
      // Each alone leaves a way to change the sum.
      expect(notes(weeks({ hours }))).toEqual(note("hours"));
      expect(notes(weeks({ day }))).toEqual(note("hours"));
      expect(notes(weeks({ hours, day: capacity() }))).toEqual(note("hours"));
    });
  });
});

test("an action named with a reserved word or a model's name is refused with one that fits (A 159)", () => {
  const actions = (models: string, actions: string) =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Tools }\nmodels:\n${models}${actions ? `actions:\n${actions}` : ""}`,
    }).diagnostics.filter((d) => d.severity === "error");
  const tool = "  Tool:\n    fields: { name: string!, status: in | out }\n";
  expect(
    actions(tool, "  return: { on: Tool, set: { status: in } }\n").map((d) => d.message),
  ).toEqual(['Action name "return" is a word the code reserves: name the action "returnTool".']);
  const habits =
    "  Habit:\n    fields: { name: string!, done: bool }\n  CheckIn:\n    fields: { at: date! }\n";
  expect(
    actions(habits, "  checkIn: { on: Habit, set: { done: true } }\n").map((d) => d.message),
  ).toEqual([
    'Action name "checkIn" is also the name of the model CheckIn: name the action "checkInHabit".',
  ]);
  // The name it offers is never one another action has.
  expect(
    actions(
      tool,
      "  return: { on: Tool, set: { status: in } }\n  returnTool: { on: Tool, set: { status: out } }\n",
    ).map((d) => d.message),
  ).toEqual(['Action name "return" is a word the code reserves: choose another name.']);
  // Any word may name a field: only an action's name becomes code of its own.
  expect(actions("  Tool:\n    fields: { return: string!, default: bool }\n", "")).toEqual([]);
});

test("a query named with a reserved word is refused with one that fits; any other word may name one", () => {
  const queries = (...names: string[]) =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Post }\nmodels:\n  Parcel:\n    fields: { number: string! }\nqueries:\n${names.map((name) => `  ${name}: { custom: true, returns: "Parcel[]" }\n`).join("")}`,
    })
      .diagnostics.filter((d) => d.severity === "error")
      .map((d) => d.message);
  expect(queries("delete")).toEqual([
    'Query name "delete" is a word the code reserves: name the query "deleteParcels".',
  ]);
  expect(queries("delete", "deleteParcels")).toEqual([
    'Query name "delete" is a word the code reserves: choose another name.',
  ]);
  // A table's or a model's name is free to a query: the generator keeps the two apart (T6039).
  expect(queries("parcels", "parcel", "db")).toEqual([]);
});

test("a custom action's input may be one required list of records: the rows it runs on (A 171)", () => {
  const spec = (input: string, output = "") =>
    validateSpec({
      path: "smithable.yml",
      text: `smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer:\n    fields: { name: string! }\n  Order:\n    fields: { number: string!, customer: Customer! }\nactions:\n  merge:\n    custom: true\n    input: ${input}\n${output ? `    output: ${output}\n` : ""}pages:\n  customers: { crud: Customer }\n`,
    });
  const errors = (r: ReturnType<typeof validateSpec>) =>
    r.diagnostics.filter((d) => d.severity === "error").map((d) => d.message);
  const ok = spec("{ customers: 'Customer[]', note: text }");
  expect(errors(ok)).toEqual([]);
  expect((ok.ir?.actions[0] as { rows?: unknown } | undefined)?.rows).toEqual({
    field: "customers",
    model: "Customer",
  });
  // A single reference is no list: no rows.
  expect(
    (spec("{ customer: 'Customer!' }").ir?.actions[0] as { rows?: unknown } | undefined)?.rows,
  ).toBeUndefined();
  // The list is always required: the rows picked.
  expect(ok.ir?.actions[0]?.input.find((f) => f.name === "customers")?.required).toBe(true);
  expect(errors(spec("{ customers: 'Customer[]', orders: 'Order[]' }"))).toEqual([
    '"orders" in the input of action "merge": one list of records at most; "customers" is already it.',
  ]);
  expect(errors(spec("{ people: 'User[]' }"))).toEqual([
    '"people" in the input of action "merge": a list of users is not an input; a list of records is (Customer[]).',
  ]);
  expect(errors(spec("{ customer: 'Customer!' }", "{ merged: 'Customer[]' }"))).toEqual([
    '"merged" in the output of action "merge": a list of records cannot be an output.',
  ]);
});
