import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { appAddress, portSaid, wholeLines, withAppAddress } from "./dev-server.js";
import { generateStandalone } from "./generate.js";
import { DEV_HOST, type Io } from "./io.js";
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

/** `smithable run [dir]`: regenerates if needed, starts the dev server and opens the app. */
export async function runDev(dir: string, io: Io, open: boolean): Promise<number> {
  const code = await prepareDevApp(dir, io);
  if (code !== 0) return code;
  const server = spawn("pnpm", ["dev", "--host", DEV_HOST], {
    cwd: dir,
    ...childOptions({
      ...devServerEnv(process.env),
      // Its lines pass through here, in the colours they would have had on the terminal itself.
      ...(process.stdout.isTTY && !process.env.NO_COLOR ? { FORCE_COLOR: "1" } : {}),
    }),
    // The keyboard stays the server's own, for its shortcuts.
    stdio: ["inherit", "pipe", "inherit"],
  });
  const running = () => server.exitCode === null && server.signalCode === null;
  void passOn(server.stdout.setEncoding("utf8"), io, (port, address) => {
    if (open) void waitThenOpen(io, port, address, running);
  });
  return new Promise((resolve) => server.on("exit", (status) => resolve(status ?? 0)));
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

export function prepareDevApp(dir: string, io: Io): Promise<number> {
  return projectCommand(dir, io, (root) =>
    generateStandalone(root, io, {
      tools: !existsSync(join(root, "node_modules")),
      force: false,
    }),
  );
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
