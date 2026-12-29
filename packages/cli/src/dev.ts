import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:net";
import { join } from "node:path";
import { goBackFirst, waitsToGoBack } from "./ask.js";
import { ownedChild } from "./child-shutdown.js";
import { appAddress, portSaid, wholeLines, withAppAddress } from "./dev-server.js";
import { generateStandalone } from "./generate.js";
import { answersOnIpv6, DEV_HOST, fixedPort, type Io } from "./io.js";
import { runtimeDrift } from "./maintenance.js";
import { stillCutOff } from "./op-recovery.js";
import { projectCommand } from "./project-command.js";
import { childOptions } from "./secrets.js";

/**
 * The app's development server's environment, a little lighter (T736: about 70 MB resident and
 * 200 MB at its peak less, measured on the crm starter): two threads for libuv's pool, and a
 * small young generation for V8. A value the person set themselves is kept as it is.
 */
export function devServerEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const options = env.NODE_OPTIONS ?? "";
  return {
    ...env,
    UV_THREADPOOL_SIZE: env.UV_THREADPOOL_SIZE ?? "2",
    NODE_OPTIONS: /--max-semi-space-size/.test(options)
      ? options
      : `${options} --max-semi-space-size=2`.trim(),
  };
}

/**
 * Whether the owner says the app's address themselves: in the environment, or in a file of the
 * project the app reads as it starts for development, in any form Vite takes (`export`, a colon).
 * What `run` passes on would win over the file.
 */
function ownAddress(dir: string): boolean {
  if (process.env.BETTER_AUTH_URL !== undefined) return true;
  return [".env", ".env.local", ".env.development", ".env.development.local"].some((name) => {
    const path = join(dir, name);
    return (
      existsSync(path) && /^\s*(export\s+)?BETTER_AUTH_URL\s*[=:]/m.test(readFileSync(path, "utf8"))
    );
  });
}

/** The app's own port (its dev script's), or the first after it no program has on either loopback. */
async function portFor(dir: string): Promise<number> {
  const { scripts } = JSON.parse(readFileSync(join(dir, "package.json"), "utf8"));
  const free = (port: number) =>
    new Promise<boolean>((done) => {
      const server = createServer().once("error", () => done(false));
      server.listen(port, DEV_HOST, () => server.close(() => done(true)));
    });
  let port = Number(/--port[ =](\d+)/.exec(scripts?.dev ?? "")?.[1]) || 3000;
  while (!(await free(port)) || (await answersOnIpv6(port))) port++;
  return port;
}

/**
 * The port and the address the app is started with. The app takes its sign-in and the links in its
 * mail from its address, so it is told the port it really gets, and holds to it. An owner who says
 * the address keeps it, and the server finds its port as before.
 */
async function placeOf(dir: string): Promise<{ args: string[]; env: NodeJS.ProcessEnv }> {
  if (ownAddress(dir)) return { args: ["--host", DEV_HOST], env: {} };
  const port = await portFor(dir);
  return {
    args: fixedPort(port),
    env: { BETTER_AUTH_URL: `http://localhost:${port}` },
  };
}

/** `smithable run [dir]`: regenerates if needed, starts the dev server and opens the app. */
export async function runDev(dir: string, io: Io, open: boolean, yes = false): Promise<number> {
  const code = await prepareDevApp(dir, io, { asItIs: true, yes });
  if (code !== 0) return code;
  const place = await placeOf(dir);
  const { child: server } = ownedChild((detached) =>
    spawn("pnpm", ["dev", ...place.args], {
      cwd: dir,
      ...childOptions({
        ...devServerEnv(process.env),
        ...place.env,
        // Its lines pass through here, in the colours they would have had on the terminal itself.
        ...(process.stdout.isTTY && !process.env.NO_COLOR ? { FORCE_COLOR: "1" } : {}),
      }),
      detached,
      // The keyboard stays the server's own, for its shortcuts.
      stdio: ["inherit", "pipe", "inherit"],
    }),
  );
  const running = () => server.exitCode === null && server.signalCode === null;
  void passOn(server.stdout.setEncoding("utf8"), io, (port, address) => {
    if (open) void waitThenOpen(io, port, address, running);
  });
  // No status: a signal ended the server, so it did not end well.
  return new Promise((resolve, reject) => {
    server.once("exit", (status) => resolve(status ?? 1));
    server.once("error", reject);
  });
}

/**
 * Passes the server's lines on and says once where it listens. The port is the one the server itself
 * names: it takes the next one when another program has the app's, on either loopback address.
 */
async function passOn(
  output: AsyncIterable<string>,
  io: Io,
  listening: (port: number, address: string) => void,
): Promise<void> {
  let address: string | undefined;
  for await (const said of wholeLines(output)) {
    const port = portSaid(said);
    const first = address === undefined;
    if (port !== undefined) address = await appAddress(port);
    io.out(address === undefined ? said : withAppAddress(said, address));
    if (first && port !== undefined && address !== undefined) listening(port, address);
  }
}

export async function prepareDevApp(
  dir: string,
  io: Io,
  { asItIs = false, yes = false }: { asItIs?: boolean; yes?: boolean } = {},
): Promise<number> {
  const waits = await waitsToGoBack(dir, io);
  if (typeof waits === "number") return waits;
  if (waits) await goBackFirst(dir, io, { yes });
  return projectCommand(dir, io, async (root) => {
    const installed = existsSync(join(root, "node_modules"));
    // Not agreed to, or not possible yet: the records it would take can still be looked at, and
    // nothing is written on top of half a change.
    if (stillCutOff(root)) {
      if (!installed) return 1;
      io.out("The app starts as the interrupted change left it.\n");
      return 0;
    }
    // Only to look at it, nobody has to take an update's files first.
    if (asItIs && installed && runtimeDrift(root).differences.length) {
      io.out(
        'An update to this version of Smithable waits: the app starts as it was last generated. "smithable upgrade" brings it.\n',
      );
      return 0;
    }
    return generateStandalone(root, io, { tools: !installed, force: false });
  });
}

async function waitThenOpen(
  io: Io,
  port: number,
  address: string,
  running: () => boolean,
): Promise<void> {
  for (let attempt = 0; attempt < 60 && running(); attempt++) {
    // Asked where this server listens, so no other program's answer is taken for the app's.
    const ready = await fetch(`http://${DEV_HOST}:${port}/health`, {
      signal: AbortSignal.timeout(5000),
    }).then(
      (answer) => answer.ok,
      () => false,
    );
    if (ready && running()) {
      openBrowser(address);
      io.out(`\n${address} is ready.\n`);
      return;
    }
    await new Promise((r) => setTimeout(r, 500));
  }
}

export function openBrowser(url: string): void {
  const wsl =
    process.platform === "linux" &&
    readFileSync("/proc/version", "utf8").toLowerCase().includes("microsoft");
  const [command, args] =
    process.platform === "darwin"
      ? ["open", [url]]
      : process.platform === "win32" || wsl
        ? ["cmd.exe", ["/c", "start", url]]
        : ["xdg-open", [url]];
  spawn(command, args, { ...childOptions(), stdio: "ignore", detached: true })
    .on("error", () => {})
    .unref();
}
