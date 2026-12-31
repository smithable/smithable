import {
  type AuthIR,
  assistantOffer,
  type ContentIR,
  emptyContent,
  LANGUAGES,
  type SpecIR,
  validateAuth,
  validateContent,
  validateSpec,
} from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { generateApp } from "./generate.js";

const display = vi.hoisted(() => ({ language: "en" }));
vi.mock("../templates/src/kit/words.ts", async (original) => {
  const words = Object.fromEntries(
    await Promise.all(
      LANGUAGES.map(async (language) => {
        const path: string = `../templates/src/kit/words/${language}.ts`;
        const { w } = (await import(path)) as { w: Record<string, unknown> };
        return [language, w] as const;
      }),
    ),
  );
  return {
    ...(await original<object>()),
    w: new Proxy({}, { get: (_, key: string) => words[display.language]?.[key] }),
  };
});
afterEach(() => {
  display.language = "en";
});

// The kit file is the app's own; it is loaded as the app would have it, not compiled here.
const path: string = "../templates/src/kit/ask.ts";
const { STARTERS, readQuestion, smallTalk, starters, suggestions, turnsOf } = (await import(
  path
)) as {
  STARTERS: string;
  readQuestion: (question: string, kinds: unknown[]) => Record<string, unknown> | undefined;
  smallTalk: (question: string) => string | undefined;
  suggestions: (kinds: unknown[]) => string[];
  starters: (kinds: unknown[]) => string[];
  turnsOf: (value: unknown) => { question: string; answer: string }[];
};

const raw = import.meta.glob("../../../examples/*/smithable*.yml", {
  query: "?raw",
  import: "default",
  eager: true,
}) as Record<string, string>;

/** A starter's kinds of record in the words people use, as an administrator inside the app. */
function kindsOf(starter: string) {
  const at = (file: string) => raw[`../../../examples/${starter}/${file}`] as string;
  const ir = validateSpec({ path: "smithable.yml", text: at("smithable.yml") }).ir as SpecIR;
  const auth = validateAuth({ path: "smithable.auth.yml", text: at("smithable.auth.yml") }, ir)
    .auth as AuthIR;
  const content = validateContent(
    { path: "smithable.content.yml", text: at("smithable.content.yml") },
    ir,
  ).content as ContentIR;
  return assistantOffer(ir, auth, { role: "admin" }, { scope: "app", content }).kinds;
}
const crm = kindsOf("crm");
const ask = (question: string, kinds = crm) => readQuestion(question, kinds);

test("how many: a count, with a choice's value, by a field, in a month", () => {
  expect(ask("How many customers do we have?")).toEqual({ tool: "measure", kind: "Customer" });
  expect(ask("How many customers are enterprise?")).toEqual({
    tool: "measure",
    kind: "Customer",
    where: { segment: "enterprise" },
  });
  expect(ask("How many orders are still drafts?")).toEqual({
    tool: "measure",
    kind: "Order",
    where: { status: "draft" },
  });
  expect(ask("Orders per status?")).toEqual({ tool: "measure", kind: "Order", by: "status" });
  expect(ask("How many invoices per status?", kindsOf("invoicing"))).toEqual({
    tool: "measure",
    kind: "Invoice",
    by: "status",
  });
  // "placed in September" is about when, not about the status "placed".
  expect(ask("How many orders were placed in September 2026?")).toEqual({
    tool: "measure",
    kind: "Order",
    where: { placedAt: { from: "2026-09-01", to: "2026-09-30" } },
  });
});

test("a sum or an average of the number field named, or of the only one", () => {
  expect(ask("What is the total of all placed orders?")).toEqual({
    tool: "measure",
    kind: "Order",
    of: "sum total",
    where: { status: "placed" },
  });
  expect(ask("What is the average order total?")).toEqual({
    tool: "measure",
    kind: "Order",
    of: "average total",
  });
  expect(ask("What's the total credit limit of our SMB customers?")).toEqual({
    tool: "measure",
    kind: "Customer",
    of: "sum creditLimit",
    where: { segment: "smb" },
  });
});

test("lists, a field of a named record, and the largest or smallest", () => {
  expect(ask("Which customers are in the government segment?")).toEqual({
    tool: "find",
    kind: "Customer",
    where: { segment: "government" },
    limit: 50,
  });
  expect(ask("Which orders are over 5 000 €?")).toEqual({
    tool: "find",
    kind: "Order",
    where: { total: { over: 5000 } },
    limit: 50,
  });
  expect(ask("What is Nordic Timber's credit limit?")).toEqual({
    tool: "find",
    kind: "Customer",
    search: "nordic timber",
    fields: ["creditLimit"],
    limit: 3,
  });
  expect(ask("What's Baltic Freight's phone number?")).toMatchObject({
    kind: "Customer",
    search: "baltic freight",
    fields: ["phone"],
  });
  // An app with one kind of record needs no noun: "furniture" is a category, "thing" any item.
  const market = kindsOf("marketplace");
  expect(ask("Show me furniture under 100 €.", market)).toEqual({
    tool: "find",
    kind: "Item",
    where: { price: { under: 100 }, category: "furniture" },
    limit: 50,
  });
  expect(ask("What's the cheapest thing in electronics?", market)).toEqual({
    tool: "find",
    kind: "Item",
    where: { category: "electronics" },
    sort: "price",
    limit: 1,
  });
  expect(ask("What is the most expensive item?", market)).toMatchObject({
    sort: "-price",
    limit: 1,
  });
  // A value by its label ("like new" is likeNew).
  expect(ask("Which items are like new?", market)).toMatchObject({
    where: { condition: "likeNew" },
  });
});

test("every word must be accounted for: what the rules do not fully read is left to the model", () => {
  for (const question of [
    // A word that turns the question into another one.
    "How many orders are not shipped?",
    "Which customers have never ordered anything?",
    "What is our largest order, and who placed it?",
    "How many customers or orders do we have?",
    // A word the app's vocabulary does not have.
    "How many orders are still open?",
    "Which orders go by express shipping?",
    "How many customers are in Mariehamn?",
    "How much has Skerry Software ordered in total?",
    "Who has the highest credit limit?",
    // A field no kind has, or that two could mean.
    "What is Nordic Timber's shoe size?",
    // Nothing at all.
    "",
    "Hello!",
  ])
    expect(ask(question), question).toBeUndefined();
  // Two date fields: which one "in September" means is not the rules' to guess.
  expect(
    ask("How many incidents were there in September 2026?", kindsOf("status")),
  ).toBeUndefined();
});

test("of the bench's hundred questions that only read, the rules answer about three in ten", () => {
  // The count is kept so a change to the rules shows what it does to it (docs/design/assistant.md §9).
  const questions: [string, string[]][] = [
    ["invoicing", ["How many invoices are there?", "Which invoices are overdue?"]],
    ["status", ["Which incident are we monitoring?", "Which components are operational?"]],
    ["booking", ["How many posts are published?", "How many instructors do we have?"]],
    ["records", ["Which are our favorites?", "How many items of each kind?"]],
  ];
  for (const [starter, asked] of questions)
    for (const question of asked) expect(ask(question, kindsOf(starter)), question).toBeDefined();
});

test("a chat: small talk by rule, questions to try that the rules read, earlier turns cut short", () => {
  expect(smallTalk("Hi!")).toBe("Hello! Ask me about the records you can see here.");
  expect(smallTalk("thanks a lot")).toMatch(/welcome/);
  expect(smallTalk("What can you do?")).toMatch(/^I answer questions/);
  expect(smallTalk("how many customers")).toBeUndefined();
  const tries = suggestions(crm);
  expect(tries.length).toBeGreaterThan(1);
  // Each one is read by the rules, so trying it costs nothing.
  for (const question of tries) expect(ask(question), question).toBeDefined();
  const turns = turnsOf([
    ...Array.from({ length: 8 }, (_, i) => ({ question: `q${i}`, answer: "x".repeat(900) })),
    { question: 1, answer: "not a turn" },
  ]);
  expect(turns.map((t) => t.question)).toEqual(["q3", "q4", "q5", "q6", "q7"]);
  expect(turns[0]?.answer.length).toBe(500);
  expect(turnsOf("nope")).toEqual([]);
});

test.each(LANGUAGES)("Ask's suggestions and the single-kind list work in %s", (language) => {
  display.language = language;
  const picked = crm.filter((kind) => kind.model === "Customer");
  expect(picked).toHaveLength(1);
  const [kind] = picked.map((kind) =>
    language === "sv" ? { ...kind, label: "Kund", pluralLabel: "Kunder" } : kind,
  );
  if (!kind) throw new Error("Missing the customer kind");
  const by = kind.by[0];
  expect(by).toBeDefined();
  expect(suggestions([kind]).map((question) => ask(question, [kind]))).toEqual([
    { tool: "measure", kind: "Customer" },
    { tool: "measure", kind: "Customer", by },
  ]);
  const one = [{ ...kind, by: [] }];
  expect(starters(one).map((question) => ask(question, one))).toEqual([
    { tool: "measure", kind: "Customer" },
    { tool: "find", kind: "Customer", limit: 50 },
  ]);
});

test("Swedish questions can use a localized month and bounds and leave unsupported clauses unread", () => {
  display.language = "sv";
  const kinds = crm.map((kind) =>
    kind.model === "Order" ? { ...kind, label: "Order", pluralLabel: "Ordrar" } : kind,
  );
  expect(ask("Hur många ordrar under oktober 2026?", kinds)).toEqual({
    tool: "measure",
    kind: "Order",
    where: { placedAt: { from: "2026-10-01", to: "2026-10-31" } },
  });
  expect(ask("Visa ordrar över 5 000 kr", kinds)).toEqual({
    tool: "find",
    kind: "Order",
    where: { total: { over: 5000 } },
    limit: 50,
  });
  const customers = crm
    .filter((kind) => kind.model === "Customer")
    .map((kind) => ({
      ...kind,
      fields: kind.fields.map((field) =>
        field.name === "phone" ? { ...field, label: "Telefon" } : field,
      ),
    }));
  expect(ask("Vad är telefon för Lars?", customers)).toEqual({
    tool: "find",
    kind: "Customer",
    search: "lars",
    fields: ["phone"],
    limit: 3,
  });
  expect(ask("Hur många ordrar under 2026?", kinds)).toBeUndefined();
  expect(ask("Hur många ordrar över 2026?", kinds)).toBeUndefined();
  expect(ask("Hur många ordrar under 2026 kr?", kinds)).toEqual({
    tool: "measure",
    kind: "Order",
    where: { total: { under: 2026 } },
  });
  expect(ask("Hur många ordrar under 2 000 kr?", kinds)).toEqual({
    tool: "measure",
    kind: "Order",
    where: { total: { under: 2000 } },
  });
  expect(ask("Visa ordrar efter oktober 2026", kinds)).toBeUndefined();
  expect(ask("Vad är summan av alla ordrar?", kinds)).toEqual({
    tool: "measure",
    kind: "Order",
    of: "sum total",
  });
  expect(ask("Vad är summan av alla ordrars belopp?", kinds)).toBeUndefined();
  const invoices = kindsOf("invoicing")
    .filter((kind) => kind.model === "Invoice")
    .map((kind) => ({
      ...kind,
      label: "Faktura",
      pluralLabel: "Fakturor",
      fields: [...kind.fields, { name: "belopp", label: "Belopp" }],
    }));
  expect(invoices).toHaveLength(1);
  expect(ask("Vad är belopp för alla fakturor?", invoices)).toBeUndefined();
  expect(ask("Vad är belopp för oktober 2026?", invoices)).toBeUndefined();
  expect(ask("Vad är summan av alla fakturors belopp?", invoices)).toBeUndefined();
  expect(ask("Visa alla ordrar utom de som är placerade", kinds)).toBeUndefined();
  expect(ask("Hur många ordrar i Mariehamn finns det?", kinds)).toBeUndefined();
});

test("Ask opened with nothing asked starts with two to four questions the rules read (T4157)", () => {
  // The page asks the app for them with this one question, which no person's own would be.
  expect(STARTERS).toBe("?");
  expect(readQuestion(STARTERS, crm)).toBeUndefined();
  const tries = starters(crm);
  expect(tries.length).toBeGreaterThanOrEqual(2);
  expect(tries.length).toBeLessThanOrEqual(4);
  expect(tries[0]).toMatch(/^How many .+ are there\?$/);
  for (const question of tries) expect(ask(question), question).toBeDefined();
  // A caller who can read one kind with nothing to split by still gets two, both read by the rules.
  const one = crm.filter((k) => k.model === "Customer").map((k) => ({ ...k, by: [] }));
  expect(one).toHaveLength(1);
  const alone = starters(one);
  expect(alone).toHaveLength(2);
  expect(alone[1]).toBe("Show all customers");
  for (const question of alone) expect(ask(question, one), question).toBeDefined();
  // The app's pages lead: a kind with no list page the person can open comes after those with one,
  // so the first questions are about the pages they see.
  const [first, second, ...rest] = crm.map((k) => ({ ...k }));
  expect(first && second).toBeTruthy();
  const withPages = [first, second, ...rest].map((k) => ({
    ...k,
    path: `/${k?.model}`,
    opens: true,
  }));
  const firstNoPage = withPages.map((k, i) => (i === 0 ? { ...k, opens: false } : k));
  expect(starters(withPages)[0]).toContain((first?.pluralLabel ?? "").toLowerCase());
  expect(starters(firstNoPage)[0]).not.toContain((first?.pluralLabel ?? "").toLowerCase());
  expect(starters(firstNoPage)[0]).toContain((second?.pluralLabel ?? "").toLowerCase());
  // No kinds to read, no questions: the box then stands alone.
  expect(starters([])).toEqual([]);
});

test("Ask's starters rank by the pages this caller can open, not by what they can read (T4157)", () => {
  // staff read every record (shared access) but open only the tasks page: the notes page is not theirs.
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Desk }
models:
  Note:
    fields:
      title: string!
  Task:
    fields:
      title: string!
pages:
  notes: { crud: Note }
  tasks: { crud: Task }
`,
  }).ir as SpecIR;
  const auth = validateAuth(
    {
      path: "smithable.auth.yml",
      text: "smithableAuth: 0.1\nsignIn: { providers: [google] }\ndefaultAccess: shared\nroles:\n  staff: { pages: [tasks] }\nassistant: { for: signed-in }\n",
    },
    ir,
  ).auth as AuthIR;
  const file = generateApp(ir, { smithableVersion: "0.0.0", auth, content: emptyContent() }).find(
    (f) => f.path === "src/generated/ask.server.ts",
  )?.content as string;
  const block = (role: string) =>
    file.slice(file.indexOf(`"${role}": () => [`)).split("\n  ],")[0] as string;
  const kind = (role: string, ui: string) =>
    block(role)
      .split("\n")
      .find((line) => line.includes(`kindWords(${ui},`)) as string;
  // An administrator opens both pages; staff read both kinds and open only tasks.
  expect(kind("admin", "noteUi")).toMatch(/"\/notes", true\)/);
  expect(kind("staff", "taskUi")).toMatch(/"\/tasks", true\)/);
  expect(kind("staff", "noteUi")).toMatch(/\[\], \[\]\)/);
  expect(kind("staff", "noteUi")).not.toContain("true)");
});

test("three values of one choice field are any of the three, not the last (T812)", () => {
  expect(ask("How many draft, placed, shipped orders do we have?")).toEqual({
    tool: "measure",
    kind: "Order",
    where: { status: ["draft", "placed", "shipped"] },
  });
});
