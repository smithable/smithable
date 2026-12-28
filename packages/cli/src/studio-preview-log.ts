import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * A dev server line about a module the project no longer has, within ten seconds of the app being
 * replaced: the old app's route tree asked for it while the files were exchanged ("Failed to load
 * url /src/generated/item.ts"), so it is about the app that was there, not this one.
 */
export function oldAppEcho(
  line: string,
  dir: string,
  replacedAt: number,
  now = Date.now(),
): boolean {
  if (!replacedAt || now - replacedAt > 10_000) return false;
  const path = /Failed to load url (\/src\/[^\s?]+)/.exec(line)?.[1];
  return path !== undefined && !existsSync(join(dir, path));
}
