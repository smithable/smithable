import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import {
  type ContentIR,
  textsToTranslate,
  translationMap,
  validateContent,
  withBusiness,
} from "./content.js";
import type { SpecIR } from "./ir.js";
import { privacyCheck } from "./privacy-check.js";
import { validateSpec } from "./spec.js";

const spec = `smithable: 0.1
app: { name: Studio }
models:
  Message: { fields: { name: string!, email: email!, message: text! } }
pages:
  home:
    route: /
    landing: { hero: {}, contact: { form: Message }, visit: { contact: }, footer: {} }
  privacy: { legal: privacy }
  messages: { crud: Message }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const read = (text: string) => {
  const read = validateContent(
    { path: "smithable.content.yml", text: `smithableContent: 0.1\n${text}` },
    ir,
  );
  return { ...read, content: read.content as ContentIR };
};
const firm = `business:
  name: Calm Ab
  address: |
    Torggatan 1
    22100 Mariehamn
  phone: "123"
  email: hello@calm.example
  hours: Weekdays 8-16
`;

test("the details stand where a contact section, the footer and the privacy page say none", () => {
  const { content, diagnostics } = read(firm);
  expect(diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const { content: shows, shown } = withBusiness(content, ir);
  const contact = {
    address: "Torggatan 1\n22100 Mariehamn\n",
    phone: "123",
    email: "hello@calm.example",
    hours: "Weekdays 8-16",
  };
  expect(shows.pages.home?.sections).toEqual({
    contact,
    visit: contact,
    footer: { text: "Calm Ab · Torggatan 1, 22100 Mariehamn" },
  });
  expect(shows.pages.privacy?.sections?.operator).toEqual({
    name: "Calm Ab",
    address: "Torggatan 1, 22100 Mariehamn",
    email: "hello@calm.example",
  });
  expect(shown).toContainEqual({ page: "privacy", section: "operator", key: "email" });
  // The content as read is left alone: Studio and the operations see what the file says.
  expect(content.pages.home?.sections?.contact).toBeUndefined();
});

test("a part's own text wins, and an operator named on its page is not completed", () => {
  const { content } = read(`${firm}pages:
  home:
    contact: { phone: "999" }
    footer: { text: Ours }
  privacy:
    operator: { name: Another Ab, country: Finland }
`);
  const { content: shows, shown } = withBusiness(content, ir);
  expect(shows.pages.home?.sections?.contact).toMatchObject({
    phone: "999",
    hours: "Weekdays 8-16",
  });
  expect(shows.pages.home?.sections?.footer).toEqual({ text: "Ours" });
  expect(shows.pages.privacy?.sections?.operator).toEqual({
    name: "Another Ab",
    country: "Finland",
  });
  expect(shown.filter((s) => s.section === "operator" || s.section === "footer")).toEqual([]);
});

test("without a block the content is the same object; one named operator needs no warning", () => {
  const none = read("pages: { home: { title: Hi } }").content;
  expect(withBusiness(none, ir).content).toBe(none);
  const missing = (text: string) => {
    const { content, diagnostics } = read(text);
    const files = { spec: "smithable.yml", content: "smithable.content.yml" };
    return [...diagnostics, ...privacyCheck(ir, undefined, content, files)].filter((d) =>
      d.code.startsWith("operator"),
    ).length;
  };
  expect(missing("pages: { home: { title: Hi } }")).toBeGreaterThan(0);
  expect(missing(firm)).toBe(0);
});

test("a language says the details again; what it leaves out stays, and a part's own text too", () => {
  const { content } = read(`${firm}pages:
  home:
    visit: { address: The quay }
`);
  const sv = {
    ...content,
    language: "sv" as const,
    // The contact's own address, left empty: not said yet, so the block's is shown.
    pages: { home: { sections: { contact: { address: "" } } } },
    business: { address: "Torget 1", phone: "" },
  };
  const { content: shows } = withBusiness({ ...content, translations: { sv } }, ir);
  const said = shows.translations?.sv?.pages.home?.sections;
  expect(said?.contact).toEqual({ address: "Torget 1" });
  expect(said?.footer).toEqual({ text: "Calm Ab · Torget 1" });
  expect(said?.visit?.address).toBeUndefined();
  const { texts } = translationMap(shows, shows.translations?.sv as ContentIR, ir);
  expect(texts["Calm Ab · Torggatan 1, 22100 Mariehamn"]).toBe("Calm Ab · Torget 1");
  // The numbers and the address to write to are not texts to translate.
  expect([...textsToTranslate(content, ir).keys()].filter((k) => k.startsWith("business"))).toEqual(
    ["business.name", "business.address", "business.hours"],
  );
});

test("a language that says a detail one way in the block and another in its place is told which shows", () => {
  const app = `languages: [sv]
business: { name: Example, hours: Weekdays }
pages: { privacy: { operator: { name: Example } } }
`;
  const { content } = read(app);
  const swedish = (text: string) => {
    const { content: sv, diagnostics } = validateContent(
      { path: "smithable.content.sv.yml", text: `smithableContent: 0.1\n${text}` },
      ir,
      { of: content, language: "sv" },
    );
    const { content: shows } = withBusiness(
      { ...content, translations: { sv: sv as ContentIR } },
      ir,
    );
    return {
      texts: translationMap(shows, shows.translations?.sv as ContentIR, ir).texts,
      told: diagnostics.filter((d) => d.code === "text-shared").map((d) => d.message),
    };
  };
  const both = swedish(`business: { name: Exempel, hours: Vardagar }
pages:
  home: { contact: { hours: Mån–fre } }
  privacy: { operator: { name: Exempel Ab } }
`);
  expect(both.texts).toMatchObject({ Weekdays: "Vardagar", Example: "Exempel" });
  expect(both.told).toEqual([
    expect.stringMatching(
      /"Weekdays".*business\.hours: Vardagar, .*contact\.hours: Mån–fre.*the app shows "Vardagar"/,
    ),
    expect.stringMatching(
      /"Example".*business\.name: Exempel, .*operator\.name: Exempel Ab.*the app shows "Exempel"/,
    ),
  ]);
  // Said in one place only, the others show it too, and nothing is lost.
  const one = swedish(`business: { name: Exempel }
pages: { home: { visit: { hours: Mån–fre } } }
`);
  expect(one.texts.Weekdays).toBe("Mån–fre");
  expect(one.told).toEqual([]);
});

test("an unknown detail is refused", () => {
  expect(read("business: { fax: 1 }").diagnostics.map((d) => d.severity)).toContain("error");
});

test("setBusiness sets some, clears one with an empty text, and wants one", () => {
  const files = { spec, content: `smithableContent: 0.1\n${firm}` };
  const set = applyOperation(files, "setBusiness", { phone: " 456 ", hours: "" });
  expect(set).toMatchObject({ ok: true });
  const after = (set as { files: { content?: string } }).files.content ?? "";
  expect(after).toMatch(/phone: "?456"?\n/);
  expect(after).not.toContain("hours");
  expect(after).toContain("name: Calm Ab");
  expect(applyOperation(files, "setBusiness", {})).toMatchObject({ ok: false });
});

test("setBusiness says which contact sections go on showing a text of their own", () => {
  const files = {
    spec,
    content: `smithableContent: 0.1\n${firm}pages:
  home:
    contact: { phone: "999" }
    visit: { phone: "456", email: visit@calm.example }
`,
  };
  const said = (args: Record<string, string>) => {
    const done = applyOperation(files, "setBusiness", args);
    if (!done.ok) throw new Error(done.message);
    expect(done.files.content).toContain('phone: "999"');
    return done.description;
  };
  expect(said({ phone: "456" })).toBe(
    'The firm\'s details: phone "456"; not shown everywhere: pages.home.contact.phone keeps its own "999"',
  );
  expect(said({ hours: "Always" })).toBe('The firm\'s details: hours "Always"');
  expect(said({ phone: "" })).toBe("The firm's details: no phone");
});
