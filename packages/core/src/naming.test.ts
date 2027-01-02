import { expect, test } from "vitest";
import {
  article,
  camel,
  humanize,
  kebab,
  listed,
  lowerLabel,
  pascal,
  plural,
  several,
  snake,
  words,
} from "./naming.js";

test.each([
  ["creditLimit", ["credit", "limit"]],
  ["ClassType", ["class", "type"]],
  ["class-types", ["class", "types"]],
  ["invoice_lines", ["invoice", "lines"]],
  ["VATNumber", ["vat", "number"]],
])("words(%s)", (input, expected) => {
  expect(words(input)).toEqual(expected);
});

test("conversions", () => {
  expect(humanize("creditLimit")).toBe("Credit limit");
  expect(humanize("class-types")).toBe("Class types");
  expect(camel("class-types")).toBe("classTypes");
  expect(pascal("my-bookings")).toBe("MyBookings");
  expect(kebab("ClassType")).toBe("class-type");
  expect(snake("InvoiceLine")).toBe("invoice_line");
});

test.each([
  ["Customer", "Customers"],
  ["ClassType", "ClassTypes"],
  ["Category", "Categories"],
  ["Day", "Days"],
  ["Address", "Addresses"],
  ["Box", "Boxes"],
  ["Match", "Matches"],
  ["Loaf", "Loafs"],
])("plural(%s)", (input, expected) => {
  expect(plural(input)).toBe(expected);
});

test.each([
  ["Loaf", "Loaves"],
  ["Sourdough loaf", "Sourdough loaves"],
  ["Leaf", "Leaves"],
  ["Shelf", "Shelves"],
  ["Bookshelf", "Bookshelves"],
  ["Knife", "Knives"],
  ["Half", "Halves"],
  ["Wife", "Wives"],
  ["Midwife", "Midwives"],
  ["Chef", "Chefs"],
  ["Contact Person", "Contact People"],
  ["Time off", "Times off"],
])("several(%s)", (input, expected) => {
  expect(several(input)).toBe(expected);
});

// Words as a person reads them. The last row is today's: `plural` names tables in apps that
// exist, so it stays as it is.
test.each([
  [article, "unit", "a unit"],
  [article, "hour", "an hour"],
  [article, "honest answer", "an honest answer"],
  [article, "usage", "a usage"],
  [article, "usher", "an usher"],
  [lowerLabel, "VAT rate", "VAT rate"],
  [lowerLabel, "Vat rate", "VAT rate"],
  [lowerLabel, "Credit limit", "credit limit"],
  [plural, "quiz", "quizes"],
])("%o of %s", (helper, input, expected) => {
  expect(helper(input)).toBe(expected);
});

test("listed", () => {
  expect(listed([])).toBe("");
  expect(listed(["a"])).toBe("a");
  expect(listed(["a", "b"])).toBe("a and b");
  expect(listed(["a", "b", "c"])).toBe("a, b and c");
  expect(listed(["a", "b", "c"], "or")).toBe("a, b or c");
});
