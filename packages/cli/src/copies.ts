import { createHash } from "node:crypto";
import { statSync } from "node:fs";
import { join } from "node:path";
import { treeText } from "./secrets.js";

/** The parts of the generation record that say what a copy of one's own was made from. */
interface Originals {
  files: Record<string, string>;
  /** A customized page's file and the hash of the page Smithable would write there now. */
  copies?: Record<string, string>;
}

const KIT = "src/kit/";
const KIT_COPY = "src/custom/components/";

/** A file of the project's own; `text` is undefined when it cannot be read, which stops nothing. */
export function ownFile(path: string): { text?: string } | undefined {
  try {
    if (!statSync(path).isFile()) return undefined;
  } catch {
    return undefined;
  }
  try {
    return { text: treeText(path) };
  } catch {
    return {};
  }
}

const sha = (text: string) => createHash("sha256").update(text).digest("hex");

/**
 * What an update changed under a copy of one's own, a line each (rule 5: the copy stays as it is).
 * Pages made one's own, and kit files copied to src/custom/components/ under their own names. A copy
 * that already is what Smithable writes now is not spoken of.
 */
export function copiesBehind(dir: string, before: Originals, after: Originals): string[] {
  const lines: string[] = [];
  const say = (copy: string, now: string | undefined, line: string) => {
    const file = ownFile(join(dir, copy));
    // A copy that cannot be read is named: nothing says it is current.
    if (file && (!now || file.text === undefined || sha(file.text) !== now)) lines.push(line);
  };
  for (const [copy, now] of Object.entries(after.copies ?? {})) {
    const was = before.copies?.[copy];
    if (!was)
      say(
        copy,
        now,
        `${copy} is your own copy of a page, from before Smithable noted what a copy was made from: whether an update has changed that page cannot be told. Later updates are reported.`,
      );
    else if (was !== now)
      say(
        copy,
        now,
        `${copy} is your own copy of a page. The page Smithable writes there is different after this update, and your copy was not changed.`,
      );
  }
  for (const copy of Object.keys(before.copies ?? {}))
    if (!after.copies?.[copy])
      say(
        copy,
        undefined,
        `${copy} is your own copy of a page that Smithable no longer writes after this update. Your copy was not changed.`,
      );
  for (const [kit, was] of Object.entries(before.files)) {
    if (!kit.startsWith(KIT) || after.files[kit] === was) continue;
    const copy = `${KIT_COPY}${kit.slice(KIT.length)}`;
    const now = after.files[kit];
    say(
      copy,
      now,
      now
        ? `${kit} changed in this update. Your ${copy} was not changed: compare the two.`
        : `${kit} is no longer written after this update. Your ${copy} was not changed.`,
    );
  }
  return lines;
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
