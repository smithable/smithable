import type { AuthIR } from "@smithable/core";
import { expect, test } from "vitest";
import { improvementLines, improvements } from "./improvements.js";

const kept = (...checks: unknown[]) => JSON.stringify({ version: 1, checks });
const check = (name: string, before: unknown, after: unknown, mark = "improved") => ({
  check: name,
  mark,
  before,
  after,
  text: "a kept sentence, never shown",
});
const auth = (create: string[], signIn: unknown = "none") =>
  ({ signIn, public: { pages: [], read: [], create, readWhere: {} } }) as unknown as AuthIR;

test("what got better is told in two parts with its figures, and what the app can do apart", () => {
  const parts = improvements(
    kept(
      check("contrast", 14, 0),
      check("hero", 0, 1),
      check("pictures", 2_400_000, 180_000),
      check("pages", 0, 0),
      check("titleSizes", 3, 1),
      check("bodySize", 14, 16),
      check("leading", 1.2000001, 1.625),
      check("darkMode", 0, 2),
    ),
    auth(["Enquiry"], { methods: ["email"] }),
  );
  expect(parts).toEqual([
    {
      title: "Better on the pages compared, and you can see it",
      lines: [
        "A clear start: the first screen has a title with a button; your site's lacked one or both.",
        "Even headings: the same kind of heading came in up to 3 sizes on your site, now in one.",
        "Larger text to read: 14 pixels on your site, 16 now.",
        "More air between the lines: 1.2 times the text's size on your site, 1.63 now.",
        "A dark mode for those who prefer one: your site had none.",
      ],
    },
    {
      title: "Better on the pages compared, though not seen at once",
      lines: [
        "Text that stands out from its background: 14 texts were hard to read on your site, none now.",
        "Lighter pictures: the heaviest was 2344 KB on your site, 176 KB now.",
      ],
    },
    {
      title: "What your new site can do",
      lines: [
        "You can change every text and picture in Studio, or by asking Smith.",
        "What visitors send with the app's forms is kept in the app.",
        "People can sign in.",
      ],
    },
  ]);
  for (const { lines } of parts ?? []) expect(lines.length).toBeLessThanOrEqual(5);
  expect(improvementLines(parts ?? [])).toContain(
    "What your new site can do:\n  - You can change every text",
  );
});

test("only an improved check with both figures is told, and a check that is missing is borne", () => {
  const parts = improvements(
    kept(
      check("contrast", 1, 0),
      check("titleSizes", 1, 1, "already passed"),
      check("bodySize", 16, 14, "regressed"),
      check("leading", 1.1, 1.2, "still failing"),
      check("darkMode", null, 1),
      check("somethingNew", 1, 2),
      null,
    ),
    auth([]),
  );
  expect(parts).toEqual([
    {
      title: "Better on the pages compared, though not seen at once",
      lines: [
        "Text that stands out from its background: 1 text was hard to read on your site, none now.",
      ],
    },
    {
      title: "What your new site can do",
      lines: ["You can change every text and picture in Studio, or by asking Smith."],
    },
  ]);
});

test("nothing is told without a file, with one that cannot be read, or when nothing got better", () => {
  for (const text of [
    undefined,
    "",
    "{",
    "null",
    "[]",
    '{"checks":"x"}',
    kept(),
    kept(check("contrast", 0, 0, "already passed")),
    kept(check("contrast", "4", 0)),
  ])
    expect(improvements(text, undefined), text).toBeUndefined();
});

test("a part shows five lines, the rest behind All improvements", () => {
  const parts =
    improvements(
      kept(
        check("contrast", 14, 0),
        check("pictures", 2_400_000, 180_000),
        check("sideways", 120, 0),
        check("menu", 1, 0),
        check("targets", 1, 0),
        check("phoneText", 13, 16),
      ),
      undefined,
    ) ?? [];
  const [hidden] = parts;
  expect(hidden?.lines).toHaveLength(5);
  expect(hidden?.lines).toContain(
    "Easier to tap on a phone: 1 link, button or field was too small on your site, none now.",
  );
  const heavy = improvements(kept(check("pictures", 8 * 1024 * 1024 + 1, 180_000)), undefined);
  expect(heavy?.[0]?.lines).toEqual([
    "Lighter pictures: the heaviest was over 8192 KB on your site, 176 KB now.",
  ]);
  expect(hidden?.more).toEqual(["Larger text on a phone: 13 pixels on your site, 16 now."]);
  expect(improvementLines(parts)).toContain("  1 more in Studio, under All improvements.\n");
});
