import { humanize, parseFormula } from "@smithable/core";
import { expect, test } from "vitest";
import { formulaInWords } from "./formula-words.js";

const words = (source: string) =>
  formulaInWords(parseFormula(source), (name) => humanize(name).toLowerCase());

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
    "(the price if the rush, otherwise the fee), rounded to 2 decimals",
  );
  expect(words("ROUND(price, 0) + fee")).toBe(
    "(the price, rounded to a whole number) plus the fee",
  );
  expect(words('DATEADD(TODAY(), 1, "day")')).toBe("1 day from today");
  expect(words('DATEADD(issued, 30, "day")')).toBe("30 days after the issued");
  expect(words('DATEADD(IF(late, due, issued), 1, "day")')).toBe(
    "1 day after (the due if the late, otherwise the issued)",
  );
  expect(words('DATEADD(issued, IF(rush, 1, 7), "day")')).toBe(
    "the issued plus (1 if the rush, otherwise 7) days",
  );
  expect(words('DATEADD(TODAY(), wait, "day")')).toBe("today plus the wait days");
  expect(words("SUM(lines.amount)")).toBe("the total amount of its lines");
  expect(words("SUM(lines.total)")).toBe("the sum of the totals of its lines");
  expect(words("COUNT(orders)")).toBe("the number of its orders");
  expect(words("customer.creditLimit - total")).toBe(
    "the credit limit of the customer minus the total",
  );
});
