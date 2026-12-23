// Every way into a first build, against every kind of answer (T4951): visitors see records only by
// our own question's yes, or in a starter taken as it is, with no description and no answer.
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describedWith, visitorsQuestion } from "@smithable/ai";
import { validateAuth, validateSpec, visitorWarnings } from "@smithable/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { create } from "./new.js";
import { keptPrivate } from "./new-access.js";
import { replaceProject } from "./replace.js";
import { STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";

const model = vi.hoisted(() => ({
  clarify: vi.fn(),
  draft: vi.fn(),
  providers: vi.fn(),
  ask: vi.fn(),
}));
vi.mock("@smithable/ai", async (original) => ({
  ...(await original<typeof import("@smithable/ai")>()),
  clarifyProject: model.clarify,
  draftProjectByOperations: model.draft,
}));
vi.mock("./ask.js", async (original) => ({
  ...(await original<typeof import("./ask.js")>()),
  providersFor: model.providers,
  confirm: async () => true,
}));
vi.mock("./new-questions.js", async (original) => ({
  ...(await original<typeof import("./new-questions.js")>()),
  askQuestions: model.ask,
}));
vi.mock("./generate.js", () => ({ generate: async () => 0 }));
vi.mock("./git.js", async (original) => ({
  ...(await original<typeof import("./git.js")>()),
  ensureRepository: vi.fn(),
}));
vi.mock("./io.js", async (original) => ({
  ...(await original<typeof import("./io.js")>()),
  exec: () => 0,
}));

const starter = STARTERS.booking as Record<string, string>;
const ours = visitorsQuestion().question;
const asked = (answer: string) => (text: string) =>
  describedWith(text, [{ question: ours, answer }]);

/** `--answers` as the hosted service gives them: each question with its answer (T4967). */
const paired = (question: string, ...answers: string[]) =>
  JSON.stringify([
    { question: "Which colours?", answer: "Blue; green" },
    ...answers.map((answer) => ({ question, answer })),
  ]);
const twice =
  (...answers: string[]) =>
  (text: string) =>
    describedWith(
      text,
      answers.map((answer) => ({ question: ours, answer })),
    );

/** Each kind of answer: folded into the description as Studio does, or given as `--answers`. */
const ANSWERS: Record<string, { fold?: (text: string) => string; flag?: string; yes?: true }> = {
  none: {},
  "our Yes": { fold: asked("Yes, they can look"), yes: true },
  "our No": { fold: asked("No, nothing") },
  "our question, limited": { fold: asked("Yes, for members") },
  "our question, unclear": { fold: asked("Not sure") },
  "another question's yes": {
    fold: (text) =>
      describedWith(text, [{ question: "Is it public?", answer: "Yes, they can look" }]),
  },
  "paired, our Yes": { flag: paired(ours, "Yes, they can look"), yes: true },
  "paired, our No": { flag: paired(ours, "No, nothing") },
  "paired, limited": { flag: paired(ours, "Yes, for members") },
  "our question twice, No then Yes": { fold: twice("No, nothing", "Yes, they can look") },
  "our question twice, Yes then No": { fold: twice("Yes, they can look", "No, nothing") },
  "paired twice, No then Yes": { flag: paired(ours, "No, nothing", "Yes, they can look") },
  "paired twice, Yes then No": { flag: paired(ours, "Yes, they can look", "No, nothing") },
  "paired, unclear": { flag: paired(ours, "Not sure") },
  "paired, another question's yes": { flag: paired("Is it public?", "Yes, they can look") },
  "paired, not whole": { flag: `[{"question":"${ours}","answer":"Yes, they can look"},{}]` },
  "numbered yes": { flag: "Yes, they can look" },
  "numbered no": { flag: "No, nothing" },
};
const DESCRIPTIONS = {
  "no description": undefined,
  "a description": "A public booking site where visitors see the sessions",
};
type Row = [starter: string, description: string, answer: string, open: boolean];
const rows: Row[] = ["named", "not named"].flatMap((named) =>
  Object.keys(DESCRIPTIONS).flatMap((description) =>
    Object.entries(ANSWERS).map(([answer, { yes }]): Row => {
      const asItIs = description === "no description" && answer === "none";
      return [named, description, answer, asItIs || yes === true];
    }),
  ),
);

const reads = (files: Record<string, string>) =>
  validateAuth({ path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" }).auth?.public
    .read ?? [];
const NOTICE = /Nobody: kept private until .* To open them: Who can, under No code/;
const input = (description: string, answer: string) => {
  const text = DESCRIPTIONS[description as keyof typeof DESCRIPTIONS];
  const { fold, flag } = ANSWERS[answer] ?? {};
  // A folded answer is part of the description, also where nothing else was said.
  return { describe: fold ? fold(text ?? "") : text, answers: flag };
};

beforeEach(() => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  vi.stubEnv("SMITHABLE_NO_SAMPLES", "1");
  vi.stubEnv("XDG_CACHE_HOME", tempDir("visitors-cache-"));
  model.clarify.mockResolvedValue({ starter: "booking", questions: [], usage: [] });
  model.draft.mockImplementation(async () => ({ kind: "draft", usage: [], files: starter }));
});
afterEach(() => vi.unstubAllEnvs());

test("the table has only the two open kinds of row", () => {
  expect(rows).toHaveLength(72);
  const open = rows.filter((row) => row[3]).map((row) => `${row[1]}, ${row[2]}`);
  expect([...new Set(open)].sort()).toEqual([
    "a description, our Yes",
    "a description, paired, our Yes",
    "no description, none",
    "no description, our Yes",
    "no description, paired, our Yes",
  ]);
});

for (const [setUp, providers] of [
  ["a model", [{ name: "fixture" }]],
  ["no model", []],
] as const) {
  test.each(rows)(
    `command line, ${setUp}: starter %s, %s, answer: %s: open %s`,
    async (named, description, answer, open) => {
      model.providers.mockReturnValue([...providers]);
      // With nothing said at all the command line makes its own default, named here to have records.
      const { describe, answers } = input(description, answer);
      const name = named === "named" || !describe ? ["--starter", "booking"] : [];
      const dir = join(tempDir("visitors-"), "app");
      let told = "";
      const io = { out: (t: string) => (told += t), err: (t: string) => (told += t) };
      const args = [
        ...["new", dir, "--yes", ...name],
        ...(describe ? ["--describe", describe] : []),
        ...(answers ? ["--answers", answers] : []),
      ];
      expect(await run(args, io), told).toBe(0);
      const auth = readFileSync(join(dir, "smithable.auth.yml"), "utf8");
      expect(reads({ "smithable.auth.yml": auth }).length > 0).toBe(open);
      expect(NOTICE.test(told)).toBe(!open);
    },
  );

  // Studio takes no build without a description, so those rows are not its own.
  test.each(rows.filter((row) => input(row[1], row[2]).describe))(
    `Studio, ${setUp}: starter %s, %s, answer: %s: open %s`,
    async (named, description, answer, open) => {
      model.providers.mockReturnValue([...providers]);
      const dir = tempDir("visitors-studio-");
      mkdirSync(join(dir, "node_modules"));
      let chosen = "";
      let told = "";
      const io = { out: (t: string) => (told += t), err: (t: string) => (told += t) };
      const to = {
        ...input(description, answer),
        ...(named === "named" ? { starter: "booking" } : {}),
      };
      const code = await replaceProject(dir, io, to, (_stage, _files, assumptions) => {
        if (assumptions) chosen = assumptions.map((a) => a.chosen).join("\n");
      });
      expect(code, told).toBe(0);
      const auth = readFileSync(join(dir, "smithable.auth.yml"), "utf8");
      expect(reads({ "smithable.auth.yml": auth }).length > 0).toBe(open);
      expect(NOTICE.test(chosen)).toBe(!open);
    },
  );
}

test.each(rows.filter((row) => row[0] === "named" && !ANSWERS[row[2]]?.flag))(
  "the function: starter %s, %s, answer: %s: open %s",
  (_named, description, answer, open) => {
    const kept = keptPrivate(starter, input(description, answer).describe);
    expect(reads(kept.files).length > 0).toBe(open);
    expect(NOTICE.test(kept.assumption?.chosen ?? "")).toBe(!open);
  },
);

test("a draft that came out with no sign-in is closed by the same rule", () => {
  const files = {
    "smithable.yml":
      "smithable: 0.1\napp: { name: A, description: B }\nmodels:\n  Artifact: { fields: { name: string! } }\npages:\n  artifacts: { crud: Artifact }\n",
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn: none\npublic:\n  pages: [artifacts]\n  read: [Artifact]\n",
  };
  expect(reads(files)).toEqual(["Artifact"]);
  const kept = keptPrivate(files, "A public archive");
  expect(reads(kept.files)).toEqual([]);
  expect(kept.assumption?.chosen).toMatch(NOTICE);
  expect(reads(keptPrivate(files, asked("Yes, they can look")("An archive")).files)).toHaveLength(
    1,
  );
});

// A site brought in: its pages stay public, its records never by themselves. The drafted app takes
// enquiries, and lets anyone read them as well as what the site showed.
const site = {
  "smithable.yml":
    "smithable: 0.1\napp: { name: Harbour, description: Haircuts }\nmodels:\n  Service: { fields: { name: string! } }\n  Enquiry: { fields: { name: string!, message: text! } }\npages:\n  services: { crud: Service }\n  home: { route: /, sections: { story: { text: }, contact: { form: Enquiry } } }\n",
  "smithable.auth.yml":
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: all }\nadmins: [owner@example.org]\npublic:\n  pages: [home, services]\n  read: [Service, Enquiry]\n  create: [Enquiry]\n",
};
test.each([
  ["none", {}, false],
  ["--answers yes", { answers: "Yes, they can look" }, false],
  ["--answers, paired, our Yes", { answers: paired(ours, "Yes, they can look") }, true],
  ["--answers, No then Yes", { answers: paired(ours, "No, nothing", "Yes, they can look") }, false],
  ["--answers, Yes then No", { answers: paired(ours, "Yes, they can look", "No, nothing") }, false],
  ["--answers, paired, our No", { answers: paired(ours, "No, nothing") }, false],
  ["our No", { said: "No, nothing" }, false],
  ["our question, unclear", { said: "Not sure" }, false],
  ["our Yes", { said: "Yes, they can look" }, true],
  [
    "none, with our Yes in the site's own text",
    { text: asked("Yes, they can look")("Cuts") },
    false,
  ],
] as [string, { answers?: string; said?: string; text?: string }, boolean][])(
  "a site brought in, answer: %s",
  async (_answer, { answers, said, text }, open) => {
    const url = "https://business.example/";
    const { extractSiteFacts } = await import("./site-facts.js");
    const { parseWebsiteInput } = await import("./website-input.js");
    const html = `<meta property="og:site_name" content="Harbour"><h1>Harbour</h1><a href="mailto:hello@example.test">Email</a><p>${text ?? "Haircuts by the harbour."}</p>`;
    model.providers.mockReturnValue([{ name: "fixture" }]);
    model.draft.mockImplementation(async () => ({ kind: "draft", usage: [], files: site }));
    model.clarify.mockResolvedValue({
      starter: "barbers",
      questions: said ? [visitorsQuestion()] : [],
      usage: [],
    });
    model.ask.mockResolvedValue([{ question: ours, answer: said ?? "" }]);
    const dir = join(tempDir("visitors-site-"), "app");
    let told = "";
    const io = { out: (t: string) => (told += t), err: (t: string) => (told += t) };
    const code = await create(dir, io, "barbers", {
      websiteInput: parseWebsiteInput({
        version: 1,
        facts: extractSiteFacts(html, url),
        images: [],
        sourceCorpus: { version: 1, pages: [] },
        originals: [],
        authorization: { id: "auth", site: url, images: false },
      }),
      ...(answers ? { answers } : {}),
      ...(said ? {} : { yes: true, unattended: true }),
      admin: "owner@example.test",
      pictureData: false,
      installed: true,
      stopAt: "content",
    });
    expect(code, told).toBe(0);
    const auth = readFileSync(join(dir, "smithable.auth.yml"), "utf8");
    expect(reads({ "smithable.auth.yml": auth })).toEqual(open ? ["Service"] : []);
    // The site's own page stays public, and visitors can still write.
    expect(auth).toMatch(/pages: \[?.*home/);
    expect(auth).toMatch(/create: \[?.*Enquiry/);
    const spec = readFileSync(join(dir, "smithable.yml"), "utf8");
    expect(spec).toMatch(/contact: \{ form: Enquiry \}/);
    // Said with a yes too: the enquiries it does not show.
    expect(told).toMatch(NOTICE);
    expect(told).toMatch(
      open ? /Who may read the Enquiry records/ : /the Service, Enquiry records/,
    );
  },
);

test("our Yes never shows what visitors send in, however it was drafted (T4951)", () => {
  const files = {
    "smithable.yml": `smithable: 0.1
app: { name: A, description: B }
models:
  Dish: { fields: { name: string! } }
  Order: { fields: { name: string!, lines: "OrderLine[]" } }
  OrderLine: { fields: { order: Order!, dish: Dish!, amount: int! } }
  Review: { fields: { text: text!, status: approved | waiting } }
  Project: { fields: { name: string!, order: Order } }
pages:
  dishes: { crud: Dish }
  orders: { crud: Order }
  reviews: { crud: Review }
  projects: { crud: Project }
`,
    "smithable.auth.yml": `smithableAuth: 0.1
signIn: { providers: [email] }
defaultAccess: private
roles: { admin: all }
admins: [owner@example.org]
public:
  pages: [dishes, orders, reviews, projects]
  read: [Dish, Order, OrderLine, { Review: { where: { status: approved } } }, Project]
  create: [Order, Review]
`,
  };
  expect(reads(files)).toHaveLength(5);
  const kept = keptPrivate(files, asked("Yes, they can look")("A public cafe"));
  // An order's lines go with it; a project that may name one is the owner's own.
  expect(reads(kept.files)).toEqual(["Dish", "Project"]);
  expect(kept.files["smithable.auth.yml"]).toMatch(/create: \[Order, Review\]/);
  expect(kept.assumption?.question).toContain("the Order, OrderLine, Review records");
  // What stays readable keeps the records it is limited to.
  const limited = {
    ...files,
    "smithable.auth.yml": files["smithable.auth.yml"].replace(
      "create: [Order, Review]",
      "create: [Order]",
    ),
  };
  const still = keptPrivate(limited, asked("Yes, they can look")("A public cafe"));
  expect(reads(still.files)).toEqual(["Dish", "Review", "Project"]);
  expect(still.files["smithable.auth.yml"]).toMatch(/Review: \{ where: \{ status: approved \} \}/);
});

test("what signed-in members add opens with our Yes, and its personal data is still warned about", () => {
  const files = {
    "smithable.yml":
      "smithable: 0.1\napp: { name: A, description: B }\nmodels:\n  Item: { fields: { name: string!, contact: email! } }\npages:\n  items: { crud: Item }\n",
    "smithable.auth.yml":
      "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\nroles: { admin: all, member: { pages: all, create: all } }\ndefaultRole: member\nadmins: [owner@example.org]\npublic:\n  pages: [items]\n  read: [Item]\n",
  };
  const row = (answer: string) => {
    const kept = keptPrivate(files, asked(answer)("A marketplace")).files;
    const { ir } = validateSpec({ path: "smithable.yml", text: kept["smithable.yml"] ?? "" });
    if (!ir) throw new Error("The spec is not valid.");
    const { auth, diagnostics } = validateAuth(
      { path: "smithable.auth.yml", text: kept["smithable.auth.yml"] ?? "" },
      ir,
    );
    if (!auth) throw new Error("The access rules are not valid.");
    // What a person is told before Publish.
    return { reads: auth.public.read, warned: visitorWarnings(ir, auth, diagnostics) };
  };
  const yes = row("Yes, they can look");
  expect(yes.reads).toEqual(["Item"]);
  expect(yes.warned.map((w) => w.code)).toContain("public-personal-data");
  const no = row("No, nothing");
  expect(no.reads).toEqual([]);
  expect(no.warned.map((w) => w.code)).not.toContain("public-personal-data");
});

test("no starter shows visitors what visitors send in: a yes changes none of them", () => {
  for (const [name, starter] of Object.entries(STARTERS)) {
    const files = starter as Record<string, string>;
    const kept = keptPrivate(files, asked("Yes, they can look")(""));
    expect(kept.assumption, name).toBeUndefined();
    expect(kept.files).toBe(files);
  }
});

test("clarify asks our question where the starter shows records, for the hosted service to pass on", async () => {
  model.providers.mockReturnValue([]);
  const ask = async (description: string) => {
    let told = "";
    const io = { out: (t: string) => (told += t), err: () => {} };
    expect(await run(["clarify", "--json", description], io)).toBe(0);
    return (JSON.parse(told).questions as { question: string }[]).map((q) => q.question);
  };
  expect(await ask("A public booking site where visitors see the sessions")).toContain(ours);
  expect(await ask("A private booking app for our own staff only")).not.toContain(ours);
});
