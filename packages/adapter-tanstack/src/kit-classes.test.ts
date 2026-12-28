import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

/** The arguments of each cn(...) call in a source, by its parentheses. */
function cnCalls(source: string): string[] {
  return [...source.matchAll(/\bcn\(/g)].map(({ index }) => {
    let depth = 0;
    let end = index + 2;
    do {
      if (source[end] === "(") depth++;
      if (source[end] === ")") depth--;
      end++;
    } while (depth > 0 && end < source.length);
    return source.slice(index, end);
  });
}

// tailwind-merge takes a font size to set the line height too, so it drops a leading- class that
// stands before one: the landing titles stood at 1.5 for it.
test("no cn() in the kit sets a line height before a font size", () => {
  const LOST = /[\s"'`]leading-[\s\S]*[\s"'`]text-(\[(calc|[\d.])|(xs|sm|base|lg|\d?xl)\b)/;
  expect(LOST.test('cn("leading-tight", "text-[calc(2rem*2)]")')).toBe(true);
  const lost = Object.entries(TEMPLATES).flatMap(([path, source]) =>
    cnCalls(source)
      .filter((call) => LOST.test(call))
      .map((call) => `${path}: ${call.slice(0, 120)}`),
  );
  expect(lost).toEqual([]);
});
