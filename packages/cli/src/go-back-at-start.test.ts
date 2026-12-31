// A change that was cut off is put back when the app or Studio starts, not first at the next change:
// nobody works in an app with half a change in it, and nothing is generated on top of one. Records
// entered since are asked about first.
import { type ChildProcess, spawn } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { databasePath, snapshotDatabase } from "./database.js";
import { prepareDevApp } from "./dev.js";
import { generate } from "./generate.js";
import { ensureRepository, git } from "./git.js";
import { beginOp, goBack, stillCutOff } from "./op-recovery.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

vi.mock("./generate.js", async (actual) => {
  const generated = vi.fn(async () => 0);
  return {
    ...(await actual<typeof import("./generate.js")>()),
    generate: generated,
    generateStandalone: generated,
    generateProject: generated,
  };
});

const SPEC =
  "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Customer: { fields: { name: string! } }\npages:\n  customers: { crud: Customer }\n";
const HALF = "smithable: 0.1\napp: { name: Half\n";
const QUESTION = "1 record added or changed in the app since goes with it";
const bin = new URL("../dist/bin.js", import.meta.url).pathname;
const children: ChildProcess[] = [];
let dir = "";

function sql(text: string) {
  const db = new DatabaseSync(databasePath(dir));
  try {
    return db.prepare(text).all();
  } finally {
    db.close();
  }
}
const names = () => sql("SELECT name FROM customers ORDER BY id").map((row) => row.name);
const spec = () => readFileSync(join(dir, "smithable.yml"), "utf8");

beforeEach(() => {
  vi.clearAllMocks();
  dir = tempDir("smithable-at-start-");
  const files = {
    ".gitignore": "data/\nnode_modules/\n",
    "smithable.yml": SPEC,
    "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\n",
    "smithable.ux.yml": "smithableUx: 0.1\ntheme: { preset: modern }\n",
    "package.json": '{ "name": "app", "private": true }\n',
  };
  for (const [file, text] of Object.entries(files)) writeFileSync(join(dir, file), text);
  // A dev server that answers as an app does.
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  writeFileSync(
    join(dir, "node_modules/.bin/vite"),
    `#!/usr/bin/env node
const args = process.argv;
require("node:http").createServer((req, res) => res.end("{}"))
  .listen(Number(args[args.indexOf("--port") + 1]), "127.0.0.1");
`,
  );
  chmodSync(join(dir, "node_modules/.bin/vite"), 0o755);
  ensureRepository(dir);
  mkdirSync(dirname(databasePath(dir)), { recursive: true });
  sql("CREATE TABLE customers (id INTEGER PRIMARY KEY, name TEXT, created_at, updated_at)");
  sql("INSERT INTO customers (name) VALUES ('Ada')");
});

afterEach(async () => {
  for (const child of children.splice(0)) {
    if (child.exitCode !== null) continue;
    const ended = new Promise((done) => child.once("exit", done));
    child.kill("SIGTERM");
    await ended;
  }
});

/** A change killed after its migration was in and with half its files written. */
function cutOff({ record = false, text = HALF } = {}) {
  expect(snapshotDatabase(dir, "op-1")).toBe(true);
  expect(beginOp(dir, { id: "op-1", snapshot: true, importing: false })).toBe(true);
  sql("CREATE TABLE __drizzle_migrations (hash TEXT, created_at INTEGER)");
  sql("INSERT INTO __drizzle_migrations VALUES ('m', 1)");
  if (record) sql("INSERT INTO customers (name) VALUES ('Bo')");
  writeFileSync(join(dir, "smithable.yml"), text);
}

const SHED = SPEC.replace("Shop", "Shed");

/** The change goes on in another process, which has the project's turn until `ms` have passed. */
async function live(ms: number, text = "") {
  const child = spawn(
    process.execPath,
    [
      "--input-type=module",
      "-e",
      `const { withProjectMutation } = await import(${JSON.stringify(new URL("../dist/project-mutation.js", import.meta.url).href)});
const { endOp } = await import(${JSON.stringify(new URL("../dist/op-recovery.js", import.meta.url).href)});
await withProjectMutation(process.argv[1], async (dir) => {
  console.log("holds");
  await new Promise((done) => setTimeout(done, ${ms}));
  if (process.argv[2]) (await import("node:fs")).writeFileSync(dir + "/smithable.yml", process.argv[2]);
  endOp(dir);
});`,
      dir,
      text,
    ],
    { stdio: ["ignore", "pipe", "inherit"] },
  );
  children.push(child);
  await new Promise((done) => child.stdout.once("data", done));
}

/** The branch names no commit: whether the change was committed cannot be told. */
const loseHistory = () => writeFileSync(join(dir, ".git/HEAD"), "ref: refs/heads/none\n");
const LOST = "the project's history could not be read to put it back";

const starts = {
  generate: (io: ReturnType<typeof captureIo>, ...yes: string[]) =>
    run(["generate", ...yes, "--dir", dir], io),
  "run and preview": (io: ReturnType<typeof captureIo>, ...yes: string[]) =>
    prepareDevApp(dir, io, { yes: yes.length > 0 }),
};

for (const [name, start] of Object.entries(starts)) {
  test(`${name}: an interrupted change goes back first, and it is said`, async () => {
    cutOff();
    vi.mocked(generate).mockImplementationOnce(async () => {
      expect(spec()).toBe(SPEC);
      return 0;
    });
    const io = captureIo();
    expect(await start(io), io.stderr).toBe(0);
    expect(io.stderr).toContain("A change was cut off before it finished (op-1)");
    expect(stillCutOff(dir)).toBe(false);
    expect(spec()).toBe(SPEC);
    expect(generate).toHaveBeenCalledOnce();
  });

  test(`${name}: records entered since are asked about, and --yes answers`, async () => {
    cutOff({ record: true });
    const io = captureIo();
    await start(io);
    expect(io.stdout).toContain(QUESTION);
    expect(io.stderr).toContain("--yes");
    expect(names()).toEqual(["Ada", "Bo"]);
    expect(stillCutOff(dir)).toBe(true);
    // Nothing is generated on top of half a change.
    expect(generate).not.toHaveBeenCalled();
    expect(await start(captureIo(), "--yes")).toBe(0);
    expect(names()).toEqual(["Ada"]);
    expect(spec()).toBe(SPEC);
    expect(generate).toHaveBeenCalledOnce();
  });

  test(`${name}: a change that still runs in another process is waited for, and nothing goes back`, async () => {
    cutOff({ record: true, text: SHED });
    await live(1000);
    const io = captureIo();
    expect(await start(io), io.stderr).toBe(0);
    expect([io.stdout, io.stderr]).toEqual(["", ""]);
    expect(names()).toEqual(["Ada", "Bo"]);
    expect(spec()).toBe(SHED);
    expect(generate).toHaveBeenCalledOnce();
  });

  test(`${name}: with a history that cannot be read nothing goes back or is generated`, async () => {
    cutOff({ record: true });
    loseHistory();
    const io = captureIo();
    await start(io, "--yes");
    expect(io.stderr).toContain(LOST);
    expect(names()).toEqual(["Ada", "Bo"]);
    expect(spec()).toBe(HALF);
    expect(stillCutOff(dir)).toBe(true);
    expect(generate).not.toHaveBeenCalled();
  });

  test(`${name}: without an interrupted change nothing is asked, in a merge too`, async () => {
    for (const [key, value] of [
      ["user.name", "T"],
      ["user.email", "t@example.com"],
    ] as const)
      git(dir, ["config", key, value]);
    git(dir, ["branch", "other"]);
    writeFileSync(join(dir, "notes.md"), "ours\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-qm", "ours"]);
    git(dir, ["checkout", "-q", "other"]);
    writeFileSync(join(dir, "other.md"), "theirs\n");
    git(dir, ["add", "-A"]);
    git(dir, ["commit", "-qm", "theirs"]);
    expect(git(dir, ["merge", "--no-commit", "-"]).ok).toBe(true);
    expect(existsSync(join(dir, ".git/MERGE_HEAD"))).toBe(true);
    const io = captureIo();
    expect(await start(io), io.stderr).toBe(0);
    expect([io.stdout, io.stderr]).toEqual(["", ""]);
    expect(generate).toHaveBeenCalledOnce();
  });
}

test("run and preview: the app still starts for who keeps the records", async () => {
  cutOff({ record: true });
  const io = captureIo();
  expect(await prepareDevApp(dir, io)).toBe(0);
  expect(io.stdout).toContain("The app starts as the interrupted change left it.");
});

test("run and preview: without installed packages nothing is made of half a change", async () => {
  cutOff({ record: true });
  rmSync(join(dir, "node_modules"), { recursive: true });
  const io = captureIo();
  expect(await prepareDevApp(dir, io)).toBe(1);
  expect(io.stdout).toContain(QUESTION);
  expect(generate).not.toHaveBeenCalled();
  expect(names()).toEqual(["Ada", "Bo"]);
});

interface Asks {
  ok?: boolean;
  output: string;
  notice?: string;
  cutOff?: { digest: string; question: string };
}

/** Studio as a person starts it, at a port, with what it says and its requests. */
function opened() {
  const port = 20000 + Math.floor(Math.random() * 6000) * 2;
  const child = spawn(process.execPath, [bin, "studio", "--port", String(port), "--dir", dir], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  const said: string[] = [];
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (data) => said.push(String(data)));
  const at = `http://127.0.0.1:${port}`;
  const ask = (path: string, body?: object, headers = { "X-Smithable": "1" }) =>
    fetch(at + path, {
      ...(body && {
        method: "POST",
        headers: { "Content-Type": "application/json", ...headers },
        body: JSON.stringify(body),
      }),
    });
  /** Its answer about the project, once it is as wanted. */
  const project = async (wanted: (answer: Asks) => boolean) => {
    for (let i = 0; i < 300 && child.exitCode === null; i++) {
      const answer = await ask("/api/project")
        .then((r) => r.json() as Promise<Asks>)
        .catch(() => undefined);
      if (answer && wanted(answer)) return answer;
      await new Promise((done) => setTimeout(done, 100));
    }
    throw new Error(`Not answered as wanted: ${said.join("")}`);
  };
  return {
    port,
    child,
    ask,
    said: () => said.join(""),
    question: async () => (await project((a) => Boolean(a.cutOff))).cutOff as { digest: string },
    open: () => project((a) => a.ok !== false),
  };
}

/** Studio as a person starts it, once it answers: its first read of the project, and what it said. */
async function studio() {
  const port = 20000 + Math.floor(Math.random() * 6000) * 2;
  const child = spawn(process.execPath, [bin, "studio", "--port", String(port), "--dir", dir], {
    stdio: ["ignore", "pipe", "pipe"],
  });
  children.push(child);
  let said = "";
  for (const stream of [child.stdout, child.stderr])
    stream.on("data", (data) => {
      said += String(data);
    });
  for (let i = 0; i < 200 && child.exitCode === null; i++) {
    const answer = await fetch(`http://127.0.0.1:${port}/api/project`).catch(() => undefined);
    if (answer?.ok) return { said, project: (await answer.json()) as { notice?: string } };
    await new Promise((done) => setTimeout(done, 100));
  }
  return { said, project: undefined };
}

test("Studio starts on the app from before the interrupted change, and its first read says so", async () => {
  cutOff();
  const { said, project } = await studio();
  expect(project?.notice, said).toContain("An earlier change was interrupted");
  expect(said).toContain("A change was cut off before it finished (op-1)");
  expect(stillCutOff(dir)).toBe(false);
  expect(spec()).toBe(SPEC);
}, 60_000);

test("Studio keeps records entered since, and its first read says what waits", async () => {
  cutOff({ record: true, text: SHED });
  const { said, project } = await studio();
  expect(project?.notice, said).toContain(QUESTION);
  expect(project?.notice).toContain("you are asked at your next change");
  expect(names()).toEqual(["Ada", "Bo"]);
  expect(stillCutOff(dir)).toBe(true);
}, 60_000);

test("Studio that cannot read half a change asks at its address, and nothing else is there", async () => {
  cutOff({ record: true });
  const asks = opened();
  expect(await asks.question()).toMatchObject({ question: expect.stringContaining(QUESTION) });
  // The page comes, and no other part of Studio, nor a change, nor the preview.
  const page = await asks.ask("/");
  expect([page.status, await page.text()]).toEqual([200, expect.stringContaining('id="root"')]);
  for (const path of ["/api/op", "/api/undo", "/mcp"])
    expect((await asks.ask(path, {})).status, path).toBe(409);
  expect((await asks.ask("/api/logs")).status).toBe(409);
  await expect(fetch(`http://127.0.0.1:${asks.port + 1}/`)).rejects.toThrow();
  // Only Studio's own page may answer, and only what was asked.
  const { digest } = await asks.question();
  expect((await asks.ask("/api/recover", { digest }, { "X-Smithable": "0" })).status).toBe(403);
  const other = (await (await asks.ask("/api/recover", { digest: "none" })).json()) as Asks;
  expect(other).toMatchObject({ ok: false, cutOff: { digest } });
  expect([names(), spec(), stillCutOff(dir)]).toEqual([["Ada", "Bo"], HALF, true]);
  // Kept as it is: Studio ends as asked, and nothing was touched.
  const ended = new Promise((done) => asks.child.once("exit", done));
  asks.child.kill("SIGTERM");
  expect(await ended, asks.said()).toBe(0);
  expect([names(), spec(), stillCutOff(dir)]).toEqual([["Ada", "Bo"], HALF, true]);
}, 60_000);

test("answered in two tabs at once the change goes back once, and Studio opens at the same address", async () => {
  cutOff({ record: true });
  const asks = opened();
  const { digest } = await asks.question();
  const answer = async () => (await asks.ask("/api/recover", { digest })).json() as Promise<Asks>;
  // One may come just as the question's server ends: its page looks whether Studio opens (untilOpen).
  const answers = await Promise.allSettled([answer(), answer()]);
  const heard = answers.flatMap((a) => (a.status === "fulfilled" ? [a.value.ok] : []));
  expect(heard.length, asks.said()).toBeGreaterThan(0);
  expect(heard).not.toContain(false);
  const project = await asks.open();
  // A tab that answers only now, which the open Studio takes, does no harm: nothing is left to put back.
  expect(await goBack(dir, captureIo(), digest, {})).toBe(0);
  expect(project.notice).toContain("An earlier change was interrupted");
  expect(project.notice).toContain("are kept in the copy");
  expect([names(), spec(), stillCutOff(dir)]).toEqual([["Ada"], SPEC, false]);
}, 60_000);

test("a change that goes on in another process is waited for, not asked about, and Studio opens on it", async () => {
  cutOff({ record: true });
  const asks = opened();
  await asks.question();
  await live(1500, SHED);
  const during = (await (await asks.ask("/api/project")).json()) as Asks;
  expect(during, asks.said()).toEqual({ ok: false, output: "Studio is opening." });
  expect((await asks.open()).notice).toBeUndefined();
  expect([names(), spec(), stillCutOff(dir)]).toEqual([["Ada", "Bo"], SHED, false]);
}, 60_000);

test("the question answered in a terminal opens Studio too", async () => {
  cutOff({ record: true });
  const asks = opened();
  await asks.question();
  expect(await run(["generate", "--yes", "--dir", dir], captureIo())).toBe(0);
  await asks.open();
  expect([names(), spec()]).toEqual([["Ada"], SPEC]);
}, 60_000);

test("Studio starts, and nothing goes back, with a history that cannot be read", async () => {
  cutOff({ record: true, text: SHED });
  loseHistory();
  const { said, project } = await studio();
  expect(project, said).toBeDefined();
  expect(said).toContain(LOST);
  expect(names()).toEqual(["Ada", "Bo"]);
  expect(spec()).toBe(SHED);
  expect(stillCutOff(dir)).toBe(true);
}, 60_000);

test("beside a change that goes on for long, run is refused once and Studio starts", async () => {
  cutOff({ record: true, text: SHED });
  await live(50_000);
  const io = captureIo();
  const [code, { said, project }] = await Promise.all([prepareDevApp(dir, io), studio()]);
  expect(code).toBe(1);
  expect(io.stdout).toBe("");
  expect(io.stderr).toMatch(
    /^Another change has been running since .* Retry when it finishes\.\n$/,
  );
  expect(project, said).toBeDefined();
  expect(said).toContain("Another change has been running");
  expect(said).not.toContain(QUESTION);
  expect(names()).toEqual(["Ada", "Bo"]);
  expect(spec()).toBe(SHED);
  expect(stillCutOff(dir)).toBe(true);
}, 60_000);
