// What takes a model or a coder, and a version applied: records entered since an interrupted change
// go back only on a yes to that question, asked before anything is drafted.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { draftTranslation } from "@smithable/ai";
import { beforeEach, expect, test, vi } from "vitest";
import * as ask from "./ask.js";
import { run } from "./cli.js";
import { writeCode } from "./code.js";
import { CUSTOM_CODE } from "./custom-code.js";
import { databasePath, snapshotDatabase } from "./database.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import type { GoBack, Outcome } from "./op-flags.js";
import { beginOp, cutOffQuestion, goBack, stillCutOff } from "./op-recovery.js";
import { projectRevision } from "./project-revision.js";
import { reloadPicture, reloadSamples, reloadTexts } from "./proposal.js";
import { restore } from "./restore.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { translate } from "./translate.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));
vi.mock("@smithable/ai", async (actual) => ({
  ...(await actual<typeof import("@smithable/ai")>()),
  draftTranslation: vi.fn(),
}));
vi.mock("./code.js", async (actual) => ({
  ...(await actual<typeof import("./code.js")>()),
  writeCode: vi.fn(async () => 0),
}));

const typed = vi.hoisted((): { answer: () => string } => ({ answer: () => "" }));
vi.mock("node:readline/promises", async (actual) => ({
  ...(await actual<typeof import("node:readline/promises")>()),
  createInterface: () => ({ question: async () => typed.answer(), close: () => {} }),
}));

let dir = "";
function sql(text: string) {
  const db = new DatabaseSync(databasePath(dir));
  try {
    return db.prepare(text).all();
  } finally {
    db.close();
  }
}
const names = () => sql("SELECT name FROM customers ORDER BY id").map((row) => row.name);
const read = (file: string) => readFileSync(join(dir, file), "utf8");

const drafted = async () => ({
  texts: { "models.Customer.label": "Kund" },
  missing: {},
  models: [],
  usage: [],
});

beforeEach(() => {
  vi.clearAllMocks();
  dir = tempDir("smithable-go-back-first-");
  const files = {
    ".gitignore": "data/\n",
    "smithable.yml":
      "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer:\n    fields: { name: string! }\npages:\n  home:\n    route: /\n    landing:\n      hero: {}\n  customers: { crud: Customer }\n",
    "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\n",
    "smithable.content.yml":
      "smithableContent: 0.1\nlanguage: en\nlanguages: [sv]\npages:\n  home:\n    hero: { title: Dry roofs }\n",
    "smithable.content.sv.yml": "smithableContent: 0.1\n",
  };
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  ensureRepository(dir);
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  sql("CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, created_at, updated_at)");
  sql("INSERT INTO customers (name) VALUES ('Ada')");
  vi.spyOn(ask, "providersFor").mockReturnValue([
    {
      name: "test",
      tier: "local",
      location: "local",
      price: { input: 0, output: 0 },
      complete: async () => {
        throw new Error("The test supplies the draft.");
      },
    },
  ]);
  vi.mocked(draftTranslation).mockImplementation(drafted);
});

/** A change killed after its migration was in, then a record a person entered. */
function cutOff() {
  expect(snapshotDatabase(dir, "op-1")).toBe(true);
  expect(beginOp(dir, { id: "op-1", snapshot: true, importing: false })).toBe(true);
  sql("CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)");
  sql("INSERT INTO __drizzle_migrations VALUES ('m', 1)");
  sql("INSERT INTO customers (name) VALUES ('Bo')");
}
const held = () => {
  expect(names()).toEqual(["Ada", "Bo"]);
  expect(stillCutOff(dir)).toBe(true);
};
const QUESTION = "1 record added or changed in the app since goes with it";

/** Asked in Studio: held until the answer, then the same again goes through. */
async function inStudio(send: (outcome: Outcome) => Promise<number>, begun: () => number) {
  cutOff();
  const asked: Outcome = {};
  expect(await send(asked)).toBe(1);
  expect(asked.cutOff?.question).toContain(QUESTION);
  expect(begun()).toBe(0);
  held();
  expect(await goBack(dir, captureIo(), asked.cutOff?.digest ?? "", {})).toBe(0);
  expect(await send({})).toBe(0);
  expect(begun()).toBe(1);
  expect(names()).toEqual(["Ada"]);
}

test("Studio's translation asks before the model drafts", async () => {
  await inStudio(
    (outcome) => translate(dir, captureIo(), "sv", { outcome, cutOffApart: true }),
    () => vi.mocked(draftTranslation).mock.calls.length,
  );
  expect(read("smithable.content.sv.yml")).toContain("Kund");
});

test("a translation at the command line goes back only with --yes", async () => {
  cutOff();
  const io = captureIo();
  expect(await run(["translate", "sv", "--dir", dir], io)).toBe(1);
  expect(io.stdout).toContain(QUESTION);
  expect(draftTranslation).not.toHaveBeenCalled();
  held();
  const yes = captureIo();
  expect(await run(["translate", "sv", "--yes", "--dir", dir], yes), yes.stderr).toBe(0);
  expect(yes.stderr).toContain("it is kept as the snapshot cut-off-op-1");
  expect(names()).toEqual(["Ada"]);
});

test("a change interrupted while the texts were drafted is asked about, whatever was said before", async () => {
  vi.mocked(draftTranslation).mockImplementationOnce(async () => {
    cutOff();
    return drafted();
  });
  const outcome: Outcome = {};
  expect(await translate(dir, captureIo(), "sv", { yes: true, outcome })).toBe(1);
  expect(outcome.cutOff?.question).toContain(QUESTION);
  held();
});

test("a page's texts drafted again ask before the model is asked", async () => {
  const propose = vi.fn(async () => ({
    kind: "change" as const,
    files: { spec: "" },
    operations: [
      {
        op: "setTexts",
        args: { texts: { "pages.home.hero.title": "Roofs that stay dry" } },
        description: "Changes a text",
        destructive: false,
      },
    ],
    usage: [],
  }));
  await inStudio(
    (outcome) => reloadTexts(dir, captureIo(), "home", "hero", { propose, outcome }),
    () => propose.mock.calls.length,
  );
  expect(read("smithable.content.yml")).toContain("Roofs that stay dry");
});

test("a coder at the command line is not started before the answer", async () => {
  cutOff();
  const io = captureIo();
  expect(await run(["code", "hooks", "Mail them", "--dir", dir], io)).toBe(1);
  expect(io.stdout).toContain(QUESTION);
  expect(writeCode).not.toHaveBeenCalled();
  held();
  expect(await run(["code", "hooks", "Mail them", "--yes", "--dir", dir], captureIo())).toBe(0);
  expect(writeCode).toHaveBeenCalledOnce();
  expect(names()).toEqual(["Ada"]);
});

/** Renamed twice, so that there is a version to apply: the one called Store. */
async function versionBefore() {
  for (const value of ["Store", "Market"]) {
    const io = captureIo();
    const args = { path: ["app", "name"], value };
    expect(await runOperation(dir, io, "editSpec", args, { yes: true }), io.stderr).toBe(0);
  }
  return git(dir, ["rev-parse", "HEAD~1"]).out;
}

test("an agent applies a version past an interrupted change with the plan it was told", async () => {
  const store = await versionBefore();
  cutOff();
  const apply = async (plan?: string) => {
    const io = captureIo();
    const outcome: Outcome = {};
    const flags = { mcp: true, outcome, yes: plan !== undefined, ...(plan ? { plan } : {}) };
    return { code: await restore(dir, io, store, flags), err: io.stderr, outcome };
  };
  const asked = await apply();
  const plan = asked.outcome.cutOff?.digest ?? "";
  expect(asked.code).toBe(1);
  expect(asked.err).toContain(`confirm: true and plan: "${plan}"`);
  held();
  // A plan of something else is no answer.
  expect((await apply("000000000000")).code).toBe(1);
  held();
  const gone = await apply(plan);
  expect(gone.code, gone.err).toBe(0);
  expect(names()).toEqual(["Ada"]);
  expect(read("smithable.yml")).toContain("name: Store");
});

test("the plan spent on going back is no yes to what the version loses", async () => {
  const store = await versionBefore();
  const add = { model: "Customer", field: "note", type: "string" };
  expect(await runOperation(dir, captureIo(), "addField", add, { yes: true })).toBe(0);
  sql("ALTER TABLE customers ADD COLUMN note TEXT");
  sql("UPDATE customers SET note = 'Kept'");
  cutOff();
  const outcome: Outcome = {};
  expect(await restore(dir, captureIo(), store, { mcp: true, outcome })).toBe(1);
  const plan = outcome.cutOff?.digest;
  const io = captureIo();
  expect(await restore(dir, io, store, { mcp: true, yes: true, plan })).toBe(1);
  // It went back, and then answers for the version: its own question, with its own plan.
  expect(stillCutOff(dir)).toBe(false);
  expect(io.stderr).toContain("This version has no place for");
  expect(io.stderr).toMatch(/plan: "[0-9a-f]{12}"/);
  expect(io.stderr).not.toContain(`plan: "${plan}"`);
  expect(read("smithable.yml")).toContain("note");
  expect(sql("SELECT note FROM customers")).toEqual([{ note: "Kept" }]);
});

test("Studio's yes to a version is none to what an interrupted change takes with it", async () => {
  const store = await versionBefore();
  const expectedRevision = projectRevision(dir);
  let plan: string | undefined;
  const studio = (value: { plan?: string }) => {
    plan = value.plan;
  };
  const check = { check: true, expectedRevision, studio };
  expect(await restore(dir, captureIo(), store, check)).toBe(0);
  let went = 0;
  await inStudio(
    async (outcome) => {
      const flags = { yes: true, plan, expectedRevision, studio, cutOffApart: true, outcome };
      const code = await restore(dir, captureIo(), store, flags);
      if (code === 0) went++;
      return code;
    },
    () => went,
  );
  expect(read("smithable.yml")).toContain("name: Store");
});

const head = () => git(dir, ["rev-parse", "HEAD"]).out;
const STYLE = '[data-part="title"] { font-weight: bold }';

test.each([
  ["customize", "page:customers"],
  ["style", "add", STYLE],
  ["own", "src/custom/actions/merge.ts", "--back"],
  ["upgrade"],
  ["update", "--security"],
])("%s %s commits nothing over an interrupted change", async (...words) => {
  // Held already by its owner, for the one that gives a file back.
  mkdirSync(join(dir, ".smithable"), { recursive: true });
  mkdirSync(join(dir, "src/custom/actions"), { recursive: true });
  writeFileSync(join(dir, "src/custom/actions/merge.ts"), "export {};\n");
  writeFileSync(join(dir, CUSTOM_CODE), '{"own":["src/custom/actions/merge.ts"]}\n');
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "own"]);
  cutOff();
  const before = head();
  const io = captureIo();
  expect(await run([...words, "--dir", dir], io), io.stderr).toBe(1);
  // Nothing is said beside the question: no work was begun.
  const asked = captureIo();
  expect(await ask.goBackFirst(dir, asked)).toBe(1);
  expect(asked.stdout).toContain(QUESTION);
  expect([io.stdout, io.stderr]).toEqual([asked.stdout, asked.stderr]);
  expect(head()).toBe(before);
  held();
});

test("a yes goes back first, and then the style rule is written", async () => {
  cutOff();
  const before = head();
  const io = captureIo();
  expect(await run(["style", "add", STYLE, "--yes", "--dir", dir], io), io.stderr).toBe(0);
  expect(head()).not.toBe(before);
  expect(io.stderr).toContain("it is kept as the snapshot cut-off-op-1");
  expect(stillCutOff(dir)).toBe(false);
  expect(names()).toEqual(["Ada"]);
});

test("an agent customizes a page with the plan it was told", async () => {
  cutOff();
  const outcome: Outcome = {};
  const as = (more: GoBack) => ask.goBackFirst(dir, captureIo(), { mcp: true, outcome, ...more });
  expect(await as({})).toBe(1);
  expect(await as({ yes: true })).toBe(1);
  held();
  expect(await as({ yes: true, plan: outcome.cutOff?.digest })).toBe(true);
  expect(names()).toEqual(["Ada"]);
});

test("a yes typed to one count is none to another", async () => {
  cutOff();
  const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  try {
    typed.answer = () => {
      sql("INSERT INTO customers (name) VALUES ('Cy')");
      return "y";
    };
    const io = captureIo();
    expect(await ask.goBackFirst(dir, io)).toBe(1);
    expect(io.stderr).toContain("More was entered in the app meanwhile");
    expect(names()).toEqual(["Ada", "Bo", "Cy"]);
    typed.answer = () => "y";
    expect(await ask.goBackFirst(dir, captureIo())).toBe(true);
    expect(names()).toEqual(["Ada"]);
  } finally {
    if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
    else Reflect.deleteProperty(process.stdin, "isTTY");
  }
});

test("a yes typed to one record is none to another in its place", async () => {
  cutOff();
  const tty = Object.getOwnPropertyDescriptor(process.stdin, "isTTY");
  Object.defineProperty(process.stdin, "isTTY", { value: true, configurable: true });
  try {
    typed.answer = () => {
      sql("UPDATE customers SET name = 'Cy' WHERE name = 'Bo'");
      return "y";
    };
    const io = captureIo();
    expect(await ask.goBackFirst(dir, io)).toBe(1);
    expect(io.stdout + io.stderr).toContain("1 record added or changed");
    expect(names()).toEqual(["Ada", "Cy"]);
    expect(stillCutOff(dir)).toBe(true);
  } finally {
    if (tty) Object.defineProperty(process.stdin, "isTTY", tty);
    else Reflect.deleteProperty(process.stdin, "isTTY");
  }
});

test("Studio's yes to going back is none once a record's value is another", async () => {
  cutOff();
  const asked = cutOffQuestion(dir);
  expect(cutOffQuestion(dir)).toEqual(asked);
  sql("UPDATE customers SET name = 'Cy' WHERE name = 'Bo'");
  expect(cutOffQuestion(dir)?.question).toBe(asked?.question);
  expect(await goBack(dir, captureIo(), asked?.digest ?? "", {})).toBe(1);
  expect(names()).toEqual(["Ada", "Cy"]);
  expect(await goBack(dir, captureIo(), cutOffQuestion(dir)?.digest ?? "", {})).toBe(0);
  expect(names()).toEqual(["Ada"]);
});

test("an agent's plan to go back is none once a record's value is another", async () => {
  const store = await versionBefore();
  cutOff();
  const apply = async (plan?: string) => {
    const outcome: Outcome = {};
    const flags = { mcp: true, outcome, yes: plan !== undefined, ...(plan ? { plan } : {}) };
    return { code: await restore(dir, captureIo(), store, flags), plan: outcome.cutOff?.digest };
  };
  const { plan } = await apply();
  sql("UPDATE customers SET name = 'Cy' WHERE name = 'Bo'");
  const again = await apply(plan);
  expect(again.code).toBe(1);
  expect(again.plan).not.toBe(plan);
  expect(names()).toEqual(["Ada", "Cy"]);
});

test("a new person's sign-in changes no question, also when the change brought sign-in", () => {
  cutOff();
  sql(
    "CREATE TABLE user (id TEXT PRIMARY KEY, name, email, email_verified, image, role, updated_at)",
  );
  const asked = cutOffQuestion(dir);
  expect(asked?.question).toContain(QUESTION);
  sql("INSERT INTO user VALUES ('1', 'Di', 'di@example.com', 1, NULL, 'sales', 1)");
  expect(cutOffQuestion(dir)).toEqual(asked);
});

test("the clock's tick and a key's last use change no question; a run and a new key do", () => {
  sql(
    "CREATE TABLE timer_runs (id INTEGER PRIMARY KEY, timer, record, due, ran_at, outcome, tries)",
  );
  sql("CREATE TABLE api_key (id INTEGER PRIMARY KEY, role, hash, prefix, last_used_at)");
  sql("INSERT INTO timer_runs VALUES (1, '', 0, 'tick', 1, 'tick', 0)");
  sql("INSERT INTO api_key VALUES (1, 'sales', 'h', 'p', NULL)");
  cutOff();
  sql("UPDATE timer_runs SET ran_at = 2");
  sql("UPDATE api_key SET last_used_at = 2");
  const asked = cutOffQuestion(dir)?.digest;
  expect(asked).toBeDefined();
  sql("UPDATE timer_runs SET ran_at = 3");
  sql("UPDATE api_key SET last_used_at = 3");
  expect(cutOffQuestion(dir)?.digest).toBe(asked);
  sql("UPDATE timer_runs SET outcome = 'done'");
  const ran = cutOffQuestion(dir)?.digest;
  expect(ran).not.toBe(asked);
  sql("UPDATE api_key SET role = 'support'");
  expect(cutOffQuestion(dir)?.digest).not.toBe(ran);
});

test("a picture and samples made again in Studio ask first", async () => {
  mkdirSync(join(dir, "samples"));
  writeFileSync(join(dir, "samples/Customer.yml"), "- { name: Ada }\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "samples"]);
  cutOff();
  for (const reload of [reloadPicture, reloadSamples]) {
    const outcome: Outcome = {};
    const what = reload === reloadPicture ? "hero.webp" : "Customer";
    const io = captureIo();
    expect(await reload(dir, io, what, { update: { outcome } })).toBe(1);
    const asked = captureIo();
    expect(await ask.goBackFirst(dir, asked, { cutOffApart: true, outcome: {} })).toBe(1);
    expect([io.stdout, io.stderr]).toEqual([asked.stdout, asked.stderr]);
    expect(outcome.cutOff?.question).toContain(QUESTION);
    held();
  }
});

test("samples made while another change is cut off are not committed over it", async () => {
  mkdirSync(join(dir, "samples"));
  writeFileSync(join(dir, "samples/Customer.yml"), "- { name: Ada }\n");
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "samples"]);
  const before = head();
  const model = {
    name: "fake",
    tier: "local" as const,
    location: "local" as const,
    price: { input: 0, output: 0 },
    complete: async () => {
      cutOff();
      const text = JSON.stringify({ Customer: [{ name: "Cleo" }] });
      return { text, model: "fake", inputTokens: 1, outputTokens: 1 };
    },
  };
  const io = captureIo();
  const regenerate = async () => 0;
  expect(await reloadSamples(dir, io, "Customer", { providers: [model], regenerate })).toBe(1);
  expect(io.stderr).toContain("Another change was interrupted meanwhile");
  expect(head()).toBe(before);
  expect(read("samples/Customer.yml")).toContain("Ada");
  held();
});
