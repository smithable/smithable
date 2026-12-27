import { existsSync } from "node:fs";
import { join } from "node:path";

/** The parts of the generation record that say what a copy of one's own was made from. */
interface Originals {
  files: Record<string, string>;
  /** A customized page's file and the hash of the page Smithable would write there now. */
  copies?: Record<string, string>;
}

const KIT_COPY = "src/custom/components/";

/**
 * What an update changed under a copy of one's own, a line each (rule 5: the copy stays as it is,
 * so it does not get the change). Pages made one's own, and kit files copied to
 * src/custom/components/ under their own names.
 */
export function copiesBehind(dir: string, before: Originals, after: Originals): string[] {
  const changed = (old?: string, now?: string) => Boolean(old && now && old !== now);
  const pages = Object.entries(after.copies ?? {})
    .filter(([path, hash]) => changed(before.copies?.[path], hash))
    .map(
      ([path]) =>
        `${path} is your own copy of a page: this update changed the page Smithable writes, and your copy does not have the change.`,
    );
  const kit = Object.entries(after.files)
    .filter(([path, hash]) => path.startsWith("src/kit/") && changed(before.files[path], hash))
    .map(([path]) => [path, `${KIT_COPY}${path.slice("src/kit/".length)}`] as const)
    .filter(([, copy]) => existsSync(join(dir, copy)))
    .map(
      ([path, copy]) =>
        `${path} changed in this update, and your ${copy} does not have the change.`,
    );
  return [...pages, ...kit];
}

/** The lines of an ignore file that a new app has and this one lacks. */
export function linesLacking(own: string, fresh: string): string[] {
  const lines = (text: string) =>
    text
      .split("\n")
      .map((l) => l.trim())
      .filter((l) => l && !l.startsWith("#"));
  const has = new Set(lines(own));
  return lines(fresh).filter((l) => !has.has(l));
}
