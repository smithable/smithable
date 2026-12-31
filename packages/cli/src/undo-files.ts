// What a change wrote beside the managed files (managed.ts): its pictures go back with its words
// when it is undone later and come again when it is redone, and a change of which nothing goes back
// says so.
import { existsSync } from "node:fs";
import { join } from "node:path";
import { isDeepStrictEqual } from "node:util";
import type { ImportedRows } from "./database.js";
import { git, gitRead } from "./git.js";
import { isManaged, showAt } from "./managed.js";
import { creditsText, type PictureRecords, readRecords, recordsText } from "./picture-style.js";
import { WEBSITE_ASSETS } from "./website-assets.js";

const IMAGES = "public/images/";
const RECORDS = `${IMAGES}pictures.json`;
const CREDITS = `${IMAGES}CREDITS.md`;
/** More than any picture or film a project keeps. */
const LARGEST = 64 * 1024 * 1024;

/** The paths a change wrote, with each file's blob before it and after it; none is undefined. */
function writtenBy(dir: string, sha: string) {
  const { out } = gitRead(dir, ["diff-tree", "--no-commit-id", "-r", "--root", "-z", sha]);
  const parts = out.split("\0");
  const blob = (id = "") => (/^0+$/.test(id) ? undefined : id);
  return Array.from({ length: Math.floor(parts.length / 2) }, (_, i) => {
    const [, , before, after] = (parts[2 * i] ?? "").split(" ");
    return { path: parts[2 * i + 1] ?? "", before: blob(before), after: blob(after) };
  });
}

/**
 * The pictures one change wrote, as they were before it: those it replaced or took away with their
 * bytes, those it brought as null, and their entries in pictures.json, CREDITS.md and the website's list. A brought one
 * stays while the project's `texts`, as they are after the undo, still name it. A picture that was
 * replaced again since is a conflict. The folder is clean, so HEAD is what is there.
 */
export function revertedPictures(
  dir: string,
  sha: string,
  texts: string[],
): { files: { path: string; bytes: Uint8Array | null }[] } | { conflict: string } {
  const files: { path: string; bytes: Uint8Array | null }[] = [];
  for (const { path, now, before, after } of picturesOf(dir, sha)) {
    if (now === before) continue;
    if (now !== after) return { conflict: path };
    if (before) {
      const old = gitRead(dir, ["cat-file", "blob", before], LARGEST);
      if (!old.ok) return { conflict: path };
      files.push({ path, bytes: old.bytes });
    } else if (!names(path).some((name) => texts.some((text) => text.includes(name))))
      files.push({ path, bytes: null });
  }
  if (!files.length) return { files };
  files.push(
    ...recordsMoved(dir, sha, `${sha}^`, (key) => files.some((f) => f.path === IMAGES + key)),
  );
  // The list of the website's pictures names each file, so it goes back with them.
  const [was, left] = [`${sha}^`, sha].map((rev) => showAt(dir, rev, WEBSITE_ASSETS));
  if (was !== left) {
    if (showAt(dir, "HEAD", WEBSITE_ASSETS) !== left) return { conflict: WEBSITE_ASSETS };
    files.push({ path: WEBSITE_ASSETS, bytes: typeof was === "string" ? Buffer.from(was) : null });
  }
  return { files };
}

/**
 * The pictures one undone change wrote, to be written again with it: their bytes from its own
 * commit, and their entries in pictures.json and CREDITS.md. One that is there as the change left it
 * is passed over; one that is there as something else since is a conflict.
 */
export function broughtPictures(
  dir: string,
  sha: string,
): { files: { path: string; bytes: Buffer; fresh?: boolean }[] } | { conflict: string } {
  const files: { path: string; bytes: Buffer; fresh?: boolean }[] = [];
  for (const { path, now, before, after } of picturesOf(dir, sha)) {
    if (!after || now === after) continue;
    const { ok, bytes } = gitRead(dir, ["cat-file", "blob", after], LARGEST);
    if (now !== before || !ok) return { conflict: path };
    files.push({ path, bytes, ...(now ? {} : { fresh: true }) });
  }
  for (const { path, bytes } of recordsMoved(dir, `${sha}^`, sha, () => true))
    if (bytes) files.push({ path, bytes });
  return { files };
}

/** The pictures a change wrote, with each one's blob before it, after it and now. */
const picturesOf = (dir: string, sha: string) =>
  writtenBy(dir, sha)
    .filter(({ path }) => path.startsWith(IMAGES) && path !== RECORDS && path !== CREDITS)
    .map((file) => ({
      ...file,
      now: git(dir, ["rev-parse", "--verify", "-q", `HEAD:${file.path}`]).out || undefined,
    }));

/**
 * pictures.json and CREDITS.md with the entries that are as they are at `from` made as they are at
 * `to`; an entry that is another since stays. Nothing when no entry changes.
 */
function recordsMoved(
  dir: string,
  from: string,
  to: string,
  moves: (key: string) => boolean,
): { path: string; bytes: Buffer | null }[] {
  const read = (rev: string): PictureRecords => {
    try {
      return JSON.parse(showAt(dir, rev, RECORDS) ?? "{}");
    } catch {
      return {};
    }
  };
  const [old, next] = [read(from), read(to)];
  const records = readRecords(dir);
  const was = JSON.stringify(records);
  for (const key of Object.keys({ ...old, ...next }).filter(moves)) {
    if (!isDeepStrictEqual(records[key], old[key])) continue;
    const entry = next[key];
    if (entry) records[key] = entry;
    else delete records[key];
  }
  if (JSON.stringify(records) === was) return [];
  const credits = creditsText(records);
  return [
    { path: RECORDS, bytes: Buffer.from(recordsText(records)) },
    ...(credits || existsSync(join(dir, CREDITS))
      ? [{ path: CREDITS, bytes: credits ? Buffer.from(credits) : null }]
      : []),
  ];
}

/** The names a text may have a picture by: a smaller copy (hero-640.webp) goes with its whole one. */
function names(path: string): string[] {
  const name = path.slice(IMAGES.length);
  return [name, name.replace(/-\d+(\.\w+)$/, "$1")];
}

/**
 * Why nothing of an earlier change can be taken back, in words that say what to do instead: its
 * records or its own code stay, or a later change took it back already.
 */
export function nothingBack(
  dir: string,
  change: { sha: string; op?: string; imported?: ImportedRows },
): string {
  if (change.imported || change.op === "importRecords")
    return `the records it added stay. Delete them in the app${change.imported ? `, in its list of ${change.imported.table.replaceAll("_", " ")}` : ""}.`;
  const paths = writtenBy(dir, change.sha).map((f) => f.path);
  if (paths.some(isManaged)) return "nothing of it is left to take back.";
  const own = paths.filter((p) => p.startsWith("src/custom/"));
  const newest = "undo the changes after it first, the newest first";
  if (own.length)
    return `it wrote only the app's own code (${own.slice(0, 3).join(", ")}${own.length > 3 ? ` and ${own.length - 3} more` : ""}), which stays when an earlier change is undone. Change it there, or ${newest}.`;
  return `it changed nothing in the spec. To take it back, ${newest}.`;
}
