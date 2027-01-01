import { emptyContent, validateAuth, validateSpec } from "@smithable/core";
import { describe, expect, test } from "vitest";
import { generateApp } from "../generate.js";
import { TEMPLATES } from "../templates.gen.js";
import { edit } from "./edit.js";
import { formatsFile, wordsFiles } from "./kit.js";

// An app with a landing page and sign-in, which gets every edited file.
const examples = import.meta.glob("../../../../examples/barbers/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const example = (name: string) => examples[`../../../../examples/barbers/${name}`] as string;

const spec = validateSpec({ path: "smithable.yml", text: example("smithable.yml") }).ir;
const auth = validateAuth({ path: "smithable.auth.yml", text: example("smithable.auth.yml") }).auth;
if (!spec || !auth) throw new Error("the barbers example is invalid");
const options = { smithableVersion: "0.0.0", auth };
const app = () => generateApp(spec, options);

describe("edit", () => {
  test("replaces the anchor and takes the new text literally", () => {
    expect(edit("a.ts", "one two one", "one", "$& $$")).toBe("$& $$ two $& $$");
    expect(edit("a.ts", "one two one", /one/, "$& $$")).toBe("$& $$ two one");
    expect(edit("a.ts", "same", "same", "same")).toBe("same");
  });

  test("throws when the anchor is absent, naming the file", () => {
    expect(() => edit("a.ts", "one", "two", "")).toThrow("a.ts has changed");
    expect(() => edit("a.ts", "one", /two/, "")).toThrow("a.ts has changed");
  });
});

// The edited template, what of its anchor changes, and what generates it.
const formats = () => formatsFile(spec);
const english = () => wordsFiles(["en"]);
const swedish = () => wordsFiles(["sv"]);
const anchors: [string, string, () => unknown][] = [
  ["src/kit/formats.ts", 'numbers: "point" };', formats],
  ["src/kit/words.ts", 'import { w as en } from "./words/en";', english],
  ["src/kit/words.ts", "export type Words = typeof en;", english],
  ["src/kit/words.ts", "const BY: Record<string, Words> = { en };", english],
  ["src/kit/words.ts", 'const MAIN = "en";', english],
  ["src/kit/words.ts", "const TEXTS: Record<string, Record<string, string>> = {};", english],
  ["src/kit/words/sv.ts", "import type { Words }", swedish],
  ["src/kit/words/sv.ts", "} satisfies Words;", swedish],
  ["src/kit/LandingLayout.tsx", "/* end-inverse-header */", app],
  ["src/styles.css", "/* end-inverse-header */", app],
  ["src/start.ts", "Server functions are what", app],
  ["src/start.ts", "requestMiddleware: [trace,", app],
  ["src/start.ts", 'import { traced } from "#/kit/trace.server";', app],
];

test.each(anchors)("a changed anchor in %s throws: %s", (path, anchor, generate) => {
  const templates = TEMPLATES as Record<string, string>;
  const original = templates[path] as string;
  expect(original).toContain(anchor);
  try {
    templates[path] = original.replaceAll(anchor, "changed");
    expect(generate).toThrow(`${path} has changed`);
  } finally {
    templates[path] = original;
  }
});

test("a translation with dollar signs reaches the app as written", () => {
  const chooser = wordsFiles(["en", "sv"], { sv: { Price: "$$ and $&" } }).at(-1)?.content;
  expect(chooser).toContain('"Price": "$$ and $&"');
});

test("an app in two languages with sign-in keeps the person's time", () => {
  const content = { ...emptyContent(), language: "en" as const, languages: ["sv" as const] };
  const start = generateApp(spec, { ...options, content }).find((f) => f.path === "src/start.ts");
  expect(start?.content).toContain(
    "requestMiddleware: [trace, listed, personTime, language, ownPages]",
  );
});
