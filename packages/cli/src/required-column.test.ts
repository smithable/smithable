import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import { databasePath } from "./database.js";
import { requiredButEmpty } from "./op.js";
import { tempDir } from "./test-dir.js";

const spec = (type: string) => {
  const { ir, diagnostics } = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Help desk }
models:
  Topic: { fields: { title: string! } }
  Request:
    fields:
      subject: string!
      category: ${type}
pages:
  requests: { crud: Request }
`,
  });
  if (!ir) throw new Error(JSON.stringify(diagnostics));
  return ir;
};

test("a replacement required column needs a value for each existing row", () => {
  const dir = tempDir("required-column-");
  const path = databasePath(dir);
  mkdirSync(dirname(path), { recursive: true });
  const db = new DatabaseSync(path);
  try {
    db.exec("CREATE TABLE requests (id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL)");
    const before = spec("Topic!");
    const after = spec("string!");
    expect(requiredButEmpty(dir, before, after, [])).toBeUndefined();
    db.exec("INSERT INTO requests (category_id) VALUES (1)");
    expect(requiredButEmpty(dir, before, after, [])).toBe(
      'There is already 1 request, and a new required column needs a value for each. Change category to optional first (without "!"), fill it in, then make it required, or give it a default.',
    );
    expect(requiredButEmpty(dir, before, spec("string"), [])).toBeUndefined();
    expect(requiredButEmpty(dir, before, spec("string! = general"), [])).toBeUndefined();
    expect(requiredButEmpty(dir, before, before, [])).toBeUndefined();
  } finally {
    db.close();
  }
});
