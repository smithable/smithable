import { LANGUAGE_DATA, LANGUAGES, type LanguageData } from "@smithable/core";
import { expect, test } from "vitest";
import { readDescription } from "./read-description.js";

const real = [...LANGUAGES];

// A made-up language, added where core keeps them before the places that read it are loaded.
(LANGUAGE_DATA as Record<string, LanguageData>).xx = {
  ...LANGUAGE_DATA.sv,
  name: "Xish",
  said: ["xish", "xiska"],
  shortWords: ["xa", "xo"],
  contactUs: "Xontact us",
};
(LANGUAGES as string[]).push("xx");
const { LANGUAGE_NAMES, languageNote, otherLanguages, textLanguage, writtenIn } = await import(
  "./language.js"
);
const { openButtons } = await import("./draft-access.js");

test("a description's language and its name in prompts read a language added in core", () => {
  expect(LANGUAGE_NAMES).toMatchObject({ en: "English", sv: "Swedish", xx: "Xish" });
  expect(writtenIn("xa booking xo studio xa calendar")).toBe("xx");
  expect(languageNote("xa booking xo studio xa calendar")).toContain("texts are in Xish");
  expect(textLanguage("A list.\n\nAnswers:\n- Which languages should the app be in? Xish")).toBe(
    "xx",
  );
  expect(otherLanguages("A shop in English and xiska", "en")).toEqual(["xx"]);
});

test("a button moved to a form has the added language's words", () => {
  const files = {
    spec: `smithable: 0.1
app: { name: Roofs }
models:
  Work:
    fields: { title: string! }
  Letter:
    fields: { text: string! }
pages:
  front:
    landing:
      hero:
        button: works
      contact:
        form: Letter
  works: { crud: Work }
  crew: { users: manage }
`,
    auth: `smithableAuth: 0.1
signIn: { providers: [email], selfSignUp: false }
defaultAccess: shared
roles:
  admin:
  member:
defaultRole: member
admins: [owner@roofs.example]
public:
  pages: [front]
  create: [Letter]
`,
    content: `smithableContent: 0.1
language: xx
pages:
  front:
    hero: { title: Roofs that last, button: See our work }
`,
  };
  expect(openButtons(files, []).content).toContain("Xontact us");
});

// read-description.ts imports nothing (scripts/bench-read.mjs runs it as it is), so it keeps the
// names itself: one it does not know is told here.
test.each(real.flatMap((code) => LANGUAGE_DATA[code].said))(
  "the description's reader knows the language name %s",
  (name) => {
    const { questions } = readDescription(`A booking app for our ${name} customers`);
    expect(questions.some((q) => q.about === "languages")).toBe(true);
  },
);
