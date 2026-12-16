import { connect } from "node:net";
import { stripVTControlCharacters } from "node:util";

/**
 * Where an app's dev server listens when nobody chose a host. It is given, not left to Vite: where
 * the machine's only IPv6 address is its loopback (a Docker container), Vite takes `localhost` as
 * ::1 and Node's fetch takes it as 127.0.0.1, so a server that is ready never answers. The app's
 * address stays http://localhost, which its sign-in and its cookies are bound to.
 */
export const DEV_HOST = "127.0.0.1";

/** Vite's arguments for an app's dev server: on this port or none, and on the host when one was chosen. */
export const devServerArgs = (
  port: number,
  { host = DEV_HOST, config }: { host?: string | undefined; config?: string } = {},
): string[] => [
  "dev",
  ...(config ? ["--config", config] : []),
  "--port",
  String(port),
  "--strictPort",
  "--host",
  host,
];

/**
 * What the dev server says, with its address as the app's own: Vite names the host it was given
 * ("Local: http://127.0.0.1:3000/"), and a person who opened that would not be on the address their
 * sign-in belongs to.
 */
export const withAppAddress = (said: string, address = "http://localhost"): string =>
  said.replace(/(Local.*\/\/)127\.0\.0\.1(?=:)/g, `$1${new URL(address).hostname}`);

/** The port a dev server on DEV_HOST says it listens on, when these lines of it say so. */
export function portSaid(said: string): number | undefined {
  const port = /Local:\s+http:\/\/127\.0\.0\.1:(\d+)/.exec(stripVTControlCharacters(said))?.[1];
  return port === undefined ? undefined : Number(port);
}

/**
 * The address to open for a dev server that listens on DEV_HOST: localhost, unless another program
 * has the same port on ::1. A browser may take localhost for that one, so the server's own address
 * is given then. (Vite looks for such a program itself, but not every system tells it.)
 */
export async function appAddress(port: number): Promise<string> {
  const other = await new Promise<boolean>((resolve) => {
    const asked = connect({ port, host: "::1", timeout: 1000 });
    const answer = (taken: boolean) => {
      asked.destroy();
      resolve(taken);
    };
    asked.once("connect", () => answer(true));
    asked.once("timeout", () => answer(false));
    asked.once("error", () => answer(false));
  });
  return `http://${other ? DEV_HOST : "localhost"}:${port}`;
}
