// A CSV in the project's folder (docs/design/import-file-in-project.md): the import page's own
// commands work as they stand there, the file enters no commit, and one lying among the project's
// files is refused with where to keep it. A dry run asks nothing and writes nothing.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { databasePath } from "./database.js";
import { generate } from "./generate.js";
import { git } from "./git.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

const CSV = "Number,Status,Total\nA-1001,Placed,1250\nA-1002,Shipped,480.50\n";

/** An app that is generated and has been run once: its history (unless left out) and its database. */
async function project(
  history = true,
  { owned = "", auth = "signIn: none" } = {},
): Promise<string> {
  const dir = tempDir("import-project-");
  writeFileSync(
    join(dir, "smithable.yml"),
    `smithable: 0.1\napp: { name: Shop }\nmodels:\n  Order:\n${owned ? "    ownedBy: seller\n" : ""}    fields: { ${owned}number: string! unique, status: draft | placed | shipped, total: money! }\npages:\n  orders: { crud: Order }\n`,
  );
  writeFileSync(join(dir, "smithable.auth.yml"), `smithableAuth: 0.1\n${auth}\n`);
  const io = captureIo();
  expect(await generate(dir, io, { tools: false, force: false }), io.stderr).toBe(0);
  // An import changes no file, so of the packages only the route generator is asked for: a stub.
  for (const [path, text] of Object.entries({
    "router-cli/package.json": '{"name":"@tanstack/router-cli"}',
    "router-generator/package.json":
      '{"name":"@tanstack/router-generator","type":"module","exports":{".":{"import":"./index.js"},"./package.json":"./package.json"}}',
    "router-generator/index.js":
      "export const getConfig = (c) => c;\nexport class Generator { async run() {} }\n",
  })) {
    const file = join(dir, "node_modules", "@tanstack", path);
    mkdirSync(join(file, ".."), { recursive: true });
    writeFileSync(file, text);
  }
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  const db = new DatabaseSync(databasePath(dir));
  db.exec(
    "CREATE TABLE orders (id INTEGER PRIMARY KEY, number TEXT NOT NULL UNIQUE, status TEXT NOT NULL, total INTEGER NOT NULL, created_at INTEGER, updated_at INTEGER)",
  );
  db.close();
  if (history) {
    git(dir, ["init", "-q"]);
    git(dir, ["config", "user.email", "test@example.com"]);
    git(dir, ["config", "user.name", "Test"]);
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-q", "-m", "smithable: start of history"]);
  }
  return dir;
}

const orders = (dir: string) => {
  const db = new DatabaseSync(databasePath(dir), { readOnly: true });
  try {
    return db
      .prepare("SELECT number FROM orders ORDER BY number")
      .all()
      .map((row) => row.number);
  } finally {
    db.close();
  }
};
const smithable = async (dir: string, ...words: string[]) => {
  const io = captureIo();
  const code = await run([...words, "--dir", dir], io);
  return { code, said: io.stdout + io.stderr };
};
/** Every file name in any commit of any ref. */
const everCommitted = (dir: string) => git(dir, ["log", "--all", "--name-only", "--format="]).out;

test("the import page's commands work as they stand there, and undo takes the records back", async () => {
  const page = readFileSync(new URL("../../../docs/site/import.md", import.meta.url), "utf8");
  const commands = [...page.matchAll(/^smithable (import .+?)(?: +#.*)?$/gm)].map((m) =>
    (m[1] as string).split(" "),
  );
  expect(commands.map((words) => words.includes("--dry-run"))).toEqual([true, false]);
  const dir = await project();
  const file = commands[0]?.[2] as string;
  writeFileSync(join(dir, file), CSV);
  const [dry, real] = commands as [string[], string[]];

  const shown = await smithable(dir, ...dry);
  expect(shown).toMatchObject({ code: 0, said: expect.stringContaining("A dry run") });
  expect(orders(dir)).toEqual([]);

  const done = await smithable(dir, ...real);
  expect(done.code, done.said).toBe(0);
  expect(orders(dir)).toEqual(["A-1001", "A-1002"]);

  // The file lies there still, and stands in the way of nothing.
  const undone = await smithable(dir, "undo", "--yes");
  expect(undone.code, undone.said).toBe(0);
  expect(orders(dir)).toEqual([]);
  expect(readFileSync(join(dir, file), "utf8")).toBe(CSV);
  expect(everCommitted(dir)).not.toContain(".csv");
});

test.each(["normal", "no"])(
  "a file among the project's own is refused with where to keep it, and is left as it is, with status.showUntrackedFiles=%s",
  async (shown) => {
    const dir = await project();
    git(dir, ["config", "status.showUntrackedFiles", shown]);
    mkdirSync(join(dir, "lists"));
    for (const file of ["orders.csv", "lists/orders [1] #2.csv"]) {
      writeFileSync(join(dir, file), CSV);
      const refused = await smithable(dir, "import", "Order", file);
      expect(refused).toEqual({
        code: 1,
        said: `${file} lies among the project's own files, where it could end up in the project's history. Keep it in data/ or outside the project's folder and import it from there. Nothing was imported.\n`,
      });
      expect(readFileSync(join(dir, file), "utf8")).toBe(CSV);
      // A dry run writes nothing, so it asks nothing: of this file or of any other change.
      writeFileSync(join(dir, "notes.txt"), "mine\n");
      expect(await smithable(dir, "import", "Order", file, "--dry-run")).toMatchObject({ code: 0 });
      rmSync(join(dir, "notes.txt"));
      rmSync(join(dir, file));
    }
    expect(orders(dir)).toEqual([]);
    expect(everCommitted(dir)).not.toContain(".csv");
  },
);

test("another change that is not committed refuses an import as before", async () => {
  const dir = await project();
  writeFileSync(join(dir, "data/orders.csv"), CSV);
  writeFileSync(join(dir, "notes.txt"), "mine\n");
  const refused = await smithable(dir, "import", "Order", "data/orders.csv");
  expect(refused.code).toBe(1);
  expect(refused.said).toContain("Commit or discard these changes first");
  expect(refused.said).toContain("?? notes.txt");
  expect(orders(dir)).toEqual([]);
});

test("in a folder without a history a dry run starts none, and an import takes no file into the first commit", async () => {
  const dir = await project(false);
  writeFileSync(join(dir, "orders.csv"), CSV);
  expect(await smithable(dir, "import", "Order", "orders.csv", "--dry-run")).toMatchObject({
    code: 0,
  });
  expect(await smithable(dir, "import", "Order", "orders.csv")).toMatchObject({
    code: 1,
    said: expect.stringContaining("Keep it in data/"),
  });
  expect(existsSync(join(dir, ".git"))).toBe(false);
  expect(orders(dir)).toEqual([]);
});

test("a dry run says that an owner every record needs is not there yet", async () => {
  const dir = await project(true, {
    owned: "seller: User!, ",
    auth: "signIn: { providers: [email] }\ndefaultAccess: shared\nadmins: [ann@shop.example]",
  });
  writeFileSync(join(dir, "data", "orders.csv"), CSV);
  const shown = await smithable(dir, "import", "Order", "data/orders.csv", "--dry-run");
  expect(shown.said).toContain(
    'Every order needs its "seller", the one who imports, and no admin has signed in to the app yet.',
  );
  expect(shown.code).not.toBe(0);
});

test("imported records belong to the first admin who has signed in, or to the user the setting names", async () => {
  const dir = await project(true, {
    owned: "seller: User, ",
    auth: "signIn: { providers: [email] }\ndefaultAccess: shared\nadmins: [ann@shop.example, bo@shop.example]",
  });
  writeFileSync(join(dir, "data", "orders.csv"), CSV);
  const db = new DatabaseSync(databasePath(dir));
  db.exec(
    "ALTER TABLE orders ADD COLUMN seller_id TEXT; CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT NOT NULL)",
  );
  const signIn = (id: string, email: string) =>
    db.prepare("INSERT INTO user (id, email) VALUES (?, ?)").run(id, email);
  const dry = () => smithable(dir, "import", "Order", "data/orders.csv", "--dry-run");
  try {
    // Nobody has signed in: the records are nobody's, and a named owner is refused.
    expect(await dry()).toMatchObject({
      code: 0,
      said: expect.stringContaining("They will belong to no one"),
    });
    vi.stubEnv("SMITHABLE_IMPORT_OWNER", "ann@shop.example");
    expect(await dry()).toMatchObject({
      code: 1,
      said: expect.stringContaining('No user "ann@shop.example" has signed in to the app.'),
    });
    vi.unstubAllEnvs();
    // Someone who is no admin never gets them, and the order is the auth file's.
    signIn("u-cy", "cy@shop.example");
    expect((await dry()).said).toContain("They will belong to no one");
    signIn("u-bo", "bo@shop.example");
    expect((await dry()).said).toContain("They will belong to bo@shop.example.");
    signIn("u-ann", "ann@shop.example");
    expect((await dry()).said).toContain("They will belong to ann@shop.example.");
    expect((await smithable(dir, "import", "Order", "data/orders.csv")).code).toBe(0);
    writeFileSync(join(dir, "data", "more.csv"), CSV.replaceAll("A-1", "B-1"));
    vi.stubEnv("SMITHABLE_IMPORT_OWNER", "Bo@Shop.example");
    expect((await smithable(dir, "import", "Order", "data/more.csv")).code).toBe(0);
    expect(db.prepare("SELECT number, seller_id AS seller FROM orders ORDER BY id").all()).toEqual([
      { number: "A-1001", seller: "u-ann" },
      { number: "A-1002", seller: "u-ann" },
      { number: "B-1001", seller: "u-bo" },
      { number: "B-1002", seller: "u-bo" },
    ]);
  } finally {
    vi.unstubAllEnvs();
    db.close();
  }
});
