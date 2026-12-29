// The copies of the development database that putting a cut-off change back takes, where that
// fails and is tried again: what people entered between two tries is in one of them.
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { beforeEach, expect, test, vi } from "vitest";
import {
  COPY_INTO,
  databasePath,
  keepCutOff,
  pruneSnapshots,
  restoreDatabase,
  snapshotDatabase,
} from "./database.js";
import { ensureRepository, git } from "./git.js";
import type { Outcome } from "./op-flags.js";
import {
  beginOp,
  cutOffFollows,
  cutOffLeftFiles,
  cutOffQuestion,
  goBack,
  keptForCutOff,
  markWrite,
  recoverCutOff,
  recoverRuntime,
  stillCutOff,
} from "./op-recovery.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

/** What stands in the way of the next restore, as a database in use would, or of the step after it. */
const inTheWay = vi.hoisted(() => ({
  restore: false,
  after: false,
  beforeCopy: undefined as (() => void) | undefined,
  afterCopy: undefined as (() => void) | undefined,
  beforeName: undefined as (() => void) | undefined,
  beforeMaking: undefined as (() => void) | undefined,
  beforeRestore: undefined as (() => void) | undefined,
  beforeTables: undefined as (() => void) | undefined,
}));
vi.mock("node:fs", async (actual) => {
  const real = await actual<typeof import("node:fs")>();
  const linkSync = (from: string, to: string) => {
    const first = inTheWay.beforeName;
    inTheWay.beforeName = undefined;
    first?.();
    real.linkSync(from, to);
  };
  const openSync = (...args: Parameters<typeof real.openSync>) => {
    if (args[1] === "a") inTheWay.beforeMaking?.();
    return real.openSync(...args);
  };
  return { ...real, linkSync, openSync, default: { ...real, linkSync, openSync } };
});
vi.mock("./database.js", async (actual) => {
  const real = await actual<typeof import("./database.js")>();
  return {
    ...real,
    restoreDatabase: (...args: Parameters<typeof real.restoreDatabase>) => {
      if (inTheWay.restore) throw new Error("database is locked");
      inTheWay.beforeRestore?.();
      return real.restoreDatabase(...args);
    },
    migratedSince: (...args: Parameters<typeof real.migratedSince>) => {
      inTheWay.beforeTables?.();
      return real.migratedSince(...args);
    },
    keepCutOff: (...args: Parameters<typeof real.keepCutOff>) => {
      if (!args[2]) inTheWay.beforeCopy?.();
      const made = real.keepCutOff(...args);
      if (!args[2]) inTheWay.afterCopy?.();
      return made;
    },
  };
});
vi.mock("./import.js", async (actual) => ({
  ...(await actual<typeof import("./import.js")>()),
  dropImport: () => {
    if (inTheWay.after) throw new Error("killed here");
  },
}));

let dir = "";
const snapshots = () => join(dir, "data/.smithable/snapshots");
const copy = (id: string) => join(snapshots(), `${id}.db`);
const copies = () =>
  readdirSync(snapshots())
    .filter((f) => f.startsWith("cut-off-"))
    .sort();
function sql(path: string, text: string) {
  const db = new DatabaseSync(path);
  try {
    return db.prepare(text).all();
  } finally {
    db.close();
  }
}
const names = (path = databasePath(dir)) =>
  sql(path, "SELECT name FROM customers ORDER BY id").map((row) => row.name);
const enter = (name: string) =>
  sql(databasePath(dir), `INSERT INTO customers (name) VALUES ('${name}')`);
const marker = () => join(dir, ".git", "smithable-op-in-progress.json");
const tries = () => JSON.parse(readFileSync(marker(), "utf8")).tries;
/** The mark of the latest try. */
const markNow = () => tries().at(-1).mark;
/** One try that fails at putting the database back. */
function failedTry() {
  inTheWay.restore = true;
  const said = recoverCutOff(dir);
  inTheWay.restore = false;
  expect(said).toContain("could not be put back (database is locked)");
  expect(stillCutOff(dir)).toBe(true);
}

beforeEach(() => {
  inTheWay.restore = false;
  inTheWay.after = false;
  inTheWay.beforeCopy = undefined;
  inTheWay.afterCopy = undefined;
  inTheWay.beforeName = undefined;
  inTheWay.beforeMaking = undefined;
  inTheWay.beforeRestore = undefined;
  inTheWay.beforeTables = undefined;
  dir = tempDir("smithable-cut-off-copies-");
  writeFileSync(join(dir, "smithable.yml"), "smithable: 0.1\n");
  writeFileSync(join(dir, ".gitignore"), "data/\n");
  ensureRepository(dir);
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  sql(databasePath(dir), "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT)");
  enter("Ada");
  // A change killed after its migration was in.
  expect(snapshotDatabase(dir, "op")).toBe(true);
  expect(beginOp(dir, { id: "op", snapshot: true, importing: true })).toBe(true);
  sql(databasePath(dir), "CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)");
  sql(databasePath(dir), "INSERT INTO __drizzle_migrations VALUES ('m', 1)");
});

test("a record entered after a try that failed is in a copy of its own, and that one is named", async () => {
  enter("Bo");
  failedTry();
  enter("Cy");

  const asked = cutOffQuestion(dir);
  const outcome: Outcome = {};
  const io = captureIo();
  expect(await goBack(dir, io, asked?.digest ?? "", outcome)).toBe(0);

  expect(names()).toEqual(["Ada"]);
  expect(names(copy("cut-off-op"))).toEqual(["Ada", "Bo"]);
  expect(names(copy("cut-off-op-2"))).toEqual(["Ada", "Bo", "Cy"]);
  expect(asked?.question).toContain(
    "Two copies are kept: cut-off-op-2, as it is now, and cut-off-op, as it was first found.",
  );
  expect(io.stderr).toContain(
    "it is kept as the snapshot cut-off-op-2, and as it was first found as cut-off-op.",
  );
  expect(outcome.recovered).toMatch(
    /kept in the copy cut-off-op-2, and as they were first found in cut-off-op\.$/,
  );
  expect(stillCutOff(dir)).toBe(false);
});

test("tries that fail with nothing entered between them take no more copies", () => {
  enter("Bo");
  for (let i = 0; i < 4; i++) failedTry();
  expect(cutOffQuestion(dir)?.question).toMatch(/A copy is kept: cut-off-op\.$/);
  // Looking, for the question, leaves nothing behind either.
  expect(readdirSync(snapshots()).sort()).toEqual(["cut-off-op.db", "op.db"]);
  expect(recoverCutOff(dir)).toContain("it is kept as the snapshot cut-off-op.");
});

test("a record entered between the question and the yes asks again", async () => {
  enter("Bo");
  failedTry();
  const asked = cutOffQuestion(dir);
  enter("Cy");
  const outcome: Outcome = {};
  expect(await goBack(dir, captureIo(), asked?.digest ?? "", outcome)).toBe(1);
  expect(outcome.cutOff?.digest).not.toBe(asked?.digest);
  expect(names()).toEqual(["Ada", "Bo", "Cy"]);
});

test.each([
  ["the first copy", "cut-off-op", false],
  ["a later copy", "cut-off-op-2", true],
])("a record entered after the yes, before %s is made: it asks again", async (_, name, tried) => {
  enter("Bo");
  if (tried) failedTry();
  if (tried) enter("Di");
  const before = names();
  const asked = cutOffQuestion(dir);
  inTheWay.beforeCopy = () => enter("Cy");
  const outcome: Outcome = {};
  const io = captureIo();
  expect(await goBack(dir, io, asked?.digest ?? "", outcome)).toBe(1);
  inTheWay.beforeCopy = undefined;
  expect(io.stderr).toContain("something in it changed after the question");
  expect(names()).toEqual([...before, "Cy"]);
  expect(outcome.cutOff).toEqual(cutOffQuestion(dir));
  expect(outcome.cutOff?.digest).not.toBe(asked?.digest);
  expect(await goBack(dir, io, outcome.cutOff?.digest ?? "", {})).toBe(0);
  expect(names(copy(name))).toEqual([...before, "Cy"]);
});

test("nothing to ask, and a record entered before the copy is made: then it asks", async () => {
  expect(cutOffQuestion(dir)).toBeUndefined();
  inTheWay.beforeCopy = () => enter("Bo");
  const outcome: Outcome = {};
  expect(await goBack(dir, captureIo(), "", outcome)).toBe(1);
  expect(names()).toEqual(["Ada", "Bo"]);
  expect(outcome.cutOff?.question).toMatch(/A copy is kept: cut-off-op\.$/);
});

test("a record entered before the copy and taken back before the question: it asks about the copy", async () => {
  expect(cutOffQuestion(dir)).toBeUndefined();
  inTheWay.beforeCopy = () => enter("Bo");
  inTheWay.afterCopy = () => sql(databasePath(dir), "DELETE FROM customers WHERE name = 'Bo'");
  const outcome: Outcome = {};
  expect(await goBack(dir, captureIo(), "", outcome)).toBe(1);
  expect(outcome.cutOff?.question).toMatch(/A copy is kept: cut-off-op\.$/);
  expect(names(copy("cut-off-op"))).toEqual(["Ada", "Bo"]);
});

test.each([
  ["itself", {}],
  // The child of a child: the one that holds the project is two processes away.
  [
    "as the project's user",
    {
      SMITHABLE_PROJECT_UID: String(process.getuid?.()),
      SMITHABLE_PROJECT_GID: String(process.getgid?.()),
    },
  ],
])(
  "a restore whose starter is killed while it waits for the lock writes nothing: %s",
  async (_, user) => {
    if ("SMITHABLE_PROJECT_UID" in user && process.platform !== "linux") return;
    const path = databasePath(dir);
    const run = (source: string, ...args: string[]) =>
      spawn(process.execPath, ["--input-type=module", "-e", source, ...args], {
        stdio: ["ignore", "pipe", "ignore"],
        env: { ...process.env, ...user },
      });
    // The app is writing, and commits only once it is told to: after the kill, however slow all is.
    const go = join(dir, "data", "go");
    const app = run(
      `import { existsSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
const db = new DatabaseSync(process.argv[1], { timeout: 5000 });
db.exec("BEGIN IMMEDIATE; INSERT INTO customers (name) VALUES ('Written meanwhile')");
console.log("has it");
const wait = setInterval(() => {
  if (!existsSync(process.argv[2])) return;
  db.exec("COMMIT");
  clearInterval(wait);
}, 20);`,
      path,
      go,
    );
    const ended = once(app, "exit");
    await once(app.stdout, "data");
    // An undo or a failed change: it goes back with no mark and no copy.
    const starter = run(
      `import { restoreDatabase } from ${JSON.stringify(new URL("../dist/database.js", import.meta.url).href)};
restoreDatabase(process.argv[1], "op");`,
      dir,
    );
    const killed = once(starter, "exit");
    await vi.waitFor(() => expect(readdirSync(snapshots()).join()).toContain("incoming-"), {
      timeout: 30_000,
    });
    // Long enough for its child to have begun; if it has not, nothing is written either.
    await new Promise((done) => setTimeout(done, 1000));
    starter.kill("SIGKILL");
    expect(await killed).toEqual([null, "SIGKILL"]);
    writeFileSync(go, "");
    expect(await ended).toEqual([0, null]);
    await new Promise((done) => setTimeout(done, 1500));
    expect(names()).toEqual(["Ada", "Written meanwhile"]);
  },
  90_000,
);

test("a restore that cannot tell whether its starter is there writes nothing", () => {
  enter("Bo");
  const run = (out: "ignore" | "pipe") =>
    spawnSync(process.execPath, ["-e", COPY_INTO, copy("op"), databasePath(dir), "1000", "1"], {
      stdio: ["ignore", out, "ignore"],
    }).status;
  expect(run("ignore")).toBe(1);
  expect(names()).toEqual(["Ada", "Bo"]);
  expect(run("pipe")).toBe(0);
  expect(names()).toEqual(["Ada"]);
});

test("a starter killed between the last look and the commit: the next try sees it, and what is entered after stays", async () => {
  enter("Bo");
  failedTry();
  const incoming = join(dir, "data", "incoming.db");
  copyFileSync(copy("op"), incoming);
  sql(incoming, `PRAGMA application_id = ${markNow()}`);
  // The child itself, held up for a while where it has looked for the last time.
  const last = "    if (live) look();\n  };\n";
  expect(COPY_INTO.split(last)).toHaveLength(2);
  const [there, go] = [join(dir, "data", "looked"), join(dir, "data", "go")];
  const child = COPY_INTO.replace(
    last,
    () => `    if (live) look();
    require("node:fs").writeFileSync(${JSON.stringify(there)}, "");
    while (!require("node:fs").existsSync(${JSON.stringify(go)}))
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20);
  };
`,
  );
  const given = [incoming, databasePath(dir), "3000", "1", "guarded", copy("cut-off-op")];
  const starter = spawn(
    process.execPath,
    [
      "-e",
      `require("node:child_process").spawnSync(process.execPath, JSON.parse(process.argv[1]), { stdio: ["ignore", "pipe", "ignore"] })`,
      JSON.stringify(["-e", child, ...given, join(dir, "data", "check.db")]),
    ],
    { stdio: "ignore" },
  );
  const killed = once(starter, "exit");
  await vi.waitFor(() => expect(existsSync(there)).toBe(true), { timeout: 30_000 });
  starter.kill("SIGKILL");
  expect(await killed).toEqual([null, "SIGKILL"]);
  // The app writes at that moment: it gets its turn once the commit is done.
  writeFileSync(go, "");
  const app = new DatabaseSync(databasePath(dir), { timeout: 5000 });
  app.exec("INSERT INTO customers (name) VALUES ('Entered after')");
  app.close();
  expect(cutOffQuestion(dir)).toBeUndefined();
  expect(recoverCutOff(dir)).toContain("it is kept as the snapshot cut-off-op.");
  expect(names()).toEqual(["Ada", "Entered after"]);
  expect(names(copy("cut-off-op"))).toEqual(["Ada", "Bo"]);
}, 90_000);

test("a restore killed half way: the next try takes the half back first, and goes on", () => {
  // Large enough that SQLite writes pages into the database before the last step.
  const big = new DatabaseSync(copy("op"));
  big.exec(`CREATE TABLE big (x); WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 3000)
INSERT INTO big SELECT randomblob(4000) FROM n`);
  big.close();
  enter("Bo");
  failedTry();
  const incoming = join(dir, "data", "incoming.db");
  copyFileSync(copy("op"), incoming);
  sql(incoming, `PRAGMA application_id = ${markNow()}`);
  const step = "  const progress = () => {\n";
  expect(COPY_INTO.split(step)).toHaveLength(2);
  const child = COPY_INTO.replace(
    step,
    () => `let steps = 0;\n${step}    if (++steps === 25) process.kill(process.pid, "SIGKILL");\n`,
  );
  const given = [incoming, databasePath(dir), "3000", "1", "guarded", copy("cut-off-op")];
  const run = spawnSync(process.execPath, ["-e", child, ...given, join(dir, "data", "check.db")], {
    stdio: ["ignore", "pipe", "ignore"],
  });
  expect(run.signal).toBe("SIGKILL");
  // As it was left, one that may only read cannot open it.
  expect(existsSync(`${databasePath(dir)}-journal`)).toBe(true);
  const reader = new DatabaseSync(databasePath(dir), { readOnly: true });
  expect(() => reader.prepare("SELECT * FROM customers").all()).toThrow("readonly");
  reader.close();

  // With no question first, whose copy is made by one that may write.
  expect(recoverCutOff(dir)).toContain("it is kept as the snapshot cut-off-op.");
  expect(names()).toEqual(["Ada"]);
  expect(names(copy("cut-off-op"))).toEqual(["Ada", "Bo"]);
});

/** A commit as a theme Apply makes it while the change waits: staged, then made. */
function themed(name: string, told = true) {
  writeFileSync(join(dir, "smithable.ux.yml"), `theme: { preset: ${name} }\n`);
  expect(git(dir, ["add", "smithable.ux.yml"]).ok).toBe(true);
  if (told) expect(cutOffFollows(dir)).toBe(true);
  expect(git(dir, ["commit", "-q", "-m", name]).ok).toBe(true);
}

test("themes applied while a change waits to go back: it goes back all the same, and they stay", () => {
  enter("Bo");
  failedTry();
  themed("paper");
  themed("ink");
  const last = git(dir, ["rev-parse", "HEAD"]).out;
  expect(cutOffQuestion(dir)?.question).toContain("A copy is kept: cut-off-op.");
  expect(keptForCutOff(dir)).toEqual(["op", "cut-off-op"]);
  // One more try that fails, on top of them.
  failedTry();
  expect(recoverCutOff(dir)).toContain("it is kept as the snapshot cut-off-op.");
  expect(stillCutOff(dir)).toBe(false);
  expect(names()).toEqual(["Ada"]);
  expect(names(copy("cut-off-op"))).toEqual(["Ada", "Bo"]);
  expect(git(dir, ["rev-parse", "HEAD"]).out).toBe(last);
  expect(readFileSync(join(dir, "smithable.ux.yml"), "utf8")).toContain("ink");
});

test("only the theme's own commit is followed: another one leaves nothing to put back", () => {
  failedTry();
  writeFileSync(join(dir, "smithable.ux.yml"), "theme: { preset: paper }\n");
  git(dir, ["add", "smithable.ux.yml"]);
  expect(cutOffFollows(dir)).toBe(true);
  // The Apply was killed here, and someone commits something else.
  themed("mine", false);
  expect(cutOffQuestion(dir)).toBeUndefined();
  expect(recoverCutOff(dir)).toBeUndefined();
  expect(stillCutOff(dir)).toBe(false);
});

test("the theme's own files committed by hand after a kill: the change goes back from there too", () => {
  failedTry();
  writeFileSync(join(dir, "smithable.ux.yml"), "theme: { preset: paper }\n");
  git(dir, ["add", "smithable.ux.yml"]);
  expect(cutOffFollows(dir)).toBe(true);
  expect(git(dir, ["commit", "-q", "-m", "By hand"]).ok).toBe(true);
  expect(recoverCutOff(dir)).toContain("went back to the snapshot op");
  expect(stillCutOff(dir)).toBe(false);
  expect(readFileSync(join(dir, "smithable.ux.yml"), "utf8")).toContain("paper");
});

test("a theme is not let through while Git cannot tell where the project is", () => {
  failedTry();
  const head = join(dir, ".git", "HEAD");
  const was = readFileSync(head, "utf8");
  // On a branch without a commit: HEAD itself cannot be read.
  writeFileSync(head, "ref: refs/heads/none\n");
  expect(cutOffFollows(dir)).toBe(false);
  expect(cutOffLeftFiles(dir)).toBe(true);
  expect(recoverCutOff(dir)).toContain("could not be read to put it back");
  writeFileSync(head, was);
  expect(recoverCutOff(dir)).toContain("went back to the snapshot op");
});

test("a marker that cannot be read is kept, and nothing is let through or cleaned beside it", () => {
  failedTry();
  const text = readFileSync(marker(), "utf8");
  // In its place what no user can read as a file: a folder, and a link to itself or to nothing, for
  // which even existsSync says there is nothing.
  const link = (to: string) => () => symlinkSync(to, marker());
  for (const put of [() => mkdirSync(marker()), link(marker()), link(`${marker()}.gone`)]) {
    rmSync(marker(), { recursive: true, force: true });
    put();
    expect(cutOffFollows(dir)).toBe(false);
    expect(cutOffLeftFiles(dir)).toBe(true);
    expect(keptForCutOff(dir)).toBeUndefined();
    expect(() => markWrite(dir)).toThrow("could not be read");
    expect(recoverRuntime(dir, captureIo())).toBe(false);
    expect(recoverCutOff(dir)).toContain("could not be read to put it back");
    expect(stillCutOff(dir)).toBe(true);
  }
  rmSync(marker(), { recursive: true });
  writeFileSync(marker(), text);
  expect(recoverCutOff(dir)).toContain("went back to the snapshot op");
});

test("on no branch the change goes back as well", () => {
  rmSync(marker());
  expect(git(dir, ["checkout", "-q", "--detach"]).ok).toBe(true);
  expect(beginOp(dir, { id: "op", snapshot: true, importing: false })).toBe(true);
  markWrite(dir);
  failedTry();
  expect(recoverCutOff(dir)).toContain("went back to the snapshot op");
});

test("a last commit that cannot be read forgets nothing: the next change tries again", () => {
  failedTry();
  writeFileSync(join(dir, "smithable.ux.yml"), "theme: { preset: paper }\n");
  git(dir, ["add", "smithable.ux.yml"]);
  expect(cutOffFollows(dir)).toBe(true);
  expect(git(dir, ["commit", "-q", "-m", "The theme"]).ok).toBe(true);
  const id = git(dir, ["rev-parse", "HEAD"]).out;
  const commit = join(dir, ".git", "objects", id.slice(0, 2), id.slice(2));
  renameSync(commit, `${commit}.away`);
  expect(recoverCutOff(dir)).toContain("could not be read to put it back");
  expect(cutOffFollows(dir)).toBe(false);
  expect(cutOffLeftFiles(dir)).toBe(true);
  expect(stillCutOff(dir)).toBe(true);
  renameSync(`${commit}.away`, commit);
  expect(recoverCutOff(dir)).toContain("went back to the snapshot op");
});

test("a restore that comes late, after another try put the database back, leaves it alone", () => {
  enter("Bo");
  failedTry();
  const mark = markNow();
  recoverCutOff(dir);
  enter("Entered after");
  const again = { mark, kept: "cut-off-op" };
  expect(() => restoreDatabase(dir, "op", undefined, undefined, again)).toThrow(
    "changed meanwhile",
  );
  expect(names()).toEqual(["Ada", "Entered after"]);
});

test("a copy that gets its name late, after another try took one, writes over nothing", () => {
  enter("Bo");
  // The child of a killed try has its copy, and before that has a name the next try makes its own.
  inTheWay.beforeName = () => {
    enter("Cy");
    failedTry();
  };
  expect(() => keepCutOff(dir, "op")).toThrow("EEXIST");
  expect(names(copy("cut-off-op"))).toEqual(["Ada", "Bo", "Cy"]);
  expect(readdirSync(snapshots()).sort()).toEqual(["cut-off-op.db", "op.db"]);
});

test("a copy that gets its name late, after the database went back, is not kept", () => {
  enter("Bo");
  failedTry();
  enter("Cy");
  inTheWay.beforeName = () => {
    enter("Di");
    expect(recoverCutOff(dir)).toContain("cut-off-op-2");
    enter("Entered after");
  };
  expect(() => keepCutOff(dir, "op")).toThrow("EEXIST");
  expect(copies()).toEqual(["cut-off-op-2.db", "cut-off-op.db"]);
  expect(names(copy("cut-off-op-2"))).toEqual(["Ada", "Bo", "Cy", "Di"]);
  expect(names()).toEqual(["Ada", "Entered after"]);
});

test("a killed try that puts the database back just before the next one's copy: no copy of that", () => {
  enter("Bo");
  failedTry();
  enter("Cy");
  failedTry();
  const mark = markNow();
  inTheWay.beforeCopy = () => {
    restoreDatabase(dir, "op", undefined, undefined, { mark, kept: "cut-off-op-2" });
  };
  expect(recoverCutOff(dir)).toContain(
    "snapshot cut-off-op-2, and as it was first found as cut-off-op.",
  );
  expect(stillCutOff(dir)).toBe(false);
  expect(names()).toEqual(["Ada"]);
  expect(copies()).toEqual(["cut-off-op-2.db", "cut-off-op.db"]);
  expect(names(copy("cut-off-op-2"))).toEqual(["Ada", "Bo", "Cy"]);
});

test("a killed try that puts the database back while the next one looks at its tables: its copy is told", () => {
  enter("Bo");
  failedTry();
  enter("Cy");
  failedTry();
  const mark = markNow();
  utimesSync(copy("cut-off-op-2"), 1000, 1000);
  inTheWay.beforeTables = () => {
    restoreDatabase(dir, "op", undefined, undefined, { mark, kept: "cut-off-op-2" });
  };
  expect(recoverCutOff(dir)).toContain(
    "snapshot cut-off-op-2, and as it was first found as cut-off-op.",
  );
  expect(names()).toEqual(["Ada"]);
  expect(statSync(copy("cut-off-op-2")).mtimeMs).toBeGreaterThan(Date.now() - 60_000);
});

test("a copy of a killed try that is named just before the restore: the one made of what went is told", () => {
  enter("Bo");
  failedTry();
  enter("Cy");
  failedTry();
  inTheWay.beforeRestore = () => copyFileSync(copy("cut-off-op"), copy("cut-off-op-3"));
  utimesSync(copy("cut-off-op-2"), 1000, 1000);
  expect(recoverCutOff(dir)).toContain(
    "snapshot cut-off-op-2, and as it was first found as cut-off-op.",
  );
  expect(names(copy("cut-off-op-2"))).toEqual(["Ada", "Bo", "Cy"]);
  expect(statSync(copy("cut-off-op-2")).mtimeMs).toBeGreaterThan(Date.now() - 60_000);
});

test("an older try that finishes late: its own copy is told, and what is entered after stays", () => {
  enter("Bo");
  failedTry();
  const mark = markNow();
  enter("Cy");
  failedTry();
  expect(markNow()).not.toBe(mark);
  // Taken back meanwhile, so the database is again as that try's copy has it.
  sql(databasePath(dir), "DELETE FROM customers WHERE name = 'Cy'");
  rmSync(copy("cut-off-op"));
  sql(databasePath(dir), `VACUUM INTO '${copy("cut-off-op")}'`);
  restoreDatabase(dir, "op", undefined, undefined, { mark, kept: "cut-off-op" });
  enter("Entered after");
  expect(recoverCutOff(dir)).toContain("it is kept as the snapshot cut-off-op.");
  expect(names()).toEqual(["Ada", "Entered after"]);
});

test("a database that is gone comes back, and nothing an earlier one left beside it", () => {
  const path = databasePath(dir);
  const open = new DatabaseSync(path);
  open.exec("PRAGMA journal_mode = wal; INSERT INTO customers (name) VALUES ('Ghost')");
  const left = readFileSync(`${path}-wal`);
  expect(left.length).toBeGreaterThan(0);
  open.close();
  rmSync(path);
  writeFileSync(`${path}-wal`, left);
  expect(recoverCutOff(dir)).toContain("went back to the snapshot op.");
  expect(names()).toEqual(["Ada"]);
  expect(stillCutOff(dir)).toBe(false);
});

test("a database that is gone, and there again when its place is taken: nothing goes back", () => {
  rmSync(databasePath(dir));
  inTheWay.beforeMaking = () => {
    sql(databasePath(dir), "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT)");
    enter("Entered after");
  };
  expect(recoverCutOff(dir)).toContain("something in it changed meanwhile");
  expect(names()).toEqual(["Entered after"]);
  expect(stillCutOff(dir)).toBe(true);
});

test("a snapshot that is gone when it is to go back: nothing does, and no empty database takes its place", () => {
  rmSync(databasePath(dir));
  inTheWay.beforeMaking = () => {
    for (const f of readdirSync(snapshots()))
      if (f.startsWith("incoming-")) rmSync(join(snapshots(), f));
  };
  expect(recoverCutOff(dir)).toContain("could not be put back (unable to open database file)");
  expect(sql(databasePath(dir), "SELECT name FROM sqlite_master")).toEqual([]);
  inTheWay.beforeMaking = undefined;
  expect(recoverCutOff(dir)).toContain("went back to the snapshot op");
  expect(names()).toEqual(["Ada"]);
});

test("a killed try that puts the database back while the next one does the same: that is told, not a failure", () => {
  enter("Bo");
  failedTry();
  const over = { mark: markNow(), kept: "cut-off-op" };
  inTheWay.beforeRestore = () => {
    inTheWay.beforeRestore = undefined;
    restoreDatabase(dir, "op", undefined, undefined, over);
    enter("Entered after");
  };
  expect(recoverCutOff(dir)).toContain("it is kept as the snapshot cut-off-op.");
  expect(stillCutOff(dir)).toBe(false);
  expect(names()).toEqual(["Ada", "Entered after"]);
});

test("a snapshot that stays at one page is refused: it would go in past the last look", () => {
  rmSync(copy("op"));
  const db = new DatabaseSync(copy("op"));
  db.exec("PRAGMA auto_vacuum = 1; CREATE TABLE t (x); DROP TABLE t");
  expect(db.prepare("PRAGMA page_count").get()).toEqual({ page_count: 1 });
  db.close();
  expect(() => restoreDatabase(dir, "op")).toThrow("cannot be put back safely");
  expect(names()).toEqual(["Ada"]);
});

test("a snapshot of an empty database goes back in more than one step, and is empty", () => {
  recoverCutOff(dir);
  const empty = tempDir("smithable-empty-");
  mkdirSync(dirname(databasePath(empty)), { recursive: true });
  sql(databasePath(empty), "PRAGMA application_id = 0");
  sql(databasePath(empty), "VACUUM");
  expect(snapshotDatabase(empty, "op")).toBe(true);
  sql(databasePath(empty), "CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT)");
  expect(keepCutOff(empty, "op")).toBe(1);
  const over = { mark: 7, kept: "cut-off-op" };
  expect(restoreDatabase(empty, "op", undefined, undefined, over)).toBe(true);
  expect(sql(databasePath(empty), "SELECT name FROM sqlite_master")).toEqual([]);
  // The look inside the lock comes between two steps, so there must be two pages.
  expect(sql(databasePath(empty), "PRAGMA page_count")).toEqual([{ page_count: 2 }]);
  expect(readdirSync(join(empty, "data/.smithable/snapshots")).sort()).toEqual([
    "cut-off-op.db",
    "op.db",
  ]);
});

test("a record written after the copy, before the restore starts: nothing goes back", () => {
  enter("Bo");
  failedTry();
  enter("Cy");
  const over = { mark: 7, kept: "cut-off-op" };
  expect(() => restoreDatabase(dir, "op", undefined, undefined, over)).toThrow("changed meanwhile");
  expect(names()).toEqual(["Ada", "Bo", "Cy"]);
  // What it compared with is gone again.
  expect(readdirSync(snapshots()).sort()).toEqual(["cut-off-op.db", "op.db"]);
});

test.each(["delete", "wal"])(
  "a record written while the restore waits for the lock (journal %s): nothing goes back",
  async (journal) => {
    sql(databasePath(dir), `PRAGMA journal_mode = ${journal}`);
    enter("Bo");
    // Another process has the lock, and writes its record two seconds after the copy is there.
    const holder = spawn(
      process.execPath,
      [
        "-e",
        `const { DatabaseSync } = require("node:sqlite");
const db = new DatabaseSync(process.argv[1], { timeout: 5000 });
db.exec("BEGIN IMMEDIATE; INSERT INTO customers (name) VALUES ('Written meanwhile')");
console.log("has it");
const look = setInterval(() => {
  if (!require("node:fs").existsSync(process.argv[2])) return;
  clearInterval(look);
  setTimeout(() => db.exec("COMMIT"), 2000);
}, 20);`,
        databasePath(dir),
        copy("cut-off-op"),
      ],
      { stdio: ["ignore", "pipe", "ignore"] },
    );
    const gone = once(holder, "exit");
    await once(holder.stdout, "data");
    const said = recoverCutOff(dir);
    expect(await gone).toEqual([0, null]);
    expect(said).toContain("could not be put back (something in it changed meanwhile)");
    expect(names()).toEqual(["Ada", "Bo", "Written meanwhile"]);
    expect(recoverCutOff(dir)).toContain("cut-off-op-2");
    expect(names(copy("cut-off-op-2"))).toEqual(["Ada", "Bo", "Written meanwhile"]);
  },
  90_000,
);

test("more than five tries: the cleaning leaves the first and the newest, whatever their age", () => {
  for (const name of ["Bo", "Cy", "Di", "Ed", "Flo", "Gus", "Hal"]) {
    enter(name);
    failedTry();
  }
  expect(copies()).toHaveLength(7);
  for (const file of copies()) utimesSync(join(snapshots(), file), 1000, 1000);
  expect(keptForCutOff(dir)).toEqual(["op", "cut-off-op", "cut-off-op-7"]);
  pruneSnapshots(dir, new Set(keptForCutOff(dir) ?? []));
  expect(copies()).toEqual(["cut-off-op-7.db", "cut-off-op.db"]);

  // The next goes on from the newest number, and what is then named outlives the next cleaning.
  enter("Ida");
  expect(recoverCutOff(dir)).toContain(
    "snapshot cut-off-op-8, and as it was first found as cut-off-op.",
  );
  expect(keptForCutOff(dir)).toEqual([]);
  pruneSnapshots(dir, new Set());
  expect(names(copy("cut-off-op"))).toEqual(["Ada", "Bo"]);
  expect(names(copy("cut-off-op-8")).at(-1)).toBe("Ida");
});

test("a copy that cannot be made: nothing goes back, and no half of one is left", () => {
  enter("Bo");
  // Its first page can be read and the rest cannot: the copy stops on the way.
  const real = readFileSync(databasePath(dir));
  const broken = Buffer.concat([real.subarray(0, 4096), Buffer.alloc(real.length - 4096, 7)]);
  writeFileSync(databasePath(dir), broken);
  expect(() => keepCutOff(dir, "op")).toThrow();
  expect(recoverCutOff(dir)).toContain("could not be kept aside");
  expect(readFileSync(databasePath(dir)).equals(broken)).toBe(true);
  expect(stillCutOff(dir)).toBe(true);
  expect(readdirSync(snapshots())).toEqual(["op.db"]);

  writeFileSync(databasePath(dir), real);
  recoverCutOff(dir);
  expect(names(copy("cut-off-op"))).toEqual(["Ada", "Bo"]);
});

test.each([
  ["wrote beside its migration", true],
  ["had only its migration in", false],
])(
  "killed once the database was back, a change that %s: what is entered after that stays",
  (_, wrote) => {
    if (wrote) markWrite(dir);
    enter("Bo");
    failedTry();
    const before = tries();
    // The first step after the restore: nothing is written between the two.
    inTheWay.after = true;
    expect(() => recoverCutOff(dir)).toThrow("killed here");
    inTheWay.after = false;
    // Nothing was entered between the two, so it is the same copy and the same mark.
    expect(tries()).toEqual(before);
    expect(names()).toEqual(["Ada"]);

    enter("Entered after");
    expect(cutOffQuestion(dir)).toBeUndefined();
    const outcome: Outcome = {};
    expect(recoverCutOff(dir, outcome)).toContain("it is kept as the snapshot cut-off-op.");
    expect(outcome.recovered).toContain("kept in the copy cut-off-op.");
    expect(names()).toEqual(["Ada", "Entered after"]);
    expect(names(copy("cut-off-op"))).toEqual(["Ada", "Bo"]);
    expect(copies()).toEqual(["cut-off-op.db"]);
    expect(stillCutOff(dir)).toBe(false);
  },
);
