import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { validateSpec } from "./spec.js";

// A button that leads to a section of a page, not only to its top.
const spec = `smithable: 0.1
app: { name: Studio }
models:
  Instructor:
    fields:
      name: string
  Message:
    fields:
      name: string
pages:
  home:
    route: /
    landing:
      hero: { button: { section: visit }, secondButton: { page: about, section: team } }
      visit:
        contact:
        form: Message
  about:
    sections:
      team: { records: Instructor }
      story: { text: }
      footer:
`;

const check = (text: string) => validateSpec({ path: "smithable.yml", text });
const heroOf = (text: string) =>
  check(text)
    .ir?.pages.find((p) => p.id === "home")
    ?.sections.find((s) => s.kind === "hero");
const applied = (name: string, input: Record<string, unknown>, from = spec) => {
  const result = applyOperation({ spec: from }, name, input);
  if (!result.ok) throw new Error(result.message);
  return result.files.spec as string;
};

test("a button names a section of its own page or of another", () => {
  expect(check(spec).diagnostics).toEqual([]);
  expect(heroOf(spec)).toMatchObject({
    button: "home",
    buttonSection: "visit",
    secondButton: "about",
    secondButtonSection: "team",
  });
});

test("a section a button cannot lead to is refused: unknown, the footer, or no section said", () => {
  const codes = (target: string) =>
    check(spec.replace("{ section: visit }", target)).diagnostics.map((d) => d.code);
  expect(codes("{ section: vist }")).toEqual(["unknown-section"]);
  expect(codes("{ page: about, section: footer }")).toEqual(["unknown-section"]);
  expect(codes("{ page: about }")).toContain("invalid-value");
  expect(codes("{ page: nowhere, section: team }")).toContain("unknown-page");
});

test("a renamed page is followed; a removed page or section takes its part of the button", () => {
  expect(applied("renamePage", { from: "about", to: "company" })).toContain(
    "secondButton: { page: company, section: team }",
  );
  expect(applied("removePage", { page: "about" })).toContain(
    "hero: { button: { section: visit } }",
  );
  // Another page's section gone: the button opens that page. One of its own: as if not said.
  expect(applied("removeSection", { page: "about", section: "team" })).toContain(
    "secondButton: about",
  );
  expect(heroOf(applied("removeSection", { page: "home", section: "visit" }))?.button).toBe(
    undefined,
  );
});

test("setHeroButtons takes a section, of this page when no page is given", () => {
  const plain = applied("setHeroButtons", { page: "home", button: "about", secondButton: "none" });
  expect(plain).toContain("hero: { button: about }");
  const own = applied("setHeroButtons", { page: "home", buttonSection: "visit" }, plain);
  expect(own).toContain("hero: { button: { section: visit } }");
  const other = applied(
    "setHeroButtons",
    { page: "home", secondButton: "about", secondButtonSection: "story" },
    own,
  );
  expect(other).toContain("secondButton: { page: about, section: story }");
  expect(
    applyOperation({ spec }, "setHeroButtons", { page: "home", buttonSection: "nowhere" }).ok,
  ).toBe(false);
});

test("setHeroButtons sets the button of a call to action or a picture with text, by its name", () => {
  const more = applied("addSection", { page: "home", section: "callToAction", button: "about" });
  const partOf = (text: string) =>
    check(text)
      .ir?.pages.find((p) => p.id === "home")
      ?.sections.find((s) => s.name === "callToAction");
  const at = { page: "home", section: "callToAction" };
  const led = applied("setHeroButtons", { ...at, buttonSection: "visit" }, more);
  expect(partOf(led)).toMatchObject({ button: "home", buttonSection: "visit" });
  expect(heroOf(led)).toEqual(heroOf(more));
  const refused = (args: Record<string, string>) => {
    const result = applyOperation({ spec: more }, "setHeroButtons", { page: "home", ...args });
    return result.ok ? "" : result.message;
  };
  // Without a page of its own it would still open the app's first.
  expect(refused({ section: "callToAction", button: "none" })).toContain("remove the section");
  expect(refused({ section: "visit", button: "about" })).toContain("has no button");
  expect(refused({ section: "nothing", button: "about" })).toContain("no section named");
  expect(refused({ section: "callToAction", secondButton: "about" })).toContain(
    "Only a hero section has a second button",
  );
});
