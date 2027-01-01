import { expect, test } from "vitest";
import { parse } from "yaml";
import { applyOperation, translationPath } from "./apply.js";
import {
  type ContentIR,
  textPaths,
  textsToTranslate,
  translationMap,
  validateContent,
} from "./content.js";
import type { SpecIR } from "./ir.js";
import { validateSpec } from "./spec.js";

const raw = import.meta.glob("../../../examples/crm/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const file = (name: string) => raw[`../../../examples/crm/${name}`] as string;
const files = {
  spec: file("smithable.yml"),
  auth: file("smithable.auth.yml"),
  content: file("smithable.content.yml"),
};
const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir as SpecIR;

test("addLanguage lists the language and writes its file with every text to fill in", () => {
  const added = applyOperation(files, "addLanguage", { language: "sv" });
  if (!added.ok) throw new Error(added.message);
  expect(added.files.content).toMatch(/^languages:(\n {2}- sv| \[sv\])$/m);
  // The derived texts too: what the app says from names, in Swedish once filled in.
  expect(added.files.translations?.sv).toMatch(/ {6}creditLimit:\n(?: {8}.*\n)* {8}label: ""/);
  const sv = added.files.translations?.sv ?? "";
  expect(sv).toContain("smithableContent: 0.1");
  expect(sv).not.toMatch(/^language:/m);
  // Every text there, empty: shown in the app's language until filled in.
  const content = validateContent(
    { path: "smithable.content.yml", text: added.files.content ?? "" },
    ir,
  ).content as ContentIR;
  const read = validateContent({ path: translationPath("sv"), text: sv }, ir, {
    of: content,
    language: "sv",
  });
  expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(read.diagnostics.map((d) => d.code)).toContain("text-untranslated");
  // The app's own language, or one it has, is refused.
  expect(applyOperation(files, "addLanguage", { language: "en" })).toMatchObject({ ok: false });
  expect(applyOperation(added.files, "addLanguage", { language: "sv" })).toMatchObject({
    ok: false,
  });
});

test("setText --language writes the language's file; a rename follows into it; removeLanguage takes it away", () => {
  const added = applyOperation(files, "addLanguage", { language: "sv" });
  if (!added.ok) throw new Error(added.message);
  const set = applyOperation(added.files, "setText", {
    path: ["models", "Customer", "fields", "creditLimit", "label"],
    text: "Kreditgräns",
    language: "sv",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.translations?.sv).toContain("label: Kreditgräns");
  expect(set.files.content).not.toContain("Kreditgräns");
  const renamed = applyOperation(set.files, "renameField", {
    model: "Customer",
    from: "creditLimit",
    to: "limit",
  });
  if (!renamed.ok) throw new Error(renamed.message);
  expect(renamed.files.translations?.sv).toMatch(/ {6}limit:\n(?: {8}.*\n)* {8}label: Kreditgräns/);
  expect(renamed.files.translations?.sv).not.toContain("creditLimit");
  // A language the app is not in.
  expect(
    applyOperation(files, "setText", {
      path: ["pages", "customers", "title"],
      text: "Kunder",
      language: "sv",
    }),
  ).toMatchObject({ ok: false, message: expect.stringContaining("addLanguage sv") });
  const removed = applyOperation(set.files, "removeLanguage", { language: "sv" });
  if (!removed.ok) throw new Error(removed.message);
  expect(removed.files.content).not.toContain("languages:");
  expect(removed.files.translations).toBeUndefined();
  expect(removed.removed).toEqual([translationPath("sv")]);
});

test("a language file says any text the app shows, never one of a name the spec does not have", () => {
  const content = validateContent({ path: "smithable.content.yml", text: files.content }, ir)
    .content as ContentIR;
  const read = (text: string) =>
    validateContent({ path: translationPath("sv"), text }, ir, { of: content, language: "sv" })
      .diagnostics;
  const errors = (text: string) =>
    read(text)
      .filter((d) => d.severity === "error")
      .map((d) => d.code);
  // A title derived from the page's name is a text to say too.
  expect(errors("smithableContent: 0.1\npages:\n  customers:\n    title: Kunder\n")).toEqual([]);
  expect(errors("smithableContent: 0.1\npages:\n  kunder:\n    title: Kunder\n")).not.toEqual([]);
  // The languages and the mark are the content file's.
  expect(errors("smithableContent: 0.1\nlanguage: sv\n")).toContain("unknown-key");
  expect(read("smithableContent: 0.1\n").map((d) => d.code)).toContain("text-untranslated");
});

const every = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;
const examples = [...new Set(Object.keys(every).map((p) => p.split("/").at(-2) as string))];

test.each(examples)(
  "%s: addLanguage writes a file of texts only that validates, every text to translate in it",
  (example) => {
    const at = (name: string) => every[`../../../examples/${example}/${name}`];
    const own = {
      spec: at("smithable.yml") as string,
      ...(at("smithable.auth.yml") ? { auth: at("smithable.auth.yml") } : {}),
      ...(at("smithable.content.yml") ? { content: at("smithable.content.yml") } : {}),
      ...(at("smithable.ux.yml") ? { ux: at("smithable.ux.yml") } : {}),
    };
    const ir = validateSpec({ path: "smithable.yml", text: own.spec }).ir as SpecIR;
    const language = /^language: sv$/m.test(own.content ?? "") ? "en" : "sv";
    const added = applyOperation(own, "addLanguage", { language });
    if (!added.ok) throw new Error(`${added.message} ${JSON.stringify(added.diagnostics)}`);
    const text = added.files.translations?.[language] ?? "";
    expect(text).not.toMatch(/^\s*(src|link|generated|email|phone): \S/m);
    const content = validateContent(
      { path: "smithable.content.yml", text: added.files.content ?? "" },
      ir,
    ).content as ContentIR;
    const read = validateContent({ path: translationPath(language), text }, ir, {
      of: content,
      language: language as "sv",
    });
    expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
    const count = Number(
      /^(\d+) texts? (?:is|are) not/.exec(
        read.diagnostics.find((d) => d.code === "text-untranslated")?.message ?? "",
      )?.[1],
    );
    expect(count).toBe(textsToTranslate(content, ir).size);
  },
);

test("a language listed without its file: addLanguage writes the file again", () => {
  const added = applyOperation(files, "addLanguage", { language: "sv" });
  if (!added.ok) throw new Error(added.message);
  const { translations: _gone, ...without } = added.files;
  const again = applyOperation(without, "addLanguage", { language: "sv" });
  if (!again.ok) throw new Error(again.message);
  expect(again.files.translations?.sv).toContain("smithableContent: 0.1");
  expect(again.files.content).toBe(added.files.content);
});

test("a choice value named like a non-text key is a text: contact: email | phone", () => {
  const spec = files.spec.replace(
    "      phone: phone\n",
    "      phone: phone\n      contact: email | phone\n",
  );
  const added = applyOperation({ ...files, spec }, "addLanguage", { language: "sv" });
  if (!added.ok) throw new Error(added.message);
  expect(added.files.translations?.sv).toMatch(
    / {6}contact:\n(?: {8}.*\n)* {8}values:\n {10}email: ""\n {10}phone: ""/,
  );
  const ir2 = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const content = validateContent(
    { path: "smithable.content.yml", text: added.files.content ?? "" },
    ir2,
  ).content as ContentIR;
  const filled = (added.files.translations?.sv ?? "").replace(
    / {10}email: ""/,
    "          email: E-post",
  );
  const read = validateContent({ path: translationPath("sv"), text: filled }, ir2, {
    of: content,
    language: "sv",
  });
  expect(read.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
});

test("the map: a text's own word before another's lowering; one text with two words warned", () => {
  const spec = `${files.spec}\n`.replace(
    "      phone: phone\n",
    "      phone: phone\n      stage: open | won\n",
  );
  const ir2 = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
  const content = validateContent({ path: "smithable.content.yml", text: files.content }, ir2)
    .content as ContentIR;
  const sv = validateContent(
    {
      path: translationPath("sv"),
      text: "smithableContent: 0.1\nmodels:\n  Customer:\n    label: Kund\n    fields:\n      stage:\n        values:\n          open: öppen\n          won: vunnen\n  Order:\n    label: Order\n",
    },
    ir2,
    { of: content, language: "sv" },
  ).content as ContentIR;
  const { texts } = translationMap(content, sv, ir2);
  expect(texts.open).toBe("öppen");
  expect(texts.Customer).toBe("Kund");
  expect(texts.customer).toBe("kund");
});

test("setTexts writes several texts in one change, each as setText would", () => {
  const added = applyOperation(files, "addLanguage", { language: "sv" });
  if (!added.ok) throw new Error(added.message);
  const set = applyOperation(added.files, "setTexts", {
    language: "sv",
    texts: { "models.Customer.label": "Kund", "pages.customers.title": "Kunder" },
  });
  if (!set.ok) throw new Error(set.message);
  const file = set.files.translations?.sv ?? "";
  expect(file).toMatch(/label: Kund\b/);
  expect(file).toMatch(/title: Kunder\b/);
});

test("every text offered for translation is saved under the path it is offered by", () => {
  const own = {
    spec: `smithable: 0.1
app: { name: Harbour }
models:
  Guest: { fields: { name: string!, email: email } }
pages:
  home:
    route: /
    landing: { hero: , faq: , pricing: }
  guests: { crud: Guest }
  privacy: { legal: privacy }
`,
    auth: "smithableAuth: 0.1\nsignIn: none\ndefaultAccess: shared\npublic:\n  pages: [home]\n",
    content: `smithableContent: 0.1
languages: [sv]
pages:
  home:
    hero: { title: By the water }
    faq:
      items:
        - question: Is there parking?
          answer: Behind the hall.
        - question: Do you take cards?
          answer: All of them.
    pricing:
      items:
        - name: Day
          price: 20 €
          features: [A berth, Water]
  guests:
    form:
      sections:
        reach: { title: How to reach them }
  privacy:
    keeps: { Guest: Two years }
    services:
      - name: Post
        where: Finland
    custom: It counts the berths.
`,
    ux: "smithableUx: 0.1\npages:\n  guests:\n    form:\n      sections:\n        - { name: reach, fields: [email] }\n",
    // As written by hand: what it lacks shows in the app's own words, its lists too.
    translations: { sv: "smithableContent: 0.1\n" },
  };
  const { ir } = validateSpec({ path: "smithable.yml", text: own.spec });
  const read = (text: string, of?: ContentIR) =>
    validateContent({ path: "c", text }, ir as SpecIR, of ? { of, language: "sv" } : undefined)
      .content as ContentIR;
  const content = read(own.content);
  const offered = textsToTranslate(content, ir as SpecIR);
  expect([...offered.keys()]).toEqual(
    expect.arrayContaining([
      "pages.home.hero.title",
      "pages.home.faq.items.1.answer",
      "pages.home.pricing.items.0.features.1",
      "pages.guests.form.sections.reach.title",
      "pages.privacy.keeps.Guest",
      "pages.privacy.services.0.where",
      "pages.privacy.custom",
    ]),
  );
  // One text alone, the second of a list the language has none of yet: the others wait, empty.
  const one = applyOperation(own, "setText", {
    path: ["pages", "home", "faq", "items", "1", "answer"],
    text: "Alla sorter.",
    language: "sv",
  });
  if (!one.ok) throw new Error(one.message);
  const first = read(one.files.translations?.sv ?? "", content);
  expect(textPaths(first).get("pages.home.faq.items.1.answer")).toBe("Alla sorter.");
  expect(translationMap(content, first, ir as SpecIR).texts).toEqual({
    "All of them.": "Alla sorter.",
    "all of them.": "alla sorter.",
  });
  // All of them at once, as a first draft is.
  const texts = Object.fromEntries([...offered].map(([path, text]) => [path, `Sv ${text}`]));
  const set = applyOperation(one.files, "setTexts", { language: "sv", texts });
  if (!set.ok) throw new Error(set.message);
  const said = textPaths(read(set.files.translations?.sv ?? "", content));
  for (const [path, text] of Object.entries(texts)) expect(said.get(path), path).toBe(text);
});

test("setItems moves each language's texts with their items, and leaves a new one empty", () => {
  const page = (lines: string) =>
    `smithableContent: 0.1\n${lines}pages:\n  home:\n    faq:\n      items:\n`;
  const item = (question: string, answer: string) =>
    `        - question: ${question}\n          answer: ${answer}\n`;
  const own = {
    spec: "smithable: 0.1\napp: { name: Harbour }\npages:\n  home:\n    route: /\n    landing: { hero: , faq: }\n",
    auth: "smithableAuth: 0.1\nsignIn: none\ndefaultAccess: shared\npublic:\n  pages: [home]\n",
    content:
      page("languages: [sv]\n") +
      item("Is there parking?", "Behind the hall.") +
      item("Do you take cards?", "All of them."),
    translations: {
      sv:
        page("") +
        item("Finns det parkering?", "Bakom hallen.") +
        item("Tar ni kort?", "Alla sorter."),
    },
  };
  const parking = { question: "Is there parking?", answer: "Behind the hall." };
  const cards = { question: "Do you take cards?", answer: "All of them." };
  const parkering = { question: "Finns det parkering?", answer: "Bakom hallen." };
  const kort = { question: "Tar ni kort?", answer: "Alla sorter." };
  const set = (items: Record<string, string>[]) => {
    const done = applyOperation(own, "setItems", { page: "home", section: "faq", items });
    if (!done.ok) throw new Error(`${done.message} ${JSON.stringify(done.diagnostics)}`);
    const sv = parse(done.files.translations?.sv ?? "").pages?.home?.faq?.items;
    return { sv, said: done.description };
  };

  // One put first.
  const first = set([{ question: "May dogs come in?", answer: "On a lead." }, parking, cards]);
  expect(first.sv).toEqual([{ question: "", answer: "" }, parkering, kort]);
  expect(first.said).toBe(
    "Give the faq section of home 3 items; the texts in sv moved with their items; 2 new texts are left empty in sv, to be translated",
  );
  // One removed.
  const removed = set([cards]);
  expect(removed.sv).toEqual([kort]);
  expect(removed.said).toMatch(/; the texts in sv moved with their items$/);
  // Two that changed places.
  const swapped = set([cards, parking]);
  expect(swapped.sv).toEqual([kort, parkering]);
  expect(swapped.said).toMatch(/; the texts in sv moved with their items$/);
  // An answer that says something else: its old translation would be wrong; the question's stays.
  const changed = set([{ ...parking, answer: "Not any more." }, cards]);
  expect(changed.sv).toEqual([{ ...parkering, answer: "" }, kort]);
  expect(changed.said).toMatch(/items; 1 new text is left empty in sv, to be translated$/);
  // Nothing new: nothing to say. None at all: none in the other language either.
  expect(set([parking, cards]).said).toBe("Give the faq section of home 2 items");
  expect(set([]).sv).toBeUndefined();
});

test("setItems leaves a link out of the other languages, and an item written there first as it is", () => {
  const own = {
    spec: "smithable: 0.1\napp: { name: Harbour }\npages:\n  home:\n    route: /\n    landing: { hero: , faq: , footer: }\n",
    auth: "smithableAuth: 0.1\nsignIn: none\ndefaultAccess: shared\npublic:\n  pages: [home]\n",
    content: "smithableContent: 0.1\nlanguages: [sv]\n",
    translations: { sv: "smithableContent: 0.1\n" },
  };
  const footer = applyOperation(own, "setItems", {
    page: "home",
    section: "footer",
    items: [{ label: "Terms", link: "/terms" }],
  });
  if (!footer.ok) throw new Error(footer.message);
  expect(parse(footer.files.translations?.sv ?? "").pages.home.footer.items).toEqual([
    { label: "" },
  ]);
  expect(footer.description).toMatch(/; 1 new text is left empty in sv, to be translated$/);
  const faq = { page: "home", section: "faq" };
  const sv = applyOperation(own, "setItems", {
    ...faq,
    items: [{ question: "Tar ni kort?" }],
    language: "sv",
  });
  if (!sv.ok) throw new Error(sv.message);
  const both = applyOperation(sv.files, "setItems", {
    ...faq,
    items: [{ question: "Do you take cards?" }],
  });
  if (!both.ok) throw new Error(both.message);
  expect(both.files.translations?.sv).toBe(sv.files.translations?.sv);
});

test("a dashboard tile without an explicit label can be translated by name", () => {
  const added = applyOperation(files, "addLanguage", { language: "sv" });
  if (!added.ok) throw new Error(added.message);
  expect(parse(added.files.translations?.sv ?? "").pages.start.customers.label).toBe("");
  const set = applyOperation(added.files, "setText", {
    language: "sv",
    path: ["pages", "start", "customers", "label"],
    text: "Antal kunder",
  });
  if (!set.ok) throw new Error(set.message);
  const own = validateContent({ path: "smithable.content.yml", text: set.files.content ?? "" }, ir)
    .content as ContentIR;
  const translated = validateContent(
    { path: translationPath("sv"), text: set.files.translations?.sv ?? "" },
    ir,
    { of: own, language: "sv" },
  ).content as ContentIR;
  expect(translationMap(own, translated, ir).texts.Customers).toBe("Antal kunder");
});
