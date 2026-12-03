import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock(import("./generate.js"), async (original) => ({
  ...(await original()),
  generate: async () => 0,
}));

test("a Studio confirmation cannot remove values added after the impact was shown", async () => {
  const dir = tempDir("smithable-confirm-order-");
  const spec = join(dir, "smithable.yml");
  writeFileSync(
    spec,
    `smithable: 0.1
app: { name: Tasks }
models:
  Task:
    fields: { title: string!, notes: text }
pages:
  tasks: { crud: Task }
`,
  );
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec(
      "CREATE TABLE tasks (id INTEGER PRIMARY KEY, title TEXT NOT NULL, notes TEXT); INSERT INTO tasks VALUES (1, 'First', 'original');",
    );
    const args = { model: "Task", field: "notes" };
    const shown = captureIo();
    expect(await runOperation(dir, shown, "removeField", args, { where: "studio" })).toBe(1);
    expect(shown.stderr).toContain("1 of 1 tasks have a value for it");
    db.exec("INSERT INTO tasks VALUES (2, 'Second', 'added since review');");

    const apply = captureIo();
    const status = await runOperation(dir, apply, "removeField", args, {
      where: "studio",
      yes: true,
    });
    expect(status, apply.stderr).toBe(1);
    expect(readFileSync(spec, "utf8")).toContain("notes: text");
  } finally {
    db.close();
  }
});
