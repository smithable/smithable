import { afterEach, expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { formatsOf } from "./formats.js";
import type { SpecIR } from "./ir.js";
import type { LanguageData } from "./languages/language.js";
import { sv } from "./languages/sv.js";
import { LANGUAGE_DATA, LANGUAGES, REQUEST_WORDS } from "./languages.js";
import { validateSpec } from "./spec.js";

// One place for a language: languages/<code>.ts holds what every other place reads, so a new one
// is data. Each part a language has nothing for fails here by its name.
type Parts = Record<string, unknown>;
const grouped = (value: unknown): value is Parts =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** Every part a language has, by its path, as Swedish has them; the search's words are one part. */
const PARTS = Object.entries(sv).flatMap(([part, value]) =>
  part !== "searchWords" && grouped(value)
    ? Object.keys(value).map((key) => `${part}.${key}`)
    : [part],
);

const said = (value: unknown): boolean =>
  typeof value === "string"
    ? value.trim() !== ""
    : Array.isArray(value)
      ? value.length > 0 && value.every(said)
      : grouped(value) && Object.keys(value).length > 0 && Object.values(value).every(said);

/** The parts a language has nothing for. */
const missing = (data: object | undefined) =>
  PARTS.filter(
    (path) =>
      !said(
        path.split(".").reduce<unknown>((at, key) => (grouped(at) ? at[key] : undefined), data),
      ),
  );

test.each(LANGUAGES)("%s has every part a language needs", (language) => {
  // The docs are in English, so the search needs no other words for an English one.
  expect(missing(LANGUAGE_DATA[language])).toEqual(language === "en" ? ["searchWords"] : []);
});

test("a language added with nothing for a part is told which", () => {
  expect(PARTS).toEqual([
    "name",
    "ownName",
    "said",
    "shortWords",
    "numbers",
    "window.title",
    "window.from",
    "window.until",
    "contactUs",
    "requests.openers",
    "requests.verbs",
    "rights.who",
    "rights.ask",
    "rights.verbs",
    "rights.self",
    "searchWords",
  ]);
  expect(missing({})).toEqual(PARTS);
  // Left out or left empty, each alone.
  for (const path of PARTS)
    for (const nothing of [undefined, "", [], [""], {}]) {
      const [part = "", key] = path.split(".");
      const whole = sv as unknown as Parts;
      const value = key ? { ...(whole[part] as Parts), [key]: nothing } : nothing;
      expect(missing({ ...whole, [part]: value }), path).toEqual([path]);
    }
});

const added = LANGUAGE_DATA as Record<string, LanguageData>;
afterEach(() => {
  delete added.xx;
  if ((LANGUAGES as string[]).at(-1) === "xx") LANGUAGES.pop();
});

test("the formats and a show window's words read a language added there", () => {
  added.xx = { ...sv, numbers: "comma", window: { title: "Xow", from: "Xrom", until: "Xuntil" } };
  (LANGUAGES as string[]).push("xx");
  const spec = `smithable: 0.1
app: { name: Cinema }
models:
  Film:
    fields:
      title: string!
pages:
  films: { crud: Film }
`;
  const { app } = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  expect(formatsOf(app, "xx" as "sv").numbers).toEqual({
    value: "comma",
    reason: "from language xx",
  });
  const content = "smithableContent: 0.1\nlanguage: xx\nmodels:\n  Film: { pluralLabel: Xilms }\n";
  const on = applyOperation({ spec, content }, "setWindow", { model: "Film", window: true });
  if (!on.ok) throw new Error(on.message);
  for (const word of ["Xow", "Xrom", "Xuntil"]) expect(on.files.content).toContain(word);
});

test("a language written by hand that there is not is refused as the file's error, not a crash", () => {
  const spec =
    "smithable: 0.1\napp: { name: Cinema }\nmodels:\n  Film:\n    fields: { title: string! }\npages:\n  films: { crud: Film }\n";
  const content = "smithableContent: 0.1\nlanguage: xx\n";
  const on = applyOperation({ spec, content }, "setWindow", { model: "Film", window: true });
  expect(on.ok ? "applied" : on.message).toBe(
    "smithable.content.yml had errors before this change; fix them first.",
  );
});

test("Finnish requests are recognised before the kit has words in Finnish", () => {
  expect(REQUEST_WORDS.some((words) => words.verbs.includes("lisää"))).toBe(true);
});
