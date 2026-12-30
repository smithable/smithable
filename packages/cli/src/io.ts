import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { connect, createServer, type Server } from "node:net";
import { join, resolve } from "node:path";
import { lapped, marked } from "./change-timing.js";
import { childOptions } from "./secrets.js";

/** Where commands write their output; tests capture it. */
export interface Io {
  out(text: string): void;
  err(text: string): void;
}

export const processIo: Io = {
  out: (text) => process.stdout.write(text),
  err: (text) => process.stderr.write(text),
};

/**
 * Where child processes write. The MCP server speaks JSON-RPC on stdout, so there they
 * write to stderr and never read stdin.
 */
let childStdio: "inherit" | ["ignore", 2, 2] = "inherit";

export function keepStdoutForProtocol(): void {
  childStdio = ["ignore", 2, 2];
}

/**
 * The command for one of the app's own tools (drizzle-kit, tsr, tsx, vite): its binary in
 * node_modules/.bin, run directly. `pnpm exec` would start pnpm and check the dependencies
 * first, which costs about 1.5 s per call in a sandboxed hosted workspace. On Windows, and
 * before the first install, through pnpm.
 */
export function tool(dir: string, name: string, args: string[]): [string, string[]] {
  const bin = join(resolve(dir), "node_modules", ".bin", name);
  return process.platform !== "win32" && existsSync(bin)
    ? [bin, args]
    : ["pnpm", ["exec", name, ...args]];
}

/** Where an app's dev server listens when nobody chose a host. The address shown stays http://localhost, which sign-in and cookies are bound to. */
export const DEV_HOST = "127.0.0.1";

/** Holds a dev server to one port and one host. */
export const fixedPort = (port: number, host = DEV_HOST): string[] => [
  "--port",
  String(port),
  "--strictPort",
  "--host",
  host,
];

/**
 * The command for the app's dev server on a fixed port. It always gets a host, 127.0.0.1 unless one
 * is asked for: where the machine's only IPv6 address is its loopback (a Docker container), Vite
 * takes `localhost` as ::1 and Node's fetch takes it as 127.0.0.1, so a ready server never answers.
 */
export function devServer(
  dir: string,
  port: number,
  { config, host = DEV_HOST }: { config?: string | undefined; host?: string | undefined } = {},
): [string, string[]] {
  return tool(dir, "vite", [
    "dev",
    ...(config ? ["--config", config] : []),
    // The port first: scripts/test-studio.mjs finds the preview's process by its config and port.
    ...fixedPort(port, host),
  ]);
}

/** Whether a process's arguments are those of a dev server started by devServer: vite, one port. */
export const isDevServerCommand = (args: string[]) =>
  args.includes("--strictPort") && args.some((arg) => /(^|\/)vite(\.js)?$/.test(arg));

/**
 * Whether another program answers on the port at ::1. The dev server listens on 127.0.0.1 and does
 * not notice it, but a browser may take `localhost` there: the user would see that program.
 */
export const answersOnIpv6 = (port: number) =>
  new Promise<boolean>((done) => {
    const socket = connect({ host: "::1", port, timeout: 1000 });
    const end = (answers: boolean) => {
      socket.destroy();
      done(answers);
    };
    socket.once("connect", () => end(true));
    socket.once("timeout", () => end(false));
    socket.once("error", () => end(false));
  });
export const portTaken = (port: number) =>
  `Port ${port} is taken by another program. Stop it, or give another --port.\n`;

/** Has the server listen, and answers why it cannot, in one line, when it cannot. */
export const listening = (server: Server, port: number, host: string) =>
  new Promise<string | undefined>((done) => {
    const failed = (error: NodeJS.ErrnoException) =>
      done(
        error.code === "EADDRINUSE"
          ? portTaken(port)
          : `Port ${port} cannot be used: ${error.message}.\n`,
      );
    server.once("error", failed).listen(port, host, () => {
      server.off("error", failed);
      done(undefined);
    });
  });

/**
 * Why a server of ours cannot have the port on this machine's own addresses, or undefined when it
 * can. With `patience`, a taken port gets that many milliseconds to become free.
 */
export async function portFault(port: number, patience = 0): Promise<string | undefined> {
  const until = Date.now() + patience;
  for (;;) {
    const probe = createServer();
    const fault = (await answersOnIpv6(port))
      ? portTaken(port)
      : await listening(probe, port, DEV_HOST);
    if (probe.listening) await new Promise((closed) => probe.close(closed));
    if (!fault || Date.now() >= until) return fault;
    await new Promise((r) => setTimeout(r, 200));
  }
}

/**
 * With SMITHABLE_TIMINGS set, how long each step since the last took, on stderr: for finding
 * where an operation spends its time (e.g. in a sandboxed hosted workspace).
 */
let lapStart = Date.now();
export function lap(step: string): void {
  if (!process.env.SMITHABLE_TIMINGS) return;
  const ms = lapped(step) ?? Date.now() - lapStart;
  process.stderr.write(`[time] ${step}: ${ms} ms\n`);
  lapStart = Date.now();
}
/** Starts the clock again: the first step of a new piece of work is not the wait before it. */
export function lapFrom(): void {
  lapStart = Date.now();
  marked(lapStart);
}
/** One line beside the timings (why a step ran), with SMITHABLE_TIMINGS set. */
export function note(line: string): void {
  if (process.env.SMITHABLE_TIMINGS) process.stderr.write(`[time] ${line}\n`);
}
/** One timing of its own, beside the laps (e.g. how long the preview took to answer). */
export function timed(what: string, since: number): void {
  if (process.env.SMITHABLE_TIMINGS)
    process.stderr.write(`[time] ${what}: ${Date.now() - since} ms\n`);
}

/**
 * How a command runs. On Windows pnpm and npx are .cmd files, which need cmd.exe: the command is
 * a plain name, each argument is quoted for cmd, and one cmd would read as more than text (a
 * quote, a percent sign, a new line) is refused rather than run. Elsewhere there is no shell.
 */
function spawned(command: string, args: string[]): [string, string[], { shell?: boolean }] {
  if (process.platform !== "win32") return [command, args, {}];
  if (!/^[a-zA-Z0-9._-]+$/.test(command)) throw new Error(`Not a command name: ${command}`);
  const odd = args.find((a) => /["%\r\n]/.test(a));
  if (odd !== undefined) throw new Error(`Windows' shell would not read this as text: ${odd}`);
  // Backslashes before the closing quote are doubled, or the quote would be read as text.
  const quoted = args.map((a) =>
    a === "" || /[\s&|<>^()!,;=]/.test(a) ? `"${a.replace(/(\\+)$/, "$1$1")}"` : a,
  );
  return [command, quoted, { shell: true }];
}

/**
 * Like execQuiet, with more environment for the child (on top of childOptions(), as exec does).
 * Its own function so that execQuiet's approved call stays exactly as the spawn guard has it.
 */
export function execQuietWith(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv,
): number {
  const [run, given, shell] = spawned(command, args);
  const result = spawnSync(run, given, {
    cwd,
    encoding: "utf8",
    ...shell,
    ...childOptions(process.env, env),
  });
  if (result.status !== 0) process.stderr.write(`${result.stdout ?? ""}${result.stderr ?? ""}`);
  return result.status ?? 1;
}

/** Runs a command with more environment, and gives back what it printed. */
export function execSaid(
  command: string,
  args: string[],
  cwd: string,
  env: NodeJS.ProcessEnv = {},
): { code: number; said: string } {
  const [run, given, shell] = spawned(command, args);
  const result = spawnSync(run, given, {
    cwd,
    encoding: "utf8",
    ...shell,
    ...childOptions(process.env, env),
  });
  return { code: result.status ?? 1, said: `${result.stdout ?? ""}${result.stderr ?? ""}` };
}

/** drizzle-kit's question without a terminal: it does nothing, and still exits with 0. */
const UNASKED = "Interactive prompts require a TTY";

/** Runs a command and shows its output only when it fails (a tool that talks while it works). */
export function execQuiet(command: string, args: string[], cwd: string): number {
  const [run, given, shell] = spawned(command, args);
  const result = spawnSync(run, given, { ...childOptions(), cwd, encoding: "utf8", ...shell });
  const said = `${result.stdout ?? ""}${result.stderr ?? ""}`;
  const code = said.includes(UNASKED) ? 1 : (result.status ?? 1);
  if (code !== 0) process.stderr.write(said);
  return code;
}

/** Runs a command with inherited output. Returns its exit code. */
export function exec(
  command: string,
  args: string[],
  cwd: string,
  env?: NodeJS.ProcessEnv,
): number {
  const [run, given, shell] = spawned(command, args);
  const result = spawnSync(run, given, {
    cwd,
    stdio: childStdio,
    ...shell,
    ...childOptions(process.env, env),
  });
  return result.status ?? 1;
}
