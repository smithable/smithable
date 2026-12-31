import type { ChildProcess, SpawnOptions } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { runDev } from "./dev.js";
import { appAddress, portSaid, wholeLines, withAppAddress } from "./dev-server.js";

// `smithable run` with a real Vite and real servers beside it. Only the browser is not opened: the
// address it was to open is noted.
const seen = vi.hoisted(() => ({ opened: [] as string[], servers: [] as ChildProcess[] }));
vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  return {
    ...real,
    spawn: (command: string, args: string[], options: SpawnOptions) => {
      if (command !== "pnpm") {
        seen.opened.push(args.at(-1) ?? "");
        return real.spawn(process.execPath, ["-e", ""], { stdio: "ignore" });
      }
      // In a group of its own, so that the test can stop pnpm and the Vite under it.
      const server = real.spawn(command, args, { ...options, detached: true });
      seen.servers.push(server);
      return server;
    },
  };
});
vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generateStandalone: () => 0,
}));

let dir = "";
let port = 0;
const others: Server[] = [];

beforeEach(async () => {
  seen.opened.length = 0;
  vi.stubEnv("BETTER_AUTH_URL", undefined);
  dir = realpathSync(mkdtempSync(join(tmpdir(), "dev-run-")));
  // Ask the system for a free port instead of guessing one another test may already use.
  const probe = await listen("127.0.0.1", 0);
  port = (probe.address() as { port: number }).port;
  await new Promise<void>((done) => probe.close(() => done()));
  // Vitest's own Vite: the repository has no other.
  const vite = dirname(
    createRequire(createRequire(import.meta.url).resolve("vitest/package.json")).resolve(
      "vite/package.json",
    ),
  );
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  symlinkSync(join(vite, "bin/vite.js"), join(dir, "node_modules/.bin/vite"));
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({ name: "app", private: true, scripts: { dev: `vite dev --port ${port}` } }),
  );
  writeFileSync(
    join(dir, "vite.config.mjs"),
    `import { writeFileSync } from "node:fs";
writeFileSync("vite.pid", String(process.pid));
export default { plugins: [{ name: "app", configureServer: (server) => {
  server.middlewares.use((req, res) =>
    res.end(req.url === "/address" ? String(process.env.BETTER_AUTH_URL) : "the app"));
} }] };
`,
  );
});

afterEach(async () => {
  vi.unstubAllEnvs();
  // pnpm may start Vite in a group of its own, out of reach of the kill below.
  const pid = join(dir, "vite.pid");
  if (existsSync(pid))
    try {
      process.kill(Number(readFileSync(pid, "utf8")), "SIGKILL");
    } catch {}
  for (const server of seen.servers.splice(0)) {
    const ended = new Promise((done) => server.once("exit", done));
    if (server.exitCode !== null || server.signalCode !== null || !server.pid) continue;
    process.kill(-server.pid, "SIGKILL");
    await ended;
  }
  for (const other of others.splice(0)) await new Promise((done) => other.close(done));
  rmSync(dir, { recursive: true, force: true });
});

async function listen(host: string, on: number): Promise<Server> {
  const server = createServer((_, res) => res.end("another program"));
  await new Promise<void>((done, failed) => {
    server.once("error", failed);
    server.listen(on, host, done);
  });
  return server;
}

/** Another program on this address, which answers every question as an app would. */
async function otherProgram(host: string, on: number): Promise<void> {
  others.push(await listen(host, on));
}

/** Runs the app until it is said to be ready; what was said, and the address that was opened. */
async function runUntilReady(): Promise<{ said: string; opened: string }> {
  let said = "";
  const note = (text: string) => {
    said += text;
  };
  void runDev(dir, { out: note, err: note }, true);
  await vi.waitFor(() => expect(said).toContain(" is ready."), { timeout: 40_000, interval: 100 });
  expect(seen.opened).toHaveLength(1);
  return { said, opened: seen.opened[0] ?? "" };
}
const text = async (address: string) => (await fetch(address)).text();

test("the address said and opened answers, though the app listens on one address only", async () => {
  const { said, opened } = await runUntilReady();
  expect(opened).toBe(`http://localhost:${port}`);
  expect(said).toContain(`${opened} is ready.`);
  expect(stripVTControlCharacters(said)).toMatch(new RegExp(`Local:\\s+${opened}/`));
  expect(await text(opened)).toBe("the app");
  await expect(fetch(`http://[::1]:${port}`)).rejects.toThrow();
}, 60_000);

test.each(["127.0.0.1", "::1"])(
  "another program on %s at the app's port is not taken for the app",
  async (host) => {
    await otherProgram(host, port);
    const { said, opened } = await runUntilReady();
    expect(said).toContain(`${opened} is ready.`);
    expect(said).not.toContain(`localhost:${port} is ready.`);
    expect(await text(opened)).toBe("the app");
    // Its sign-in and the links in its mail are on the port it really has.
    expect(await text(`${opened}/address`)).toBe(opened);
    // Whichever loopback address a browser takes localhost for, the other program is not there.
    const on = new URL(opened).port;
    await expect(fetch(`http://[::1]:${on}`)).rejects.toThrow();
  },
  60_000,
);

test("the app is told its own address, and the environment of run itself stays as it was", async () => {
  // A line that is only a comment says nothing.
  writeFileSync(join(dir, ".env"), "# BETTER_AUTH_URL=https://app.example.test\n");
  // Nor does what the compose target gives the published app alone.
  writeFileSync(join(dir, ".env.compose.local"), "BETTER_AUTH_URL=https://app.example.test\n");
  const { opened } = await runUntilReady();
  expect(await text(`${opened}/address`)).toBe(`http://localhost:${port}`);
  expect(process.env.BETTER_AUTH_URL).toBeUndefined();
}, 60_000);

test("an address the owner set in the environment stays, on another port too", async () => {
  vi.stubEnv("BETTER_AUTH_URL", "https://app.example.test");
  await otherProgram("127.0.0.1", port);
  const { opened } = await runUntilReady();
  expect(opened).not.toBe(`http://localhost:${port}`);
  expect(await text(`${opened}/address`)).toBe("https://app.example.test");
}, 60_000);

test.each([
  [".env", "BETTER_AUTH_URL="],
  [".env.local", "export BETTER_AUTH_URL = "],
  [".env.development", "BETTER_AUTH_URL: "],
  [".env.development.local", "BETTER_AUTH_URL="],
])(
  "an address the owner set in %s (%s) is not passed over",
  async (name, set) => {
    writeFileSync(join(dir, name), `# the tunnel\n${set}https://app.example.test\n`);
    const { opened } = await runUntilReady();
    // This Vite does not read the file into its environment, as a generated app's does: nothing
    // was passed that would win over it.
    expect(await text(`${opened}/address`)).toBe("undefined");
  },
  60_000,
);

test("with another program on ::1 that Vite did not see, the server's own address is given", async () => {
  expect(await appAddress(port)).toBe(`http://localhost:${port}`);
  await otherProgram("::1", port);
  expect(await appAddress(port)).toBe(`http://127.0.0.1:${port}`);
  const line = `  ➜  Local:   http://127.0.0.1:${port}/\n`;
  expect(withAppAddress(line, await appAddress(port))).toBe(line);
});

test("the address is taken from a whole line, wherever the output is cut", async () => {
  const line = "  ➜  Local:   http://127.0.0.1:30127/\n";
  const banner = `\n  VITE  ready in 9 ms\n\n${line}  ➜  press h`;
  for (let cut = 0; cut <= banner.length; cut++) {
    const pieces = (async function* () {
      yield banner.slice(0, cut);
      yield banner.slice(cut);
    })();
    const said: string[] = [];
    for await (const lines of wholeLines(pieces)) said.push(lines);
    expect(said.join("")).toBe(banner);
    expect(said.map(portSaid).filter((found) => found !== undefined)).toEqual([30127]);
    expect(said.map((lines) => withAppAddress(lines)).join("")).toContain("localhost:30127/");
  }
});

test("run takes the port of a server whose output comes in pieces", async () => {
  // Vite's own write, one character at a time.
  writeFileSync(
    join(dir, "pieces.cjs"),
    `const write = process.stdout.write.bind(process.stdout);
process.stdout.write = (said, ...rest) => {
  for (const c of String(said)) require("node:fs").writeSync(1, c);
  return write("", ...rest);
};
`,
  );
  writeFileSync(
    join(dir, "package.json"),
    JSON.stringify({
      name: "app",
      private: true,
      scripts: { dev: `node -r ./pieces.cjs node_modules/.bin/vite dev --port ${port}` },
    }),
  );
  const { said, opened } = await runUntilReady();
  expect(opened).toBe(`http://localhost:${port}`);
  expect(stripVTControlCharacters(said)).toMatch(new RegExp(`Local:\\s+${opened}/`));
}, 60_000);

test("the port is read from the server's own line, in colour or not", () => {
  expect(portSaid("  ➜  Local:   http://127.0.0.1:3001/\n")).toBe(3001);
  expect(
    portSaid("\x1b[1mLocal\x1b[22m:   \x1b[36mhttp://127.0.0.1:\x1b[1m3001\x1b[22m/\x1b[39m\n"),
  ).toBe(3001);
  expect(portSaid("Port 3000 is in use, trying another one...\n")).toBeUndefined();
});
