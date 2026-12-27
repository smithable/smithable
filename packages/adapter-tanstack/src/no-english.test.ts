import { parse } from "@babel/parser";
import {
  type AuthIR,
  type ContentIR,
  emptyContent,
  humanize,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// An app in another language has no English left (docs/design/language.md): its pages, its
// first-time setup, its activity log and the tests written for it. The kit's own components are held by scripts/kit-words.mjs,
// and its other files, with the server's of a whole app, by whole-app-words.test.ts.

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

const examples = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** What the pages still say that no one using the app reads, or that has a task of its own. */
const LEFT = new Set([
  // Names of the sample users, and of headers.
  "Dev",
  "Demo",
  "Cache-Control",
  "Referrer-Policy",
  // Who a line of the log is by, as it is kept: compared, never shown.
  "the app",
  // Refusals of a request no page makes.
  "No such role.",
  "The range is not a week or a month.",
  // For who runs the app, in its log.
  "Set BETTER_AUTH_SECRET and BETTER_AUTH_URL: in production the app does not start without them.",
  // The mail to a record's owner (outgoing mail has its own words).
  "About “…”",
  "wrote about “…”:",
]);

/** Thrown as it stands in every app, and put in words where it is shown (refusal.ts). */
const THROWN = new Set(["This cannot be done now.", "full"]);

test.each(
  Object.keys(examples).flatMap((path) => /([^/]+)\/smithable\.yml$/.exec(path)?.[1] ?? []),
)("the pages of %s in Swedish say nothing in English but the spec's own", (example) => {
  const file = (name: string) => examples[`../../../examples/${example}/${name}`];
  const ir = validateSpec({ path: "s", text: file("smithable.yml") ?? "" }).ir as SpecIR;
  const auth = validateAuth({ path: "a", text: file("smithable.auth.yml") ?? "" }, ir)
    .auth as AuthIR;
  const ux = validateUx(
    { path: "u", text: file("smithable.ux.yml") ?? "smithableUx: 0.1\n" },
    ir,
  ).ux;
  const words = file("smithable.content.yml") ?? "smithableContent: 0.1\n";
  const content: ContentIR = {
    ...(validateContent({ path: "c", text: words }, ir).content ?? emptyContent()),
    language: "sv",
  };
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, ux, content });
  // The spec's own: its texts as they stand, and its names in words, one or several.
  const flat = (text: string) => text.replace(/\s+/g, " ").toLowerCase();
  const own = flat(JSON.stringify([ir, auth, ux, content]).replace(/\\n|\\"/g, " "));
  const named = new Set(
    [...JSON.stringify([ir, auth]).matchAll(/[A-Za-z]\w*/g)].flatMap(([name]) =>
      humanize(name)
        .toLowerCase()
        .split(" ")
        .flatMap((word) => [word, `${word}s`, `${word}es`, word.replace(/y$/, "ies")]),
    ),
  );
  const isOwn = (text: string) =>
    own.includes(flat(text)) ||
    flat(text)
      .split(/[^\p{L}]+/u)
      .every((word) => !word || named.has(word));
  const found: string[] = [];
  const say = (path: string, text: string) => {
    for (const part of text.split(/ · |, |\n|…(?= )/)) {
      const said = part.trim().replace(/^\S*…\S* | #…$/g, "");
      if (!/^\p{Lu}\p{Ll}|\p{Ll} \p{Ll}/u.test(said) || LEFT.has(said) || isOwn(said)) continue;
      found.push(`${path}: ${said}`);
    }
  };
  type Node = { type: string; [key: string]: unknown };
  const visit = (path: string, node: Node) => {
    if (node.type === "ImportDeclaration" || node.type === "TaggedTemplateExpression") return;
    const attribute = node.type === "JSXAttribute" && String((node.name as Node).name);
    if (attribute && /^(className|id|data-.*|aria-labelledby)$/.test(attribute)) return;
    if (node.type === "JSXText" || node.type === "StringLiteral") say(path, String(node.value));
    if (node.type === "TemplateLiteral")
      say(
        path,
        (node.quasis as { value: { cooked: string } }[]).map((q) => q.value.cooked).join("…"),
      );
    for (const [key, value] of Object.entries(node)) {
      if (key === "loc" || key.endsWith("Comments")) continue;
      for (const child of Array.isArray(value) ? value : [value])
        if (typeof child?.type === "string") visit(path, child as Node);
    }
  };
  // The pages: not the development door, nor what answers programs.
  const pages = files.filter((f) => /^src\/routes\/(?!\[_dev\]).*\.tsx$/.test(f.path));
  expect(pages.length).toBeGreaterThan(0);
  for (const { path, content: code } of pages)
    visit(
      path,
      parse(code, { sourceType: "module", plugins: ["typescript", "jsx"] })
        .program as unknown as Node,
    );
  // Why someone is not let in, and what the team page and the keys refuse, reach the screen as
  // they are thrown.
  const refusals = files.filter((f) =>
    /^src\/(lib\/auth|generated\/(users|keys)\.server)\.ts$/.test(f.path),
  );
  expect(refusals.length > 0).toBe(auth.signIn !== "none");
  for (const { path, content: code } of refusals)
    for (const [, , text] of code.matchAll(
      /(?:Error\(|return |[?:] )(["`])(\p{Lu}[^"`]* [^"`]*)\1/gu,
    ))
      if (!LEFT.has(text as string)) found.push(`${path}: ${text}`);
  // The app's own tests expect a refusal by its word: an English piece of one is not in the
  // Swedish app's.
  for (const { path, content: code } of files.filter((f) =>
    /^src\/generated\/.*\.test\.ts$/.test(f.path),
  ))
    for (const [, quoted, pattern] of code.matchAll(/\.toThrow\((?:"([^"]+)"|\/([^/]+)\/)\)/g)) {
      const text = (quoted ?? pattern) as string;
      if (!THROWN.has(text) && ENGLISH.some((english) => english.includes(text)))
        found.push(`${path}: ${text}`);
    }
  expect(found).toEqual([]);
});

test("a line of the log names what changed by its label, and says the app's own details in its words", async () => {
  const path: string = "../templates/src/kit/format.ts";
  const { detailTexts, fieldTexts } = (await import(path)) as {
    detailTexts: (
      details: Record<string, unknown> | null,
      did: (action: string) => string,
    ) => Record<string, string> | null;
    fieldTexts: (
      names: string[] | null,
      fields?: { name: string; label: string }[],
    ) => string[] | null;
  };
  const fields = [
    { name: "customerId", label: "Kund" },
    { name: "vat", label: "VAT-nummer" },
  ];
  expect(fieldTexts(["customerId", "vat", "dueDate"], fields)).toEqual([
    "kund",
    "VAT-nummer",
    "due date",
  ]);
  expect(fieldTexts(null, fields)).toBeNull();

  const did = (action: string) => (action === "markSent" ? "skicka" : action);
  expect(detailTexts(null, did)).toBeNull();
  expect(detailTexts({ by: "markSent", from: [4, 5], removed: true }, did)).toEqual({
    by: "skicka",
    from: "4,5",
    removed: "yes",
  });
  // What is kept for an undo is not for reading; a person's own words stay as they are.
  expect(
    detailTexts(
      { into: 3, moved: [{ id: 1 }], before: { a: 1 }, trashedAt: 1, cleared: [], reason: "none" },
      did,
    ),
  ).toEqual({ into: "3", reason: "none" });
});

const sources = {
  ...import.meta.glob("./**/*.ts", { query: "?raw", import: "default", eager: true }),
  ...import.meta.glob("../templates/src/kit/**/*.ts", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
} as Record<string, string>;

/** Every text of the words file, one with values in it cut at them. */
const ENGLISH = [
  ...(sources["../templates/src/kit/words/en.ts"] ?? "").matchAll(/"([^"\n]+)"|`([^`\n]+)`/g),
]
  .flatMap(([, text, filled = ""]) => (text ? [text] : filled.split(/\$\{[^}]*\}/)))
  .map((text) => text.trim());

test("every event the app writes down in its log has words, in each language", async () => {
  const events = new Set<string>();
  // What an audit line names itself: a text, or a choice between two.
  for (const [file, code] of Object.entries(sources)) {
    if (/\.(test|gen)\.ts$|\/words\//.test(file)) continue;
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

test("every detail a line of the log holds has a name in words, in each language", async () => {
  // `details: { … }` as the app writes it, without what stands inside the values.
  const names = new Set<string>();
  for (const [file, code] of Object.entries(sources)) {
    if (/\.(test|gen)\.ts$|kept-test|access-test/.test(file)) continue;
    for (const { index } of code.matchAll(/\bdetails: \{/g)) {
      let depth = 0;
      let top = "";
      for (const c of code.slice(index + "details: ".length)) {
        if (/[})\]]/.test(c)) depth--;
        if (depth === 1) top += c;
        if (/[{([]/.test(c)) depth++;
        if (depth === 0) break;
      }
      for (const [, name = ""] of top.matchAll(/(?:^|,)\s*([a-z]\w*)(?=\s*(?:[:,]|$))/g))
        names.add(name);
    }
  }
  // Values as they were, and ids: kept for an undo, never read.
  for (const kept of ["before", "after", "cleared", "trashed", "trashedAt", "ids", "with"])
    names.delete(kept);
  expect(names.size).toBeGreaterThan(30);
  for (const language of ["en", "sv"]) {
    const path: string = `../templates/src/kit/words/${language}.ts`;
    const { w } = (await import(path)) as { w: { detail: Record<string, string> } };
    expect([...names].filter((name) => !w.detail[name])).toEqual([]);
  }
});

test("the tests written for a Swedish app look for no English sentence of the kit", async () => {
  const english = ENGLISH.filter((text) => /^[A-Z][a-z]+ \S*[a-z]/.test(text));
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
