import { expect, test } from "vitest";
import source from "../../../packages/look-editor/src/LookEditor.tsx?raw";

test("the look editor shows the text color's hint once, beside its checkbox (T3007)", () => {
  expect(source.split("The text is one color on the background and the surfaces").length).toBe(2);
});
