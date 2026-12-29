import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

/**
 * The size budget of the app kit (docs/ARCHITECTURE.md §6.3): the most lines each file of src/kit/
 * may have. Fixed caps leave room for ordinary edits. A part that outgrows its cap gets a higher
 * number in its own kit-size JSON file, with the reason there. Not counted: the kit's own tests, and the words
 * (src/kit/words/), which grow with what the app can say.
 */
const limits = import.meta.glob("./kit-size/**/*.json", {
  query: "?raw",
  import: "default",
  eager: true,
});
const LINES = Object.fromEntries(
  Object.entries(limits).map(([path, text]) => [
    path.slice("./kit-size/".length, -5),
    (JSON.parse(text) as { limit: number }).limit,
  ]),
);

const KIT = "src/kit/";
const HERE = "packages/adapter-tanstack/src/kit-size";

/** What does not fit the budget, each with the number to change. */
function overBudget(templates: Record<string, string>, budget: Record<string, number>): string[] {
  const sizes = new Map(
    Object.entries(templates)
      .filter(([path]) => path.startsWith(KIT))
      .map(([path, source]) => [path.slice(KIT.length), source.split("\n").length - 1] as const)
      .filter(([part]) => !part.startsWith("words/") && !part.endsWith(".test.ts")),
  );
  const grown = [...sizes].flatMap(([part, lines]) => {
    const most = budget[part];
    if (most === undefined)
      return [`${part} has no number: add ${HERE}/${part}.json with limit ${lines}`];
    if (lines <= most) return [];
    return [
      `${part} has ${lines} lines, over its ${most}: make it smaller, or change the limit in ${HERE}/${part}.json to ${lines} and say why`,
    ];
  });
  const gone = Object.keys(budget)
    .filter((part) => !sizes.has(part))
    .map((part) => `${part} is not in the kit: remove ${HERE}/${part}.json`);
  return [...grown, ...gone];
}

test("no part of the kit is larger than its number", () => {
  for (const [part, limit] of Object.entries(LINES)) {
    expect(Number.isSafeInteger(limit) && limit > 0, part).toBe(true);
  }
  expect(overBudget(TEMPLATES, LINES)).toEqual([]);
});

test("a part past its number fails and names the number to change", () => {
  const kit = { "src/kit/Card.tsx": "one\ntwo\nthree\n" };
  expect(overBudget(kit, { "Card.tsx": 3 })).toEqual([]);
  expect(overBudget(kit, { "Card.tsx": 4 })).toEqual([]);
  expect(overBudget(kit, { "Card.tsx": 2 })).toEqual([
    `Card.tsx has 3 lines, over its 2: make it smaller, or change the limit in ${HERE}/Card.tsx.json to 3 and say why`,
  ]);
});

test("a new part needs a number, and a removed one leaves none behind", () => {
  expect(overBudget({ "src/kit/New.tsx": "one\n" }, { "Old.tsx": 5 })).toEqual([
    `New.tsx has no number: add ${HERE}/New.tsx.json with limit 1`,
    `Old.tsx is not in the kit: remove ${HERE}/Old.tsx.json`,
  ]);
});

test("the words, the kit's tests and files outside the kit are not counted", () => {
  const others = {
    "src/kit/words/en.ts": "a\n",
    "src/kit/speech.test.ts": "a\n",
    "src/start.ts": "a\n",
  };
  expect(overBudget(others, {})).toEqual([]);
});
