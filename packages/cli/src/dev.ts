import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { answersLocally } from "./dev-server.js";
import { generateStandalone } from "./generate.js";
import type { Io } from "./io.js";
import { projectCommand } from "./project-command.js";
import { childOptions } from "./secrets.js";

const PORT = 3000;
const URL = `http://localhost:${PORT}`;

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
  const server = spawn("pnpm", ["dev"], {
    cwd: dir,
    stdio: "inherit",
    ...childOptions(devServerEnv(process.env)),
  });
  if (open) void waitThenOpen(io);
  return new Promise((resolve) => server.on("exit", (status) => resolve(status ?? 0)));
}

export function prepareDevApp(dir: string, io: Io): Promise<number> {
  return projectCommand(dir, io, (root) =>
    generateStandalone(root, io, {
      tools: !existsSync(join(root, "node_modules")),
      force: false,
    }),
  );
}

async function waitThenOpen(io: Io): Promise<void> {
  for (let attempt = 0; attempt < 60; attempt++) {
    // The app's own `dev` script starts it, on whichever address Vite takes localhost for.
    if (await answersLocally(PORT, "/health")) {
      openBrowser(URL);
      io.out(`\n${URL} is ready.\n`);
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
