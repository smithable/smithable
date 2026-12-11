import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

test("the text color's hint is shown once, beside its checkbox (T3007)", () => {
  const source = readFileSync(new URL("./LookEditor.tsx", import.meta.url), "utf8");
  expect(source.split("The text is one color on the background and the surfaces").length).toBe(2);
});
