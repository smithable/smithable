import { createHash } from "node:crypto";
import { existsSync, lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { KEPT_PATH } from "@smithable/core";
import { type Standing, standing } from "./git.js";

/** Include working bytes and the set of theme/translation files, not only Git HEAD. */
export function projectRevision(dir: string, includeHead = true, at?: Standing): string {
  if (!includeHead) return revisionAt(dir, "no-head");
  const { own, head } = at ?? standing(dir);
  return revisionAt(dir, own ? head.out : "no-head");
}

/**
 * Use the current authored sources while comparing a request made before an engine-only commit;
 * `before` holds the text of those that commit wrote in, as they were (undefined for one that was not there).
 */
export function revisionAt(
  dir: string,
  head: string,
  before: Record<string, string | undefined> = {},
): string {
  const hash = createHash("sha256").update(head);
  const digests = sourceDigests(dir);
  for (const [name, text] of Object.entries(before))
    digests[name] = text === undefined ? "missing" : digestOf(Buffer.from(text));
  for (const [name, digest] of Object.entries(digests))
    hash.update(JSON.stringify(name)).update(":").update(digest).update("\n");
  return hash.digest("hex");
}

const digestOf = (bytes: Buffer) =>
  createHash("sha256").update(String(bytes.length)).update(":").update(bytes).digest("hex");

/** Each source file's digest by its path (a missing one is "missing"), sorted; what a change in the revision is of. */
export function sourceDigests(dir: string): Record<string, string> {
  const names = new Set([
    "smithable.yml",
    "smithable.ux.yml",
    "smithable.auth.yml",
    "smithable.content.yml",
    "smithable.context.yml",
    "samples/people.yml",
  ]);
  // Only when there is one, so a revision made before the file existed still reads the same.
  if (existsSync(join(dir, KEPT_PATH))) names.add(KEPT_PATH);
  for (const name of readdirSync(dir))
    if (/^smithable\.content\.[a-z]+\.ya?ml$/.test(name)) names.add(name);
  for (const folder of ["themes", "drawings"]) {
    const at = join(dir, folder);
    if (!existsSync(at)) continue;
    if (!lstatSync(at).isDirectory() || lstatSync(at).isSymbolicLink())
      throw new Error(`The ${folder} folder must be a directory inside this project.`);
    for (const name of readdirSync(at)) if (/\.ya?ml$/.test(name)) names.add(`${folder}/${name}`);
  }
  const digests: Record<string, string> = {};
  for (const name of [...names].sort()) {
    const path = join(dir, name);
    if (!existsSync(path)) {
      digests[name] = "missing";
      continue;
    }
    if (!lstatSync(path).isFile() || lstatSync(path).isSymbolicLink())
      throw new Error(`The source ${name} must be a regular file inside this project.`);
    digests[name] = digestOf(readFileSync(path));
  }
  return digests;
}
