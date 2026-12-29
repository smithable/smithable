// A yes to Smith's proposal holds for what was shown: records change with no commit, so what the
// proposal takes away is worked out again at Apply, and asked again when it is something else.
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import type { Proposal } from "@smithable/ai";
import { applyOperation, type OperationArgs } from "@smithable/core";
import { afterEach, expect, test, vi } from "vitest";
import { ask } from "./ask.js";
import { atOneMoment, databasePath, heldRecords, snapshotDatabase } from "./database.js";
import { generate } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { projectFiles } from "./op.js";
import { beginOp } from "./op-recovery.js";
import { projectRevision } from "./project-revision.js";
import { type ProposalShown, proposalShown } from "./proposal-shown.js";
import { specOf } from "./spec-of.js";
import type { Exchange, StudioContext } from "./studio-context.js";
import { askRoutes } from "./studio-routes-ask.js";
import { takenAway } from "./taken-away.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", async (actual) => ({
  ...(await actual<typeof import("./generate.js")>()),
  generate: vi.fn(async () => {
    meanwhile.generating();
    return 0;
  }),
}));
/** What a person does in the running app before the answer to "Apply it?", as a step is made and as it is committed. */
const meanwhile = vi.hoisted(() => ({
  run: () => {},
  generating: () => {},
  committed: () => {},
}));
vi.mock("./verify.js", async (actual) => {
  const real = await actual<typeof import("./verify.js")>();
  // The first thing a change does once it is committed.
  const countsSaidAfter: typeof real.countsSaidAfter = (consequences) => {
    meanwhile.committed();
    real.countsSaidAfter(consequences);
  };
  return { ...real, countsSaidAfter };
});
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
  meanwhile.committed = () => {};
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
  /** It could not be worked out when it was proposed. */
  unseen = false,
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
        ...(shown.takes && !unseen ? { takes: shown.takes } : {}),
        ...(unseen ? { unseen } : {}),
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

test("records entered while a proposal of several steps stands are asked about before its first", async () => {
  const dir = project(["1"]);
  const { apply } = studio(dir, [
    { op: "addField", args: { model: "Customer", field: "city", type: "string" } },
    REMOVE,
  ]);
  for (let i = 0; i < 40; i++) customer(dir, "2");
  const again = await apply();
  expect(again).toMatchObject({ ok: false, stale: true });
  expect(again.says).toContainEqual(expect.stringContaining("41 of 41 customers have a value."));
  expect(spec(dir)).not.toContain("city");
  expect(await apply()).toMatchObject({ ok: true });
  expect(spec(dir)).not.toContain("phone");
});

test("a later step finds what those before it left, and is not stopped by it", async () => {
  // A type converted, then the field removed.
  const numbers = project(["12"]);
  const toInt = { op: "changeField", args: { model: "Customer", field: "phone", type: "int" } };
  const convert = studio(numbers, [{ ...toInt, destructive: true }, REMOVE]);
  meanwhile.generating = () => {
    meanwhile.generating = () => {};
    sql(
      numbers,
      `ALTER TABLE "${table}" DROP COLUMN phone; ALTER TABLE "${table}" ADD COLUMN phone INTEGER;
       UPDATE "${table}" SET phone = 12`,
    );
  };
  expect(await convert.apply()).toMatchObject({ ok: true });
  expect(spec(numbers)).not.toContain("phone");

  // A kind renamed, then its trash turned off, asked of the schema that the last migration left.
  const dir = project(["1"]);
  writeFileSync(join(dir, ".gitignore"), "data/\ndrizzle/\n");
  writeFileSync(
    join(dir, "smithable.yml"),
    spec(dir).replace("  Customer:\n", "  Customer:\n    trash: true\n"),
  );
  git(dir, ["commit", "-qam", "A trash"]);
  sql(
    dir,
    `ALTER TABLE "${table}" ADD COLUMN deleted_at INTEGER; UPDATE "${table}" SET deleted_at = 1`,
  );
  const meta = join(dir, "drizzle", "meta");
  mkdirSync(meta, { recursive: true });
  const entries = [{ idx: 0, tag: "0000_first", when: 1 }];
  writeFileSync(join(meta, "_journal.json"), JSON.stringify({ entries }));
  writeFileSync(join(dir, "drizzle", "0000_first.sql"), "SELECT 1;\n");
  const schema = (name: string) => {
    const columns = Object.fromEntries(
      ["id", "name", "phone", "deleted_at"].map((c) => [c, { name: c }]),
    );
    const indexes = { live: { where: '"deleted_at" is null' } };
    const tables = { [name]: { name, columns, indexes, foreignKeys: {} } };
    writeFileSync(join(meta, "0000_snapshot.json"), JSON.stringify({ tables }));
  };
  schema(table);
  const renamed = studio(dir, [
    { op: "renameModel", args: { from: "Customer", to: "Client" } },
    { op: "setTrash", args: { model: "Client", trash: false }, destructive: true },
  ]);
  meanwhile.generating = () => {
    meanwhile.generating = () => {};
    const { table: clients } = columnOf("Client", "id");
    sql(dir, `ALTER TABLE "${table}" RENAME TO "${clients}"`);
    schema(clients);
  };
  const answer = await renamed.apply();
  expect(answer, JSON.stringify(answer)).toMatchObject({ ok: true });
  expect(spec(dir)).toContain("Client:");
  expect(spec(dir)).not.toContain("trash");
});

test("a step that changed nothing is none to undo when the next one fails", async () => {
  const dir = project(["1"]);
  const { apply } = studio(dir, [
    { op: "changeField", args: { model: "Customer", field: "phone", type: "string" } },
    REMOVE,
  ]);
  const before = head(dir);
  meanwhile.generating = () => {
    throw new Error("no room");
  };
  const failed = await apply();
  expect(failed).toMatchObject({ ok: false, output: expect.stringContaining("no room") });
  expect(JSON.stringify(failed)).not.toContain("undo");
  expect(head(dir)).toBe(before);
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

test("a role given to someone while the change is made is told of, and puts no record back", async () => {
  const dir = project([], ["support", "sales"]);
  sql(
    dir,
    "CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER); INSERT INTO __drizzle_migrations VALUES ('a', 1)",
  );
  const { apply } = studio(dir, ONLY_SALES);
  meanwhile.generating = () => {
    meanwhile.generating = () => {};
    // It has migrated the database, and the app is used meanwhile.
    sql(dir, "INSERT INTO __drizzle_migrations VALUES ('b', 2)");
    customer(dir, "1");
    person(dir, "support");
  };
  expect(await apply()).toMatchObject({
    ok: true,
    recovered: expect.stringMatching(/2 people have the role support, which is gone.*undo/),
  });
  const db = new DatabaseSync(databasePath(dir));
  expect(db.prepare(`SELECT phone FROM "${table}"`).all()).toEqual([{ phone: "1" }]);
  db.close();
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

test("a step that is in is not offered again, also when it says that something failed", async () => {
  const dir = project(["1"]);
  const { apply } = studio(dir, [
    { op: "addField", args: { model: "Customer", field: "city", type: "string" } },
    REMOVE,
  ]);
  // After the first step's commit, before its answer.
  meanwhile.committed = () => {
    throw new Error("no room");
  };
  expect(await apply()).toMatchObject({
    ok: false,
    output: expect.stringContaining("The first 1 operation(s) were applied"),
  });
  expect(spec(dir)).toContain("city");
  expect(spec(dir)).toContain("phone");
  expect(await apply()).toMatchObject({
    ok: false,
    output: expect.stringContaining("no longer the latest"),
  });
});

/** Customer.x as each storage there is, or another kind's; and gone, or its whole kind. */
const X = { value: "string", reference: "Agent", other: "Clerk", none: '"Order[]"' };
const withX = (to: keyof typeof X | "gone" | "kind gone") => `smithable: 0.1
app: { name: Shop }
models:
  Agent: { fields: { name: string! } }
  Clerk: { fields: { name: string! } }
${
  to === "kind gone"
    ? "  Order: { fields: { total: int } }"
    : `  Order: { fields: { total: int, customer: Customer } }
  Customer: { fields: { name: string!${to === "gone" ? "" : `, x: ${X[to]}`} } }`
}
pages:
  agents: { crud: Agent }
`;
const FROM = ["value", "reference"] as const;
const TO = ["value", "reference", "other", "none", "gone", "kind gone"] as const;
test.each(FROM.flatMap((from) => TO.filter((to) => to !== from).map((to) => [from, to] as const)))(
  "a value entered after the question is asked about where a stored %s becomes: %s",
  async (from, to) => {
    const dir = project([]);
    const { column } = columnOf("Customer", "x", from === "reference");
    sql(
      dir,
      `ALTER TABLE "${table}" ADD COLUMN "${column}"; INSERT INTO "${table}" (name) VALUES ('Bo')`,
    );
    writeFileSync(join(dir, "smithable.yml"), withX(from));
    git(dir, ["commit", "-qam", "Another app"]);
    const step = { op: "editSpec", args: { text: withX(to) }, destructive: true };
    const { apply } = studio(dir, step);
    sql(dir, `UPDATE "${table}" SET "${column}" = 1`);
    const again = await apply();
    expect(again, JSON.stringify(again)).toMatchObject({ ok: false, stale: true });
    expect(again.says.join(" ")).toMatch(/1 of 1 customers have a value|1 customer so far/);
    expect(spec(dir)).toBe(withX(from));
    // Asked again and unchanged since, it is what was shown.
    const last = await apply();
    expect(last, JSON.stringify(last)).not.toHaveProperty("stale");
  },
);

test("a proposal says how many records go for good with a trash", async () => {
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
  const { shown } = studio(dir, {
    op: "setTrash",
    args: { model: "Customer", trash: false },
    destructive: true,
  });
  expect(shown).toContainEqual(
    expect.stringContaining("This removes the 1 customer in the trash for good"),
  );
});

test("a value edited in a kind that goes whole is asked about, though its records are the same", async () => {
  const dir = project(["1"]);
  const text = spec(dir)
    .replace(/ {2}Customer:[\s\S]*?(?=pages:)/, "  Note:\n    fields:\n      text: string\n")
    .replace("customers: { crud: Customer }", "notes: { crud: Note }");
  const { apply } = studio(dir, { op: "editSpec", args: { text }, destructive: true });
  sql(dir, `UPDATE "${table}" SET phone = '2'`);
  const again = await apply();
  expect(again, JSON.stringify(again)).toMatchObject({ ok: false, stale: true });
  expect(spec(dir)).toContain("Customer");
});

test("someone given a role as the change that takes it is committed is told of", async () => {
  const dir = project([], ["sales"]);
  const { apply } = studio(dir, ONLY_SALES);
  meanwhile.committed = () => person(dir, "support");
  expect(await apply()).toMatchObject({
    ok: true,
    recovered: expect.stringMatching(/1 person has the role support, which is gone.*undo/),
  });
  // As it is each time else.
  const quiet = await studio(project([], ["support"]), ONLY_SALES).apply();
  expect(quiet).toMatchObject({ ok: true });
  expect(quiet).not.toHaveProperty("recovered");
});

test("a proposal whose effect could not be worked out at first is shown before it is applied", async () => {
  const dir = project([]);
  const args = { model: "Customer", field: "city", type: "string!" };
  const { apply } = studio(dir, { op: "addField", args }, () => undefined, true);
  const again = await apply();
  expect(again).toMatchObject({ ok: false, stale: true });
  expect(again.says).toContainEqual(expect.stringContaining("Customer.city is required"));
  expect(await apply()).toMatchObject({ ok: true });
});

test("an app that makes its database during a look is not read halfway", () => {
  const dir = project([]);
  const saved = readFileSync(databasePath(dir));
  rmSync(databasePath(dir));
  const counted = atOneMoment(dir, (records, had) => {
    writeFileSync(databasePath(dir), saved);
    customer(dir, "1");
    return { had, held: heldRecords(records, [`SELECT "phone" FROM "${table}"`]) };
  });
  expect(counted).toEqual({ had: false, held: heldRecords(dir, []) });
});

test("what is shown is read from a copy that is gone afterwards, and nothing is shown without one", () => {
  const dir = project(["1"]);
  proposalShown(dir, [REMOVE]);
  const copies = join(dir, "data", ".smithable", "trials");
  expect(readdirSync(copies)).toEqual([]);
  rmSync(copies, { recursive: true });
  writeFileSync(copies, "");
  expect(() => proposalShown(dir, [REMOVE])).toThrow();
});

test("a value that comes during a look is not in it, and is found by what the look hands on", () => {
  const dir = project([]);
  sql(dir, `INSERT INTO "${table}" (name) VALUES ('Bo')`);
  const files = projectFiles(dir, []);
  const step = applyOperation(files, REMOVE.op, REMOVE.args);
  const before = specOf(files);
  const after = step.ok && specOf(step.files);
  if (!step.ok || !before || !after) throw new Error("the step was refused");
  const away = atOneMoment(dir, (records) => {
    // There while it looks, gone at the end of it, and back before the migration.
    sql(dir, `UPDATE "${table}" SET phone = '1'`);
    const found = takenAway(dir, records, files, step, before, after);
    sql(dir, `UPDATE "${table}" SET phone = NULL`);
    return found;
  });
  expect(away.takes).toBeUndefined();
  expect(heldRecords(dir, away.queries)).toBe(away.held);
  sql(dir, `UPDATE "${table}" SET phone = '1'`);
  expect(heldRecords(dir, away.queries)).not.toBe(away.held);
});

/** `smithable ask` in a terminal, with a model that proposes these steps. */
async function inTerminal(steps: Step[], work: (request: string) => Promise<void>) {
  vi.stubEnv("SMITHABLE_AI_POLICY", "best-available");
  for (const name of ["LOCAL_MODEL", "FRONTIER", "MODEL_STRONGER", "LLM_CACHE"])
    vi.stubEnv(`SMITHABLE_${name}`, "");
  vi.stubEnv("SMITHABLE_MODEL", "stand-in");
  vi.stubEnv("SMITHABLE_MODEL_URL", "http://model.invalid/v1");
  vi.stubEnv("SMITHABLE_MODEL_KEY", "none");
  const operations = steps.map(({ op, args }) => ({ op, args }));
  const content = JSON.stringify({ kind: "operations", operations });
  vi.stubGlobal("fetch", async () =>
    Response.json({
      choices: [{ message: { content } }],
      usage: { prompt_tokens: 1, completion_tokens: 1 },
    }),
  );
  const tty = process.stdin.isTTY;
  process.stdin.isTTY = true;
  try {
    await work("We never call the customers");
  } finally {
    process.stdin.isTTY = tty;
  }
}

test("the terminal says what goes before its question, and stops when that is no longer true", async () => {
  const dir = project(["1"]);
  await inTerminal([REMOVE], async (request) => {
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
  });
});

test("the terminal says that a published app may not start on a new required field", async () => {
  const dir = project([]);
  const args = { model: "Customer", field: "city", type: "string!" };
  await inTerminal([{ op: "addField", args }], async (request) => {
    const io = captureIo();
    let asked = "";
    meanwhile.run = () => {
      asked = io.stdout;
    };
    expect(await ask(dir, io, request, { yes: false }), io.stderr).toBe(0);
    expect(asked).toContain("Customer.city is required");
  });
});

test("another's change during the go-back question is not taken over by the yes to the proposal", async () => {
  for (const between of [false, true]) {
    const dir = project(["1"]);
    expect(snapshotDatabase(dir, "op-1")).toBe(true);
    expect(beginOp(dir, { id: "op-1", snapshot: true, importing: false })).toBe(true);
    sql(
      dir,
      "CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER); INSERT INTO __drizzle_migrations VALUES ('m', 1)",
    );
    customer(dir, "1");
    await inTerminal([REMOVE], async (request) => {
      let questions = 0;
      meanwhile.run = () => {
        if (++questions < 2 || !between) return;
        writeFileSync(join(dir, "smithable.yml"), spec(dir).replace("Shop", "Store"));
        git(dir, ["commit", "-qam", "Someone else's"]);
      };
      const io = captureIo();
      const code = await ask(dir, io, request, { yes: false });
      expect(code === 0, io.stdout + io.stderr).toBe(!between && !io.stderr.includes("changed"));
      expect(questions).toBe(2);
      if (between) expect(spec(dir)).toContain("Store");
      if (between) expect(spec(dir)).toContain("phone");
    });
  }
});
