import { test } from "vitest";
import { cases, checkCases } from "./option-sheet.mjs";

test("the option sheet has exactly one case per registered look and font", () => {
  checkCases(cases);
});
