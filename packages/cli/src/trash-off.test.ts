// What is said before a trash goes, or why it cannot, from the records and the newest snapshot.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { databasePath } from "./database.js";
import { ensureRepository } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

const spec = `smithable: 0.1
app: { name: Shop }
models:
  Customer:
    trash: true
    fields: { name: string! }
  Order:
    trash: true
    fields: { title: string!, customer: Customer! }
  Offer:
    fields:
      status: draft | sent
      customer: { type: Customer, required: { status: sent } }
pages:
  customers: { crud: Customer }
`;

const key = (onDelete: string) => ({
  customer: { tableTo: "customers", columnsFrom: ["customer_id"], columnsTo: ["id"], onDelete },
});
const trash = {
  columns: { id: {}, customer_id: {}, deleted_at: {} },
  indexes: { live: { where: '"deleted_at" is null' } },
};
const snapshot = {
  tables: {
    customers: trash,
    orders: { ...trash, foreignKeys: key("restrict") },
    offers: { columns: { id: {}, customer_id: {} }, foreignKeys: key("set null") },
  },
};
const migration = `CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, deleted_at INTEGER);
CREATE TABLE orders (id INTEGER PRIMARY KEY, title TEXT, customer_id INTEGER, deleted_at INTEGER);
CREATE TABLE offers (id INTEGER PRIMARY KEY, status TEXT, customer_id INTEGER);`;

function project(rows: string) {
  const dir = tempDir("smithable-trash-off-");
  writeFileSync(join(dir, "smithable.yml"), spec);
  writeFileSync(join(dir, "smithable.auth.yml"), "smithableAuth: 0.1\nsignIn: none\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  mkdirSync(join(dir, "drizzle/meta"), { recursive: true });
  writeFileSync(
    join(dir, "drizzle/meta/_journal.json"),
    '{"entries":[{"idx":3,"tag":"0003_trash"}]}',
  );
  writeFileSync(join(dir, "drizzle/0003_trash.sql"), migration);
  writeFileSync(join(dir, "drizzle/meta/0003_snapshot.json"), JSON.stringify(snapshot));
  ensureRepository(dir);
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  db.exec(`${migration}
    INSERT INTO customers VALUES (1,'Live',null), (2,'Gone',5), (3,'Gone too',5);
    ${rows}`);
  db.close();
  return dir;
}

async function off(dir: string, yes: boolean) {
  const io = captureIo();
  const code = await runOperation(
    dir,
    io,
    "setTrash",
    { model: "Customer", trash: false },
    { yes },
  );
  return { code, said: io.stderr, spec: readFileSync(join(dir, "smithable.yml"), "utf8") };
}

test("the question counts what goes, with what is in another trash and requires it", async () => {
  const { code, said } = await off(
    project("INSERT INTO orders VALUES (1,'a',2,5), (2,'b',1,5), (3,'c',1,null);"),
    false,
  );
  expect(code).toBe(1);
  expect(said).toContain(
    "this removes the 2 customers in the trash for good, with the 1 order in the trash that cannot be without them. A published app does the same when it is updated, and keeps a record in its trash that another one there requires.",
  );
});

test.each([
  [
    "always",
    "INSERT INTO orders VALUES (1,'a',2,null);",
    "1 customer in the trash is still required by other records (Order.customer).",
  ],
  [
    "by a condition",
    "INSERT INTO offers VALUES (1,'sent',3), (2,'sent',1);",
    "1 offer points to customers in the trash and may require them (Offer.customer).",
  ],
])("refused, agreed to or not, while a live record requires one %s", async (_, rows, says) => {
  const { code, said, spec: after } = await off(project(rows), true);
  expect(code).toBe(1);
  expect(said).toContain(says);
  expect(after).toBe(spec);
});
