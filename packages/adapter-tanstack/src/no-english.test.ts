import {
  type AuthIR,
  type ContentIR,
  emptyContent,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// An app in another language has no English left (docs/design/language.md): its first-time setup,
// its activity log and the tests written for it. The kit's own components are held by scripts/kit-words.mjs.

const SPEC = `smithable: 0.1
app: { name: Verkstan }
models:
  Kund:
    fields:
      namn: string!
      status: { type: ny | klar, default: ny }
actions:
  markDone: { on: Kund, set: { status: klar } }
  reopen: { on: Kund, set: { status: ny } }
pages:
  start: { crud: Kund, actions: [markDone, reopen] }
  welcome: { onboarding: { model: Kund, steps: { one: [namn], two: [status] } } }
  team: { users: manage }
`;
const AUTH = `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: shared
`;
const CONTENT = `smithableContent: 0.1
language: sv
actions:
  markDone: { label: Klarmarkera }
`;

function app(): Map<string, string> {
  const spec = validateSpec({ path: "smithable.yml", text: SPEC });
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const ir = spec.ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: AUTH }, ir).auth as AuthIR;
  const content: ContentIR =
    validateContent({ path: "smithable.content.yml", text: CONTENT }, ir).content ?? emptyContent();
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, content });
  return new Map(files.map((f) => [f.path, f.content]));
}

test("a Swedish app's first-time setup and activity log take their words from the words file", () => {
  const files = app();
  const setup = files.get("src/routes/welcome/index.tsx") ?? "";
  expect(setup).toContain("submitLabel={step === steps.length - 1 ? w.finish : w.goOn}");
  expect(setup).toContain("cancelLabel={w.back}");
  expect(setup).toContain("{w.doThisLater}");
  expect(setup).not.toMatch(/"(Finish|Continue|Back)"|Do this later/);

  // An action by its button's label; one without a label by its name.
  const activity = files.get("src/generated/activity.server.ts") ?? "";
  expect(activity).toContain('didText(action, { "markDone": "Klarmarkera" })');
  // The record's own history says the same.
  const record = files.get("src/routes/start/$id.tsx") ?? "";
  expect(record).toContain("action: did(r.action)");
  expect(record).toContain('r.who === "visitor" ? w.visitor');
});

test("an action is said by its label, an event by the app's words, else by its name", async () => {
  const path: string = "../templates/src/kit/format.ts";
  const { didText } = (await import(path)) as {
    didText: (action: string, labels?: Record<string, string>) => string;
  };
  const labels = { markSent: "Skicka", sendPdf: "PDF till kunden" };
  expect(didText("markSent", labels)).toBe("skicka");
  expect(didText("sendPdf", labels)).toBe("PDF till kunden");
  expect(didText("markSent")).toBe("mark sent");
  expect(didText("mail not sent")).toBe("mail not sent");
  expect(didText("mail to nobody")).toBe("mail not sent: nobody has the role it is for");
});

const sources = {
  ...import.meta.glob("./**/*.ts", { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob("../templates/src/kit/**/*.ts", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
} as Record<string, string>;

test("every event the app writes down in its log has words, in each language", async () => {
  const events = new Set<string>();
  // What an audit line names itself: a text, or a choice between two.
  for (const [file, code] of Object.entries(sources)) {
    if (/\.(test|gen)\.ts$/.test(file)) continue;
    for (const [, said = ""] of code.matchAll(/\baction: ((?:[^,"{}]*"[a-z][a-z ,-]*")+)/g))
      for (const [, event = ""] of said.matchAll(/"([a-z][a-z ,-]*)"/g)) events.add(event);
  }
  expect(events.size).toBeGreaterThan(45);
  for (const language of ["en", "sv"]) {
    const path: string = `../templates/src/kit/words/${language}.ts`;
    const { w } = (await import(path)) as { w: { did: Record<string, string> } };
    expect([...events].filter((event) => !w.did[event])).toEqual([]);
  }
});

test("the tests written for a Swedish app look for no English sentence of the kit", async () => {
  // Every text of the words file that is more than one word, a text with values in it cut at them.
  const english = [
    ...(sources["../templates/src/kit/words/en.ts"] ?? "").matchAll(/"([^"\n]+)"|`([^`\n]+)`/g),
  ]
    .flatMap(([, text, filled = ""]) => (text ? [text] : filled.split(/\$\{[^}]*\}/)))
    .map((text) => text.trim())
    .filter((text) => /^[A-Z][a-z]+ \S*[a-z]/.test(text));
  expect(english).toEqual(
    expect.arrayContaining(["Sign in as", "Send me a code", "Invitation to"]),
  );
  const files = app();
  const written = [...files.keys()].filter((path) => /\.(test|spec)\.tsx?$/.test(path));
  expect(written).toEqual(
    expect.arrayContaining(["src/generated/users.test.ts", "tests/smoke.spec.ts"]),
  );
  // A comment is for whoever reads the test, in English like all of the code.
  const code = (path: string) => (files.get(path) ?? "").replace(/^ *(\/\/|\/?\*).*$/gm, "");
  const found = written.flatMap((path) =>
    english.filter((text) => code(path).includes(text)).map((text) => `${path}: ${text}`),
  );
  expect(found).toEqual([]);
});
