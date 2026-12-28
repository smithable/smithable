import type { ChildProcess } from "node:child_process";
import { EventEmitter } from "node:events";
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
  startStudioFixture,
  stopStudioFixture,
  studioPort,
  studioReady,
} from "../../../scripts/studio-test-processes.mjs";
import { withAppAddress } from "./dev-server.js";
import { preview } from "./preview.js";
import { startApp } from "./static.js";
import { themeLab } from "./theme-lab.js";

// A dev server started from this process is noted and has ended at once: only its arguments count
// here. Studio runs as a process of its own below, with a Vite that writes its arguments down.
const started = vi.hoisted(() => [] as { command: string; args: string[] }[]);
vi.mock("node:child_process", async (original) => {
  const real = await original<typeof import("node:child_process")>();
  return {
    ...real,
    spawn: (command: string, args: string[], options: object) => {
      if (args[0] !== "dev") return real.spawn(command, args, options);
      started.push({ command, args });
      const child = Object.assign(new EventEmitter(), {
        exitCode: 1,
        signalCode: null,
        kill: () => true,
      });
      setImmediate(() => child.emit("exit", 1));
      return child;
    },
  };
});
// The app is not generated again first: what matters is how it is started.
vi.mock("./generate.js", async (original) => ({
  ...(await original<typeof import("./generate.js")>()),
  generateStandalone: () => 0,
}));

const root = new URL("../../../", import.meta.url).pathname;
const io = { out: () => {}, err: () => {} };
let dir = "";
let studio: ChildProcess | undefined;

beforeEach(() => {
  started.length = 0;
  dir = realpathSync(mkdtempSync(join(tmpdir(), "dev-server-")));
  for (const name of ["", "auth.", "ux.", "content."])
    cpSync(join(root, `examples/records/smithable.${name}yml`), join(dir, `smithable.${name}yml`));
  mkdirSync(join(dir, "node_modules/.bin"), { recursive: true });
  const vite = join(dir, "node_modules/.bin/vite");
  writeFileSync(
    vite,
    `#!/usr/bin/env node
require("node:fs").writeFileSync("args.json", JSON.stringify(process.argv.slice(2)));
setInterval(() => {}, 1000);
`,
  );
  chmodSync(vite, 0o755);
});

afterEach(async () => {
  try {
    if (studio) await stopStudioFixture(studio, dir);
  } finally {
    studio = undefined;
    rmSync(dir, { recursive: true, force: true });
  }
}, 90_000);

const after = (args: string[], flag: string) =>
  args.flatMap((arg, i) => (arg === flag ? [args[i + 1]] : []));

test.each([
  [
    "smithable preview",
    async () =>
      preview(dir, io, { live: false, fast: false, minutes: 1, port: await studioPort() }),
  ],
  ["smithable static", () => startApp(dir, io)],
  ["the theme lab", async () => themeLab(io, await studioPort(), { app: dir, project: dir })],
])("%s starts the app on 127.0.0.1", async (_, start) => {
  await start();
  expect(started).toHaveLength(1);
  expect(after(started[0]?.args ?? [], "--host")).toEqual(["127.0.0.1"]);
});

test("the server's address is said as the app's, in colour or not; its other lines are left", () => {
  const line = "  ➜  Local:   http://127.0.0.1:4610/\n";
  expect(withAppAddress(line)).toBe("  ➜  Local:   http://localhost:4610/\n");
  const coloured =
    "\x1b[1mLocal\x1b[22m:   \x1b[36mhttp://127.0.0.1:\x1b[1m4610\x1b[22m/\x1b[39m\n";
  expect(withAppAddress(coloured)).toBe(coloured.replace("127.0.0.1", "localhost"));
  const other = "Asked http://127.0.0.1:9000/ for the rates\n";
  expect(withAppAddress(other)).toBe(other);
});

/** The arguments Studio's preview is started with. */
async function studioPreview(...options: string[]): Promise<string[]> {
  const bin = join(root, "packages/cli/dist/bin.js");
  const args = [bin, "studio", dir, "--port", String(await studioPort()), ...options];
  studio = startStudioFixture(args, {
    env: { ...process.env, SMITHABLE_STUDIO_TOKEN: "studio-token-for-the-dev-server-test" },
  });
  const file = join(dir, "args.json");
  await studioReady(studio, () => existsSync(file) && readFileSync(file, "utf8") !== "", 30_000);
  return JSON.parse(readFileSync(file, "utf8")) as string[];
}

test("Studio starts its preview on 127.0.0.1", async () => {
  expect(after(await studioPreview(), "--host")).toEqual(["127.0.0.1"]);
}, 60_000);

test("Studio passes a chosen host on to its preview as it is", async () => {
  expect(after(await studioPreview("--host", "0.0.0.0"), "--host")).toEqual(["0.0.0.0"]);
}, 60_000);
