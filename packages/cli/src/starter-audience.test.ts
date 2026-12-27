// The starter suggestion weighs who the app is for (T767): a private description never gets a starter
// that lets anyone read its records unsaid, and a public catalogue still gets the collection starter.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import {
  describedWith,
  draftProject,
  draftProjectByOperations,
  type Provider,
  STARTER_TEXTS,
} from "@smithable/ai";
import { validateAuth, validateSpec, validateUx } from "@smithable/core";
import { expect, test, vi } from "vitest";
import {
  create,
  keptPrivate,
  noSignInAssumption,
  openQuestions,
  publicNote,
  publicRecords,
  starterFor,
} from "./new.js";
import { STARTERS } from "./starters.gen.js";
import { tempDir } from "./test-dir.js";

// The build test keeps only the draft: the build after it (install, drizzle-kit) has nothing
// installed to run here, and said "Command drizzle-kit not found" on every run.
vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

/** A description with our own question on visitors answered yes, as Studio folds it in. */
const chosen = (description: string) =>
  describedWith(description, [
    { question: "Should people see anything without signing in?", answer: "Yes, they can look" },
  ]);

const PRIVATE = [
  "A recipe collection for a family, with ingredients and shopping lists",
  "A list of our team's equipment and who has what",
  "My own collection of vinyl records",
];

test("a private description never gets a public starter unsaid", async () => {
  for (const description of PRIVATE) {
    // As the questions step and Studio read it, with no model.
    const asked = await openQuestions(description, undefined, ".");
    if (asked.starter && publicRecords(asked.starter).length)
      expect(asked.note, description).toMatch(
        /is a public site\. Your app keeps its .* records private/,
      );
    // As new --describe weighs the closest starter by words, whichever it was.
    for (const picked of ["records", "booking", "barbers", "marketplace"]) {
      const chosen = starterFor(description, picked);
      if (publicRecords(chosen.name).length)
        expect(chosen.note, `${description} / ${picked}`).toBeTruthy();
    }
  }
});

test("a description that asks for a public catalogue still gets the collection starter", async () => {
  const asked = await openQuestions(
    "A public catalogue of our museum's objects for visitors to browse online",
    undefined,
    ".",
  );
  expect(asked.starter).toBe("records");
  expect(asked.note).toMatch(/records starter is a public site/);
});

test("the note names what anyone can read and the operation that closes it", () => {
  expect(publicNote("records")).toBe(
    'The records starter is a public site: anyone can read its Item records without signing in. To keep them private: smithable op setPublic --pages home,privacy --read ""',
  );
  expect(publicNote("crm")).toBeUndefined();
});

/** A model that answers every call the same, as a test's stand-in. */
const answering = (answer: unknown): Provider => ({
  name: "fake",
  tier: "frontier",
  location: "eu",
  price: { input: 0, output: 0 },
  async complete() {
    return { text: JSON.stringify(answer), model: "fake", inputTokens: 1, outputTokens: 1 };
  },
});
const readable = (files: Record<string, string>) => {
  const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
  if (!ir) throw new Error("the draft's spec is not valid");
  return (
    validateAuth({ path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" }, ir).auth
      ?.public.read ?? []
  );
};

test("a first build is as private as its description, in both draft modes", async () => {
  const records = STARTERS.records as Record<string, string>;
  const drafts = async (description: string) => {
    // Whole files adapted from the starter: the model keeps its public read as it was.
    const whole = await draftProject({
      description,
      starter: records,
      providers: [answering(records)],
    });
    // As operations: the model makes a record of its own public.
    const ops = await draftProjectByOperations({
      description,
      providers: [
        answering({
          operations: [
            { op: "addModel", args: { model: "Thing", fields: { title: "string!" } } },
            { op: "addPage", args: { page: "things", model: "Thing" } },
            { op: "setPublic", args: { pages: ["things"], read: ["Thing"] } },
          ],
        }),
      ],
      starter: { name: "records", files: records },
    });
    for (const d of [whole, ops]) if (d.kind !== "draft") throw new Error(`no draft: ${d.message}`);
    return [whole, ops].map((d) => (d as { files: Record<string, string> }).files);
  };
  // (a) The reader settled no visitors: closed in both modes, and said.
  const recipe = "A recipe collection for a family, with ingredients and shopping lists";
  for (const drafted of await drafts(recipe)) {
    expect(readable(drafted).length, "the draft itself").toBeGreaterThan(0);
    const kept = keptPrivate(drafted, recipe);
    expect(readable(kept.files)).toEqual([]);
    expect(kept.assumption?.chosen).toBe(
      "Nobody: kept private until you choose to show them. To open them: Who can, under No code.",
    );
  }
  // Closed too where the reader cannot tell, and where the description sounds public, whether the
  // public read is the starter's own or the draft's: no words of a description open it (T4951).
  for (const description of [
    "A status page for our servers",
    "A public catalogue of our museum's objects for visitors to browse online",
    "A public list of tools that can be viewed by registered members",
  ]) {
    for (const drafted of await drafts(description)) {
      const kept = keptPrivate(drafted, description);
      expect(readable(kept.files), description).toEqual([]);
      expect(kept.assumption?.chosen).toMatch(/kept private/);
      // Our own question's yes keeps what the draft made, and says what that opens at most.
      const open = keptPrivate(drafted, chosen(description));
      expect(readable(open.files)).toEqual(readable(drafted));
      expect(open.assumption?.chosen ?? "").toMatch(/^$|^Anyone may read .*, as you answered/);
    }
  }
});

test("a description that sounds public asks what visitors see", async () => {
  const asked = await openQuestions(
    "A public catalogue of our museum's objects for visitors to browse online",
    undefined,
    ".",
  );
  expect(asked.questions.map((q) => q.question)).toContain(
    "Should people see anything without signing in?",
  );
  // One that reads as private too, as a reading can be wrong (T4980): the answer settles it.
  for (const text of [
    "My own collection of vinyl records, private",
    "A marketplace anyone can browse. Staff must not see buyers' phone numbers",
  ])
    expect((await openQuestions(text, undefined, ".")).questions.map((q) => q.about)).toContain(
      "visitors",
    );
  // Not where the starter shows no records, whatever it says.
  const inward = await openQuestions(
    "A list of customers and deals for our sales team, private",
    undefined,
    ".",
  );
  expect(inward.questions.map((q) => q.about)).not.toContain("visitors");
});

test("a starter or a first build with no sign-in says what anyone can use, and nothing else", () => {
  const files = {
    "smithable.yml": `smithable: 0.1
app: { name: Blog }
models:
  Post:
    fields: { title: string!, status: draft | published }
  Note:
    fields: { text: string! }
pages:
  posts: { crud: Post }
  notes: { crud: Note }
`,
    "smithable.auth.yml": `smithableAuth: 0.1
signIn: none
public: { pages: [posts], read: [{ Post: { where: { status: published } } }] }
`,
  };
  // As a starter (no real starter is without sign-in; a fixture stands in for one).
  (STARTERS as Record<string, Record<string, string>>).nosignin = files;
  try {
    expect(publicRecords("nosignin")).toEqual(["Post"]);
    expect(publicNote("nosignin")).toBe(
      "The nosignin starter has no sign-in. Anyone with the address can use the Posts page and read posts (some of them); nothing else can be used by anyone, you included, until you add sign-in (smithable op setProviders email).",
    );
  } finally {
    delete (STARTERS as Record<string, unknown>).nosignin;
  }
  // As a first build from a description that names no visitors: an assumption the person sees.
  const said = noSignInAssumption(files, "My own notes and blog drafts, just for me");
  expect(said?.chosen).toMatch(
    /^This app has no sign-in\. Anyone with the address can use the Posts page/,
  );
  expect(said?.options).toEqual(["People sign in with a code sent to their email"]);
  // Visitors asked for: said all the same, since without sign-in nobody can write the posts.
  expect(noSignInAssumption(files, "A public blog for visitors to read online")?.chosen).toMatch(
    /you included/,
  );
});

test("without a model, new --describe builds the starter as private as the description", async () => {
  vi.stubEnv("SMITHABLE_MODEL", "");
  vi.stubEnv("SMITHABLE_MODEL_URL", "");
  vi.stubEnv("SMITHABLE_FRONTIER", "");
  vi.stubEnv("SMITHABLE_LOCAL_MODEL", "");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  const quiet = { out: () => {}, err: () => {} };
  // The files as the build writes them, from onDraft (after keptPrivate, before anything is
  // installed or migrated; the rest of the build needs installed packages and is not this test's).
  const build = async (describe: string, answers?: string, starterOnly?: string) => {
    const dir = join(tempDir("no-model-"), "app");
    const told: string[] = [];
    let drafted: Record<string, string> | undefined;
    let assumed: string[] = [];
    await create(dir, { out: (t) => told.push(t), err: quiet.err }, undefined, {
      describe,
      answers,
      starterOnly,
      yes: true,
      unattended: true,
      installed: true,
      sampleData: false,
      onDraft: (files, assumptions) => {
        drafted = files as Record<string, string>;
        assumed = (assumptions ?? []).map((a) => a.chosen);
      },
    });
    if (!drafted) throw new Error(told.join(""));
    return {
      read: readable(drafted),
      told: told.join(""),
      assumed,
      spec: drafted["smithable.yml"] ?? "",
    };
  };
  try {
    const starter = STARTERS.records?.["smithable.yml"];
    for (const description of [
      "A recipe collection for a family, with ingredients and shopping lists",
      "An inventory app for a small bakery: ingredients, suppliers and stock levels",
    ]) {
      const made = await build(description);
      expect(made.read, description).toEqual([]);
      expect(made.told).toMatch(
        /No model is set up, so this is the records starter unchanged, not an app made from your description/,
      );
      // In Studio, the first of the assumptions; the kept-private one after it.
      expect(made.assumed[0]).toMatch(
        /^No model is set up, so this is the records starter unchanged/,
      );
      expect(made.assumed.join(" ")).toMatch(/Nobody: kept private/);
      // Nothing is public, so nothing is said about saving a public list (T3559).
      expect(made.told + made.assumed.join(" ")).not.toMatch(/Export CSV/);
      // No name in the description: none invented, the starter's kept (T826).
      expect(made.assumed.join(" ")).not.toMatch(/as your description names it/);
    }
    // What was answered counts too, in order and without its question (T4951).
    const place = "A place where neighbours post things to sell";
    // With no model, and as the starter made instead of a draft that failed; as --answers sends
    // them, without the question, and as Studio does, with it.
    const folded = (question: string, answer: string) =>
      describedWith(place, [{ question, answer }]);
    const visitors = "Should people see anything without signing in?";
    for (const instead of [undefined, "The AI model did not answer in time"]) {
      for (const answer of [
        "No, nothing",
        "Not sure",
        "Yes, for members",
        "Only people I invite can see it",
        "Yes, but only signed-in people can see ads",
      ]) {
        const made = await build(place, answer, instead);
        expect(made.read, answer).toEqual([]);
        expect(made.assumed.join(" ")).toMatch(
          /kept private.*To open them: Who can, under No code/,
        );
        expect((await build(folded(visitors, answer), undefined, instead)).read).toEqual([]);
      }
      for (const question of [
        "Should public access be disabled?",
        "Should the app track public holidays?",
        "Should visitors be required to authenticate to see the ads?",
        "Can the ads be viewed without signing in?",
      ])
        expect((await build(folded(question, "Yes"), undefined, instead)).read).toEqual([]);
      const yes = "Yes, they can look";
      expect((await build(place, yes, instead)).read).toEqual([]);
      expect((await build(folded(visitors, yes), undefined, instead)).read).toEqual(["Item"]);
    }
    // A name in the description's shape is the app's, said as an assumption (T826).
    const northside = await build(
      "Northside Recipes: a recipe collection for a family, with ingredients",
    );
    expect(northside.spec).toMatch(/^\s*name: Northside Recipes$/m);
    expect(northside.assumed).toContain("Northside Recipes, as your description names it.");
    // A description that sounds public is kept private too; our question's yes keeps the
    // starter public (T4951).
    const catalogue = "A public catalogue of our museum's objects for visitors to browse online";
    expect((await build(catalogue)).read).toEqual([]);
    const open = await build(chosen(catalogue));
    expect(open.read).toEqual(["Item"]);
    // What visitors may save is said with what was made, asked nowhere, and changed nowhere (T3559).
    const said = /Visitors can save the list "Cards" as a spreadsheet \(Export CSV\)/;
    expect(open.assumed[0]).toMatch(said);
    expect(open.assumed.filter((a) => /Export CSV/.test(a))).toHaveLength(1);
    expect(open.told).toMatch(/smithable op setExport items off/);
    expect(open.spec).toBe(starter);
  } finally {
    vi.unstubAllEnvs();
  }
}, 120_000);

// Closing a kind takes it off the public pages too (T791): a public home keeps no count, stage or
// list of what visitors may not read, and the whole app still validates.
function closedFindings(files: Record<string, string>): string[] {
  const spec = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" });
  if (!spec.ir) return spec.diagnostics.map((d) => d.message);
  const auth = validateAuth(
    { path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" },
    spec.ir,
  );
  const ux = files["smithable.ux.yml"]
    ? validateUx(
        { path: "smithable.ux.yml", text: files["smithable.ux.yml"] },
        spec.ir,
        [],
        auth.auth,
      ).diagnostics
    : [];
  return [...spec.diagnostics, ...auth.diagnostics, ...ux]
    .filter((d) => d.severity === "error" || d.code === "public-page-closed-records")
    .map((d) => `${d.file}: ${d.message}`);
}

test("a kind kept private leaves the public pages valid and showing none of it", () => {
  const nobody = "A tool library where neighbors lend each other tools.";
  for (const [name, files] of Object.entries(STARTERS) as [string, Record<string, string>][]) {
    if (!publicRecords(name).length) continue;
    const kept = keptPrivate(files, nobody);
    expect(readable(kept.files), name).toEqual([]);
    expect(closedFindings(kept.files), name).toEqual([]);
  }
});

test("the first builds the validator refused build and validate without a model", () => {
  // Each with the starter the no-model build used for it (C's rerun after #1171).
  for (const [description, name] of [
    ["A tool library where neighbors lend each other tools.", "marketplace"],
    ["A job board for a local union, with job posts and applications.", "marketplace"],
    ["Event registration for a conference: talks, speakers and attendees.", "booking"],
    [
      "A piano teacher's lessons: my pupils, their weekly times and what each one practises.",
      "booking",
    ],
    [
      "A swap shelf for our office: colleagues offer things they no longer need and others claim them.",
      "booking",
    ],
  ] as const) {
    const files = STARTERS[name] as Record<string, string>;
    const kept = keptPrivate(files, description);
    expect(readable(kept.files), description).toEqual([]);
    expect(closedFindings(kept.files), description).toEqual([]);
  }
});

test("a board for staff that people outside must not see is built closed (T2452)", () => {
  const description =
    "A job board for the staff of a ferry repair yard: the foreman posts jobs, mechanics claim them and mark them done. People outside the yard must not see the board.";
  const picked = starterFor(description, "marketplace").name;
  const starter = STARTERS[picked] as Record<string, string>;
  expect(readable(keptPrivate(starter, description).files)).toEqual([]);
  // The same starter is open to visitors when that is chosen, and by no words alone.
  const open = description.replace(
    "People outside the yard must not see the board.",
    "Anyone can see the board.",
  );
  expect(readable(keptPrivate(starter, open).files)).toEqual([]);
  expect(readable(keptPrivate(starter, chosen(open)).files)).not.toEqual([]);
});

test("answered that visitors see nothing, no starter leaves a record open (T4951)", () => {
  const open = Object.keys(STARTERS).filter((name) => publicRecords(name).length);
  expect(open.length).toBeGreaterThan(5);
  for (const name of open) {
    const starter = STARTERS[name] as Record<string, string>;
    for (const description of ["An app for our work", "A public site for people to look at"]) {
      const answered = describedWith(description, [
        { question: "Should people see anything without signing in?", answer: "No, nothing" },
      ]);
      const kept = keptPrivate(starter, answered);
      expect(readable(kept.files), `${name}: ${description}`).toEqual([]);
      expect(kept.assumption?.chosen).toMatch(/^Nobody: kept private/);
    }
  }
});

test("a starter by its own description stays as it is; an edited one opens nothing (T4951)", async () => {
  for (const key of ["SMITHABLE_MODEL", "SMITHABLE_MODEL_URL", "SMITHABLE_FRONTIER"])
    vi.stubEnv(key, "");
  vi.stubEnv("SMITHABLE_LOCAL_MODEL", "");
  vi.stubEnv("SMITHABLE_NO_PICTURES", "1");
  try {
    const own = STARTER_TEXTS.booking?.text ?? "";
    const auth = async (describe?: string, answers?: string, starter?: string) => {
      const dir = join(tempDir("own-words-"), "app");
      const told: string[] = [];
      await create(dir, { out: (t) => told.push(t), err: () => {} }, starter, {
        describe,
        answers,
        yes: true,
        installed: true,
        sampleData: false,
      });
      return { auth: readFileSync(join(dir, "smithable.auth.yml"), "utf8"), told: told.join("") };
    };
    expect((await auth(own)).auth).toMatch(/^ {2}read:/m);
    // Any answer but our own question's yes closes it, folded in or as --answers.
    const visitors = "Should people see anything without signing in?";
    for (const answer of ["No, nothing", "Not sure", "Yes, for members"]) {
      const folded = describedWith(own, [{ question: visitors, answer }]);
      expect((await auth(folded)).auth, answer).not.toMatch(/^ {2}read:/m);
      expect((await auth(own, answer)).auth, answer).not.toMatch(/^ {2}read:/m);
    }
    expect((await auth(chosen(own))).auth).toMatch(/^ {2}read:/m);
    // Named, with no description: as it is with no answer, closed and said with any.
    for (const name of ["booking", "status", "marketplace", "records"]) {
      const plain = await auth(undefined, undefined, name);
      expect(plain.auth, name).toMatch(/^ {2}read:/m);
      expect(plain.told).not.toMatch(/kept private/);
      for (const answer of ["No, nothing", "Not sure", "Yes, they can look"]) {
        const named = await auth(undefined, answer, name);
        expect(named.auth, `${name} ${answer}`).not.toMatch(/^ {2}read:/m);
        expect(named.told).toMatch(/kept private until .* To open them: Who can, under No code/);
      }
    }
    const edited = await auth(own.replace("a blog and a contact form", "a contact form"));
    expect(edited.told).toMatch(/with what your description changes/);
    expect(edited.auth).not.toMatch(/^ {2}read:/m);
    expect(edited.told).toMatch(/kept private until you choose to show them/);
  } finally {
    vi.unstubAllEnvs();
  }
}, 60_000);
