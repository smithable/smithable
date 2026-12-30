import { expect, test } from "vitest";
import { applyOperation, findOperation, type ProjectFiles, parseOperationArgs } from "./apply.js";
import { writeCardTexts } from "./card-text.js";
import type { SpecIR } from "./ir.js";
import type { AnyOperation, OperationArgs } from "./operation.js";
import { validateSpec } from "./spec.js";
import { cardCover, cardText, modelCardText, orderOnly, validateUx } from "./ux.js";

const spec = `smithable: 0.1
app: { name: CRM }
models:
  Customer:
    fields:
      name: string!
      email: email!
      phone: phone
      segment: smb | enterprise | government
      creditLimit: { type: money, min: 0, max: 100000 }
      notes: text
      active: bool
      score: { type: int, min: 1, max: 10 }
      vat: { type: money, formula: creditLimit * 0.24 }
      manager: User
pages:
  customers: { crud: Customer }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const check = (pages: string) =>
  validateUx(
    { path: "smithable.ux.yml", text: `smithableUx: 0.1\npages:\n  customers:\n${pages}` },
    ir,
  );

test("controls, sections, columns, view and sort are read and checked", () => {
  const { ux, diagnostics } = check(`    table: { sort: -creditLimit, view: cards }
    form:
      columns: 2
      sections:
        - { name: contact, fields: [name, email, phone] }
        - { name: terms, fields: [creditLimit, segment] }
      control: { score: slider, segment: radio, notes: textarea, active: switch, manager: select, creditLimit: slider }
`);
  expect(diagnostics).toEqual([]);
  expect(ux?.pages.customers).toEqual({
    sort: "-creditLimit",
    view: "cards",
    formColumns: 2,
    sections: [
      { name: "contact", fields: ["name", "email", "phone"] },
      { name: "terms", fields: ["creditLimit", "segment"] },
    ],
    control: {
      score: "slider",
      segment: "radio",
      notes: "textarea",
      active: "switch",
      manager: "select",
      creditLimit: "slider",
    },
  });
});

test("a control that does not fit its field, an unknown one, and conflicts are refused", () => {
  const messages = (pages: string) =>
    check(pages).diagnostics.map((d) => `${d.code}: ${d.message}`);
  expect(messages("    form: { control: { name: slider } }")).toEqual([
    "invalid-control: name cannot be a slider: a slider needs a number field with both min and max.",
  ]);
  expect(messages("    form: { control: { phone: switch } }")[0]).toMatch(
    /^invalid-control: phone cannot be a switch/,
  );
  expect(messages("    form: { control: { vat: textarea } }")[0]).toMatch(
    /computed field is shown, not entered/,
  );
  expect(messages("    form: { control: { name: dial } }")[0]).toMatch(/^unknown-control/);
  expect(messages("    form: { control: { fax: input } }")[0]).toMatch(/^unknown-field/);
  expect(messages("    form: { columns: 3 }")[0]).toMatch(/^invalid-value/);
  expect(messages("    table: { sort: fax }")[0]).toMatch(/^unknown-field/);
  expect(messages("    table: { view: list }")[0]).toMatch(/^invalid-value/);
  expect(
    messages(
      "    form:\n      fieldOrder: [name]\n      sections: [{ name: a, fields: [email] }]",
    )[0],
  ).toMatch(/^conflict/);
  expect(
    messages(
      "    form:\n      sections: [{ name: a, fields: [email] }, { name: b, fields: [email] }]",
    )[0],
  ).toMatch(/in two sections/);
});

test("the operations write the keys, and a rename or removal follows into them", () => {
  const files = { spec, ux: "smithableUx: 0.1\n" };
  const control = applyOperation(files, "setControl", {
    page: "customers",
    field: "score",
    control: "slider",
  });
  expect(control.ok && control.files.ux).toMatch(/control:\n\s+score: slider/);
  const sections = applyOperation(files, "setFormSections", {
    page: "customers",
    sections: ["contact:name,email", "terms:creditLimit"],
  });
  expect(sections.ok && sections.files.ux).toContain("sections:");
  expect(sections.ok && sections.files.ux).toContain("contact");
  const columns = applyOperation(files, "setFormColumns", { page: "customers", columns: 2 });
  expect(columns.ok && columns.files.ux).toContain("columns: 2");
  const view = applyOperation(files, "setView", { page: "customers", view: "cards" });
  expect(view.ok && view.files.ux).toContain("view: cards");
  const sort = applyOperation(files, "setSort", { page: "customers", field: "-creditLimit" });
  expect(sort.ok && sort.files.ux).toContain("sort: -creditLimit");
  const withAll = {
    spec,
    ux: `smithableUx: 0.1
pages:
  customers:
    table: { sort: -creditLimit }
    form:
      sections:
        - { name: terms, fields: [creditLimit, segment] }
      control: { creditLimit: slider }
`,
  };
  const renamed = applyOperation(withAll, "renameField", {
    model: "Customer",
    from: "creditLimit",
    to: "limit",
  });
  expect(renamed.ok && renamed.files.ux).toContain("sort: -limit");
  expect(renamed.ok && renamed.files.ux).toContain("limit: slider");
  expect(renamed.ok && renamed.files.ux).toContain("fields: [limit, segment]");
  // Removing creditLimit is refused (the vat formula uses it); segment goes from its section.
  expect(
    applyOperation(withAll, "removeField", { model: "Customer", field: "creditLimit" }).ok,
  ).toBe(false);
  const removed = applyOperation(withAll, "removeField", { model: "Customer", field: "segment" });
  expect(removed.ok && removed.files.ux).toContain("fields: [creditLimit]");
});

// Cards' pictures (T1149): the cover a ux file names or the model's first, and pictures that open.
const pictured = `smithable: 0.1
app: { name: Builder }
models:
  Project:
    fields:
      name: string!
      plan: file
      before: picture
      photos: pictures
      budget: money
  Customer:
    fields: { name: string! }
pages:
  projects: { crud: Project }
  customers: { crud: Customer }
`;
const picturedIr = validateSpec({ path: "smithable.yml", text: pictured }).ir as SpecIR;
const cardsUx = (table: string) =>
  validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\npages:\n  projects:\n    table: ${table}\n`,
    },
    picturedIr,
  );

test("a card's cover is the field named, else the model's first picture field by the spec's order", () => {
  const project = picturedIr.models.find((m) => m.name === "Project");
  const byRule = cardsUx("{ view: cards, open: picture }");
  expect(byRule.diagnostics).toEqual([]);
  expect(byRule.ux?.pages.projects).toEqual({ view: "cards", open: "picture" });
  expect(project && cardCover(project, byRule.ux?.pages.projects)).toMatchObject({
    field: { name: "before" },
    byRule: true,
  });
  const named = cardsUx("{ view: cards, cover: photos }");
  expect(named.diagnostics).toEqual([]);
  expect(named.ux?.pages.projects).toEqual({ view: "cards", cover: "photos" });
  expect(project && cardCover(project, named.ux?.pages.projects)).toMatchObject({
    field: { name: "photos" },
    byRule: false,
  });
});

test("open: picture needs a picture field, a cover is a picture field, and both are for cards", () => {
  const messages = (table: string) =>
    cardsUx(table).diagnostics.map((d) => `${d.code}: ${d.message}`);
  expect(
    check("    table: { view: cards, open: picture }").diagnostics.map((d) => d.message),
  ).toEqual(["Customer has no picture field for its cards to open."]);
  expect(messages("{ view: cards, open: zoom }")).toEqual([
    'invalid-value: "open" of page "projects" is picture.',
  ]);
  expect(messages("{ view: cards, cover: plan }")).toEqual([
    'invalid-value: A card\'s cover is a picture field; "plan" is not one.',
  ]);
  expect(messages("{ view: cards, cover: fotos }")[0]).toMatch(
    /^unknown-field: Project has no field named "fotos"/,
  );
  expect(messages("{ cover: photos, open: picture }")).toEqual([
    'invalid-key: "cover" is for cards; page "projects" shows a table.',
    'invalid-key: "open" is for cards; page "projects" shows a table.',
  ]);
});

test("setView sets cards with a cover and open, and a table takes them away", () => {
  const files = { spec: pictured, ux: "smithableUx: 0.1\n" };
  const cards = applyOperation(files, "setView", {
    page: "projects",
    view: "cards",
    cover: "photos",
    open: "picture",
  });
  expect(cards.ok && cards.files.ux).toMatch(/view: cards\n\s+cover: photos\n\s+open: picture/);
  if (!cards.ok) return;
  // setView writes the whole choice: an open left out goes.
  const coverOnly = applyOperation(cards.files, "setView", {
    page: "projects",
    view: "cards",
    cover: "before",
  });
  expect(coverOnly.ok && coverOnly.files.ux).not.toContain("open");
  const table = applyOperation(cards.files, "setView", { page: "projects", view: "table" });
  expect(table.ok && table.files.ux).not.toMatch(/view|cover|open/);
  expect(
    applyOperation(files, "setView", { page: "projects", view: "table", cover: "photos" }).ok,
  ).toBe(false);
  // A model without pictures has nothing to open: refused by the ux file's check.
  expect(
    applyOperation(files, "setView", { page: "customers", view: "cards", open: "picture" }).ok,
  ).toBe(false);
  // The cover follows a rename and goes with a removed field; open goes with the last picture.
  const renamed = applyOperation(cards.files, "renameField", {
    model: "Project",
    from: "photos",
    to: "pictures",
  });
  expect(renamed.ok && renamed.files.ux).toContain("cover: pictures");
  const removed = applyOperation(cards.files, "removeField", { model: "Project", field: "photos" });
  expect(removed.ok && removed.files.ux).toContain("open: picture");
  expect(removed.ok && removed.files.ux).not.toContain("cover");
  if (!removed.ok) return;
  const last = applyOperation(removed.files, "removeField", { model: "Project", field: "before" });
  expect(last.ok && last.files.ux).toContain("view: cards");
  expect(last.ok && last.files.ux).not.toMatch(/cover|open/);
});

test("a picture field changed to another type takes its cover along, and open with the last picture", () => {
  const files = { spec: pictured, ux: "smithableUx: 0.1\n" };
  const cards = applyOperation(files, "setView", {
    page: "projects",
    view: "cards",
    cover: "photos",
    open: "picture",
  });
  if (!cards.ok) throw new Error(cards.message);
  // Still a picture field (pictures to picture): the cover stays.
  const single = applyOperation(cards.files, "changeField", {
    model: "Project",
    field: "photos",
    type: "picture",
  });
  expect(single.ok && single.files.ux).toMatch(/cover: photos\n\s+open: picture/);
  const files2 = applyOperation(cards.files, "changeField", {
    model: "Project",
    field: "photos",
    type: "files",
  });
  expect(files2.ok && files2.files.ux).toContain("open: picture");
  expect(files2.ok && files2.files.ux).not.toContain("cover");
  if (!files2.ok) return;
  const last = applyOperation(files2.files, "changeField", {
    model: "Project",
    field: "before",
    type: "file",
  });
  expect(last.ok && last.files.ux).toContain("view: cards");
  expect(last.ok && last.files.ux).not.toMatch(/cover|open/);
  // The last picture field retyped while it is the cover: one change takes the type, cover and open,
  // and leaves what it was given untouched, which is what an undo goes back to.
  const other = applyOperation(cards.files, "changeField", {
    model: "Project",
    field: "before",
    type: "file",
  });
  if (!other.ok) throw new Error(other.message);
  const before = { ...other.files };
  const both = applyOperation(other.files, "changeField", {
    model: "Project",
    field: "photos",
    type: "files",
  });
  expect(both.ok && both.files.spec).not.toBe(before.spec);
  expect(both.ok && both.files.ux).toContain("view: cards");
  expect(both.ok && both.files.ux).not.toMatch(/cover|open/);
  expect(other.files).toEqual(before);
  // Each step leaves a ux file that validates.
  if (last.ok)
    expect(
      validateUx(
        { path: "smithable.ux.yml", text: last.files.ux ?? "" },
        validateSpec({ path: "smithable.yml", text: last.files.spec }).ir as SpecIR,
      ).diagnostics,
    ).toEqual([]);
});

test("the last picture field removed or retyped takes a list's picture marks, and undone", () => {
  const files = {
    spec: pictured,
    ux: "smithableUx: 0.1\npages:\n  projects:\n    table: { mark: picture, phone: { mark: picture } }\n",
  };
  const marks = (ux = "") => ux.match(/mark: picture/g)?.length ?? 0;
  const steps = [
    ["removeField", {}],
    ["changeField", { type: "file" }],
  ] as const;
  for (const [operation, args] of steps) {
    const first = applyOperation(files, operation, { model: "Project", field: "photos", ...args });
    if (!first.ok) throw new Error(first.message);
    // A picture field is left: the marks stay.
    expect(marks(first.files.ux), operation).toBe(2);
    const before = { ...first.files };
    const last = applyOperation(first.files, operation, {
      model: "Project",
      field: "before",
      ...args,
    });
    if (!last.ok) throw new Error(last.message);
    expect(last.files.ux, operation).not.toMatch(/mark|phone/);
    expect(
      validateUx(
        { path: "smithable.ux.yml", text: last.files.ux ?? "" },
        validateSpec({ path: "smithable.yml", text: last.files.spec }).ir as SpecIR,
      ).diagnostics,
    ).toEqual([]);
    // What it was given is untouched: an undo goes back to it, marks and all.
    expect(first.files).toEqual(before);
  }
});

test("a number that only sets the order is told by its shape, and shown when columns names it", () => {
  const { ir: list } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Workshop }
models:
  Mentor:
    fields:
      name: string!
      place: int
      seats: int! = 6
      years: { type: int, min: 0 }
pages:
  mentors:
    crud: Mentor
`,
  });
  const mentor = list?.models.find((m) => m.name === "Mentor");
  const left = (look: Parameters<typeof orderOnly>[1]) => mentor && orderOnly(mentor, look)?.name;
  expect(left({ sort: "place" })).toBe("place");
  for (const look of [
    undefined,
    {},
    { sort: "-place" },
    { sort: "name" },
    { sort: "seats" },
    { sort: "years" },
    { sort: "place", columns: ["name", "place"] },
  ])
    expect(left(look), JSON.stringify(look)).toBeUndefined();
});

// A card's text (T5736): the long text a ux file names, else the first required one, by shape.
const texted = (fields: string, more = "") => {
  const { ir } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Builder }
models:
  Project:
    fields:
      name: string!
${fields}pages:
  projects: { crud: Project }
${more}`,
  });
  if (!ir?.models[0]) throw new Error("The spec does not read.");
  return { ir, model: ir.models[0] };
};
const textUx = (ir: SpecIR, table: string) =>
  validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\npages:\n  projects:\n    table: ${table}\n`,
    },
    ir,
  );

test("a card's text is the field named, else the first required long text, never one by its name", () => {
  const { ir, model } = texted("      description: text\n      story: markdown!\n");
  expect(cardText(model, undefined)).toMatchObject({ field: { name: "story" }, byRule: true });
  const named = textUx(ir, "{ text: description }");
  expect(named.diagnostics).toEqual([]);
  expect(cardText(model, named.ux?.pages.projects)).toMatchObject({
    field: { name: "description" },
    byRule: false,
  });
  expect(modelCardText(ir, named.ux, model)?.name).toBe("description");
  expect(cardText(model, textUx(ir, "{ text: false }").ux?.pages.projects)).toEqual({
    byRule: false,
  });
  // An optional note is no card's text by rule, whatever it is called.
  const optional = texted("      summary: text\n");
  expect(cardText(optional.model, undefined)).toEqual({ byRule: true });
});

test("a card's text is a long text of the model", () => {
  const { ir } = texted("      story: markdown!\n");
  const messages = (table: string) => textUx(ir, table).diagnostics.map((d) => d.message);
  expect(messages("{ text: name }")[0]).toContain("A card's text is a long text");
  expect(messages("{ text: stroy }")[0]).toContain('has no field named "stroy"');
});

test("setCardText sets a card's text, which follows a rename and goes with its field or type", () => {
  const spec = `smithable: 0.1
app: { name: Builder }
models:
  Project:
    fields:
      name: string!
      summary: text
pages:
  projects: { crud: Project }
`;
  const set = applyOperation({ spec, ux: "smithableUx: 0.1\n" }, "setCardText", {
    page: "projects",
    field: "summary",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toContain("text: summary");
  const project = { model: "Project", field: "summary" };
  const renamed = applyOperation(set.files, "renameField", {
    model: "Project",
    from: "summary",
    to: "about",
  });
  expect(renamed.ok && renamed.files.ux).toContain("text: about");
  const removed = applyOperation(set.files, "removeField", project);
  expect(removed.ok && removed.files.ux).not.toContain("text:");
  const long = applyOperation(set.files, "changeField", { ...project, type: "markdown" });
  expect(long.ok && long.files.ux).toContain("text: summary");
  const short = applyOperation(set.files, "changeField", { ...project, type: "string" });
  expect(short.ok && short.files.ux).not.toContain("text:");
  const byRule = applyOperation(set.files, "setCardText", { page: "projects" });
  expect(byRule.ok && byRule.files.ux).not.toContain("text:");
});

test("a field called none is a field like any other to a card's text (T5736)", () => {
  // The rule may pick it, a page may name it, and false is what shows no text.
  const { ir, model } = texted(
    "      none: text!\n      story: markdown\n",
    "  desk: { crud: Project }\n",
  );
  expect(cardText(model, undefined).field?.name).toBe("none");
  expect(cardText(model, textUx(ir, "{ text: none }").ux?.pages.projects)).toMatchObject({
    field: { name: "none" },
    byRule: false,
  });
  const off = textUx(ir, "{ text: false }");
  expect(off.diagnostics).toEqual([]);
  expect(cardText(model, off.ux?.pages.projects)).toEqual({ byRule: false });
  // The first list page that says anything decides for the lists elsewhere, no text too.
  expect(modelCardText(ir, off.ux, model)).toBeUndefined();

  const spec = `smithable: 0.1
app: { name: Builder }
models:
  Project:
    fields:
      name: string!
      none: text!
      story: markdown
pages:
  projects: { crud: Project }
  desk: { crud: Project }
`;
  const run = (files: ProjectFiles, op: string, args: OperationArgs) => {
    const done = applyOperation(files, op, args);
    if (!done.ok) throw new Error(done.message);
    return done.files;
  };
  // One list without a text, the other with the field: editing the field moves only the second.
  let files = run({ spec, ux: "smithableUx: 0.1\n" }, "setCardText", {
    page: "projects",
    noText: true,
  });
  files = run(files, "setCardText", { page: "desk", field: "none" });
  const texts = (from: ProjectFiles) => {
    const now = validateSpec({ path: "smithable.yml", text: from.spec }).ir as SpecIR;
    const { ux, diagnostics } = validateUx({ path: "smithable.ux.yml", text: from.ux ?? "" }, now);
    expect(diagnostics).toEqual([]);
    return [ux?.pages.projects?.cardText, ux?.pages.desk?.cardText];
  };
  expect(texts(files)).toEqual([false, "none"]);
  const field = { model: "Project", field: "none" };
  const renamed = run(files, "renameField", { model: "Project", from: "none", to: "about" });
  expect(texts(renamed)).toEqual([false, "about"]);
  const back = run(renamed, "renameField", { model: "Project", from: "about", to: "none" });
  expect(texts(back)).toEqual([false, "none"]);
  expect(texts(run(files, "removeField", field))).toEqual([false, undefined]);
  expect(texts(run(files, "changeField", { ...field, type: "string" }))).toEqual([
    false,
    undefined,
  ]);
  // The command's words, and both at once refused.
  const op = findOperation("setCardText") as AnyOperation;
  expect(parseOperationArgs(op, ["desk", "none"])).toEqual({ page: "desk", field: "none" });
  expect(parseOperationArgs(op, ["desk", "--no-text"])).toEqual({ page: "desk", noText: true });
  const both = applyOperation(files, "setCardText", { page: "desk", field: "none", noText: true });
  expect(both.ok ? "" : both.message).toContain("not both");
});

test("an upgrade writes a card's text only where its field's name decided it", () => {
  const empty = "smithableUx: 0.1\n";
  const { ir } = texted(
    "      story: markdown!\n      summary: text\n",
    "  drafts: { crud: Project }\n",
  );
  const { text, written } = writeCardTexts(empty, ir, undefined);
  expect(written).toEqual(["projects: text summary", "drafts: text summary"]);
  const now = validateUx({ path: "smithable.ux.yml", text }, ir);
  expect(now.diagnostics).toEqual([]);
  expect(writeCardTexts(text, ir, now.ux)).toEqual({ text, written: [] });
  // What the file says stays, and a text the rule still picks is not written.
  const said = textUx(ir, "{ text: false }").ux;
  expect(writeCardTexts(empty, ir, said).written).toEqual(["drafts: text summary"]);
  const required = texted("      summary: text!\n").ir;
  expect(writeCardTexts(empty, required, undefined)).toEqual({ text: empty, written: [] });
});
