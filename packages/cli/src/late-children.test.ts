import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  linkSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { fileURLToPath } from "node:url";
import { validateAuth, validateSpec } from "@smithable/core";
import { beforeEach, expect, test, vi } from "vitest";
import { decode, encode } from "./as-project.js";
import { databasePath, pruneSnapshots, snapshotDatabase, tellCutOff } from "./database.js";
import { prepareImport } from "./import.js";
import { sync } from "./replace.js";
import { tempDir } from "./test-dir.js";
import { copyCoderPackages, removeTree } from "./tree-files.js";

const MAIN = fileURLToPath(new URL("../dist/as-project-main.js", import.meta.url));
const SPEC =
  "smithable: 0.1\napp: { name: CRM }\nmodels:\n  Customer: { fields: { name: string! } }\n";
const windows = process.platform === "win32";

let dir: string;
/** What a look for the starter does in this process, where none is a child. */
const late = vi.hoisted(() => ({ look: undefined as (() => void) | undefined }));
vi.mock("./as-project.js", async (original) => {
  const real = await original<typeof import("./as-project.js")>();
  return {
    ...real,
    asChild: () => late.look !== undefined || real.asChild(),
    stopIfAlone: (at: string) => (late.look ?? (() => real.stopIfAlone(at)))(),
  };
});

beforeEach(() => {
  dir = tempDir("smithable-late-");
  writeFileSync(join(dir, "smithable.yml"), SPEC);
  mkdirSync(join(dir, "data", "db"), { recursive: true });
  mkdirSync(join(dir, "data", ".smithable"));
  sql(
    "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, created_at INTEGER, updated_at INTEGER)",
  );
  sql("CREATE TABLE session (id TEXT, user_id TEXT)");
  sql("INSERT INTO session VALUES ('s', 'ada')");
});

function sql(text: string, path = databasePath(dir)) {
  const db = new DatabaseSync(path);
  try {
    return db.prepare(text).all();
  } finally {
    db.close();
  }
}

/** A child as asProject starts it, with its starter there (`pipe`) or gone (`ignore`). */
function call(starter: "there" | "gone", name: string, ...args: unknown[]) {
  const run = spawnSync(process.execPath, [MAIN], {
    input: encode({ name, args }),
    stdio: ["pipe", "pipe", starter === "there" ? "pipe" : "ignore"],
  });
  return decode(run.stdout.toString()) as { value?: unknown; error?: { message: string } };
}

/** Every file of the project but the log the late child writes. */
const files = () =>
  (readdirSync(dir, { recursive: true }) as string[])
    .filter((path) => !path.endsWith("late-children.log") && statSync(join(dir, path)).isFile())
    .sort();
/**
 * Every folder and when something was last made or removed in it, a file that is gone again too. Not
 * the log's own, nor the database's: its lock is a file.
 */
const folders = () =>
  ["", ...(readdirSync(dir, { recursive: true }) as string[])]
    .filter((path) => statSync(join(dir, path)).isDirectory())
    .map((path) =>
      ["data/.smithable", "data/db"].includes(path)
        ? path
        : `${path} ${statSync(join(dir, path), { bigint: true }).mtimeNs}`,
    )
    .sort();

/** Late, it changes nothing and says so; the same call with its starter there does its work. */
function lateThenInTime(name: string, args: unknown[], look: () => unknown) {
  const before = look();
  const there = [files(), folders()];
  expect(call("gone", name, ...args).error?.message, name).toContain("is gone");
  expect(look(), name).toEqual(before);
  expect([files(), folders()], name).toEqual(there);
  expect(readFileSync(join(dir, "data/.smithable/late-children.log"), "utf8")).toContain(
    ` ${name} stopped: its command is gone\n`,
  );
  expect(call("there", name, ...args).error, name).toBeUndefined();
  expect(look(), name).not.toEqual(before);
}

test.skipIf(windows)("a late child adds no imported records and ends no session", () => {
  const { ir } = validateSpec({ path: "smithable.yml", text: SPEC });
  const { auth } = validateAuth({
    path: "smithable.auth.yml",
    text: "smithableAuth: 0.1\nsignIn: none\n",
  });
  if (!ir || !auth) throw new Error("the fixture spec does not read");
  const source = { text: "name\nAcme\n" };
  const prepared = prepareImport(
    dir,
    { kind: "import-records", model: "Customer", source, map: {}, dryRun: false },
    ir,
  );
  expect(prepared.refusals).toEqual([]);
  lateThenInTime("insertImport", [dir, prepared, ir, auth, null, 1], () =>
    sql("SELECT name FROM customers"),
  );
  lateThenInTime("endSessions", [dir, ["ada"]], () => sql("SELECT id FROM session"));
});

test.skipIf(windows)("a late child writes, moves and removes no file of the project", () => {
  const file = join(dir, "src", "page.ts");
  mkdirSync(join(dir, "src"));
  writeFileSync(file, "newer");
  const text = () => (existsSync(file) ? readFileSync(file, "utf8") : undefined);
  lateThenInTime("changeTree", [[{ path: file, data: "older" }]], text);
  lateThenInTime("changeTree", [[{ path: `${file}x`, from: file }]], text);
  lateThenInTime("removeTree", [join(dir, "src")], () => existsSync(join(dir, "src")));
  lateThenInTime("keepImport", [dir, "one", "name\n"], () => files().length);
  lateThenInTime("dropImport", [dir, "one"], () => files().length);
  const picture = Buffer.from("picture");
  const hash = createHash("sha256").update(picture).digest("hex");
  lateThenInTime(
    "placeMedia",
    [dir, `m_${"0".repeat(26)}`, "w640.webp", picture, hash],
    () => files().length,
  );
  lateThenInTime("dropMedia", [dir, `m_${"0".repeat(26)}`], () => files().length);
});

test.skipIf(windows)("a late child replaces no app", () => {
  const made = tempDir("smithable-late-made-");
  writeFileSync(join(made, "smithable.yml"), SPEC);
  mkdirSync(join(made, "src"));
  writeFileSync(join(made, "src", "new.ts"), "new");
  mkdirSync(join(dir, "src"));
  writeFileSync(join(dir, "src", "old.ts"), "old");
  lateThenInTime("sync", [made, dir], () => files().filter((path) => path.startsWith("src")));
});

test.skipIf(windows)("a late child puts no older snapshot in a newer one's place", () => {
  lateThenInTime("snapshotDatabase", [dir, "op"], () => files().length);
  sql("INSERT INTO customers (name) VALUES ('Bo')");
  lateThenInTime("snapshotDatabase", [dir, "op"], () =>
    sql("SELECT name FROM customers", join(dir, "data/.smithable/snapshots/op.db")),
  );
});

test.skipIf(windows)("a late child restores, keeps and cleans up no snapshot", () => {
  const inSnapshots = () => files().filter((path) => path.includes("snapshots"));
  expect(snapshotDatabase(dir, "op")).toBe(true);
  sql("INSERT INTO customers (name) VALUES ('Bo')");
  lateThenInTime("keepCutOff", [dir, "op"], inSnapshots);
  lateThenInTime("keepForPerson", [dir, "op"], inSnapshots);
  for (const folder of ["drizzle", "node_modules"]) mkdirSync(join(dir, folder));
  lateThenInTime("copyForTrial", [dir, []], () => files().length);
  lateThenInTime("sweepTrials", [dir], () => files().length);
  lateThenInTime("copyForTrial", [dir, [], { first: 0, older: "op" }], () => files().length);
  lateThenInTime("restoreDatabase", [dir, "op"], () => sql("SELECT name FROM customers"));
  expect(snapshotDatabase(dir, "old")).toBe(true);
  lateThenInTime("pruneSnapshots", [dir, new Set(["op"])], inSnapshots);
});

test.skipIf(windows)("a late child's line goes through no link", () => {
  const log = join(dir, "data/.smithable/late-children.log");
  const before = readFileSync(databasePath(dir));
  const stops = () =>
    expect(call("gone", "removeTree", join(dir, "src")).error?.message).toContain("is gone");
  for (const link of [symlinkSync, linkSync]) {
    link(databasePath(dir), log);
    stops();
    expect(readFileSync(databasePath(dir)).equals(before)).toBe(true);
    rmSync(log);
  }
  // What it was to remove leads into another project.
  const other = tempDir("smithable-late-other-");
  mkdirSync(join(other, "data", ".smithable"), { recursive: true });
  writeFileSync(join(other, "smithable.yml"), SPEC);
  symlinkSync(other, join(dir, "link"));
  expect(call("gone", "removeTree", join(dir, "link")).error?.message).toContain("is gone");
  expect(readdirSync(join(other, "data", ".smithable"))).toEqual([]);
  expect(readFileSync(log, "utf8")).toContain("removeTree stopped");
  rmSync(log);
  // Its folder leads elsewhere.
  const elsewhere = tempDir("smithable-late-elsewhere-");
  rmSync(join(dir, "data/.smithable"), { recursive: true });
  symlinkSync(elsewhere, join(dir, "data/.smithable"));
  stops();
  expect(readdirSync(elsewhere)).toEqual([]);
});

/** Runs `work` as a child whose command goes after so many looks. */
function goneAfter(looks: number, work: () => void) {
  late.look = () => {
    if (looks-- <= 0) throw new Error("gone");
  };
  try {
    expect(work).toThrow("gone");
  } finally {
    late.look = undefined;
  }
}

test.skipIf(windows)(
  "a child whose command goes while it writes a file of the new app leaves the old one",
  () => {
    const made = tempDir("smithable-late-made-");
    for (const [folder, text] of [
      [made, "new"],
      [dir, "old"],
    ] as const) {
      mkdirSync(join(folder, "src"));
      writeFileSync(join(folder, "src", "page.ts"), text);
      writeFileSync(join(folder, "smithable.yml"), SPEC);
    }
    goneAfter(1, () => sync(made, dir));
    expect(readFileSync(join(dir, "src", "page.ts"), "utf8")).toBe("old");
    expect(readdirSync(join(dir, "src"))).toEqual(["page.ts"]);
  },
);

test.skipIf(windows)(
  "a child whose command goes half way removes, copies and marks no more",
  () => {
    for (const id of ["one", "two", "three"]) expect(snapshotDatabase(dir, id)).toBe(true);
    goneAfter(1, () => pruneSnapshots(dir, new Set()));
    expect(files().filter((path) => path.includes("snapshots"))).toHaveLength(2);

    const from = join(dir, "from");
    mkdirSync(join(from, "deep"), { recursive: true });
    for (const name of ["a", "b", "deep/c"]) writeFileSync(join(from, name), name);
    const under = (folder: string) =>
      files().filter((path) => path.startsWith(`${folder}/`)).length;
    goneAfter(3, () => copyCoderPackages(from, join(dir, "to")));
    expect(under("to")).toBeLessThan(3);
    // Of three files in one folder, whatever their order: the look at the folder, then at each.
    const flat = join(dir, "flat");
    mkdirSync(flat);
    for (const name of ["a", "b", "c"]) writeFileSync(join(flat, name), name);
    goneAfter(2, () => removeTree(flat));
    expect(under("flat")).toBe(2);
    // With its command there, all of it, a link itself and not what it leads to.
    symlinkSync(join(dir, "smithable.yml"), join(from, "link"));
    late.look = () => {};
    try {
      removeTree(from);
    } finally {
      late.look = undefined;
    }
    expect(existsSync(from)).toBe(false);
    expect(existsSync(join(dir, "smithable.yml"))).toBe(true);

    const old = new Date(2020, 0, 1);
    const copies = [1, 2].map((copy) => {
      const path = join(
        dir,
        "data/.smithable/snapshots",
        `cut-off-op${copy > 1 ? `-${copy}` : ""}.db`,
      );
      writeFileSync(path, "");
      utimesSync(path, old, old);
      return path;
    });
    goneAfter(1, () => tellCutOff(dir, "op", [1, 2]));
    expect(copies.map((path) => statSync(path).mtimeMs === old.getTime())).toEqual([false, true]);
  },
);
