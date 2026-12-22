import { expect, test } from "vitest";
import { dropUnused, withoutComments } from "./shared.js";

test("comments go, code stays, and odd text is read once from start to end", () => {
  expect(withoutComments("a /* b */ c\n  // d\ne // f\n/** g\n * h */i\n")).toBe(
    "a  c\ne // f\ni\n",
  );
  // One that never ends is no comment.
  expect(withoutComments("a /* b */ c /* d")).toBe("a  c /* d");
  // Each start looked for its end through all the rest, over and over.
  const odd = `/*${"a/*".repeat(200_000)}`;
  const since = performance.now();
  expect(withoutComments(odd)).toBe(odd);
  expect(performance.now() - since).toBeLessThan(1000);
});

test("an import only a comment names is dropped", () => {
  const text = 'import { and, eq } from "drizzle-orm";\n// and so on\n/* and more */\neq(1, 1);\n';
  expect(dropUnused(text, ["and", "eq"])).toBe(
    'import { eq } from "drizzle-orm";\n// and so on\n/* and more */\neq(1, 1);\n',
  );
});
