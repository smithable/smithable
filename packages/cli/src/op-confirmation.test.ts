import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import { keptFingerprint, type OperationArgs } from "@smithable/core";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import type { AskedApart } from "./op-flags.js";
import { projectRevision } from "./project-revision.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

const spec = `smithable: 0.1
app: { name: Shared }
models:
  Item: { fields: { name: string!, note: string } }
pages:
  items: { crud: Item }
`;

function project() {
  const dir = tempDir("smithable-confirmation-");
  writeFileSync(join(dir, "smithable.yml"), spec);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  return dir;
}

test("Studio shows changed data impact before accepting a destructive confirmation", async () => {
  const dir = project();
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  const { table, column } = columnOf("Item", "note");
  try {
    db.exec(`CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, name TEXT, "${column}" TEXT)`);
    const insert = db.prepare(`INSERT INTO "${table}" (name, "${column}") VALUES (?, ?)`);
    insert.run("First", "A note");
    const prompt = async (yes: boolean, digest?: string) => {
      const offered = vi.fn<(digest: string, impact: string, apart: AskedApart) => void>();
      const code = await runOperation(
        dir,
        captureIo(),
        "removeField",
        { model: "Item", field: "note" },
        { yes, confirmation: { project: "studio", digest, mediaChoice: true, offer: offered } },
      );
      return { code, offered: offered.mock.calls[0] };
    };
    const first = await prompt(true);
    expect(first.code).toBe(1);
    expect(first.offered?.[1]).toContain("1 of 1");
    // Beside it, the loss in names and counts, all that is asked, and whether records open to visitors.
    const loss = "this deletes the note column; 1 of 1 items have a value for it.";
    expect(first.offered?.[2]).toEqual({ opens: false, inNames: loss, asks: loss });
    insert.run("Second", "Another note");
    const stale = await prompt(true, first.offered?.[0]);
    expect(stale.code).toBe(1);
    expect(stale.offered?.[0]).not.toBe(first.offered?.[0]);
    expect(stale.offered?.[1]).toContain("2 of 2");
    expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain("note:");
    expect((await prompt(true, stale.offered?.[0])).code).toBe(0);
    expect(readFileSync(join(dir, "smithable.yml"), "utf8")).not.toContain("note:");
  } finally {
    db.close();
  }
});

test("the loss in names alone never has a person's words, and says that something is left out", async () => {
  const dir = project();
  const says = "A member can cancel until the class starts, and not after.";
  const answers = {
    says,
    about: "Booking.capacity.cancelUntil",
    as: "member",
    examples: [
      { at: "10 minutes before session.startsAt", answer: "allowed" as const },
      { at: "session.startsAt", answer: "refused" as const },
    ],
  };
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1
app: { name: Studio }
models:
  Session: { fields: { title: string!, startsAt: datetime!, capacity: int! } }
  Booking:
    fields: { session: Session!, note: text, status: draft | sent }
    capacity: { per: session, max: session.capacity, cancelUntil: session.startsAt }
pages:
  bookings: { crud: Booking }
  sessions: { crud: Session }
`,
  );
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\ndefaultAccess: private\ndefaultRole: member\nroles:\n  admin: all\n  member: { pages: [bookings], create: [Booking] }\n",
  );
  writeFileSync(
    join(dir, "smithable.kept.yml"),
    `smithableKept: 0.1
rules:
  lateCancel:
    says: ${says}
    about: ${answers.about}
    as: member
    examples:
${answers.examples.map((e) => `      - { at: ${e.at}, then: ${e.answer} }\n`).join("")}    confirmed: { of: ${keptFingerprint(answers)}, on: 2026-12-22 }
`,
  );
  expect(git(dir, ["add", "-A"]).ok).toBe(true);
  expect(git(dir, ["commit", "-m", "A rule is kept"]).ok).toBe(true);
  const asked = async (name: string, args: OperationArgs) => {
    const offer = vi.fn<(digest: string, impact: string, apart: AskedApart) => void>();
    // A plan that is not this change's: whatever the change is, it is asked about.
    const confirmation = { project: "studio", digest: "0".repeat(12), mediaChoice: false, offer };
    const io = captureIo();
    expect(await runOperation(dir, io, name, args, { yes: true, confirmation })).toBe(1);
    const [, impact, apart] = offer.mock.calls[0] ?? [];
    expect(impact, io.stderr).toBeDefined();
    return { impact, ...apart };
  };
  const kept = await asked("setCapacity", {
    model: "Booking",
    per: "session",
    max: "session.capacity",
    cancelUntil: "24 hours before session.startsAt",
  });
  expect(kept.impact).toContain(says);
  expect(kept.inNames).not.toContain("cancel until");
  expect(kept.inNames).toContain("A rule the app's owner keeps is affected: Studio shows which.");
  const choice = await asked("changeField", {
    model: "Booking",
    field: "status",
    type: "sent | paid",
    renames: ["draft=sent"],
  });
  expect(choice.inNames).toContain("Booking.status: draft becomes sent.");
  const filled = await asked("addField", {
    model: "Booking",
    field: "house",
    type: "string = Shoes off",
  });
  expect(filled.impact).toContain("Shoes off");
  expect(filled.inNames).toBe(
    "This takes nothing away. It affects more than that: Studio shows what.",
  );
  // Added and then changed in one list: the default is not said as the change of the field is.
  const both = await asked("batch", {
    operations: [
      { op: "addField", args: { model: "Booking", field: "house", type: "string = Shoes off" } },
      { op: "changeField", args: { model: "Booking", field: "house", type: "text = Shoes off" } },
    ],
  });
  expect(both.impact).toContain("Shoes off");
  expect(both.inNames).toContain("Booking.house changes;");
  expect(both.inNames).not.toContain("Shoes off");
  const page = await asked("removePage", { page: "sessions" });
  expect(page.inNames).toMatch(/^This takes away the page sessions\./);
});

test("a whole-file Studio save and a batch containing one require the draft's source revision", async () => {
  const dir = project();
  const path = join(dir, "smithable.yml");
  const before = projectRevision(dir);
  const args = { text: spec.replace("name: Shared", "name: Ours") };
  const confirmation = { project: "studio", mediaChoice: false, offer: vi.fn() };
  const missing = captureIo();
  expect(await runOperation(dir, missing, "editSpec", args, { yes: false, confirmation })).toBe(1);
  expect(missing.stderr).toContain("revision the draft was opened on");
  expect(
    await runOperation(
      dir,
      captureIo(),
      "batch",
      { operations: [{ op: "editSpec", args }] },
      { yes: false, confirmation },
    ),
  ).toBe(1);

  const other = spec.replace("name: Shared", "name: Theirs");
  writeFileSync(path, other);
  expect(git(dir, ["add", "smithable.yml"]).ok).toBe(true);
  expect(git(dir, ["commit", "-m", "Another editor"]).ok).toBe(true);
  expect(
    await runOperation(dir, captureIo(), "editSpec", args, {
      yes: false,
      expectedRevision: before,
      confirmation,
    }),
  ).toBe(1);
  expect(readFileSync(path, "utf8")).toBe(other);
  expect(
    await runOperation(dir, captureIo(), "editSpec", args, {
      yes: false,
      expectedRevision: projectRevision(dir),
      confirmation,
    }),
  ).toBe(0);
  expect(readFileSync(path, "utf8")).toBe(args.text);
});

/** An app with a note and two people, whose roles are there to be taken away. */
function withPeople() {
  const dir = project();
  writeFileSync(
    join(dir, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: { providers: [email] }\nadmins: [ada@example.com]\ndefaultAccess: shared\nroles:\n  sales: { pages: all }\n  support: { pages: all }\ndefaultRole: sales\n",
  );
  expect(git(dir, ["commit", "-am", "Sign-in"]).ok).toBe(true);
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  const { table, column } = columnOf("Item", "note");
  const sql = (text: string) => {
    const db = new DatabaseSync(databasePath(dir));
    db.exec(text);
    db.close();
  };
  sql(`CREATE TABLE "${table}" (id INTEGER PRIMARY KEY, name TEXT, "${column}" TEXT);
    INSERT INTO "${table}" (name, "${column}") VALUES ('First', 'A note');
    CREATE TABLE "user" (id INTEGER PRIMARY KEY, role TEXT);
    INSERT INTO "user" (role) VALUES ('sales'), ('support')`);
  return { dir, sql, edit: `UPDATE "${table}" SET "${column}" = 'Another note'` };
}
const REMOVE = { op: "removeField", args: { model: "Item", field: "note" } };
const ONLY_SALES = { op: "setRoles", args: { roles: { sales: "" }, defaultRole: "sales" } };
const RENAME = { op: "editSpec", args: { path: ["app", "name"], value: "Ours" } };
const SWAP = "UPDATE \"user\" SET role = CASE role WHEN 'sales' THEN 'support' ELSE 'sales' END";

for (const [where, sent] of [
  ["a form", (step: typeof REMOVE | typeof ONLY_SALES) => [step.op, step.args] as const],
  [
    "an edited wizard's batch",
    (step: typeof REMOVE | typeof ONLY_SALES) => ["batch", { operations: [RENAME, step] }] as const,
  ],
] as const)
  for (const [what, step, meanwhile] of [
    ["a value replaced", REMOVE, "edit"],
    ["two roles changed round", ONLY_SALES, "swap"],
  ] as const)
    test(`${what} is asked about again in ${where}, though the counts are the same`, async () => {
      const { dir, sql, edit } = withPeople();
      const [name, args] = sent(step);
      const send = async (digest?: string) => {
        const offer = vi.fn<(digest: string, impact: string, apart: AskedApart) => void>();
        const io = captureIo();
        const code = await runOperation(dir, io, name, args as OperationArgs, {
          yes: digest !== undefined,
          confirmation: { project: "studio", digest, mediaChoice: false, offer },
        });
        return { code, digest: offer.mock.calls[0]?.[0], says: offer.mock.calls[0]?.[1], io };
      };
      const first = await send();
      expect(first.digest, first.io.stderr).toBeDefined();
      // Asked twice of the same records, it is the same question.
      expect((await send()).digest).toBe(first.digest);
      sql(meanwhile === "edit" ? edit : SWAP);
      const again = await send(first.digest);
      expect(again.code).toBe(1);
      expect(again.says).toBe(first.says);
      expect(again.digest).not.toBe(first.digest);
      const done = await send(again.digest);
      expect(done.code, done.io.stderr).toBe(0);
    });

test("records that cannot be read: a form's loss is not asked about, and nothing is changed", async () => {
  const { dir } = withPeople();
  writeFileSync(databasePath(dir), "not a database, and long enough to be read as one".repeat(20));
  const offer = vi.fn();
  const io = captureIo();
  const confirmation = { project: "studio", digest: undefined, mediaChoice: false, offer };
  expect(await runOperation(dir, io, REMOVE.op, REMOVE.args, { yes: true, confirmation })).toBe(1);
  expect(offer).not.toHaveBeenCalled();
  expect(readFileSync(join(dir, "smithable.yml"), "utf8")).toContain("note:");
});
