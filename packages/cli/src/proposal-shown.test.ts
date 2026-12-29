// A yes to Smith's proposal holds for what was shown: records change with no commit, so what the
// proposal takes away is worked out again at Apply, and asked again when it is something else.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import type { Proposal } from "@smithable/ai";
import type { OperationArgs } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { ask } from "./ask.js";
import { databasePath } from "./database.js";
import { generate } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { projectRevision } from "./project-revision.js";
import { type ProposalShown, proposalShown } from "./proposal-shown.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { askRoutes } from "./studio-routes-ask.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => {
    meanwhile.generating();
    return 0;
  }),
}));
/** What a person does in the running app before the answer to "Apply it?", and as a step is made. */
const meanwhile = vi.hoisted(() => ({ run: () => {}, generating: () => {} }));
vi.mock("node:readline/promises", () => ({
  createInterface: () => ({
    question: async () => {
      meanwhile.run();
      return "y";
    },
    close: () => {},
  }),
}));
afterEach(() => {
  meanwhile.run = () => {};
  meanwhile.generating = () => {};
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const { table } = columnOf("Customer", "id");
const ROLES = "roles:\n  sales: { pages: all }\n  support: { pages: all }\ndefaultRole: sales\n";

/** An app whose customers have these phones, and people with these roles. */
function project(phones: string[], people: string[] = []): string {
  const dir = tempDir("smithable-proposal-shown-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    fields:
      name: string!
      phone: string
pages:
  customers: { crud: Customer }
`,
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    `smithableAuth: 0.1\nsignIn: { providers: [email] }\nadmins: [ada@example.com]\ndefaultAccess: shared\n${ROLES}`,
  );
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  sql(
    dir,
    `CREATE TABLE "user" (id INTEGER PRIMARY KEY, role TEXT);
     CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, name TEXT, phone TEXT)`,
  );
  for (const phone of phones) customer(dir, phone);
  for (const role of people) person(dir, role);
  ensureRepository(dir);
  return dir;
}
function sql(dir: string, text: string) {
  const db = new DatabaseSync(databasePath(dir));
  db.exec(text);
  db.close();
}
const customer = (dir: string, phone: string) =>
  sql(dir, `INSERT INTO "${table}" (name, phone) VALUES ('Ada', '${phone}')`);
const person = (dir: string, role: string) =>
  sql(dir, `INSERT INTO "user" (role) VALUES ('${role}')`);
const spec = (dir: string) => readFileSync(join(dir, "smithable.yml"), "utf8");
const head = (dir: string) => git(dir, ["rev-parse", "HEAD"]).out;

type Step = { op: string; args: OperationArgs; destructive?: boolean };
const REMOVE: Step = {
  op: "removeField",
  args: { model: "Customer", field: "phone" },
  destructive: true,
};
const ONLY_SALES: Step = {
  op: "setRoles",
  args: { roles: { sales: "" }, defaultRole: "sales" },
};

/** Smith's proposal as Studio holds it once shown, and its Apply. */
function studio(
  dir: string,
  steps: Step | Step[],
  works: () => ProposalShown | undefined = () => undefined,
) {
  const proposal: Extract<Proposal, { kind: "change" }> = {
    kind: "change",
    files: { spec: "" },
    operations: [steps]
      .flat()
      .map((step) => ({ destructive: false, ...step, description: step.op })),
    usage: [],
  };
  const shown = proposalShown(dir, proposal.operations, "studio");
  const ctx = {
    dir,
    log: () => {},
    installed: () => "",
    changed: vi.fn(),
    restored: vi.fn(),
    pending: {
      standard: {
        id: "p1",
        request: "Do it",
        proposal,
        base: shown.base,
        ...(shown.takes ? { takes: shown.takes } : {}),
      },
    },
    capture: async (work: (io: object) => Promise<number>) => {
      const io = captureIo();
      const code = await work(io);
      return { ok: code === 0, output: io.stdout + io.stderr };
    },
    proposalVerification: (steps: Step[]) => works() ?? proposalShown(dir, steps, "studio"),
  } as unknown as StudioContext;
  const says = (v: ProposalShown["verification"]) => (v?.consequences ?? []).map((c) => c.says);
  let again: unknown;
  /** Presses Apply, on the question shown last or on the one named. */
  const apply = async (question = again) => {
    let answer: Record<string, unknown> = {};
    const x = {
      req: { method: "POST" },
      url: new URL("http://studio/api/ask/apply"),
      json: (value: Record<string, unknown>) => {
        answer = value;
        return true;
      },
      body: async () => ({ id: "p1", again: question }),
    } as unknown as Exchange;
    expect(await askRoutes(ctx, x)).toBe(true);
    again = answer.again;
    return { ...answer, says: says(answer.verification as ProposalShown["verification"]) };
  };
  return { apply, shown: says(shown.verification) };
}

test("records added since a proposal was shown are asked about before their values go", async () => {
  const dir = project(["1"]);
  const { apply, shown } = studio(dir, REMOVE);
  expect(shown).toContainEqual(expect.stringContaining("1 of 1 customers have a value."));
  const at = head(dir);
  customer(dir, "2");
  const again = await apply();
  expect(again).toMatchObject({
    ok: false,
    stale: true,
    output: expect.stringContaining("What this takes away changed since this was proposed."),
  });
  expect(again.says).toContainEqual(expect.stringContaining("2 of 2 customers have a value."));
  expect(head(dir)).toBe(at);
  expect(spec(dir)).toContain("phone");
  // The same proposal, now with what was shown last.
  expect(await apply()).toMatchObject({ ok: true });
  expect(spec(dir)).not.toContain("phone");
});

test("a proposal is applied at once when the records are as they were shown", async () => {
  const dir = project(["1"]);
  expect(await studio(dir, REMOVE).apply()).toMatchObject({ ok: true });
  expect(spec(dir)).not.toContain("phone");
});

test("a change that takes nothing away is not asked again for a record more", async () => {
  const dir = project(["1"]);
  const { apply } = studio(dir, {
    op: "addField",
    args: { model: "Customer", field: "city", type: "string", default: "Turku" },
  });
  customer(dir, "2");
  expect(await apply()).toMatchObject({ ok: true });
  expect(spec(dir)).toContain("city");
});

test("a proposal says how many hold a role that goes, and asks again when someone more does", async () => {
  const dir = project([], ["sales", "support"]);
  const { apply, shown } = studio(dir, ONLY_SALES);
  expect(shown).toContainEqual(
    expect.stringContaining("1 person has the role support, which goes: that person keeps"),
  );
  person(dir, "support");
  const again = await apply();
  expect(again).toMatchObject({ ok: false, stale: true });
  expect(again.says).toContainEqual(expect.stringContaining("2 people have the role support"));
  expect(await apply()).toMatchObject({ ok: true });
});

test("a role nobody held when it was shown is asked about once somebody does", async () => {
  const dir = project([], ["sales"]);
  const { apply } = studio(dir, ONLY_SALES);
  person(dir, "support");
  expect(await apply()).toMatchObject({ ok: false, stale: true });
});

test("a proposal says that a published app may not start on a new required field", () => {
  const { shown } = studio(project([]), {
    op: "addField",
    args: { model: "Customer", field: "city", type: "string!" },
  });
  expect(shown).toContainEqual(expect.stringContaining("Customer.city is required"));
});

test("other records that lose a value are asked about, also where the counts are the same", async () => {
  const dir = project(["12", "x"]);
  const { apply, shown } = studio(dir, {
    op: "changeField",
    args: { model: "Customer", field: "phone", type: "int" },
    destructive: true,
  });
  expect(shown).toContainEqual(
    expect.stringContaining("1 of the 2 values in it does not fit and is cleared"),
  );
  sql(dir, `UPDATE "${table}" SET phone = CASE id WHEN 1 THEN 'y' ELSE '7' END`);
  expect(await apply()).toMatchObject({ ok: false, stale: true });
  expect(await apply()).toMatchObject({ ok: true });
});

test("what cannot be worked out takes nothing away, and the proposal stays", async () => {
  const dir = project(["1"]);
  const at = head(dir);
  let broken = true;
  const { apply } = studio(dir, REMOVE, () =>
    broken ? { base: projectRevision(dir), failed: true } : undefined,
  );
  expect(await apply()).toMatchObject({
    ok: false,
    retry: true,
    output: expect.stringContaining("could not be worked out, so nothing was changed"),
  });
  expect(head(dir)).toBe(at);
  broken = false;
  expect(await apply()).toMatchObject({ ok: true });
});

test("a role people hold does not go unseen when it cannot be worked out", async () => {
  const dir = project([], ["support"]);
  const { apply } = studio(dir, ONLY_SALES, () => ({
    base: projectRevision(dir),
    failed: true,
  }));
  const at = head(dir);
  expect(await apply()).toMatchObject({ ok: false, retry: true });
  expect(head(dir)).toBe(at);
});

test("a second press on the first question does not answer the one asked again", async () => {
  const dir = project(["1"]);
  const { apply } = studio(dir, REMOVE);
  customer(dir, "2");
  const again = await apply();
  expect(again).toMatchObject({ ok: false, stale: true });
  // A page that never saw the second question does not send its name.
  const late = await apply("");
  expect(late).toMatchObject({ ok: false, stale: true });
  expect(spec(dir)).toContain("phone");
  // Nor does the name of a question that another has followed.
  expect(await apply((again as { again?: string }).again)).toMatchObject({ stale: true });
  expect(spec(dir)).toContain("phone");
  expect(await apply()).toMatchObject({ ok: true });
});

test("records that lose nothing are no reason to ask again", async () => {
  const dir = project(["1"]);
  const { apply } = studio(dir, REMOVE);
  customer(dir, "");
  expect(await apply()).toMatchObject({ ok: true });
});

test("a value entered while the first step is made is asked about before the second takes it", async () => {
  const dir = project(["1"]);
  const { apply } = studio(dir, [
    { op: "addField", args: { model: "Customer", field: "city", type: "string" } },
    REMOVE,
  ]);
  meanwhile.generating = () => {
    meanwhile.generating = () => {};
    customer(dir, "2");
  };
  const again = await apply();
  expect(again).toMatchObject({
    ok: false,
    stale: true,
    output: expect.stringContaining("A part of it is in."),
    operations: [{ op: "removeField" }],
  });
  expect(again.says).toContainEqual(expect.stringContaining("2 of 2 customers have a value."));
  expect(spec(dir)).toContain("city");
  expect(spec(dir)).toContain("phone");
  expect(await apply()).toMatchObject({ ok: true });
  expect(spec(dir)).not.toContain("phone");
});

test("what is taken goes to the migration, which compares it once more in its own step", async () => {
  const dir = project(["1"]);
  expect(await studio(dir, REMOVE).apply()).toMatchObject({ ok: true });
  expect(vi.mocked(generate).mock.lastCall?.[2]?.migration?.agreed).toMatchObject({
    queries: [expect.stringContaining('"phone" IS NOT NULL')],
    held: expect.any(String),
  });
});

test("a step's loss is said and compared also where a later step hides it", async () => {
  const dir = project(["12", "x"]);
  const to = (type: string): Step => ({
    op: "changeField",
    args: { model: "Customer", field: "phone", type },
    destructive: true,
  });
  const { apply, shown } = studio(dir, [to("int"), to("string")]);
  expect(shown).toContainEqual(
    expect.stringContaining("1 of the 2 values in it does not fit and is cleared"),
  );
  customer(dir, "y");
  const again = await apply();
  expect(again).toMatchObject({ ok: false, stale: true });
  expect(again.says).toContainEqual(expect.stringContaining("2 of the 3 values in it do not fit"));
});

test("a role that goes from another person is asked about, though as many hold it", async () => {
  const dir = project([], ["support", "sales"]);
  const { apply } = studio(dir, ONLY_SALES);
  sql(dir, `UPDATE "user" SET role = CASE id WHEN 1 THEN 'sales' ELSE 'support' END`);
  expect(await apply()).toMatchObject({ ok: false, stale: true });
});

test("a role given to someone while the change is made stops it", async () => {
  const dir = project([], ["support", "sales"]);
  const { apply } = studio(dir, ONLY_SALES);
  meanwhile.generating = () => {
    meanwhile.generating = () => {};
    person(dir, "support");
  };
  const again = await apply();
  expect(again).toMatchObject({ ok: false, stale: true });
  expect(again.says).toContainEqual(expect.stringContaining("2 people have the role support"));
  expect(readFileSync(join(dir, "smithable.auth.yml"), "utf8")).toContain("support");
  expect(await apply()).toMatchObject({ ok: true });
});

test("a value edited in a record that is in the trash is asked about before the trash goes", async () => {
  const dir = project(["1"]);
  writeFileSync(
    join(dir, "smithable.yml"),
    spec(dir).replace("  Customer:\n", "  Customer:\n    trash: true\n"),
  );
  git(dir, ["commit", "-qam", "A trash"]);
  sql(
    dir,
    `ALTER TABLE "${table}" ADD COLUMN deleted_at INTEGER; UPDATE "${table}" SET deleted_at = 1`,
  );
  const off = {
    op: "setTrash",
    args: { model: "Customer", trash: false },
    destructive: true,
  };
  const { apply } = studio(dir, off);
  sql(dir, `UPDATE "${table}" SET phone = '2'`);
  expect(await apply()).toMatchObject({ ok: false, stale: true });
  expect(await apply()).toMatchObject({ ok: true });
});

test("a step after a rename says and compares what it takes under the name the database has", async () => {
  const dir = project(["1"]);
  const { apply, shown } = studio(dir, [
    { op: "renameField", args: { model: "Customer", from: "phone", to: "mobile" } },
    { op: "removeField", args: { model: "Customer", field: "mobile" }, destructive: true },
  ]);
  expect(shown.join(" ")).toContain("phone");
  customer(dir, "2");
  // Asked before the first step, and not between the two.
  expect(await apply()).toMatchObject({ ok: false, stale: true });
  expect(spec(dir)).toContain("phone");
  meanwhile.generating = () => {
    meanwhile.generating = () => {};
    sql(dir, `ALTER TABLE "${table}" RENAME COLUMN phone TO mobile`);
  };
  expect(await apply()).toMatchObject({ ok: true });
  expect(spec(dir)).not.toContain("mobile");
});

test("a record that only gets the default is no reason to ask again", async () => {
  const dir = project(["12", "x"]);
  const { apply } = studio(dir, {
    op: "changeField",
    args: { model: "Customer", field: "phone", type: "int! = 0" },
    destructive: true,
  });
  sql(dir, `INSERT INTO "${table}" (name) VALUES ('Bo')`);
  expect(await apply()).toMatchObject({ ok: true });
});

test("a page that did not see that a part is in gets only the steps that are left", async () => {
  const dir = project(["1"]);
  const { apply } = studio(dir, [
    { op: "addField", args: { model: "Customer", field: "city", type: "string" } },
    REMOVE,
  ]);
  meanwhile.generating = () => {
    meanwhile.generating = () => {};
    customer(dir, "2");
  };
  expect(await apply()).toMatchObject({ stale: true });
  const late = await apply("");
  expect(late).toMatchObject({ stale: true, operations: [{ op: "removeField" }] });
  expect((late as { operations?: unknown }).operations).toHaveLength(1);
});

test("the terminal says what goes before its question, and stops when that is no longer true", async () => {
  const dir = project(["1"]);
  vi.stubEnv("SMITHABLE_AI_POLICY", "best-available");
  for (const name of ["LOCAL_MODEL", "FRONTIER", "MODEL_STRONGER", "LLM_CACHE"])
    vi.stubEnv(`SMITHABLE_${name}`, "");
  vi.stubEnv("SMITHABLE_MODEL", "stand-in");
  vi.stubEnv("SMITHABLE_MODEL_URL", "http://model.invalid/v1");
  vi.stubEnv("SMITHABLE_MODEL_KEY", "none");
  const { op, args } = REMOVE;
  const content = JSON.stringify({ kind: "operations", operations: [{ op, args }] });
  vi.stubGlobal("fetch", async () =>
    Response.json({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }),
  );
  const tty = process.stdin.isTTY;
  process.stdin.isTTY = true;
  try {
    const request = "We never call the customers";
    const at = head(dir);
    meanwhile.run = () => customer(dir, "2");
    const stopped = captureIo();
    expect(await ask(dir, stopped, request, { yes: false })).toBe(1);
    expect(stopped.stdout).toContain("1 of 1 customers have a value.");
    expect(stopped.stderr).toContain("What this takes away changed meanwhile. Nothing was changed");
    expect(head(dir)).toBe(at);
    meanwhile.run = () => {};
    const io = captureIo();
    expect(await ask(dir, io, request, { yes: false }), io.stderr).toBe(0);
    expect(io.stdout).toContain("2 of 2 customers have a value.");
    expect(spec(dir)).not.toContain("phone");
  } finally {
    process.stdin.isTTY = tty;
  }
});
