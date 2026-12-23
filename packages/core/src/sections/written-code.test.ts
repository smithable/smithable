import { expect, test } from "vitest";
import { renamedPath } from "./written-code.js";

test("a renamed action's file keeps its folder and its ending", () => {
  const folder = "src/custom/actions";
  expect(renamedPath(`${folder}/send-offer.ts`, "mailOffer")).toBe(`${folder}/mail-offer.ts`);
  expect(renamedPath(`${folder}/send-offer.test.ts`, "mailOffer")).toBe(
    `${folder}/mail-offer.test.ts`,
  );
  // An action called "test": its code, not the test beside it.
  expect(renamedPath(`${folder}/test.ts`, "mailOffer")).toBe(`${folder}/mail-offer.ts`);
  expect(renamedPath("x.ts", "mailOffer")).toBe("mail-offer.ts");
  expect(renamedPath(`${folder}/send-offer.md`, "mailOffer")).toBe(`${folder}/send-offer.md`);
});

test("a long odd path is read once from start to end", () => {
  // Each start looked for the ending through all the rest, over and over.
  const dots = ".".repeat(100_000);
  const since = Date.now();
  expect(renamedPath(dots, "mailOffer")).toBe(dots);
  expect(renamedPath(`src/${dots}.ts`, "mailOffer")).toBe("src/mail-offer.ts");
  expect(Date.now() - since).toBeLessThan(1000);
});
