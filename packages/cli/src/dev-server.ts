import { stripVTControlCharacters } from "node:util";
import { answersOnIpv6, DEV_HOST } from "./io.js";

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
export const appAddress = async (port: number): Promise<string> =>
  `http://${(await answersOnIpv6(port)) ? DEV_HOST : "localhost"}:${port}`;
