import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { columnOf } from "@smithable/adapter-tanstack";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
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
      const offered = vi.fn<(digest: string, impact: string) => void>();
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
