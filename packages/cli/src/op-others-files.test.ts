// What someone else writes in the project while an operation runs: a failure keeps it on a ref
// the message names, and a success leaves it out of the operation's commit.
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, onTestFinished, test, vi } from "vitest";
import type { GenerateFlags } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { checkKept } from "./kept-run.js";
import { runOperation } from "./op.js";
import { markUndoTests } from "./own-tests.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoChange } from "./undo.js";
import { keptPath, readKept, verify } from "./verify.js";

const during = vi.hoisted(() => ({
  run: (_dir: string, _flags: GenerateFlags): number => 0,
}));
vi.mock("./generate.js", () => ({
  generate: vi.fn(async (dir: string, _io: unknown, flags: GenerateFlags) =>
    during.run(dir, flags),
  ),
}));

const A = "src/custom/a.ts";
const NEW = "src/custom/new [1].ts";
const ROUTES = "src/routeTree.gen.ts";
let dir = "";
const read = (path: string) => readFileSync(join(dir, path), "utf8");
const write = (path: string, text: string) => writeFileSync(join(dir, path), text);
const out = (...args: string[]) => git(dir, args).out;
const status = () => git(dir, ["status", "--porcelain", "-uall"]).out.split("\n").filter(Boolean);
const committed = () => out("show", "--name-only", "--format=", "HEAD").split("\n").sort();
const addPhone = (io: ReturnType<typeof captureIo>) =>
  runOperation(
    dir,
    io,
    "addField",
    { model: "Customer", field: "phone", type: "phone" },
    {
      yes: false,
    },
  );

beforeEach(() => {
  during.run = () => 0;
  dir = tempDir("smithable-others-");
  mkdirSync(join(dir, "src/custom"), { recursive: true });
  write(".gitignore", "data/\n");
  write(
    "smithable.yml",
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer: { fields: { name: string! } }\npages:\n  customers: { crud: Customer }\n",
  );
  write("smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
  write(A, "before\n");
  write(ROUTES, "routes\n");
  ensureRepository(dir);
});

test("a failed operation: a file edited and one created meanwhile are on the ref the message names", async () => {
  const spec = read("smithable.yml");
  during.run = () => {
    write(A, "edited meanwhile\n");
    write(NEW, "created meanwhile\n");
    write("smithable.auth.yml", "staged meanwhile\n");
    git(dir, ["add", "smithable.auth.yml"]);
    return 1;
  };
  const io = captureIo();
  expect(await addPhone(io)).not.toBe(0);
  const ref = /kept in (refs\/smithable\/failed\/[\w-]+) /.exec(io.stderr)?.[1] ?? "";
  expect(ref, io.stderr).not.toBe("");
  expect(out("show", `${ref}:${A}`)).toBe("edited meanwhile");
  expect(out("show", `${ref}:${NEW}`)).toBe("created meanwhile");
  expect(out("show", `${ref}^2:smithable.auth.yml`)).toBe("staged meanwhile");
  expect(out("show", `${ref}:smithable.yml`)).toContain("phone");
  // The failure's own line comes after it, the same for every failure of its kind (a report's).
  expect(io.stderr).toMatch(/failed\/.*\nRegenerating the app failed\. Nothing was changed\.\n/);
  expect(read("smithable.yml")).toBe(spec);
  expect(read(A)).toBe("before\n");
  expect(status()).toEqual([]);
});

test("files that cannot be kept are not put back", async () => {
  during.run = () => {
    write(A, "edited meanwhile\n");
    // A file where the refs' folder goes: no ref can be made.
    mkdirSync(join(dir, ".git/refs/smithable"), { recursive: true });
    writeFileSync(join(dir, ".git/refs/smithable/failed"), "in the way");
    return 1;
  };
  const io = captureIo();
  expect(await addPhone(io)).not.toBe(0);
  expect(io.stderr).toContain("could not be kept aside, so nothing was put back");
  expect(io.stderr).not.toContain("Nothing was changed");
  expect(read(A)).toBe("edited meanwhile\n");
  expect(read("smithable.yml")).toContain("phone");
});

test("an operation that succeeds commits what it wrote and leaves the rest where it is", async () => {
  during.run = (at, flags) => {
    flags.writes?.change([{ path: join(at, "src/made.ts"), data: "generated\n" }]);
    write(ROUTES, "routes, by the preview\n");
    write(A, "edited meanwhile\n");
    write(NEW, "created meanwhile\n");
    git(dir, ["add", A]);
    return 0;
  };
  const io = captureIo();
  expect(await addPhone(io), io.stderr).toBe(0);
  expect(committed()).toEqual([".smithable/oplog.jsonl", "smithable.yml", "src/made.ts", ROUTES]);
  // Still staged and still untracked, as they were left.
  expect(status()).toEqual([`M  ${A}`, `?? "${NEW}"`]);
  expect(read(A)).toBe("edited meanwhile\n");

  // Undoing the operation later takes only the operation back.
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-qm", "my own code"]);
  expect(await undoChange(dir, io, out("rev-parse", "HEAD^"), { yes: true }), io.stderr).toBe(0);
  expect(read("smithable.yml")).not.toContain("phone");
  expect(read(A)).toBe("edited meanwhile\n");
  expect(existsSync(join(dir, NEW))).toBe(true);
});

test("a later edit of a file the operation wrote stays uncommitted, on top of what it wrote", async () => {
  during.run = (at, flags) => {
    flags.writes?.change([{ path: join(at, "src/made.ts"), data: "generated\n" }]);
    write("smithable.yml", `${read("smithable.yml")}# mine\n`);
    write("src/made.ts", "mine\n");
    return 0;
  };
  const io = captureIo();
  expect(await addPhone(io), io.stderr).toBe(0);
  expect(out("show", "HEAD:smithable.yml")).toContain("phone");
  expect(out("show", "HEAD:smithable.yml")).not.toContain("# mine");
  expect(out("show", "HEAD:src/made.ts")).toBe("generated");
  expect(out("diff", "--name-only").split("\n")).toEqual(["smithable.yml", "src/made.ts"]);
  expect(read("smithable.yml")).toContain("# mine");
});

const LOCK = ".git/index.lock";
const addFax = (io: ReturnType<typeof captureIo>) =>
  runOperation(
    dir,
    io,
    "addField",
    { model: "Customer", field: "fax", type: "phone" },
    { yes: false },
  );

test("a Git lock left behind is named, by the change it lets through and by the one it stops", async () => {
  during.run = () => {
    write(LOCK, "");
    return 0;
  };
  const first = captureIo();
  expect(await addPhone(first), first.stderr).toBe(0);
  expect(first.stderr).toContain("The change is made");
  expect(first.stderr).toContain(join(dir, LOCK));
  const made = out("rev-parse", "HEAD");
  // What is staged now is the project from before the change.
  expect(out("show", ":smithable.yml")).not.toContain("phone");

  during.run = () => 0;
  const second = captureIo();
  expect(await addFax(second)).toBe(1);
  expect(second.stderr).toContain(join(dir, LOCK));
  expect(second.stderr).toContain("Do not commit what is staged");
  expect(second.stderr).not.toContain("Commit or discard");
  expect(out("rev-parse", "HEAD")).toBe(made);

  rmSync(join(dir, LOCK));
  const third = captureIo();
  expect(await addFax(third), third.stderr).toBe(0);
  expect(third.stderr).toBe("");
  expect(out("rev-parse", "HEAD^")).toBe(made);
  expect(out("show", "HEAD:smithable.yml")).toMatch(/phone[\s\S]*fax/);
  expect(status()).toEqual([]);
});

/**
 * The change meets Git's lock, and its holder does `then` and lets go while the change waits to try
 * again: at that moment, whatever the machine's speed, with the clock standing still.
 */
function heldUntilWaitedFor(then: () => void = () => {}) {
  vi.useFakeTimers({ toFake: ["Date"] });
  const wait = vi.spyOn(Atomics, "wait").mockImplementation(() => {
    rmSync(join(dir, LOCK));
    then();
    return "timed-out";
  });
  onTestFinished(() => {
    wait.mockRestore();
    vi.useRealTimers();
  });
  during.run = () => {
    write(LOCK, "");
    return 0;
  };
  return wait;
}

test("a Git lock that is gone within a second is waited for, and nothing is said", async () => {
  const wait = heldUntilWaitedFor();
  const io = captureIo();
  expect(await addPhone(io), io.stderr).toBe(0);
  expect(io.stderr).toBe("");
  expect(wait).toHaveBeenCalledTimes(1);
  expect(status()).toEqual([]);
});

test("what the holder of the Git lock staged meanwhile stays staged", async () => {
  const wait = heldUntilWaitedFor(() => {
    write("theirs", "staged meanwhile\n");
    const blob = out("hash-object", "-w", "theirs");
    rmSync(join(dir, "theirs"));
    git(dir, ["update-index", "--cacheinfo", `100644,${blob},smithable.yml`]);
  });
  const io = captureIo();
  expect(await addPhone(io), io.stderr).toBe(0);
  expect(io.stderr).toBe("");
  expect(wait).toHaveBeenCalledTimes(1);
  expect(out("show", ":smithable.yml")).toBe("staged meanwhile");
  expect(out("show", "HEAD:smithable.yml")).toContain("phone");
  // The other files of the change did follow.
  expect(status()).toEqual(["MM smithable.yml"]);
});

test("a version staged during the change, of a file it writes too, stays staged", async () => {
  during.run = (at, flags) => {
    flags.writes?.change([{ path: join(at, "src/made.ts"), data: "generated\n" }]);
    write("theirs", "staged meanwhile\n");
    const blob = out("hash-object", "-w", "theirs");
    rmSync(join(dir, "theirs"));
    git(dir, ["update-index", "--cacheinfo", `100644,${blob},smithable.yml`]);
    return 0;
  };
  const io = captureIo();
  expect(await addPhone(io), io.stderr).toBe(0);
  expect(out("show", ":smithable.yml")).toBe("staged meanwhile");
  expect(out("show", "HEAD:smithable.yml")).toContain("phone");
  expect(read("smithable.yml")).toContain("phone");
  // The other files of the change did follow.
  expect(status()).toEqual(["MM smithable.yml"]);
});

test("killed between the commit and the index: the next change brings the index along", async () => {
  const base = out("rev-parse", "HEAD");
  const branch = out("symbolic-ref", "HEAD");
  expect(await addPhone(captureIo())).toBe(0);
  git(dir, ["read-tree", base]);
  const marker = { id: "killed", base, branch, clean: true, snapshot: false, importing: false };
  write(".git/smithable-op-in-progress.json", JSON.stringify(marker));
  expect(status()).toContain("MM smithable.yml");

  const io = captureIo();
  expect(await addFax(io), io.stderr).toBe(0);
  expect(out("show", "HEAD:smithable.yml")).toMatch(/phone[\s\S]*fax/);
  expect(status()).toEqual([]);
});

test("after a person's own commit, the version from before it stays staged", async () => {
  const before = out("show", `HEAD:${A}`);
  write(A, "committed by hand\n");
  git(dir, ["commit", "-qam", "By hand"]);
  git(dir, ["reset", "-q", "HEAD^", "--", A]);
  write(A, "and on\n");
  expect(await addFax(captureIo())).toBe(1);
  expect(out("show", `:${A}`)).toBe(before);
  expect(read(A)).toBe("and on\n");
});

test("an index left behind is brought along under a person's own edits, which stay and are listed alone", async () => {
  const base = out("rev-parse", "HEAD");
  expect(await addPhone(captureIo())).toBe(0);
  git(dir, ["read-tree", base]);
  write("smithable.yml", `${read("smithable.yml")}# mine\n`);
  // Staged, and the file put back after: that version is nowhere else.
  write(A, "staged by hand\n");
  git(dir, ["add", A]);
  write(A, "before\n");

  const io = captureIo();
  expect(await addFax(io)).toBe(1);
  expect(io.stderr).toBe(
    `Commit or discard these changes first, so the operation can be undone on its own:\n  M smithable.yml\n  MM ${A}\n`,
  );
  expect(out("show", ":smithable.yml")).toBe(out("show", "HEAD:smithable.yml"));
  expect(out("show", `:${A}`)).toBe("staged by hand");
  expect(read("smithable.yml")).toContain("# mine");
});

test("every edit and undo runs the owner's tests without passing data, settings or failure output", async () => {
  const io = captureIo();
  write(".gitignore", "data/\nnode_modules/\n");
  write("src/custom/price.test.ts", "// price");
  write(".env.test", "UNUSED=example\n");
  mkdirSync(join(dir, "data"));
  write("data/original", "keep");
  mkdirSync(join(dir, "node_modules/vitest"), { recursive: true });
  write(
    "node_modules/vitest/vitest.mjs",
    `
    import { existsSync, writeFileSync } from "node:fs";
    import { resolve } from "node:path";
    if (existsSync("data/original") || existsSync(".env.test") || process.env.ONLY_PARENT) process.exit(2);
    const file = "src/custom/price.test.ts";
    if (!process.argv.includes(file)) process.exit(3);
    writeFileSync("src/custom/price.test.ts", "changed only in the copy");
    writeFileSync(process.argv[process.argv.indexOf("--outputFile.json") + 1], JSON.stringify({
      numFailedTests: 1, numPassedTests: 0,
      testResults: [{name: resolve(file), status: "failed", assertionResults: [{
        status: "failed", fullName: "price includes delivery", failureMessages: ["private output"],
      }]}],
    }));
    process.exitCode = 1;
  `,
  );
  vi.stubEnv("ONLY_PARENT", "parent");
  onTestFinished(() => {
    vi.unstubAllEnvs();
  });
  git(dir, ["add", "-A"]);
  git(dir, ["commit", "-q", "-m", "add a test"]);
  const failure = "price includes delivery (src/custom/price.test.ts)";
  expect(await addPhone(io), io.stderr).toBe(0);
  const result = () => readKept(dir, out("rev-parse", "HEAD").trim(), "local");
  const pending = result()?.checks.find((c) => c.id === "tests");
  expect(pending?.state).toBe("not-run");
  expect(pending?.evidence?.pendingSince).toBeDefined();
  expect(io.stdout).toContain("See smithable verify");
  const saved = () => readFileSync(keptPath(dir, out("rev-parse", "HEAD").trim(), "local"), "utf8");
  const original = saved();
  const duplicate = captureIo();
  markUndoTests(dir, duplicate, false);
  expect(duplicate.stdout).toBe("");
  expect(saved()).toBe(original);
  await checkKept(dir, "local", { revision: out("rev-parse", "HEAD").trim() });
  const v = result();
  expect(v?.checks.find((c) => c.id === "tests")?.says).toContain(failure);
  expect(io.stdout).not.toContain(failure);
  const plain = captureIo();
  expect(verify(dir, plain, {})).toBe(1);
  expect(plain.stdout).toContain(failure);
  expect(saved()).toBe(original);
  expect(JSON.stringify(v)).not.toContain("private output");
  expect(read("src/custom/price.test.ts")).toBe("// price");
  expect(read("data/original")).toBe("keep");
  const undone = captureIo();
  expect(
    await undoChange(dir, undone, out("rev-parse", "HEAD"), { yes: true }),
    undone.stderr,
  ).toBe(0);
  expect(result()?.checks.find((c) => c.id === "tests")?.state).toBe("not-run");
  await checkKept(dir, "local", { revision: out("rev-parse", "HEAD").trim() });
  expect(result()?.checks.find((c) => c.id === "tests")?.says).toContain(failure);
  expect(undone.stdout.match(/See smithable verify/g)).toHaveLength(1);
  // A direct revert has committed, but another editor has already changed a file.
  git(dir, ["commit", "--allow-empty", "-qm", "direct revert"]);
  write("unrelated.txt", "still editing");
  const dirty = captureIo();
  markUndoTests(dir, dirty, false);
  expect(dirty.stdout).toContain("See smithable verify");
  await checkKept(dir, "local", { revision: out("rev-parse", "HEAD").trim() });
  expect(result()?.checks.find((c) => c.id === "tests")?.says).toContain(failure);
  expect(read("unrelated.txt")).toBe("still editing");
});
