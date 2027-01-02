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
  return { orders, dropped: draft.dropped, assumptions: draft.assumptions, asked };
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
});
