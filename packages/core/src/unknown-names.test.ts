import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { validateSpec } from "./spec.js";
import { nearOrNames } from "./suggest.js";

const spec = `smithable: 0.1
app: { name: Stock }
models:
  Item: { fields: { name: string!, note: text } }
  Shelf: { fields: { label: string! } }
pages:
  items: { crud: Item }
  shelves: { crud: Shelf }
`;

/** The hint of what an operation on the app is refused with. */
function refusal(op: string, args: Record<string, unknown>) {
  const result = applyOperation({ spec }, op, args);
  if (result.ok) throw new Error(`not refused: ${result.description}`);
  return result.hint ?? result.diagnostics[0]?.hint;
}

/** The hint of the one problem of the spec with `from` written as `to`. */
function problem(from: string, to: string) {
  const { diagnostics } = validateSpec({ path: "smithable.yml", text: spec.replace(from, to) });
  return diagnostics.find((d) => d.severity === "error")?.hint;
}

test("a near name is suggested, or else the names are listed", () => {
  expect(nearOrNames("Itme", ["Item", "Shelf"], "models")).toBe('Did you mean "Item"?');
  expect(nearOrNames("Order", ["Item", "Shelf"], "models")).toBe("The models: Item, Shelf.");
  expect(nearOrNames("Order", [], "models")).toBeUndefined();
  const many = Array.from({ length: 13 }, (_, i) => `Model${i}`);
  expect(nearOrNames("Order", new Set(many), "models")).toBe(
    `The models: ${many.slice(0, 10).join(", ")} and 3 more.`,
  );
});

test("an unknown model is told what there is, by the check and by an operation", () => {
  expect(problem("crud: Item", "crud: Order")).toBe("The models: User, Item, Shelf.");
  expect(refusal("addField", { model: "Order", field: "x", type: "string" })).toBe(
    "The models: Item, Shelf.",
  );
});

test("an unknown page is told what there is, by the check and by an operation", () => {
  const menu = "pages:\n";
  expect(problem(menu, `siteNavigation: [customers]\n${menu}`)).toBe("The pages: items, shelves.");
  expect(refusal("setFilters", { page: "customers", fields: ["name"] })).toBe(
    "The pages: items, shelves.",
  );
});

test("an unknown field is told what there is, by the check and by an operation", () => {
  expect(problem("crud: Item }", "crud: Item, search: [price] }")).toBe(
    "The fields of Item: name, note.",
  );
  expect(refusal("removeField", { model: "Item", field: "price" })).toBe(
    "The fields of Item: name, note.",
  );
});

test("a removal that leaves a name behind gets no list to pick another from", () => {
  const menu = spec.replace("pages:\n", "siteNavigation: [shelves]\npages:\n");
  const result = applyOperation({ spec: menu }, "editSpec", {
    text: menu.replace("  shelves: { crud: Shelf }\n", ""),
  });
  if (result.ok) throw new Error(`not refused: ${result.description}`);
  expect(result.diagnostics).toMatchObject([{ code: "unknown-page" }]);
  expect(result.diagnostics[0]?.hint).toBeUndefined();
});

test("an example's unknown model is offered only models that have a formula", () => {
  const priced = spec.replace(
    "note: text",
    "note: text, price: int, total: { type: int, formula: price * 2 }",
  );
  const result = applyOperation({ spec: priced }, "addFormulaExample", {
    of: "field:Order.total",
    input: { price: 1 },
    expected: 2,
  });
  if (result.ok) throw new Error(`not refused: ${result.description}`);
  expect(result.hint).toBe("The models: Item.");
});

test("a section is not offered as the place for itself", () => {
  const home = spec.replace("pages:\n", "pages:\n  home: { route: /, landing: { hero: {} } }\n");
  const result = applyOperation({ spec: home }, "addSection", {
    page: "home",
    section: "story",
    text: true,
    before: "stroy",
  });
  if (result.ok) throw new Error(`not refused: ${result.description}`);
  expect(result.hint).toBe("The sections of home to place it by: hero.");
  expect(result.plain).not.toContain("Story");
});
