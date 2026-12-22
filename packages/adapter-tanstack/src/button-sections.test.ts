import {
  type AuthIR,
  type ContentIR,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// A button that leads to a section of a page: the link's hash is the id that section is rendered
// with.
const spec = `smithable: 0.1
app: { name: Studio }
models:
  Instructor:
    fields:
      name: string
  Message:
    fields:
      name: string!
pages:
  home:
    route: /
    landing:
      hero: { button: { section: visit }, secondButton: { page: about, section: team } }
      story:
        mediaText:
        button: { section: close }
      questions:
        faq:
      faq:
        text:
      visit:
        contact:
        form: Message
      close:
        callToAction:
        button: { section: hero }
  about:
    sections:
      intro:
        text:
      team: { records: Instructor }
`;
const content = `smithableContent: 0.1
pages:
  home:
    story: { title: Our story, text: Since 2001. }
    questions:
      title: Questions
      items:
        - { question: "When?", answer: "Now." }
    faq: { title: Small print, text: Read it. }
    visit: { title: Find us }
    close: { title: Come by }
  about:
    intro: { title: About us, text: Hello. }
    team: { title: The team }
`;

const ir = validateSpec({ path: "smithable.yml", text: spec }).ir as SpecIR;
const words = validateContent({ path: "smithable.content.yml", text: content }, ir)
  .content as ContentIR;
const auth = validateAuth(
  {
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: none\ndefaultAccess: shared\n",
  },
  ir,
).auth as AuthIR;
const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content: words });
const home = files.find((f) => f.path === "src/routes/index.tsx")?.content ?? "";

test("each button's link names the part's id, and takes the part's title where it has no words", () => {
  // The contact section is the page's only one: the kit's own id, which /#contact links use.
  expect(home).toContain('link={{ to: "/", hash: "contact", label: "Get started" }}');
  expect(home).not.toContain('id="visit"');
  expect(home).toContain('secondLink={{ to: "/about", hash: "team", label: "The team" }}');
  expect(home).toContain('link={{ to: "/", hash: "close", label: "Come by" }}');
  expect(home).toContain('link={{ to: "/", hash: "hero", label: "Get started" }}');
});

test("a part no kit id names is given one when a button leads to it, or when its id is taken", () => {
  // A text section named faq holds that id, so the FAQ takes its name.
  expect(home).toContain('id="questions"');
  expect(home).toMatch(/<CallToAction\n {10}texts="pages\.home\.close"\n {10}id="close"/);
  expect(home).toMatch(/<Hero\n {10}texts="pages\.home\.hero"\n {10}id="hero"/);
});

test("the first of two parts of a kind keeps the kit's id, so /#contact goes on working", () => {
  const two = validateSpec({
    path: "smithable.yml",
    text: spec.replace(
      "      close:\n",
      "      enquire:\n        contact:\n        form: Message\n      close:\n",
    ),
  }).ir as SpecIR;
  const page = generateApp(two, { smithableVersion: "0.0.0", auth, content: words }).find(
    (f) => f.path === "src/routes/index.tsx",
  )?.content;
  expect(page).toContain('link={{ to: "/", hash: "contact", label: "Get started" }}');
  expect(page).toContain('id="enquire"');
  expect(page).not.toContain('id="visit"');
});
