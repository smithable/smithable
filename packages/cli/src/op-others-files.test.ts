// What someone else writes in the project while an operation runs: a failure keeps it on a ref
// the message names, and a success leaves it out of the operation's commit.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, expect, test, vi } from "vitest";
import type { GenerateFlags } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { runOperation } from "./op.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { undoChange } from "./undo.js";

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
