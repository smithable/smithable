import type { Readable } from "node:stream";
import { stripVTControlCharacters } from "node:util";
import { answersOnIpv6, DEV_HOST } from "./io.js";

/** What a program says, in whole lines: its output comes in pieces that may end inside an address. */
export async function* wholeLines(pieces: AsyncIterable<string>): AsyncGenerator<string> {
  let rest = "";
  try {
    for await (const piece of pieces) {
      rest += piece;
      const end = rest.lastIndexOf("\n") + 1;
      if (end) yield rest.slice(0, end);
      rest = rest.slice(end);
    }
  } catch {
    // The program went away in the middle of its output: what came is still said.
  }
  if (rest) yield rest;
}

/**
 * What the dev server says, with its address as the app's own: Vite names the host it was given
 * ("Local: http://127.0.0.1:3000/"), and a person who opened that would not be on the address their
 * sign-in belongs to.
 */
export const withAppAddress = (said: string, address = "http://localhost"): string =>
  said.replace(/(Local.*\/\/)127\.0\.0\.1(?=:)/g, `$1${new URL(address).hostname}`);

/** Says what a dev server on DEV_HOST says, with its address as the app's own. */
export async function sayAsApp(output: Readable | null, say: (said: string) => void) {
  if (output)
    for await (const said of wholeLines(output.setEncoding("utf8"))) say(withAppAddress(said));
}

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
