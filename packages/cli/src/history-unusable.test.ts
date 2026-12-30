// A command that writes in a project stops when the project's history cannot be used, also where
// a repository above it would answer in its place.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { runCoder } from "./code.js";
import { customize } from "./customize.js";
import { detach } from "./detach.js";
import { rememberBeforeFix } from "./fix-open.js";
import { startGeneration } from "./generation-job.js";
import { ensureRepository, git } from "./git.js";
import { checkKept } from "./kept-run.js";
import { own } from "./own.js";
import { reloadPicture, reloadSamples } from "./proposal.js";
import { replaceProject } from "./replace.js";
import { updateSecurity } from "./security.js";
import type { StudioContext } from "./studio-context.js";
import { fixRoute } from "./studio-routes-fix.js";
import { styleRules } from "./style-rules.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { upgrade } from "./upgrade.js";
import { keptNow, verify, writeRules } from "./verify.js";
import { VERSION } from "./version.js";

vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generate: vi.fn(async () => 0),
}));

let above = "";
let app = "";
const write = (path: string, text: string) => {
  mkdirSync(join(app, path, ".."), { recursive: true });
  writeFileSync(join(app, path), text);
};

/** Every file of the app but Git's own and the tool's lock, byte for byte. */
const files = () =>
  Object.fromEntries(
    readdirSync(app, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name))
      .filter((path) => !/\/(\.git|data\/\.smithable\/lock)\//.test(path))
      .map((path) => [path, readFileSync(path).toString("base64")]),
  );
const history = () => ({
  head: git(above, ["rev-parse", "HEAD"]).out,
  index: git(above, ["ls-files", "-s"]).out,
  status: git(above, ["status", "--porcelain", "--untracked-files=all"]).out,
});

/** An app in a folder of a repository, which has it committed or ignores it; its own `.git` empty. */
function project(parent: "committed" | "ignored"): void {
  above = tempDir("smithable-above-");
  app = join(above, "app");
  write(".gitignore", "data/\n");
  write(
    "smithable.yml",
    "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer: { fields: { name: string! } }\npages:\n  customers: { crud: Customer }\n",
  );
  write("smithable.auth.yml", "smithableAuth: 0.1\nsignIn: none\n");
  write("smithable.ux.yml", "smithableUx: 0.1\ntheme: { preset: modern }\n");
  write(".smithable/files.json", '{"files":{}}\n');
  write("samples/Customer.yml", "- name: Ada\n");
  write("src/custom/actions/merge.ts", "export const merge = 1;\n");
  write("package.json", "{}\n");
  // A finished project beside it, for the replacement that brings one in.
  mkdirSync(join(above, "other"));
  for (const file of ["smithable.yml", "package.json"])
    writeFileSync(join(above, "other", file), "{}\n");
  if (parent === "ignored") writeFileSync(join(above, ".gitignore"), "app/\n");
  expect(ensureRepository(above)).toBeUndefined();
  mkdirSync(join(app, ".git"));
}

type Captured = ReturnType<typeof captureIo>;
const coder = { name: "fake", location: "local" as const, run: vi.fn() };
const task = { parts: [], area: "src/custom", request: "x", subject: "x" };
const writers: [string, (io: Captured) => Promise<number> | number][] = [
  ["code", (io) => runCoder(app, io, coder, task)],
  ["customize", (io) => customize(app, io, "page:customers")],
  ["detach", (io) => detach(app, io)],
  ["own", (io) => own(app, io, "src/custom/actions/merge.ts", { yes: true })],
  ["update --security", (io) => updateSecurity(app, io)],
  ["style", (io) => styleRules(app, io, ["add", '[data-part="title"] { font-weight: bold }'])],
  ["upgrade", (io) => upgrade(app, io)],
  ["verify", (io) => verify(app, io, {})],
  ["reload picture", (io) => reloadPicture(app, io, "hero.webp")],
  ["reload samples", (io) => reloadSamples(app, io, "Customer")],
  ["replace with a description", (io) => replaceProject(app, io, { describe: "A shop" }, () => {})],
  [
    "replace with a finished app",
    (io) => replaceProject(app, io, { from: join(above, "other") }, () => {}),
  ],
];

beforeEach(() => {
  vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
});
afterEach(() => {
  vi.unstubAllEnvs();
});

describe.each(["committed", "ignored"] as const)("below a repository, app %s", (parent) => {
  test.each(writers)("%s writes nothing", async (_, run) => {
    project(parent);
    const before = { files: files(), history: history() };
    const io = captureIo();
    const code = await run(io);
    expect(files()).toEqual(before.files);
    expect(history()).toEqual(before.history);
    // Nothing but the tool's own lock: no history was started in it.
    expect(readdirSync(join(app, ".git")).filter((f) => !f.startsWith("smithable-lock"))).toEqual(
      [],
    );
    expect(io.stderr).toContain("Git cannot be used here");
    expect(code).toBe(1);
  });

  test("a generation job does not start", () => {
    project(parent);
    const before = { files: files(), history: history() };
    expect(() => startGeneration(app, "job-1", { describe: "A shop" }, true, captureIo())).toThrow(
      "Git cannot be used here",
    );
    expect(files()).toEqual(before.files);
    expect(history()).toEqual(before.history);
  });
});

/** What the repository above has, refs and its branch too. */
const above_ = () => ({
  ...history(),
  branch: git(above, ["symbolic-ref", "HEAD"]).out,
  refs: git(above, ["for-each-ref"]).out,
});

/** A commit in the repository above, with a kept rule's file at its root, where Git looks for one. */
function commitAbove(): void {
  writeFileSync(join(above, "smithable.kept.yml"), "smithableKept: 0.1\n");
  for (const args of [
    ["add", "smithable.kept.yml"],
    ["commit", "-q", "-m", "a rule"],
  ])
    expect(git(above, ["-c", "user.name=T", "-c", "user.email=t@example.com", ...args]).ok).toBe(
      true,
    );
}

describe.each(["committed", "ignored"] as const)("kept rules, app %s", (parent) => {
  beforeEach(() => {
    project(parent);
    commitAbove();
    write("smithable.kept.yml", "smithableKept: 0.1\n");
  });

  test.each([false, true])("a run records nothing (of one revision: %s)", async (one) => {
    const before = { files: files(), history: above_() };
    const run = vi.fn(async () => ({ read: undefined }));
    const revision = one ? git(above, ["rev-parse", "HEAD"]).out : undefined;
    expect(await checkKept(app, "local", { revision, run })).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
    expect(files()).toEqual(before.files);
    expect(above_()).toEqual(before.history);
  });

  test("the release review takes no answer kept for the revision above", () => {
    const head = git(above, ["rev-parse", "HEAD"]).out;
    const passed = { id: "kept", kind: "unit", state: "passed", says: "Held." } as const;
    for (const where of ["studio", "local"] as const) {
      mkdirSync(join(app, "data/.smithable/verified"), { recursive: true });
      writeRules(app, head, where, {
        run: "r",
        started: Date.now(),
        ended: true,
        engine: VERSION,
        check: passed,
      });
    }
    expect(keptNow(app)).toMatchObject({
      state: "not-run",
      says: expect.stringContaining("Git cannot be used here"),
    });
    expect(keptNow(app, true).state).toBe("not-run");
  });
});

describe.each(["committed", "ignored"] as const)("a held fix, app %s", (parent) => {
  const open = async () => {
    const json = vi.fn(() => true);
    const ctx = { dir: app, installed: () => "", restored: () => {} } as unknown as StudioContext;
    await fixRoute(ctx, {
      req: { method: "POST" },
      url: new URL("http://localhost/api/fix/open"),
      body: async () => ({ id: "stack-1" }),
      json,
    } as never);
    return json.mock.calls[0] as unknown as [{ ok: boolean; message?: string }, number?];
  };

  test("another fix's kept records are not put back first", async () => {
    project(parent);
    mkdirSync(join(app, "data/db"), { recursive: true });
    const change = (sql: string) => {
      const db = new DatabaseSync(join(app, "data/db/app.db"));
      db.exec(sql);
      db.close();
    };
    change("create table kept (id integer)");
    rememberBeforeFix(app, "fix/other");
    change("create table today (id integer)");
    const before = files();
    const [, status] = await open();
    expect(status).toBe(409);
    expect(files()).toEqual(before);
  });

  test.each(["elsewhere", "on its branch"])("is not opened from above (%s)", async (at) => {
    project(parent);
    const first = git(above, ["rev-parse", "HEAD"]).out;
    commitAbove();
    // Held at another commit than the one above stands on, so opening it would show.
    expect(git(above, ["update-ref", "refs/smithable/fix/stack-1", first]).ok).toBe(true);
    if (at === "on its branch")
      expect(git(above, ["checkout", "-q", "-b", "fix/stack-1"]).ok).toBe(true);
    const before = { files: files(), history: above_() };
    const [answer, status] = await open();
    expect(above_()).toEqual(before.history);
    expect(files()).toEqual(before.files);
    expect(answer).toMatchObject({ ok: false, message: expect.stringContaining("Git cannot") });
    expect(status).toBe(409);
  });
});

test("no caller drops the answer of the history's check", () => {
  const src = new URL(".", import.meta.url).pathname;
  const callers = new Set<string>();
  const dropped: string[] = [];
  for (const file of readdirSync(src, { recursive: true, encoding: "utf8" })) {
    if (!/\.tsx?$/.test(file) || /\.test\.|^test-/.test(file)) continue;
    for (const [n, line] of readFileSync(join(src, file), "utf8").split("\n").entries())
      for (const call of line.matchAll(/\b(ensureRepository|historyReady)\(/g)) {
        const before = line.slice(0, call.index);
        if (/function $/.test(before)) continue;
        callers.add(file);
        // Kept, returned or asked: never a statement of its own.
        if (!/(= |\? undefined : |return |if \(!?)$/.test(before)) dropped.push(`${file}:${n + 1}`);
      }
  }
  expect(dropped).toEqual([]);
  expect([...callers].sort()).toEqual([
    "code.ts",
    "customize.ts",
    "generation-job.ts",
    "git.ts",
    "new-build.ts",
    "op-apply.ts",
    "own.ts",
    "proposal.ts",
    "replace.ts",
    "security.ts",
    "style-rules.ts",
    "upgrade.ts",
    "verify.ts",
  ]);
});
