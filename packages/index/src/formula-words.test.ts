import { humanize, parseFormula } from "@smithable/core";
import { expect, test } from "vitest";
import { formulaInWords } from "./formula-words.js";

/** The fields that are yes/no; the rest are read as money. */
const YES_NO = ["rush", "late", "paid", "packed"];

const words = (source: string) =>
  formulaInWords(
    parseFormula(source),
    (name) => humanize(name).toLowerCase(),
    (name) => ({ kind: "scalar", name: YES_NO.includes(name) ? "bool" : "money" }),
  );

test("formulas read as plain words", () => {
  expect(words("quantity * unitPrice")).toBe("the quantity times the unit price");
  expect(words("(price - discount) * quantity")).toBe(
    "(the price minus the discount) times the quantity",
  );
  expect(words('IF(AND(method = "standard", total > 100), 0, 5)')).toBe(
    "0 if the method is “standard” and the total is more than 100, otherwise 5",
  );
  expect(words("ROUND(quantity * price, 2)")).toBe(
    "the quantity times the price, rounded to 2 decimals",
  );
  expect(words("ROUND(IF(rush, price, fee), 2)")).toBe(
    "(the price if rush is yes, otherwise the fee), rounded to 2 decimals",
  );
  expect(words("ROUND(price, 0) + fee")).toBe(
    "(the price, rounded to a whole number) plus the fee",
  );
  expect(words('DATEADD(TODAY(), 1, "day")')).toBe("1 day from today");
  expect(words('DATEADD(issued, 30, "day")')).toBe("30 days after the issued");
  expect(words('DATEADD(IF(late, due, issued), 1, "day")')).toBe(
    "1 day after (the due if late is yes, otherwise the issued)",
  );
  expect(words('DATEADD(issued, IF(rush, 1, 7), "day")')).toBe(
    "the issued plus (1 if rush is yes, otherwise 7) days",
  );
  expect(words('DATEADD(TODAY(), wait, "day")')).toBe("today plus the wait days");
  expect(words("SUM(lines.amount)")).toBe("the total amount of its lines");
  expect(words("SUM(lines.total)")).toBe("the sum of the totals of its lines");
  expect(words("COUNT(orders)")).toBe("the number of its orders");
  expect(words("customer.creditLimit - total")).toBe(
    "the credit limit of the customer minus the total",
  );
});

test("a yes/no field standing alone as a condition is said to be yes", () => {
  expect(words("IF(rush, price, fee)")).toBe("the price if rush is yes, otherwise the fee");
  expect(words("AND(paid, packed)")).toBe("paid is yes and packed is yes");
  expect(words("IF(OR(rush, total > 100), 0, 5)")).toBe(
    "0 if rush is yes or the total is more than 100, otherwise 5",
  );
  // Compared, negated, given as a result or of another type: the words as before.
  expect(words("IF(rush = FALSE, price, fee)")).toBe(
    "the price if the rush is no, otherwise the fee",
  );
  expect(words("NOT(rush)")).toBe("not the rush");
  expect(words("ISBLANK(dueOn)")).toBe("the due on is empty");
  expect(words("IF(total > 100, paid, packed)")).toBe(
    "the paid if the total is more than 100, otherwise the packed",
  );
});
