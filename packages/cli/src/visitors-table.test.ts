// Every way into a first build, against every kind of answer (T4951): visitors see records only by
// our own question's yes, or in a starter taken as it is, with no description and no answer. Every
// row is asked of the one function that settles it, keptPrivate; each road builds an app for one row
// of each kind, which shows that it calls the function and hands it what was said (T5238).
import { mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describedWith, STARTER_TEXTS, visitorsQuestion } from "@smithable/ai";
import { validateAuth, validateSpec, visitorWarnings } from "@smithable/core";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { answeredWith, create, describedStarter, openQuestions } from "./new.js";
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

// A small starter that shows visitors records, on a page of their own: closing a large one is slow.
const starter = STARTERS.business as Record<string, string>;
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
  "a description": "A public business site where visitors see the services",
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

/** The rows each road is walked with: every open kind, and a closed one for each way to say it. */
const walked = (
  [
    ["not named", "a description", "our Yes"],
    ["named", "a description", "paired, our Yes"],
    ["named", "no description", "none"],
    ["not named", "no description", "our Yes"],
    ["named", "no description", "paired, our Yes"],
    ["not named", "a description", "none"],
    ["named", "a description", "our No"],
    ["not named", "a description", "paired, our No"],
    ["named", "a description", "numbered yes"],
    ["named", "no description", "our No"],
    ["named", "no description", "paired, our No"],
    ["named", "no description", "numbered yes"],
  ] as const
).map((kind) => {
  const row = rows.find((r) => kind.every((part, i) => r[i] === part));
  if (!row) throw new Error(`Not a row of the table: ${kind.join(", ")}`);
  return row;
});

beforeEach(() => {
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  vi.stubEnv("SMITHABLE_NO_SAMPLES", "1");
  vi.stubEnv("XDG_CACHE_HOME", tempDir("visitors-cache-"));
  model.clarify.mockResolvedValue({ starter: "business", questions: [], usage: [] });
  model.draft.mockImplementation(async () => ({ kind: "draft", usage: [], files: starter }));
});
afterEach(() => vi.unstubAllEnvs());

test("the table has only the two open kinds of row, and each road is walked with all of them", () => {
  expect(rows).toHaveLength(72);
  for (const table of [rows, walked]) {
    const open = table.filter((row) => row[3]).map((row) => `${row[1]}, ${row[2]}`);
    expect([...new Set(open)].sort()).toEqual([
      "a description, our Yes",
      "a description, paired, our Yes",
      "no description, none",
      "no description, our Yes",
      "no description, paired, our Yes",
    ]);
  }
});

test.each(rows)(
  "the function: starter %s, %s, answer: %s: open %s",
  (named, description, answer, open) => {
    const { describe, answers } = input(description, answer);
    // What was said, as a build puts it together; undefined is nothing at all.
    const given = answers === undefined ? describe : answeredWith(describe ?? "", answers);
    // Not named: the starter the words choose, as without a model.
    const name = named === "named" || !describe ? "business" : describedStarter(given ?? "");
    const files = STARTERS[name] as Record<string, string>;
    expect(reads(files), name).not.toEqual([]);
    const kept = keptPrivate(files, given);
    expect(reads(kept.files).length > 0).toBe(open);
    expect(NOTICE.test(kept.assumption?.chosen ?? "")).toBe(!open);
  },
);

for (const [setUp, providers] of [
  ["a model", [{ name: "fixture" }]],
  ["no model", []],
] as const) {
  test.each(walked)(
    `command line, ${setUp}: starter %s, %s, answer: %s: open %s`,
    async (named, description, answer, open) => {
      model.providers.mockReturnValue([...providers]);
      // With nothing said at all the command line makes its own default, named here to have records.
      const { describe, answers } = input(description, answer);
      const name = named === "named" || !describe ? ["--starter", "business"] : [];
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
  test.each(walked.filter((row) => input(row[1], row[2]).describe))(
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
        ...(named === "named" ? { starter: "business" } : {}),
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

// Read as private, though it is not (T4980): our Yes wins, and what it opens is said before the
// build. Every other answer, and none, keeps it closed.
const INWARD = "A business app for our staff only";
const OPENED = /Anyone may read the .*Employee.* records, as you answered/;
const inward = ["none", "our Yes", "our No", "our question, limited", "paired, our Yes"];
test.each(inward.flatMap((answer) => [[], [{ name: "fixture" }]].map((p) => [answer, p] as const)))(
  "a description that reads as private, answer: %s, model: %j",
  async (answer, providers) => {
    model.providers.mockReturnValue(providers);
    const { fold, flag, yes } = ANSWERS[answer] ?? {};
    const describe = fold ? fold(INWARD) : INWARD;
    const dir = join(tempDir("visitors-inward-"), "app");
    let told = "";
    const io = { out: (t: string) => (told += t), err: (t: string) => (told += t) };
    const args = ["new", dir, "--yes", "--describe", describe];
    expect(await run([...args, ...(flag ? ["--answers", flag] : [])], io), told).toBe(0);
    // Where the no-model starter picked shows no records, there is nothing to open.
    const auth = readFileSync(join(dir, "smithable.auth.yml"), "utf8");
    expect(reads({ "smithable.auth.yml": auth }).length > 0).toBe(yes === true);
    expect(OPENED.test(told)).toBe(yes === true);

    const studio = tempDir("visitors-inward-studio-");
    mkdirSync(join(studio, "node_modules"));
    const said: string[] = [];
    const to = { describe, answers: flag };
    await replaceProject(studio, io, to, (stage, _files, assumptions) => {
      if (assumptions) said.push(`${stage}: ${assumptions.map((a) => a.chosen).join(" ")}`);
    });
    const made = readFileSync(join(studio, "smithable.auth.yml"), "utf8");
    expect(reads({ "smithable.auth.yml": made }).length > 0).toBe(yes === true);
    expect(OPENED.test(said.join("\n"))).toBe(yes === true);
  },
);

test("our Yes to a description that reads as private still shows nothing visitors send in", () => {
  const { files, assumption } = keptPrivate(
    site,
    asked("Yes, they can look")("Our site. It is private."),
  );
  expect(reads(files)).toEqual(["Service"]);
  expect(assumption?.question).toContain("the Enquiry records");
  expect(assumption?.chosen).toMatch(NOTICE);
  expect(assumption?.chosen).toContain("Anyone may read the Service records, as you answered");
});

// An edited starter description, by every way in (T4980): asked our question, still that starter
// without a model once it is answered, and told before the build what visitors see.
const own = STARTER_TEXTS.booking?.text ?? "";
const EDITED = own.replace("a blog and a contact form", "a contact form");
const STILL = /The booking starter with what your description changes/;
const authOf = (dir: string) => ({
  "smithable.auth.yml": readFileSync(join(dir, "smithable.auth.yml"), "utf8"),
});
const alone = (answer: string) => JSON.stringify([{ question: ours, answer }]);
test.each([
  ["none", undefined, undefined, false],
  ["folded Yes", asked("Yes, they can look"), undefined, true],
  ["folded No", asked("No, nothing"), undefined, false],
  ["paired Yes", undefined, alone("Yes, they can look"), true],
  ["paired No", undefined, alone("No, nothing"), false],
  ["paired, limited", undefined, alone("Yes, for members"), false],
] as const)(
  "an edited starter description, answer: %s: still that starter, no model",
  async (_answer, fold, answers, open) => {
    expect(EDITED).not.toBe(own);
    model.providers.mockReturnValue([{ name: "fixture" }]);
    model.draft.mockClear();
    model.clarify.mockClear();
    const describe = fold ? fold(EDITED) : EDITED;
    const dir = join(tempDir("visitors-edited-"), "app");
    let told = "";
    const io = { out: (t: string) => (told += t), err: (t: string) => (told += t) };
    // The hosted service names the starter clarify gave.
    const args = ["new", dir, "--yes", "--starter", "booking", "--describe", describe];
    expect(await run([...args, ...(answers ? ["--answers", answers] : [])], io), told).toBe(0);
    expect(told).toMatch(STILL);
    expect(reads(authOf(dir)).length > 0).toBe(open);
    expect(NOTICE.test(told)).toBe(!open);

    const studio = tempDir("visitors-edited-studio-");
    mkdirSync(join(studio, "node_modules"));
    const said: string[] = [];
    const code = await replaceProject(studio, io, { describe, answers }, (stage, files, chosen) => {
      if (chosen) said.push(`${stage} ${Boolean(files)}: ${chosen.map((a) => a.chosen).join(" ")}`);
    });
    expect(code, told).toBe(0);
    expect(reads(authOf(studio)).length > 0).toBe(open);
    // Studio is told before the build, with the files as they are then.
    expect(said.some((t) => /^building true: /.test(t) && NOTICE.test(t))).toBe(!open);
    expect(model.draft).not.toHaveBeenCalled();
    expect(model.clarify).not.toHaveBeenCalled();
  },
);

// The builder starter's own words, without the sentence on what people see: the edit itself closes
// it to visitors, and our Yes wins over that too.
const SHUT = (STARTER_TEXTS.builder?.text ?? "").split(/(?<=\.)\s+/).at(-1) ?? "";
test.each([
  ["none", undefined, false],
  ["Yes", "Yes, they can look", true],
  ["No", "No, nothing", false],
  ["limited", "Only members", false],
] as const)(
  "an edit that reads as private, answer: %s: told to Studio before the build what it opens",
  async (_answer, answer, open) => {
    model.providers.mockReturnValue([{ name: "fixture" }]);
    model.draft.mockClear();
    const { starter: picked, questions } = await openQuestions(SHUT, undefined, ".");
    expect(picked).toBe("builder");
    expect(questions.map((q) => q.question)).toEqual([ours]);
    for (const to of [
      { describe: answer ? asked(answer)(SHUT) : SHUT },
      { describe: SHUT, answers: answer && alone(answer) },
    ]) {
      const studio = tempDir("visitors-edited-shut-");
      mkdirSync(join(studio, "node_modules"));
      const said: string[] = [];
      let told = "";
      const io = { out: (t: string) => (told += t), err: (t: string) => (told += t) };
      const code = await replaceProject(studio, io, to, (stage, files, chosen) => {
        for (const a of chosen ?? []) said.push(`${stage} ${Boolean(files)}: ${a.chosen}`);
      });
      expect(code, told).toBe(0);
      expect(told).toMatch(/The builder starter with what your description changes/);
      expect(reads(authOf(studio))).toEqual(open ? reads(STARTERS.builder ?? {}) : []);
      if (open)
        expect(said).toEqual([
          expect.stringMatching(
            /^building true: Anyone may read the .* records, as you answered, though your description reads as private/,
          ),
        ]);
      else expect(said.join()).not.toContain("Anyone may read");
    }
    expect(model.draft).not.toHaveBeenCalled();
  },
);

test("at a terminal an edited starter description is asked, its own is not", async () => {
  model.providers.mockReturnValue([{ name: "fixture" }]);
  const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  try {
    const make = async (describe: string, answer?: string) => {
      model.ask.mockReset();
      model.ask.mockImplementation(async (_io, questions: { question: string }[]) =>
        answer === undefined ? undefined : questions.map(({ question }) => ({ question, answer })),
      );
      const dir = join(tempDir("visitors-tty-"), "app");
      const code = await create(dir, { out: () => {}, err: () => {} }, undefined, { describe });
      const questions = model.ask.mock.calls.flatMap((call) =>
        (call[1] as { question: string }[]).map((q) => q.question),
      );
      return { code, questions, open: code === 0 && reads(authOf(dir)).length > 0 };
    };
    expect(await make(EDITED, "Yes, they can look")).toEqual({
      code: 0,
      questions: [ours],
      open: true,
    });
    for (const answer of ["No, nothing", "Not sure", ""])
      expect(await make(EDITED, answer), answer).toEqual({
        code: 0,
        questions: [ours],
        open: false,
      });
    // An edit that itself reads as closed is asked too, and only its Yes keeps it open.
    for (const [answer, open] of [
      ["Yes, they can look", true],
      ["No, nothing", false],
    ] as const)
      expect(await make(SHUT, answer), answer).toEqual({ code: 0, questions: [ours], open });
    // Given up: nothing is made.
    expect(await make(EDITED)).toEqual({ code: 1, questions: [ours], open: false });
    // Answered already, or the starter's own words: not asked.
    expect((await make(asked("No, nothing")(EDITED), "Yes, they can look")).questions).toEqual([]);
    expect(await make(own, "No, nothing")).toEqual({ code: 0, questions: [], open: true });
  } finally {
    if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
    else Reflect.deleteProperty(process.stdin, "isTTY");
  }
});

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
    expect(kept.assumption?.chosen ?? "", name).not.toMatch(NOTICE);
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
  expect(await ask("A private booking app for our own staff only")).toContain(ours);
  expect(await ask("A list of customers and deals for our sales team, private")).not.toContain(
    ours,
  );
  // An edited starter description is asked it alone; the starter's own is asked nothing.
  expect(await ask(EDITED)).toEqual([ours]);
  expect(await ask(own)).toEqual([]);
  expect((await openQuestions(EDITED, undefined, ".")).questions.map((q) => q.question)).toEqual([
    ours,
  ]);
  expect((await openQuestions(own, undefined, ".")).questions).toEqual([]);
});
