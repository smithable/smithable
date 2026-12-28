import { describe, expect, test } from "vitest";
import { applyOperation, findOperation, parseOperationArgs } from "./apply.js";
import { conditionProblem } from "./condition.js";
import { validateContent } from "./content.js";
import type { Diagnostic } from "./diagnostics.js";
import type { ModelIR, SpecIR } from "./ir.js";
import { validateSpec } from "./spec.js";
import { validateUx } from "./ux.js";

// One fault is said in one way, wherever it is found, with the name of what is wrong. The codes
// beside the words are each reader's own and stay what they were.
const SPEC = `smithable: 0.1
app: { name: Desk }
models:
  Customer:
    fields:
      name: string!
      note: text
  Enquiry:
    fields:
      customer: Customer!
      subject: string!
      hours: decimal
      total: { type: money, formula: hours * 10 }
      status: new | contacted | closed
      urgent: bool
actions:
  contacted:
    on: Enquiry
    when: { status: new }
    set: { status: contacted }
pages:
  home:
    landing:
      open: { records: Enquiry, where: { status: new } }
      estimate:
        calculator:
          fields:
            nights: int
            price: { type: money, formula: nights * 80 }
  customers: { crud: Customer }
  enquiries: { crud: Enquiry, actions: [contacted] }
`;

/** The spec with `from` written as `to`. */
function changed(from: string, to: string): string {
  if (SPEC.split(from).length !== 2) throw new Error(`"${from}" is not there once`);
  return SPEC.replace(from, () => to);
}
const errors = (diagnostics: readonly Diagnostic[]) =>
  diagnostics
    .filter((d) => d.severity === "error")
    .map((d) => `${d.code}: ${d.message}${d.hint ? ` ${d.hint}` : ""}`);
const said = (from: string, to: string) =>
  errors(validateSpec({ path: "smithable.yml", text: changed(from, to) }).diagnostics);
/** What an operation, given as on the command line, answers when it is refused. */
function refused(name: string, ...words: string[]): string {
  const op = findOperation(name);
  if (!op) throw new Error(`no operation ${name}`);
  const result = applyOperation({ spec: SPEC }, name, parseOperationArgs(op, words));
  if (result.ok) throw new Error(`${name} was not refused`);
  return [result.message, ...errors(result.diagnostics ?? [])].join("\n");
}

test("the spec these tests change has no error", () => {
  expect(said("name: Desk", "name: Desk")).toEqual([]);
});

describe("a wrong condition names the field and the value", () => {
  const where = (condition: string) => said("where: { status: new }", `where: ${condition}`);
  const WHERE = '"where" in section "open" of page "home"';

  test.each([
    [
      "{ urgent: high }",
      `"urgent" in ${WHERE} is a yes/no field: it is true or false, not "high".`,
    ],
    [
      "{ urgent: [a, b] }",
      `"urgent" in ${WHERE} is a yes/no field: it is true or false, not a list.`,
    ],
    [
      "{ status: true }",
      `"status" in ${WHERE} is a choice field: it is one of its values (new, contacted, closed) or a list of them, not true.`,
    ],
    [
      "{ subject: hello }",
      `"subject" in ${WHERE} is a string field: a condition compares a choice field or a yes/no field.`,
    ],
    [
      "{ customer: hello }",
      `"customer" in ${WHERE} is a reference: a condition compares a choice field or a yes/no field.`,
    ],
    [
      "{ total: hello }",
      `"total" in ${WHERE} is a computed field, not stored: a condition compares a choice field or a yes/no field.`,
    ],
  ])("%s", (condition, message) => {
    expect(where(condition)).toEqual([`invalid-where: ${message}`]);
  });

  test("a number in an action's when names the computed yes/no field", () => {
    const model = {
      name: "Order",
      fields: [{ name: "total", type: { kind: "scalar", name: "money" } }],
    } as ModelIR;
    expect(conditionProblem(model, "total", "5", '"when"', true).hint).toBe(
      "To compare it, add a computed yes/no field, like large: { type: bool, formula: total > 100 }, and write { large: true } here.",
    );
    // Where only stored fields may be named, a computed field would not do.
    expect(conditionProblem(model, "total", "5", '"where"').hint).toBeUndefined();
  });

  test("a value of no kind a condition takes is named too", () => {
    const choice = `"status" in ${WHERE} is a choice field: it is one of its values (new, contacted, closed) or a list of them`;
    expect(where("{ status: 5 }")).toEqual([`invalid-value: ${choice}, not 5.`]);
    expect(where("{ status: [] }")).toEqual([`invalid-value: ${choice}, not an empty list.`]);
    expect(where("{ status: [new, 5] }")).toEqual([
      `invalid-value: ${choice}, not a list of something other than texts.`,
    ]);
    expect(where("{ status: }")).toEqual([`invalid-value: ${choice}, not empty.`]);
    expect(where("{ status: { is: new } }")).toEqual([`invalid-value: ${choice}, not a mapping.`]);
    expect(where("{ stage: 5 }")).toEqual([
      `invalid-value: "stage" in ${WHERE} is one value, a list of values, or true or false, not 5.`,
    ]);
  });

  test("a value the choice does not have, and one named twice", () => {
    expect(where("{ status: [new, closd] }")).toEqual([
      'unknown-value: Enquiry.status has no value "closd". Did you mean "closed"?',
    ]);
    expect(where("{ status: [new, new] }")).toEqual([
      `unknown-value: "status" in ${WHERE} names "new" twice.`,
    ]);
  });

  test("a capacity and an occupies say it in the same words, under their own codes", () => {
    const booked = (capacity: string, occupies: string) =>
      errors(
        validateSpec({
          path: "smithable.yml",
          text: `smithable: 0.1
app: { name: Studio }
models:
  Barber:
    schedule: { hours: { mon-fri: "09:00-17:00" } }
    fields: { name: string! }
  Booking:
    occupies: { resource: barber, starts: startsAt, duration: minutes, while: ${occupies} }
    capacity: { per: barber, max: 3, where: ${capacity} }
    fields:
      barber: Barber!
      startsAt: datetime!
      minutes: int!
      paid: bool
      status: booked | done
pages:
  bookings: { crud: Booking }
`,
        }).diagnostics,
      );
    expect(booked("{ status: booked }", "{ status: booked }")).toEqual([]);
    expect(booked("{ paid: often }", "{ paid: often }").sort()).toEqual([
      'invalid-capacity: "paid" in "where" in the capacity of "Booking" is a yes/no field: it is true or false, not "often".',
      'invalid-occupies: "occupies" of "Booking": "paid" in "while" is a yes/no field: it is true or false, not "often".',
    ]);
    expect(booked("{ status: bookd }", "{ stat: booked }").sort()).toEqual([
      'invalid-capacity: Booking.status has no value "bookd". Did you mean "booked"?',
      'invalid-occupies: "occupies" of "Booking": Booking has no field named "stat". Did you mean "status"?',
    ]);
  });
});

test("a value that is set is not called a default; a default still is", () => {
  expect(said("set: { status: contacted }", "set: { status: contactedzz }")).toEqual([
    'invalid-default: "set" of action "contacted", status: "contactedzz" is not one of the choices: new, contacted, closed.',
  ]);
  expect(said("set: { status: contacted }", "set: { urgent: often }")).toEqual([
    'invalid-default: "set" of action "contacted", urgent: "often" must be true or false.',
  ]);
  expect(said("urgent: bool", "urgent: bool = often")).toEqual([
    'invalid-default: Field "Enquiry.urgent": Default "often" must be true or false.',
  ]);
});

describe("a field that does not exist is said in one way", () => {
  test.each([
    ["a formula", "formula: hours * 10", "formula: hour * 10"],
    ["a thread", "  Enquiry:\n", "  Enquiry:\n    thread: { body: hour }\n"],
    ["a rule of unique fields", "  Enquiry:\n", "  Enquiry:\n    unique: [[subject, hour]]\n"],
    ["what names a record", "  Enquiry:\n", "  Enquiry:\n    namedBy: hour\n"],
    ["a condition", "where: { status: new }", "where: { hour: new }"],
    ["what an action sets", "set: { status: contacted }", "set: { hour: 5 }"],
    [
      "a document",
      "enquiries: { crud: Enquiry,",
      "enquiries: { crud: Enquiry, document: { show: [hour] },",
    ],
    [
      "a document's note",
      "enquiries: { crud: Enquiry,",
      "enquiries: { crud: Enquiry, document: { show: [subject], note: hour },",
    ],
  ])("%s", (_, from, to) => {
    const found = said(from, to);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('Enquiry has no field named "hour"');
  });

  test("an operation says it too", () => {
    const words = 'Enquiry has no field named "hour".';
    expect(refused("removeField", "Enquiry", "hour")).toBe(words);
    const fields = ["subject", "hour"];
    expect(applyOperation({ spec: SPEC }, "setUnique", { model: "Enquiry", fields })).toMatchObject(
      { ok: false, message: words },
    );
  });
});

test("the content file says of which model, or whose calculator", () => {
  const ir = validateSpec({ path: "smithable.yml", text: SPEC }).ir as SpecIR;
  const content = (text: string) =>
    errors(
      validateContent(
        { path: "smithable.content.yml", text: `smithableContent: 0.1\n${text}\n` },
        ir,
      ).diagnostics,
    );
  expect(content("models: { Customer: { fields: { nam: { label: Name } } } }")).toEqual([
    'unknown-field: Customer has no field named "nam". Did you mean "name"?',
  ]);
  expect(content("pages: { home: { estimate: { fields: { night: { label: N } } } } }")).toEqual([
    'unknown-field: The calculator of "estimate" of page "home" has no field named "night". Did you mean "nights"?',
  ]);
  expect(content("models: { Custmer: { label: Client } }")).toEqual([
    'unknown-model: There is no model named "Custmer" in smithable.yml. Did you mean "Customer"?',
  ]);
});

test("a calculator on a page is called by the page's and the section's name", () => {
  expect(said("formula: nights * 80", "formula: night * 80")).toEqual([
    'invalid-formula: Field "home.estimate.price": home.estimate has no field named "night". Did you mean "nights"?',
  ]);
});

describe("operations given in the wrong form", () => {
  test("a field with no type is named, with how to write one", () => {
    expect(refused("addModel", "Thing", "name=string!", "size")).toBe(
      'Field "size" needs a type, like "string" or "int!". On the command line: size=string.',
    );
    // In the file: an empty text is the same fault as nothing at all.
    const words = 'invalid-field: Field "Customer.note" needs a type, like "string" or "int!".';
    expect(said("note: text", "note:")).toEqual([words]);
    expect(said("note: text", 'note: ""')).toEqual([words]);
  });

  test("a page's model written as the file has it", () => {
    expect(refused("addPage", "things", "crud=Customer")).toBe(
      'There is no model named "crud=Customer". Give its name alone: Customer.',
    );
    expect(refused("addPage", "things", "crud=Thing")).toBe(
      'There is no model named "crud=Thing".',
    );
  });

  test("a type with a capital letter, which reads as a model, offers the type", () => {
    expect(refused("addField", "Customer", "nick", "String")).toContain(
      'unknown-model: There is no model named "String". Did you mean "string"?',
    );
    const typed = (type: string) => said("note: text", `note: ${type}`);
    expect(typed("Boolean")).toEqual([
      'unknown-model: There is no model named "Boolean". Did you mean "bool"?',
    ]);
    expect(typed("{ type: Date }")).toEqual([
      'unknown-model: There is no model named "Date". Did you mean "date"?',
    ]);
    // A model that is nearly named is still the one offered.
    expect(typed("Custmer")).toEqual([
      'unknown-model: There is no model named "Custmer". Did you mean "Customer"?',
    ]);
  });
});

test.each([
  ["number", 'Did you mean "int" (whole numbers) or "decimal"?'],
  ["integer", 'Did you mean "int"?'],
  ["boolean", 'Did you mean "bool"?'],
])("the type name %s is answered with ours, and the list of types", (type, meant) => {
  const [message, ...more] = said("note: text", `note: ${type}`);
  expect(more).toEqual([]);
  expect(message).toContain(
    `unknown-type: Field "Customer.note": Unknown field type "${type}". ${meant} Available types: string, `,
  );
});

describe("a file of another format version says what to do", () => {
  const ir = validateSpec({ path: "smithable.yml", text: SPEC }).ir as SpecIR;
  const spec = (version: string) =>
    errors(
      validateSpec({ path: "smithable.yml", text: changed("smithable: 0.1", version) }).diagnostics,
    );
  const content = (text: string) =>
    errors(validateContent({ path: "smithable.content.yml", text: `${text}\n` }, ir).diagnostics);
  const ux = (text: string) =>
    errors(validateUx({ path: "smithable.ux.yml", text: `${text}\n` }, ir).diagnostics);

  test("an old one is upgraded", () => {
    const old = (file: string) =>
      `This ${file} uses format version 0.0; this Smithable reads 0.1. Run \`smithable upgrade\` to migrate the ${file}.`;
    expect(spec("smithable: 0.0")).toEqual([`old-version: ${old("spec")}`]);
    expect(content("smithableContent: 0.0")).toEqual([`invalid-version: ${old("content file")}`]);
    expect(ux("smithableUx: 0.0")).toEqual([`invalid-version: ${old("ux file")}`]);
  });

  test("a new one needs a newer Smithable", () => {
    const newer = (file: string) =>
      `This ${file} uses format version 0.10, which is newer than this Smithable supports (0.1). Update Smithable.`;
    expect(spec("smithable: 0.10")).toEqual([`new-version: ${newer("spec")}`]);
    expect(content("smithableContent: 0.10")).toEqual([
      `invalid-version: ${newer("content file")}`,
    ]);
    expect(ux("smithableUx: 0.10")).toEqual([`invalid-version: ${newer("ux file")}`]);
  });

  test("one with no version is told how it starts", () => {
    expect(content("models: {}")).toEqual([
      'invalid-version: The content file must start with "smithableContent: 0.1".',
    ]);
    expect(ux("smithableUx: soon")).toEqual([
      'invalid-version: The ux file must start with "smithableUx: 0.1".',
    ]);
  });
});

test("a model's name takes its own article", () => {
  expect(
    said("customers: { crud: Customer }", "customers: { crud: Customer, actions: [contacted] }"),
  ).toEqual([
    'invalid-action: The action "contacted" changes an Enquiry, so it belongs on a crud page of Enquiry, not on page "customers".',
  ]);
  const adds = `  enquire:
    on: Customer
    add: { Enquiry: { urgent: true } }
pages:
`;
  expect(said("pages:\n", adds)).toEqual([
    "invalid-add: Adding an Enquiry needs a value for subject, or ask for it (a key with no value).",
  ]);
});
