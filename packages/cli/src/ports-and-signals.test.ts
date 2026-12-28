// What a command says and exits with when its port is taken or no port at all, when the server it
// started ends, and while its checks run.
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { run } from "./cli.js";
import { runDev } from "./dev.js";
import { listening, portFault, portTaken } from "./io.js";
import { preview } from "./preview.js";
import { security } from "./security.js";
import { studio } from "./studio.js";
import { tempDir } from "./test-dir.js";
import { captureIo } from "./test-io.js";
import { themeLab } from "./theme-lab.js";

// The app is not generated again first: what matters is the server that is started.
vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generateStandalone: () => 0,
}));

const root = new URL("../../../", import.meta.url).pathname;
let dir = "";
let port = 0;
const others: Server[] = [];

/** A program of the app's own that is a stand-in, as a script. */
const standIn = (path: string, text: string) => {
  writeFileSync(path, text);
  chmodSync(path, 0o755);
};

beforeEach(() => {
  // Off the gates' port ranges, and new each time.
  port = 20000 + Math.floor(Math.random() * 6000) * 2;
  dir = tempDir("ports-and-signals-");
  cpSync(join(root, "examples/booking/samples"), join(dir, "samples"), { recursive: true });
  for (const name of ["", "auth.", "ux.", "content."])
    cpSync(join(root, `examples/booking/smithable.${name}yml`), join(dir, `smithable.${name}yml`));
  // An address that can get mail, or every read of the spec warns that nobody can sign in.
  const auth = join(dir, "smithable.auth.yml");
  writeFileSync(auth, readFileSync(auth, "utf8").replaceAll("stillwater.example", "smithable.ai"));
  writeFileSync(join(dir, "package.json"), '{ "name": "app", "private": true }\n');
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  // Answers as an app does, and ends as the file `ends` says soon after its first answer.
  standIn(
    join(dir, "node_modules/.bin/vite"),
    `#!/usr/bin/env node
const { existsSync, readFileSync } = require("node:fs");
const args = process.argv;
const ends = existsSync("ends") ? readFileSync("ends", "utf8") : "";
if (ends === "never") process.on("SIGTERM", () => {});
require("node:fs").appendFileSync("pids", process.pid + "\\n");
require("node:http").createServer((req, res) => {
  res.end("{}");
  if (ends === "killed") setTimeout(() => process.kill(process.pid, "SIGKILL"), 300);
  if (ends === "by itself") setTimeout(() => process.exit(0), 300);
}).listen(Number(args[args.indexOf("--port") + 1]), "127.0.0.1");
`,
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  for (const other of others.splice(0)) await new Promise((done) => other.close(done));
});

/** Another program that has the port. */
async function otherProgram(on: number): Promise<Server> {
  const server = createServer((_, res) => res.end("another program"));
  expect(await listening(server, on, "127.0.0.1")).toBeUndefined();
  others.push(server);
  return server;
}

test.each([
  ["studio", ["studio"], 65534],
  ["theme lab", ["theme", "lab"], 65534],
  ["preview", ["preview"], 65535],
  ["deploy", ["deploy", "--target", "compose"], 65535],
])("%s refuses a --port that is no port number", async (_, words, highest) => {
  for (const said of ["abc", "", "0", "3000.5", String(highest + 1)]) {
    const io = captureIo();
    // The theme lab needs no project, and preview is given its folder without an option.
    const at = words[0] === "theme" ? [] : words[0] === "preview" ? [dir] : ["--dir", dir];
    expect(await run([...words, ...at, "--port", said], io)).toBe(2);
    expect(io.stderr).toBe(`--port is a port number from 1 to ${highest}, not "${said}".\n`);
    expect(io.stdout).toBe("");
  }
  expect(existsSync(join(dir, "compose.yaml"))).toBe(false);
});

test.each([
  ["Studio", (io: ReturnType<typeof captureIo>) => studio(dir, io, port)],
  ["the theme lab", (io: ReturnType<typeof captureIo>) => themeLab(io, port, { app: dir })],
])(
  "%s says in one line that a port is taken, before it starts anything",
  async (_, start) => {
    for (const taken of [port, port + 1]) {
      const other = await otherProgram(taken);
      const io = captureIo();
      expect(await start(io)).toBe(1);
      expect(io.stderr).toBe(portTaken(taken));
      expect(io.stdout).toBe("");
      expect(existsSync(join(dir, "data"))).toBe(false);
      await new Promise((done) => other.close(done));
    }
  },
  30_000,
);

test("a port that is let go of in time is no fault", async () => {
  const other = await otherProgram(port);
  setTimeout(() => other.close(), 300);
  expect(await portFault(port, 10_000)).toBeUndefined();
});

test("a run whose server is killed does not end well", async () => {
  const bin = tempDir("ports-and-signals-bin-");
  standIn(join(bin, "pnpm"), "#!/bin/sh\nkill -KILL $$\n");
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  expect(await runDev(dir, captureIo(), false)).toBe(1);
});

const options = { live: false, fast: true, minutes: 1 };

test("a preview whose server is killed does not end well; one stopped with Ctrl+C does", async () => {
  writeFileSync(join(dir, "ends"), "killed");
  expect(await preview(dir, captureIo(), { ...options, port })).toBe(1);

  writeFileSync(join(dir, "ends"), "");
  const before = process.listeners("SIGINT");
  const io = captureIo();
  const ended = preview(dir, io, { ...options, port: port + 1 });
  await vi.waitFor(() => expect(io.stdout).toContain("The app is at"), { timeout: 20_000 });
  const own = process.listeners("SIGINT").filter((listener) => !before.includes(listener));
  expect(own).toHaveLength(1);
  own[0]?.("SIGINT");
  expect(await ended).toBe(0);
}, 40_000);

test("Studio ends a preview that is stuck: Retry gives one that answers, Ctrl+C leaves none", async () => {
  writeFileSync(join(dir, "ends"), "never");
  const pids = () => readFileSync(join(dir, "pids"), "utf8").trim().split("\n").map(Number);
  const alive = () =>
    pids().filter((pid) => {
      try {
        return process.kill(pid, 0);
      } catch {
        return false;
      }
    });
  // Raw, so that calling one takes it away as the signal does.
  const before = process.rawListeners("SIGINT");
  const own = () => process.rawListeners("SIGINT").filter((listener) => !before.includes(listener));
  const io = captureIo();
  const ended = studio(dir, io, port);
  const answers = () => fetch(`http://127.0.0.1:${port + 1}/`).then((r) => r.ok);
  try {
    await vi.waitFor(async () => expect(await answers()).toBe(true), { timeout: 20_000 });
    const [first] = pids();
    const retry = await fetch(`http://127.0.0.1:${port}/api/preview/restart`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable": "1" },
      body: "{}",
    });
    expect(retry.ok).toBe(true);
    await vi.waitFor(() => expect(alive()).not.toContain(first), { timeout: 10_000 });
    await vi.waitFor(async () => expect(await answers()).toBe(true), { timeout: 10_000 });
    // One start for one Retry: none that met the old server's port.
    expect(pids()).toHaveLength(2);
    expect(alive()).toEqual([pids()[1]]);

    // Ctrl+C, and once more by someone who does not wait: gone at once, well within the grace.
    own()[0]?.("SIGINT");
    await vi.waitFor(() => expect(own()).toHaveLength(1));
    const asked = Date.now();
    own()[0]?.("SIGINT");
    expect(await ended).toBe(0);
    expect(Date.now() - asked).toBeLessThan(4000);
    expect(alive()).toEqual([]);
    expect(own()).toEqual([]);
  } finally {
    // Studio first, or it starts another for the one killed here.
    for (const listener of own()) listener("SIGINT");
    for (const pid of alive()) process.kill(pid, "SIGKILL");
    await ended;
  }
}, 60_000);

test("Studio says that the project's folder has moved, and makes no new one where it was", async () => {
  const before = process.rawListeners("SIGINT");
  const own = () => process.rawListeners("SIGINT").filter((listener) => !before.includes(listener));
  const io = captureIo();
  const ended = studio(dir, io, port);
  const at = (path: string) => `http://127.0.0.1:${port}${path}`;
  const post = (path: string, body: object) =>
    fetch(at(path), {
      method: "POST",
      headers: { "content-type": "application/json", "x-smithable": "1" },
      body: JSON.stringify(body),
    });
  const moved = `${dir}-moved`;
  try {
    await vi.waitFor(() => expect(io.stdout).toContain("Smithable Studio:"), { timeout: 20_000 });
    expect((await fetch(at("/api/project"))).status).toBe(200);
    renameSync(dir, moved);
    for (const ask of [
      () => fetch(at("/api/project")),
      () =>
        post("/api/op", { op: "addField", args: { model: "Booking", field: "x", type: "text" } }),
      () => post("/api/undo", {}),
      () => post("/api/preview/stuck", {}),
      () => post("/api/preview/restart", {}),
      () => post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" }),
    ]) {
      const answer = await ask();
      expect(await answer.json()).toEqual({
        ok: false,
        output: `The project is no longer at ${dir}. Start Studio again where it is now.`,
      });
      expect(answer.status).toBe(409);
      expect(existsSync(dir)).toBe(false);
    }
    // The page itself still comes, to say it.
    expect((await fetch(at("/"))).headers.get("content-type")).toContain("text/html");
    // Moved back, it goes on.
    renameSync(moved, dir);
    expect((await fetch(at("/api/project"))).status).toBe(200);
  } finally {
    for (const listener of own()) listener("SIGINT");
    await ended;
  }
}, 40_000);

test.each(["killed", "by itself"])(
  "preview --live ends when its server ends, %s",
  async (ends) => {
    writeFileSync(join(dir, "ends"), ends);
    const io = captureIo();
    expect(await preview(dir, io, { ...options, live: true, port })).toBe(1);
    expect(io.stdout).toContain("Maja Lindqvist");
    expect(io.stderr).toContain("The app's server stopped, so the run ended early.\n");
  },
  // Well under the minute the run was asked for.
  30_000,
);

test("security says each check as it starts, not when all are done", async () => {
  const bin = tempDir("ports-and-signals-bin-");
  const said = join(bin, "said");
  // Each check notes what had been said when it began.
  standIn(join(bin, "pnpm"), `#!/bin/sh\ncp "${said}" "${said}-$1"\n`);
  vi.stubEnv("PATH", `${bin}:${process.env.PATH}`);
  let all = "";
  const out = (text: string) => {
    all += text;
    writeFileSync(said, all);
  };
  expect(await security(dir, { out, err: out }, "fast")).toBe(0);
  expect(readFileSync(`${said}-typecheck`, "utf8")).toBe("  Type check…\n");
  expect(readFileSync(`${said}-test`, "utf8")).toBe("  Type check…\n  Tests…\n");
  expect(all).toMatch(/^ {2}Type check…\n {2}Tests…\nSecurity check \(fast\):\n/);
});

test("timers refuses a word it does not know, and lists the timers without one", async () => {
  const wrong = captureIo();
  expect(await run(["timers", "show", "--dir", dir], wrong)).toBe(2);
  expect(wrong.stderr).toBe('timers takes run <name>, or nothing to list them, not "show".\n');
  expect(wrong.stdout).toBe("");
  const list = captureIo();
  expect(await run(["timers", "--dir", dir], list)).toBe(0);
  expect(list.stdout).not.toBe("");
});

test("a timer whose runs failed is not said to have run, and ends above 0", async () => {
  // Stands for the app's own Vite, whose timers module says how many runs failed.
  const vite = join(dir, "node_modules/vite");
  mkdirSync(vite);
  writeFileSync(join(vite, "package.json"), '{ "name": "vite", "main": "index.cjs" }\n');
  const says = (failed: string) =>
    writeFileSync(
      join(vite, "index.cjs"),
      `exports.createServer = async () => ({ ssrLoadModule: async () => ({ runTimer: async () => ${failed} }), close: async () => {} });\n`,
    );
  const ran = async () => {
    const io = captureIo();
    const code = await run(["timers", "run", "morning", "--dir", dir], io);
    return { code, said: io.stdout.startsWith("Ran the timer morning as of ") };
  };
  says("2");
  expect(await ran()).toEqual({ code: 1, said: false });
  says("0");
  expect(await ran()).toEqual({ code: 0, said: true });
  // An app generated before its runs were counted.
  says("undefined");
  expect(await ran()).toEqual({ code: 0, said: true });
});
