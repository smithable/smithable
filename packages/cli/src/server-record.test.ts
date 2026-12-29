// What a Studio or `smithable preview` leaves running when its terminal closes or it is killed, what
// the next start ends and leaves alone, and what a second Studio says.
import { type ChildProcess, spawn } from "node:child_process";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, expect, onTestFinished, test, vi } from "vitest";
import { preview } from "./preview.js";
import { withStartClaim } from "./project-mutation.js";
import {
  endLeftovers,
  identify,
  keepRecord,
  readRecord,
  type ServerRecord,
  STARTED_BY,
} from "./server-record.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";

// The app is not generated again first: what matters is the server that is started.
vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generateStandalone: () => 0,
}));

const root = new URL("../../../", import.meta.url).pathname;
const bin = join(root, "packages/cli/dist/bin.js");
let dir = "";
let port = 0;
const started: ChildProcess[] = [];

/** A dev server that answers as an app does and writes down its process. */
const vite = `#!/usr/bin/env node
const args = process.argv;
require("node:fs").appendFileSync("pids", process.pid + "\\n");
require("node:http").createServer((req, res) => res.end("{}"))
  .listen(Number(args[args.indexOf("--port") + 1]), "127.0.0.1");
`;

beforeEach(() => {
  // Off the gates' port ranges, and new each time.
  port = 20000 + Math.floor(Math.random() * 6000) * 2;
  dir = realpathSync(tempDir("server-record-"));
  cpSync(join(root, "examples/booking/samples"), join(dir, "samples"), { recursive: true });
  for (const name of ["", "auth.", "ux.", "content."])
    cpSync(join(root, `examples/booking/smithable.${name}yml`), join(dir, `smithable.${name}yml`));
  const auth = join(dir, "smithable.auth.yml");
  writeFileSync(auth, readFileSync(auth, "utf8").replaceAll("stillwater.example", "smithable.ai"));
  writeFileSync(join(dir, "package.json"), '{ "name": "app", "private": true }\n');
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  writeFileSync(join(dir, "node_modules/.bin/vite"), vite);
  chmodSync(join(dir, "node_modules/.bin/vite"), 0o755);
});

const servers = (): number[] =>
  existsSync(join(dir, "pids"))
    ? readFileSync(join(dir, "pids"), "utf8").trim().split("\n").map(Number)
    : [];
const alive = (pid: number) => identify(pid) !== undefined;

afterEach(() => {
  // Only what a test started: its own children, and the servers they wrote down.
  for (const child of started.splice(0)) child.kill("SIGKILL");
  for (const pid of servers()) if (alive(pid)) process.kill(pid, "SIGKILL");
});

/** The words a dev server is started with, as far as they tell one. */
const AS_SERVER = ["vite", "--strictPort"];

const MARKED: NodeJS.ProcessEnv = { ...process.env, ...STARTED_BY };

/** A process of this test's own, started as a dev server and leading a group unless asked not to. */
function sleeper({ cwd = dir, detached = true, words = AS_SERVER, env = MARKED } = {}) {
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)", ...words], {
    cwd,
    detached,
    env,
    stdio: "ignore",
  });
  started.push(child);
  return identify(child.pid ?? 0) ?? expect.unreachable("the process did not start");
}

const GONE = { pid: 999_999_999, started: "never", port: 1 };

function record(kind: string, fields: Partial<ServerRecord>) {
  mkdirSync(join(dir, "data/.smithable"), { recursive: true });
  writeFileSync(
    join(dir, `data/.smithable/${kind}.json`),
    JSON.stringify({
      folder: dir,
      owner: GONE,
      mark: STARTED_BY.SMITHABLE_STARTED_BY,
      ...fields,
    }),
  );
}

const ended = async () => {
  const lines: string[] = [];
  await endLeftovers(dir, (line) => lines.push(line));
  return lines.join("");
};

test("a process is told by its number and its start", () => {
  const one = sleeper();
  expect(identify(one.pid)).toEqual(one);
  expect(identify(GONE.pid)).toBeUndefined();
  for (const pid of [0, -1, 1.5]) expect(identify(pid)).toBeUndefined();
});

test.skipIf(!existsSync("/proc/self/stat"))(
  "the server a gone Studio or preview left is ended",
  async () => {
    for (const kind of ["studio", "preview-3000", "preview-3001"]) {
      const server = sleeper();
      record(kind, { server });
      expect(await ended()).toBe("");
      expect(alive(server.pid)).toBe(false);
    }
  },
);

test("a process that is not certainly that server is left alone", async () => {
  // Another program has the number now.
  const reused = sleeper();
  record("studio", { server: { pid: reused.pid, started: `${reused.started} earlier` } });
  expect(await ended()).toBe("");
  // Its Studio still runs.
  const owned = sleeper();
  const me = identify(process.pid);
  record("studio", { owner: { ...(me ?? GONE), port: 1 }, server: owned });
  expect(await ended()).toBe("");
  // The record came along with a copy of the project.
  const copied = sleeper();
  record("studio", { folder: `${dir}-elsewhere`, server: copied });
  expect(await ended()).toBe("");
  for (const { pid } of [reused, owned, copied]) expect(alive(pid)).toBe(true);
});

test("one that may be it, but is not certainly, is named and left", async () => {
  // It works elsewhere, leads no group, is no dev server, or was not started by the record's owner.
  for (const server of [
    sleeper({ cwd: root }),
    sleeper({ detached: false }),
    sleeper({ words: [] }),
    sleeper({ env: process.env }),
    sleeper({ env: { ...process.env, SMITHABLE_STARTED_BY: "another run" } }),
  ]) {
    record("studio", { server });
    expect(await ended()).toBe(
      `The preview of an earlier Studio may still be running (process ${server.pid}).\n`,
    );
    expect(alive(server.pid)).toBe(true);
  }
});

test("a record is not written over one whose process runs, and goes only with its own", () => {
  const other = sleeper();
  record("preview-8", { owner: { ...other, port: 7 } });
  const second = keepRecord(dir, "preview-8", 8, () => {});
  expect(second.other).toBe(7);
  second.end();
  expect(readRecord(dir, "preview-8")?.owner.port).toBe(7);

  record("preview-8", {});
  const mine = keepRecord(dir, "preview-8", 8, () => {});
  mine.server(other.pid);
  expect(readRecord(dir, "preview-8")).toMatchObject({ owner: { port: 8 }, server: other });
  mine.end();
  expect(readRecord(dir, "preview-8")).toBeUndefined();
});

test("a claim another start keeps busy is refused, never made without the lock", () => {
  // Each look at the clock is a minute on, so any patience is over at the next one.
  let at = 0;
  vi.spyOn(Date, "now").mockImplementation(() => (at += 60_000));
  onTestFinished(() => void vi.restoreAllMocks());
  expect(() => withStartClaim(dir, () => keepRecord(dir, "preview-8", 8, () => {}))).toThrow(
    "Retry",
  );
  expect(readRecord(dir, "preview-8")).toBeUndefined();
});

test("`smithable preview` starts no server on a port another one has claimed", async () => {
  record(`preview-${port}`, { owner: { ...sleeper(), port } });
  const run = preview(dir, captureIo(), { live: false, fast: true, minutes: 1, port });
  expect(await run).toBe(1);
  expect(servers()).toEqual([]);
}, 40_000);

test("a record that cannot be removed does not fail the end of a run", () => {
  const mine = keepRecord(dir, "preview-8", 8, () => {});
  const folder = join(dir, "data/.smithable");
  chmodSync(folder, 0o500);
  try {
    expect(() => mine.end()).not.toThrow();
  } finally {
    chmodSync(folder, 0o700);
  }
});

/** `smithable preview` in this process, up; `hangUp` is what a closed terminal calls. */
async function previewUp(on = port) {
  const before = process.listeners("SIGHUP");
  const io = captureIo();
  const run = preview(dir, io, { live: false, fast: true, minutes: 1, port: on });
  await vi.waitFor(() => expect(io.stdout).toContain("The app is at"), { timeout: 20_000 });
  const [mine] = process.listeners("SIGHUP").filter((listener) => !before.includes(listener));
  return { run, hangUp: () => mine?.("SIGHUP") };
}

test.skipIf(!existsSync("/proc/self/stat"))(
  "`smithable preview` ends what an earlier one left, and ends its own on a closed terminal",
  async () => {
    const left = spawn(
      join(dir, "node_modules/.bin/vite"),
      ["dev", "--port", String(port), "--strictPort"],
      { cwd: dir, detached: true, env: MARKED, stdio: "ignore" },
    );
    started.push(left);
    await vi.waitFor(() => expect(servers()).toHaveLength(1), { timeout: 10_000 });
    record(`preview-${port + 1}`, { server: identify(left.pid ?? 0) });

    const up = await previewUp();
    expect(alive(left.pid ?? 0)).toBe(false);
    up.hangUp();
    expect(await up.run).toBe(0);
    expect(readRecord(dir, `preview-${port}`)).toBeUndefined();
  },
  40_000,
);

test("a second `smithable preview`, on another port, is recorded beside the first", async () => {
  const first = await previewUp();
  const second = await previewUp(port + 2);
  for (const on of [port, port + 2])
    expect(readRecord(dir, `preview-${on}`)?.server?.pid).toBeDefined();
  first.hangUp();
  second.hangUp();
  expect(await first.run).toBe(0);
  expect(await second.run).toBe(0);
}, 60_000);

test("`smithable preview` leaves nothing its server started", async () => {
  // A helper in the server's group that stays when asked to stop, and the server does not.
  const helper = `process.on("SIGTERM", () => {}); setInterval(() => {}, 1000)`;
  writeFileSync(
    join(dir, "node_modules/.bin/vite"),
    `${vite}const helper = require("node:child_process")
  .spawn(process.execPath, ["-e", ${JSON.stringify(helper)}], { stdio: "ignore" });
require("node:fs").appendFileSync("pids", helper.pid + "\\n");
`,
  );
  const up = await previewUp();
  await vi.waitFor(() => expect(servers()).toHaveLength(2), { timeout: 10_000 });
  up.hangUp();
  expect(await up.run).toBe(0);
  await vi.waitFor(() => expect(servers().filter(alive)).toEqual([]));
}, 40_000);

test.each([
  ["told once", 1, 10_000],
  ["told twice", 2, 4500],
])(
  "`smithable preview` %s leaves no server that does not stop when asked to",
  async (_, times, within) => {
    writeFileSync(join(dir, "node_modules/.bin/vite"), `${vite}process.on("SIGTERM", () => {});\n`);
    const up = await previewUp();
    const asked = Date.now();
    for (let i = 0; i < times; i++) up.hangUp();
    expect(await up.run).toBe(0);
    expect(Date.now() - asked).toBeLessThan(within);
    await vi.waitFor(() => expect(alive(servers()[0] ?? 0)).toBe(false));
  },
  40_000,
);

/** `smithable studio` in a process of its own, as a terminal runs it. */
function studio(on: number, ...extra: string[]) {
  const child = spawn(process.execPath, [bin, "studio", dir, "--port", String(on), ...extra]);
  started.push(child);
  let output = "";
  child.stdout.on("data", (chunk) => (output += chunk));
  child.stderr.on("data", (chunk) => (output += chunk));
  // The exit status, or the signal that ended it.
  const exited = new Promise((resolve) => child.on("close", (code, by) => resolve(code ?? by)));
  const answers = (at: number) =>
    fetch(`http://127.0.0.1:${at}/`).then(
      () => true,
      () => false,
    );
  return {
    child,
    exited,
    output: () => output,
    /** Waits until its preview answers; its process number. */
    async up() {
      const count = servers().length;
      await vi.waitFor(
        async () => {
          expect(servers().length, output).toBeGreaterThan(count);
          expect(await answers(on + 1)).toBe(true);
        },
        { timeout: 30_000, interval: 100 },
      );
      return servers().at(-1) ?? 0;
    },
  };
}

const posix = process.platform !== "win32";

test.runIf(posix)(
  "a closed terminal ends Studio's preview with it",
  async () => {
    const first = studio(port);
    const server = await first.up();
    first.child.kill("SIGHUP");
    expect(await first.exited, first.output()).toBe(0);
    expect(alive(server)).toBe(false);
  },
  60_000,
);

test.runIf(existsSync("/proc/self/stat")).each([
  ["", []],
  [" behind a proxy", ["--host", "127.0.0.1", "--insecure"]],
])(
  "after Studio is killed, the next start%s ends its preview and starts",
  async (_, extra) => {
    const first = studio(port, ...extra);
    const server = await first.up();
    first.child.kill("SIGKILL");
    await first.exited;
    expect(alive(server)).toBe(true);
    const next = studio(port, ...extra);
    const fresh = await next.up();
    expect(fresh).not.toBe(server);
    expect(alive(server)).toBe(false);
    next.child.kill("SIGTERM");
    expect(await next.exited, next.output()).toBe(0);
  },
  90_000,
);

test.runIf(posix)(
  "of two Studios started at once, one has the project and the other names it",
  async () => {
    const both = [studio(port), studio(port + 2)];
    const lost = await Promise.race(both.map((one, at) => one.exited.then(() => at)));
    const [loser, winner] = [both[lost], both[1 - lost]];
    expect(await loser?.exited, loser?.output()).toBe(1);
    expect(loser?.output()).toContain("Studio is already open on this project");
    await vi.waitFor(() => expect(servers().filter(alive)).toHaveLength(1), { timeout: 30_000 });
    winner?.child.kill("SIGTERM");
    expect(await winner?.exited, winner?.output()).toBe(0);
  },
  90_000,
);

test.runIf(posix)(
  "a second Studio on the project names the first and touches nothing of it",
  async () => {
    const first = studio(port);
    const server = await first.up();
    const second = studio(port + 2);
    expect(await second.exited, second.output()).toBe(1);
    expect(second.output()).toContain(
      `Studio is already open on this project: http://localhost:${port}\n`,
    );
    expect(servers()).toEqual([server]);
    expect(alive(server)).toBe(true);
    // Ctrl+C, and at once a new start: the old one is waited for, not reported as open.
    first.child.kill("SIGINT");
    const again = studio(port);
    await again.up();
    again.child.kill("SIGTERM");
    expect(await again.exited, again.output()).toBe(0);
    expect(readRecord(dir, "studio")).toBeUndefined();
  },
  90_000,
);
