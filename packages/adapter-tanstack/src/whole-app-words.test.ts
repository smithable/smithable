import { parse } from "@babel/parser";
import {
  type AuthIR,
  type ContentIR,
  humanize,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
} from "@smithable/core";
import { expect, test } from "vitest";
import { generateApp } from "./generate.js";

// All the code of a whole app in Swedish, its server files too, and every file of the kit: an
// English text there is ON_PURPOSE, with why, or a leftover still to mend, or this fails. A leftover
// that is mended fails too, until its line here is gone. scripts/kit-words.mjs (the kit's
// components, in `pnpm lint`) and no-english.test.ts (every example's pages) ask closer of less.
// Not read: tests, src/custom (its maker's own), and what is no code (README.md, CLAUDE.md).

/** Texts by the file they stand in, a value in one written "…". */
type Texts = Record<string, string[]>;

/** Known, each group to be mended by a change of its own, which takes its lines away here. */
const LEFTOVERS: Record<string, Texts> = {
  "the API's refusals and its description": {
    "src/kit/refusal.ts": [
      "… and …",
      "That … is already taken.",
      "what belongs to them",
      "… will show no ….",
      '"…" is used by …. Pass together=true to move them to the trash with it; they are restored together.…',
      '"…" is used by …, so it cannot be deleted.…',
      "Turn the trash on for … to delete them together.",
      'Restore the … "…" first: this record went to the trash with it.',
      "Some … records are not this key's to delete, so nothing was moved.",
      "It is still used by other records, so it cannot be deleted.",
      "No places left.",
      "… has no value to send, so nothing was changed and nothing was sent.",
      "You may not read all of the document the mail links to, so nothing was changed and nothing was sent.",
      "The business details the document is from are not filled in, so nothing was changed and nothing was sent.",
      "Booking has closed.",
      "Cancelling has closed.",
      "That time has passed.",
      "It is too late for its owner to move or cancel this.",
      "… are already taken.",
    ],
    "src/kit/api.server.ts": [
      "The body is not JSON.",
      "The body is larger than 1 MB.",
      "Some values are not valid.",
      "The file is larger than … MB.",
      "A valid key is needed: Authorization: Bearer <key>.",
    ],
    "src/kit/condition.ts": [
      '"…" is given no value to look for.',
      'There is no field "…" to look by. Fields: ….',
      '"…" is one of …; not "…".',
      '"…" takes a range of from, to, over and under; none is given.',
      '"…" takes a range of from, to, over and under, with values.',
      '"limit" is a whole number, not ….',
      'There is no field "…" to sort by. Fields: ….',
    ],
    "src/kit/where.ts": [
      '"…" is a number, like 12.50.',
      '"…" is a date, like 2026-10-05.',
      '"where" is an object of fields and values, like { "status": "sent" }.',
      "These records have no owner, so none are yours.",
      'There is no field "…" to filter by. Fields: ….',
      '"…" is a text, not a number or a date: it takes no range. Use search for words in it, or read the field.',
      '"…" is …, not a number or a date: it takes no range.',
      "yes or no",
      "one of …",
      "a record, by its id or its title",
      '"…" is one of …; not "…".',
      '"…" is true or false.',
      '"…" is given by the record\'s id, a whole number.',
      'No … called "…" that you may read.…',
      "The nearest: ….",
      '"…" fits several: …. Give its whole name or its id.',
    ],
    "src/generated/api.server.ts": [
      '"…" must be a record\'s id, a whole number.',
      '"…" must be a date and time, like "2026-10-04T09:30" (in Europe/Mariehamn) or "2026-10-04T09:30:00Z".',
      "The body must be a JSON object.",
      'There is no field "…" to set. Fields: ….',
      "Workshop sessions the key's role may read",
      "The same list as CSV is at /api/v1/sessions.csv, at most 10,000 records (when X-Rows is below X-Total-Count it is cut); page through this one for all of them. The CSV puts an apostrophe before text a spreadsheet could read as a formula; JSON is the exact form.",
      "A page of workshop sessions: every one the key's role reads, else those anyone may read; 403 when it may read none",
      "Refused, with the app's own words",
      "Add a workshop session",
      "Added",
      "One workshop session",
      "The record",
      "Change a workshop session (the fields given)",
      "Changed",
      "Delete a workshop session",
      "A workshop session that other records point to with a required reference is refused with 409 and the facts: what points to it, by kind and count (with), what would show no workshop session (loose), and whether they can go to the trash together.",
      "Deleted",
      "In Europe/Mariehamn when given without an offset, like 2026-10-04T09:30; given back with that zone's offset.",
      "The id of a Employee",
      "A key made on the users page",
      "Workshop sessions anyone may read",
    ],
  },
};

/** What stays English: in which files, which texts there (all, when none is said), and why. */
type Kept = { why: string; in: RegExp; says?: RegExp };

/** English a person may read, in no group above: found by this test, and nobody has decided yet. */
const UNDECIDED: Kept[] = [
  {
    why: "the server's own answers, a bare line on a white page",
    in: /^server\.mjs$/,
    says: /^Too many (requests|new visitors); try again|^Say the request's length/,
  },
  {
    why: "Ask's answer to a visitor where no model is set up",
    in: /^src\/generated\/ask\.server\.ts$/,
    says: /^The app answers questions it can read by itself/,
  },
  {
    why: "a browser whose push address or keys are refused, under the person's choices",
    in: /^src\/kit\/push\.server\.ts$/,
    says: /^This (push address cannot be used|browser's push keys)/,
  },
  {
    why: "a change saved whose own code after it threw what is no error",
    in: /^src\/generated\/hooks\.ts$/,
    says: /^The change was saved, but what follows it failed\.$/,
  },
  {
    why: "sample records of a model whose spec has none",
    in: /^src\/db\/seed\.ts$/,
  },
];

const ON_PURPOSE: Kept[] = [
  {
    why: "the Windows environment variable passed by name to the app's test process",
    in: /^vite\.config\.ts$/,
    says: /^SystemRoot$/,
  },
  {
    why: "what the development server says to the person building the app, and the log; a built app says Not found",
    in: /^src\/kit\/listed\.server\.ts$/,
    says: /^(The app's spec does not name …\. …|A page of your own is .*|The app is being written\. .*|Not on the list of what the app answers: …|a server function|the server function …|… at …|the route …|Not found)$/,
  },
  {
    why: "diagnostics for the person building the app, printed by Vite during the build",
    in: /^src\/kit\/(function-manifest|listed-answers)\.ts$/,
    says: /^(Repeated server function: …|Cannot read (the server function manifest|a server function entry|the route tree|an entry of the route tree)\.|Listed, and not in this build: …|The app's spec does not name these, .*|A page of your own is .*|from its load, .*|is an incoming entry\. .*|this an ordinary project, .*|The build was not compared with .*)$/,
  },
  {
    why: "class names of the filled button variants, after the edge they share",
    in: /^src\/components\/ui\/button\.tsx$/,
    says: /^… bg-/,
  },
  {
    why: "names of headers, and what stands in them",
    in: /./,
    says: /^[A-Z]\w*(-[A-Z]\w*)+$|^(Bearer|Basic) …$|^vapid t=/,
  },
  {
    why: "a mail's, a push's and an event stream's own format",
    in: /^src\/kit\/(mail|sms\.server|live\.server|push-crypto\.server)\.ts$/,
    says: /^(To|Subject|References|Message-ID)$|^To: …|^event: |^Content-Encoding: |^WebPush: info/,
  },
  {
    why: "names of firms, of what a browser has, and of what a file or an error is known by",
    in: /^src\/|^playwright/,
    says: /^(Google|Microsoft|Apple|Facebook|Google Chrome|Desktop Chrome|OggS.*|OpusHead|PushManager|Notification|AccessDenied)$|constraint failed$/,
  },
  {
    why: "the name in the footer's line, in an app that says what it was built with (builtWith)",
    in: /^src\/generated\/site\.ts$/,
    says: /^Smithable$/,
  },
  {
    why: "code, addresses and CSS written as text",
    in: /./,
    says: /^(const|export) \{|^<\?xml|^User-agent: |^vite dev|^noopener |^color-mix\(|^RepairEstimateCalculator$/,
  },
  {
    why: "the database's queries, and what stops a start or a migration: for who runs the app",
    in: /^src\/db\/(index|schema|changed-values)\.ts$/,
  },
  {
    why: "a setting that is missing or a fault of the app's own, for its log",
    in: /^src\/(lib\/auth|kit\/(uploads|view\.server|contact\.server|payments\.server|payments-providers\.server|call\.server|push-browser))\.ts$/,
    says: /^Set BETTER_AUTH_SECRET|^Upload quota scan|^the sent copy was not stored$|^There is no owner to mail$|^the provider is not set up$|^Mollie gave no checkout page$|^Proxy response|^no push here$/,
  },
  {
    why: "kept or compared, never shown",
    in: /^src\/(kit\/(audit|outgoing|sms)\.server|generated\/timers\.server)\.ts$/,
    says: /^(the app|waiting for its address|phone code|given up)$/,
  },
  {
    why: "compared when the mail provider refuses its sender",
    in: /^src\/kit\/mail\.ts$/,
    says: /^Invalid sender$/,
  },
  {
    why: "put in words where it is shown (refusalText in kit/refusal.ts)",
    in: /^src\/generated\/actions\//,
    says: /^This cannot be done now\.$/,
  },
  {
    why: "a default no caller leaves as it is (the words have speechVoiceNumber)",
    in: /^src\/kit\/voice-options\.ts$/,
  },
  {
    why: "a payment's name at the provider where the app gives none",
    in: /^src\/kit\/payments-providers\.server\.ts$/,
    says: /^Payment$/,
  },
  {
    why: "for who writes the app's own code, thrown while they try it",
    in: /^src\/(kit\/(caller|together|tell)\.server|kit\/testing|generated\/timers\.server)\.ts$/,
  },
  {
    why: "development only: the sample users and their door, and a provider not set up yet",
    in: /^src\/(routes\/(\[_dev\]\/|sign-in\.tsx)|(kit|generated)\/dev-door\.server\.ts|kit\/SignIn\.tsx)/,
    says: /^(?!.*error\.message)/,
  },
  {
    why: "for the app's maker, in development only: why a section's drawing is not drawn",
    in: /^src\/kit\/(DrawnRecords\.tsx|drawing-fits\.ts)$/,
  },
  {
    why: "refusals of a request no page makes",
    in: /^src\/(generated\/(keys\.server|my-time|names\.server)\.ts|kit\/(given-input|params|push\.server)\.ts|routes\/)/,
    says: /^No such (role|notification)\.$|^Unknown |^…: a text of 1 to|^…: not what this page is asked|^The range is not a week or a month\.$|^Sign in first\.$|^A name has 1 to 100 characters\.$/,
  },
  {
    why: "answers to programs: the API's records, /mcp and incoming calls",
    in: /^src\/(routes\/(incoming\/|api\/v1\/|mcp\.ts)|kit\/mcp\.server\.ts)/,
  },
  {
    why: "a file or a part of one that is not there, said to who asks for its address",
    in: /^src\/(routes\/files\/|kit\/uploads\.ts|generated\/review\.server\.ts)/,
    says: /^Not found$|^No such (part|width)$/,
  },
  {
    why: "told to a model: the assistant's instructions, its tools and what they answer",
    in: /^src\/(kit\/(assistant\.server|grounded|tools)|generated\/(ask|mcp)\.server)\.ts$/,
  },
  {
    why: "told to a model or a program that counts or splits records",
    in: /^src\/generated\/[\w-]+\.server\.ts$/,
    says: /^There is no field "…" to split by|^More than 10,000 records|^No .* has "…" in …; the nearest: |^… needs a number field: |^there are none$/,
  },
  {
    why: "the app card is English for now (docs/design/app-card.md)",
    in: /^src\/lib\/app-card\.server\.ts$/,
  },
];

const examples = import.meta.glob("../../../examples/ultra/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

const templates = Object.fromEntries(
  Object.entries(
    import.meta.glob("../templates/**/*.{ts,tsx,mjs}", {
      query: "?raw",
      import: "default",
      eager: true,
    }) as Record<string, string>,
  ).map(([path, code]) => [path.replace("../templates/", ""), code]),
);

const READ = /\.(tsx?|mjs|js)$/;
const NOT_READ = /\.(test|spec)\.tsx?$|^src\/(custom|kit\/words)\/|^src\/kit\/words\.ts$/;

const flat = (text: string) => text.replace(/\s+/g, " ").trim().toLowerCase();

/** The example that uses the most, and what it lacks: a record a user must own, written to by mail. */
function app() {
  const file = (name: string) => examples[`../../../examples/ultra/${name}`] ?? "";
  const text = file("smithable.yml")
    .replace(
      /^models:\n/m,
      "$&  Loan:\n    ownedBy: lender\n    fields: { title: string!, lender: User! }\n",
    )
    .replace(/^pages:\n/m, "$&  loans: { crud: Loan, contact: owner }\n");
  const spec = validateSpec({ path: "smithable.yml", text });
  expect(spec.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const ir = spec.ir as SpecIR;
  const auth = validateAuth({ path: "a", text: file("smithable.auth.yml") }, ir).auth as AuthIR;
  const ux = validateUx({ path: "u", text: file("smithable.ux.yml") }, ir).ux;
  const content: ContentIR = {
    ...(validateContent({ path: "c", text: file("smithable.content.yml") }, ir)
      .content as ContentIR),
    language: "sv",
  };
  const files = generateApp(ir, { smithableVersion: "0.0.0", auth, ux, content });
  // The spec's own texts are its maker's, in any language; so are its names, in words.
  const texts = flat(JSON.stringify([ir, auth, ux, content]).replace(/\\n|\\"/g, " "));
  const names = new Set(
    [...JSON.stringify([ir, auth]).matchAll(/"([A-Za-z]\w*)"/g)].map(([, name = ""]) =>
      humanize(name).toLowerCase(),
    ),
  );
  const isName = (text: string) => names.has(text) || texts.includes(`"${text}"`);
  const own = (text: string) =>
    (text.includes(" ") && texts.includes(flat(text))) ||
    // "Workshop session #…", "Session: starts", and one of several.
    flat(text)
      .split(/[:.]/)
      .map((part) => part.replace(/^[^\p{L}“]+|[^\p{L}”]+$/gu, ""))
      .every(
        (part) =>
          !part || isName(part) || isName(part.replace(/(ie)?s$/, (e) => (e === "ies" ? "y" : ""))),
      );
  return { files, own };
}

type Node = { type: string; [key: string]: unknown };

/** The texts a file's code holds that read as something said, each with its line. */
function said(code: string): { line: number; text: string }[] {
  const found: { line: number; text: string }[] = [];
  const say = (node: Node, value: string, sure: boolean) => {
    const text = value.trim().replace(/\s+/g, " ");
    // A capital and small letters, or two words; one word where it says why (`note: "declined"`).
    if (!/\p{L}{2}/u.test(text)) return;
    if (!sure && !/^\p{Lu}\p{Ll}|\p{Ll} \p{Ll}|… \p{Ll}+ …/u.test(text)) return;
    // Classes and other CSS: half the words or more are written as no word is.
    const words = text.split(" ");
    const css = words.filter((word) => /\w-[\w[(]|\w:\S|[[(]/.test(word)).length;
    if (/^[^\p{Lu}…]/u.test(text) && css * 2 >= words.length) return;
    found.push({ line: (node.loc as { start: { line: number } }).start.line, text });
  };
  const visit = (node: Node, parent: Node, why: boolean) => {
    // A module's name, a type and a query (sql`…`) are read by no one in the app.
    if (
      /^(Import|ExportAll)Declaration$|^TaggedTemplate|^TS(Literal|TypeA|Interface)/.test(node.type)
    )
      return;
    const name = (of: unknown) => (of as Node | undefined)?.name as string | undefined;
    if (node.type === "JSXAttribute" && /^(className|id|data-.*)$/.test(String(name(node.name))))
      return;
    // The log is for who runs the app.
    const callee = node.callee as Node | undefined;
    if (node.type === "CallExpression" && /^(log|console)$/.test(name(callee?.object) ?? ""))
      return;
    // Compared with, a text is a value, not something said.
    const compared = /^[!=]==?$/.test(String(parent.operator)) || parent.type === "SwitchCase";
    const isWhy = (key: unknown) => /^(reason|note|error|why)$/.test(name(key) ?? "");
    if (node.type === "ObjectProperty") why = isWhy(node.key);
    else if (node.type === "LogicalExpression") why ||= isWhy((node.left as Node).property);
    else if (node.type !== "ConditionalExpression" && !/Literal$/.test(node.type)) why = false;
    if (!compared && (node.type === "JSXText" || node.type === "StringLiteral"))
      say(node, String(node.value), why);
    if (!compared && node.type === "TemplateLiteral")
      say(
        node,
        (node.quasis as { value: { cooked: string } }[]).map((q) => q.value.cooked).join("…"),
        why,
      );
    for (const [key, value] of Object.entries(node)) {
      if (key === "loc" || key.endsWith("Comments") || (key === "key" && !node.computed)) continue;
      for (const child of Array.isArray(value) ? value : [value])
        if (typeof child?.type === "string") visit(child as Node, node, why);
    }
  };
  const parsed = parse(code, { sourceType: "module", plugins: ["typescript", "jsx"] });
  visit(parsed.program as unknown as Node, { type: "" }, false);
  return found;
}

/** Every name in the app's words, however deep: a text kept in the log or on a row as the key of its words. */
const keysOf = (words: object): string[] =>
  Object.entries(words).flatMap(([key, value]) => [
    key,
    ...(value && typeof value === "object" ? keysOf(value) : []),
  ]);

/** What the whole app and the kit say in English, but the spec's own, by file: "text" → its line. */
async function english(): Promise<Map<string, { file: string; text: string; line: number }>> {
  const [words, script]: string[] = [
    "../templates/src/kit/words/sv.ts",
    "../../../scripts/kit-words.mjs",
  ];
  const { w } = (await import(words as string)) as { w: object };
  const { readsErrors } = (await import(script as string)) as {
    readsErrors: (source: string) => number[];
  };
  const worded = new Set(keysOf(w));
  const { files, own } = app();
  // The app's files, and those of the kit it has no use for.
  const read = new Map([
    ...Object.entries(templates).filter(([path]) => /^server|^src\/kit\//.test(path)),
    ...files.map((f) => [f.path, f.content] as const),
  ]);
  const found = new Map<string, { file: string; text: string; line: number }>();
  for (const [file, code] of read) {
    if (!READ.test(file) || NOT_READ.test(file)) continue;
    const add = (text: string, line: number) => {
      const key = `${file}: ${text}`;
      if (!found.has(key)) found.set(key, { file, text, line });
    };
    // The kit does not know the spec, so no text of its is the spec's.
    for (const { text, line } of said(code))
      if (!worded.has(text) && (file in templates || !own(text))) add(text, line);
    // On a screen, what an error says as it came is in the words of whoever threw it.
    const lines = code.split("\n");
    if (file.endsWith(".tsx"))
      for (const line of readsErrors(code)) add((lines[line - 1] ?? "").trim(), line);
  }
  return found;
}

const keys = (texts: Texts) =>
  Object.entries(texts).flatMap(([file, said]) => said.map((text) => `${file}: ${text}`));

test("a whole app in Swedish and the kit say nothing in English but what is listed here, with why", async () => {
  const found = await english();
  const listed = Object.values(LEFTOVERS).flatMap(keys);
  const kept = [...UNDECIDED, ...ON_PURPOSE];
  const unused = new Set(kept);
  const unlisted: string[] = [];
  for (const [key, { file, text, line }] of found) {
    const by = kept.filter((k) => k.in.test(file) && (k.says?.test(text) ?? true));
    for (const k of by) unused.delete(k);
    // On one list, not on both: a leftover that comes back after it was mended must fail.
    if (Number(listed.includes(key)) + Number(by.length > 0) !== 1)
      unlisted.push(`${file}:${line}: ${text}`);
  }
  // Take the words from words/en.ts and words/sv.ts; or say here why it stays English.
  expect(unlisted).toEqual([]);
  // Mended: take its line away from the list.
  expect(listed.filter((key) => !found.has(key))).toEqual([]);
  expect([...unused].map((k) => k.why)).toEqual([]);
});

test("the reader finds what is said, and leaves the log, a query, a class and a compared text", () => {
  const texts = (code: string) => said(code).map(({ text }) => text);
  expect(texts('throw new BadInput("Choose at most 100.");')).toEqual(["Choose at most 100."]);
  expect(texts('const why = () => "it is not an address";')).toEqual(["it is not an address"]);
  expect(texts('set({ note: late ? "declined" : why ?? "disputed", kind: "disputed" });')).toEqual([
    "declined",
    "disputed",
  ]);
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the code read holds a template.
  expect(texts("`${some} and ${last}`")).toEqual(["… and …"]);
  expect(texts("<p>Not here</p>")).toEqual(["Not here"]);
  expect(
    texts(`
      import x from "Some module";
      log.error("A refund was refused", { error });
      if (event.key === "Page Down") sql\`select one from two\`;
      const look = "flex min-h-11 items-center gap-2";
      type T = "Some text";
    `),
  ).toEqual([]);
});

test("the generated refusals use the app’s words and leave field identifiers out", () => {
  const { files } = app();
  const server = (name: string) =>
    files.find((f) => f.path === `src/generated/${name}.server.ts`)?.content;
  expect(server("repair")).toContain("w.confirmAddressFirst");
  expect(server("repair")).toContain('w.nameOwner("member email")');
  expect(server("repair")).not.toContain("(memberEmail)");
  expect(server("loan")).toContain('w.ownerForKey("lender")');
  expect(server("loan")).toContain('w.ownerForTimer("lender")');
  expect(server("bench")).toContain("ids.length > 100) throw new BadInput(w.relatedLimit(100))");
  expect(server("user-choices")).toContain("throw new BadInput(w.twoLetters)");
});

test("every payment note and delivery reason has words at display time in both languages", async () => {
  const format: string = "../templates/src/kit/format.ts";
  const { paymentNote, deliveryReason, detailTexts } = await import(format);
  const translations: string[][] = [];
  for (const language of ["en", "sv"]) {
    const file = `../templates/src/kit/words/${language}.ts`;
    const { w } = await import(file);
    const lines: string[] = [];
    for (const [words, display] of [
      [w.paymentNotes, paymentNote],
      [w.deliveryReasons, deliveryReason],
    ]) {
      for (const key of Object.keys(words)) {
        const stored = key.replaceAll("…", "403");
        const line = display(stored, words);
        expect(line, key).not.toBe(stored);
        expect(line, key).toMatch(/[.!?]/);
        if (key.includes("…")) expect(line).toContain("403");
        lines.push(line);
      }
      for (const other of ["external message", "constructor", "__proto__"])
        expect(display(other, words)).toBe(other);
    }
    translations.push(lines);
    const reasons = w.deliveryReasons;
    const push = deliveryReason(
      "a browser's push address was refused: it is not https; the push service answered 503",
      reasons,
    );
    expect(push).toContain(reasons["it is not https"]);
    expect(push).toContain(reasons["the push service answered …"]("503"));
    expect(deliveryReason("Not sent: the call cannot be read.", reasons)).toContain(
      reasons["the call cannot be read"],
    );
    expect(
      deliveryReason("The address of Store is refused: it does not resolve.", reasons),
    ).toContain(reasons["it does not resolve"]);
    expect(paymentNote("an amount of 2.45 cannot be paid in SEK", w.paymentNotes)).toContain(
      "2.45 SEK",
    );
    expect(w.smsNoSettings).not.toContain("SMS_");
  }
  // The words go by the line's action, never by the text alone.
  const said = (details: Record<string, string>, action: string) =>
    detailTexts(details, String, action);
  expect(said({ note: "raw reason" }, "paid")).toEqual({ note: "raw reason" });
  expect(said({ error: "constructor" }, "mail not sent")).toEqual({ error: "constructor" });
  expect(translations[0]?.every((line, i) => line !== translations[1]?.[i])).toBe(true);
  for (const action of ["paid", "payment failed"])
    for (const note of ["cancelled", "declined", "disputed"])
      expect(said({ note }, action)).toEqual({ note: paymentNote(note) });
  const error = "the push service answered 503";
  for (const action of [
    "mail not sent",
    "text not sent",
    "text unknown",
    "call not made",
    "push not sent",
  ])
    expect(said({ error }, action)).toEqual({ error: deliveryReason(error) });
  for (const action of ["created", "timer given up", "markPaid"])
    expect(said({ note: "declined", error, title: "declined" }, action)).toEqual({
      note: "declined",
      error,
      title: "declined",
    });
});
