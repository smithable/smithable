import { validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { draftProjectByOperations } from "./draft-operations.js";

type Steps = { op: string; args: Record<string, unknown> }[];
const op = (name: string, args: Record<string, unknown>) => ({ op: name, args });

const line = { order: "Order!", product: "Product!", quantity: "int! = 1", unitPrice: "money!" };
const { unitPrice, ...unpriced } = line;
/** A shop as first drafted: `lines` of its order line, and whether its orders are numbered. */
const shop = (lines: Record<string, string>, numbered = true): Steps => [
  op("setApp", { name: "Kringlan", currency: "SEK", timezone: "Europe/Stockholm" }),
  op("addModel", { model: "Product", fields: { name: "string!", price: "money!" } }),
  op("addModel", {
    model: "Order",
    fields: { number: "int!", name: "string!", wanted: "datetime!" },
  }),
  ...(numbered ? [sequence] : []),
  op("addModel", { model: "OrderLine", fields: lines }),
  op("addField", { model: "Order", field: "lines", type: "OrderLine[]" }),
  op("addPage", { page: "orders", model: "Order" }),
];
const sequence = op("setFieldRules", { model: "Order", field: "number", sequence: true });
const page = (name = "order") =>
  op("addOrderPage", { page: name, from: "Product", into: "Order", ask: ["name", "wanted"] });
const hours = (name = "order") => op("setOrder", { page: name, hours: "tue-sat 07:00-17:00" });

/** A draft from these answers, one a round, and what the model was asked. */
async function drafted(...answers: Steps[]) {
  const asked: string[] = [];
  const draft = await draftProjectByOperations({
    description: "A bakery where people order bread online.",
    providers: [
      {
        name: "fake",
        tier: "frontier",
        location: "eu",
        price: { input: 0, output: 0 },
        async complete({ user }) {
          asked.push(user);
          const text = JSON.stringify({ operations: answers[asked.length - 1] ?? [] });
          return { text, model: "fake", inputTokens: 1, outputTokens: 1 };
        },
      },
    ],
  });
  if (draft.kind !== "draft") throw new Error(draft.message);
  const spec = { path: "smithable.yml", text: draft.files["smithable.yml"] ?? "" };
  const orders = validateSpec(spec).ir?.pages.flatMap((p) =>
    p.pattern.kind === "order" ? [{ id: p.id, hours: !!p.pattern.hours }] : [],
  );
  const { dropped, assumptions } = draft;
  return { orders, dropped, assumptions, asked, spec: spec.text };
}

const NO_PRICE = "OrderLine needs one money field for the price when ordered (it has none).";
const NO_NUMBER = "Order needs a number counting up for the order page, the one customers say.";

test.each([
  [
    "no price on the line",
    shop(unpriced),
    NO_PRICE,
    op("addField", { model: "OrderLine", field: "unitPrice", type: unitPrice }),
  ],
  ["no number on the order", shop(line, false), NO_NUMBER, sequence],
])("an order page refused for %s is asked for again, and is there", async (_, first, why, mend) => {
  const made = await drafted([...first, page(), hours()], [mend, page(), hours()]);
  expect(made.asked[1]).toContain(why);
  expect(made.orders).toEqual([{ id: "order", hours: true }]);
  expect(made.dropped).toBeUndefined();
});

test.each([
  ["no price on the line", shop(unpriced), NO_PRICE],
  ["no number on the order", shop(line, false), NO_NUMBER],
])(
  "one still refused for %s is said once, in plain words, and the draft is kept",
  async (_, first, why) => {
    const again = [page(), hours()];
    const said = `The order page order, so customers cannot order there yet: ${why} Ask Smith to add it, with what it needs.`;
    const made = await drafted([...first, ...again], again, again, again, again);
    expect(made.orders).toEqual([]);
    expect(made.dropped).toEqual([said]);
    // The model answers with nothing, or without it.
    expect((await drafted([...first, ...again])).dropped).toEqual([said]);
    const without = await drafted(
      [...first, ...again],
      [op("setTheme", { preset: "street-food" })],
    );
    expect(without.dropped).toEqual([said]);
  },
);

test("an order page that comes under a new name is not said to be missing", async () => {
  const mend = op("addField", { model: "OrderLine", field: "unitPrice", type: unitPrice });
  const made = await drafted(
    [...shop(unpriced), page(), hours()],
    [mend, page("menu"), hours("menu")],
  );
  expect(made.orders).toEqual([{ id: "menu", hours: true }]);
  expect(made.dropped).toBeUndefined();
  // Two were asked for, and one came: the other is said.
  const one = await drafted([...shop(unpriced), page(), page("menu")], [mend, page("menu")]);
  expect(one.orders).toEqual([{ id: "menu", hours: false }]);
  expect(one.dropped).toEqual([expect.stringMatching(/^The order page order, so customers/)]);
});

test("the parts of an order page that never came are named, and those that came are not", async () => {
  const wrong = op("setOrder", { page: "order", hours: "tue-sat 07:00-17:00", group: "shelf" });
  const made = await drafted([...shop(line), page(), wrong], [hours()]);
  expect(made.orders).toEqual([{ id: "order", hours: true }]);
  expect(made.dropped).toEqual([
    expect.stringMatching(
      /^The groups of the order page order: .*shelf.* Ask Smith to set this\.$/,
    ),
  ]);
});

test("what the model leaves out when it mends the page is named, without a reason that has passed", async () => {
  const closed = op("setOrder", { ...hours().args, opening: "Opening" });
  const mend = op("addField", { model: "OrderLine", field: "unitPrice", type: unitPrice });
  const made = await drafted([...shop(unpriced), page(), closed], [mend, page(), hours()]);
  expect(made.orders).toEqual([{ id: "order", hours: true }]);
  expect(made.dropped).toEqual(["The closed days of the order page order. Ask Smith to set this."]);
});

test("a reason that still holds is said, and a part that was to be none is not missing", async () => {
  const mend = op("addField", { model: "OrderLine", field: "unitPrice", type: unitPrice });
  const wrong = op("setOrder", { page: "order", hours: "whenever", opening: "none" });
  const made = await drafted([...shop(unpriced), page(), wrong], [mend, page(), wrong]);
  expect(made.orders).toEqual([{ id: "order", hours: false }]);
  expect(made.dropped).toEqual([
    expect.stringMatching(/^The opening hours of the order page order: .*whenever.* Ask Smith/),
  ]);
});

test("one page that came stands in for one that was refused, and only for the same orders", async () => {
  const mend = op("addField", { model: "OrderLine", field: "unitPrice", type: unitPrice });
  const missing = (name: string) =>
    expect.stringMatching(new RegExp(`^The order page ${name}, so customers`));
  const two = await drafted(
    [...shop(unpriced), page(), page("menu")],
    [mend, page("checkout"), hours("checkout")],
  );
  expect(two.orders).toEqual([{ id: "checkout", hours: true }]);
  expect(two.dropped).toEqual([missing("menu")]);
  // The same products into other orders.
  const into = op("addOrderPage", { page: "stall", from: "Product", into: "Reservation" });
  const other = await drafted([...shop(line), into], [page("checkout")]);
  expect(other.orders).toEqual([{ id: "checkout", hours: false }]);
  expect(other.dropped).toEqual([missing("stall")]);
});

test("what was to go and is still there is said, and what the page has already is not", async () => {
  const closed = op("setOrder", { ...hours().args, opening: "Opening", lead: 60 });
  const set = (args: Record<string, unknown>) =>
    op("setOrder", { page: "order", group: "shelf", ...args });
  const dropped = async (...steps: Steps) =>
    (await drafted([...shop(line), page(), ...steps])).dropped;
  const groups = expect.stringMatching(/^The groups of the order page order: .*shelf/);
  expect(await dropped(closed, set({ hours: "none", lead: 0 }))).toEqual([
    groups,
    expect.stringMatching(
      /^The order page order still has this, which was to go: opening hours, earliest time\. .*shelf.* Ask Smith to change this\.$/,
    ),
  ]);
  // Never there, or there as it was asked for.
  expect(await dropped(set({ opening: "none", lead: 0, hours: "none" }))).toEqual([groups]);
  expect(await dropped(closed, set({ ...closed.args, group: "shelf" }))).toEqual([groups]);
  // Taken away by a later step.
  const gone = op("setOrder", { page: "order", opening: "none" });
  expect(await dropped(closed, set({ opening: "none" }), gone)).toEqual([groups]);
});

// A lead of an order page: set before, refused, set after, and what is said of it.
test.each([
  [undefined, 60, undefined, "lacks"],
  [undefined, 60, 60, undefined],
  [undefined, 60, 30, undefined],
  [60, 60, undefined, undefined],
  [30, 60, undefined, "lacks"],
  [30, 60, 60, undefined],
  [30, 60, 0, "lacks"],
  [undefined, 0, undefined, undefined],
  [undefined, 0, 30, "keeps"],
  [30, 0, undefined, "keeps"],
  [30, 0, 45, "keeps"],
  [30, 0, 0, undefined],
])("a lead of %s, then %s refused, then %s: %s", async (before, refused, later, said) => {
  const lead = (value: number | undefined, more = {}) =>
    value === undefined ? [] : [op("setOrder", { page: "order", lead: value, ...more })];
  const first = [...shop(line), page(), ...lead(before), ...lead(refused, { group: "shelf" })];
  // In the same answer, and in the next.
  for (const answers of [[[...first, ...lead(later)]], [first, lead(later)]]) {
    const { dropped = [] } = await drafted(...answers);
    const of = dropped.filter((text) => text.includes("earliest time"));
    expect(of.map((text) => (text.includes("which was to go") ? "keeps" : "lacks"))).toEqual(
      said ? [said] : [],
    );
  }
});

test("an argument that makes no sense is named like any other", async () => {
  const texts = (value: unknown) => op("setTexts", { texts: value });
  const made = await drafted([...shop(line), page(), texts(null), texts("none")]);
  expect(made.orders).toHaveLength(1);
  expect(made.dropped?.every((said) => said.startsWith("setTexts: "))).toBe(true);
});

test("any other step that an accepted answer was without is named, unless a later one did it", async () => {
  const filters = (...fields: string[]) => op("setFilters", { page: "orders", fields });
  const made = await drafted([...shop(line), page(), filters("shelf")]);
  expect(made.asked).toHaveLength(1);
  expect(made.dropped).toEqual([expect.stringMatching(/^setFilters orders: .*shelf/)]);
  const mended = await drafted([...shop(line), page(), filters("shelf"), filters("wanted")]);
  expect(mended.dropped).toBeUndefined();
  // Another step on the same page, or the same field, is not the one that was refused.
  const other = op("setSortable", { page: "orders", fields: ["wanted"] });
  expect((await drafted([...shop(line), page(), filters("shelf"), other])).dropped).toHaveLength(1);
  const rule = op("setFieldRules", { model: "Order", field: "name", sequence: true });
  const longer = op("setFieldRules", { model: "Order", field: "name", unique: "true" });
  expect((await drafted([...shop(line), page(), rule, longer])).dropped).toEqual([
    expect.stringMatching(/^setFieldRules Order\.name: /),
  ]);
});

test("closed days that the draft tells of in its own sentence are not named again", async () => {
  const log = op("addModel", {
    model: "Opening",
    fields: { state: "open | closed", from: "datetime!", until: "datetime", note: "text" },
  });
  const closed = (model: string) => op("setOrder", { page: "order", opening: model });
  const told = await drafted([...shop(line), page(), log, closed("Opening")]);
  expect(told.assumptions?.[0]?.chosen).toMatch(/^Closed days do not stop orders/);
  expect(told.dropped).toBeUndefined();
  // A model of another shape is not told of there.
  const other = op("addModel", { model: "Closure", fields: { day: "date!", reason: "text" } });
  const named = await drafted([...shop(line), page(), other, closed("Closure")]);
  expect(named.assumptions).toBeUndefined();
  expect(named.dropped).toEqual([
    "The closed days of the order page order: Closure is there already, and customers would read its notes. Ask Smith to set this.",
  ]);
  // Nor where the sentence is about another model.
  const both = await drafted([...shop(line), page(), log, other, closed("Closure")]);
  expect(both.assumptions?.[0]?.chosen).toMatch(/openings/);
  expect(both.dropped).toEqual(named.dropped);
});

test("what a round after the kept draft was refused is not named, whatever is added at the end", async () => {
  const opens = op("setPublic", { pages: ["order"], read: ["Product"], create: ["OrderLine"] });
  const opening = op("setOrder", { page: "order", opening: "Opening" });
  const more = op("addField", { model: "Product", field: "about", type: "text" });
  const wrong = op("setOrder", { page: "order", group: "shelf" });
  const made = await drafted([...shop(line), page(), opening, opens], [more, wrong]);
  // The second answer made it no better; the closed days are taken off the page at the end.
  expect(made.asked.length).toBeGreaterThan(1);
  expect(made.spec).not.toContain("about:");
  expect(made.assumptions?.[0]?.chosen).toMatch(/^Closed days do not stop orders/);
  expect(made.dropped).toBeUndefined();
});
