import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, expect, test, vi } from "vitest";
import { childCallsForTests } from "./as-project.js";
import { databasePath } from "./database.js";
import { ensureRepository } from "./git.js";
import { runOperation } from "./op.js";
import { forgetProjectUserForTests } from "./secrets.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", () => ({ generate: vi.fn(async () => 0) }));

afterEach(() => {
  delete process.env.SMITHABLE_PROJECT_UID;
  delete process.env.SMITHABLE_PROJECT_GID;
  forgetProjectUserForTests();
});

// A hosted workspace works on the project as a user of its own, in a child (as-project.ts): here
// this process's own ids, which a child may take without a capability.
const own = process.platform === "linux" && process.getuid && process.getgid;
test.each([
  ["on a checkout", false],
  ...(own ? ([["as the project's user", true]] as [string, boolean][]) : []),
] as [string, boolean][])(
  "removing a sample user ends their sessions in the preview's database, and nobody else's, %s (T5056)",
  async (_where, asProjectUser) => {
    if (asProjectUser) {
      process.env.SMITHABLE_PROJECT_UID = String(process.getuid?.());
      process.env.SMITHABLE_PROJECT_GID = String(process.getgid?.());
      forgetProjectUserForTests();
    }
    const calls = childCallsForTests();
    const dir = tempDir("smithable-people-");
    writeFileSync(
      join(dir, "smithable.yml"),
      "smithable: 0.1\napp: { name: Shared }\nmodels:\n  Item: { fields: { name: string! } }\npages:\n  items: { crud: Item }\n",
    );
    writeFileSync(
      join(dir, "smithable.auth.yml"),
      "smithableAuth: 0.1\ndefaultAccess: shared\nsignIn:\n  providers: [email]\n  selfSignUp: true\nroles:\n  admin: { description: The owner }\n  sales: { description: Sells, pages: all, create: all, write: all }\nadmins: [owner@example.com]\n",
    );
    writeFileSync(join(dir, ".gitignore"), "data/\n");
    ensureRepository(dir);
    const io = captureIo();
    const add = (name: string) =>
      runOperation(dir, io, "addSampleUser", { name, role: "sales" }, { yes: false });
    expect([await add("Maja"), await add("Åsa")], io.stderr).toEqual([0, 0]);

    const path = databasePath(dir);
    mkdirSync(dirname(path), { recursive: true });
    const query = (sql: string) => {
      const db = new DatabaseSync(path);
      try {
        return db.prepare(sql).all();
      } finally {
        db.close();
      }
    };
    query("CREATE TABLE user (id TEXT PRIMARY KEY)");
    query("CREATE TABLE session (id INTEGER PRIMARY KEY, user_id TEXT)");
    query("INSERT INTO user VALUES ('sample-maja'), ('sample-asa'), ('owner')");
    query(
      "INSERT INTO session (user_id) VALUES ('sample-maja'), ('sample-maja'), ('sample-asa'), ('owner')",
    );
    const signedIn = () => query("SELECT user_id FROM session ORDER BY id").map((r) => r.user_id);

    expect(
      await runOperation(dir, io, "removeSampleUser", { name: "Maja" }, { yes: false }),
      io.stderr,
    ).toBe(0);
    expect(signedIn()).toEqual(["sample-asa", "owner"]);
    expect(childCallsForTests() > calls).toBe(asProjectUser);
    // Their records may name them: the user stays.
    expect(query("SELECT id FROM user")).toHaveLength(3);
    // A change that touches no sample user ends nobody's session.
    expect(await add("Bo"), io.stderr).toBe(0);
    expect(signedIn()).toEqual(["sample-asa", "owner"]);
  },
);
