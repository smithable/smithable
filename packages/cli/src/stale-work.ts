import { lstatSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { git } from "./git.js";
import { BUILDING, copyable, MOVING, PREPARED } from "./new-build-files.js";

const oneDay = 24 * 60 * 60 * 1000;
const scratchName =
  /^smithable-(?:coder|kept|runtime(?:-undo)?|undo|staged|theme-lab)-([1-9][0-9]*)-[a-zA-Z0-9]{6}$/;

export const scratchPrefix = (prefix: string): string => `${prefix}${process.pid}-`;

function processGone(pid: number): boolean {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return false;
  } catch (error) {
    return (error as NodeJS.ErrnoException).code === "ESRCH";
  }
}

/** Only sweep our own dated scratch folders. A failed cleanup can be retried on the next start. */
export function sweepScratch(root = tmpdir(), now = Date.now()): void {
  let names: string[];
  try {
    names = readdirSync(root);
  } catch {
    return;
  }
  const uid = process.getuid?.();
  for (const name of names) {
    const match = scratchName.exec(name);
    if (!match) continue;
    const path = join(root, name);
    try {
      const stat = lstatSync(path);
      if (
        stat.isDirectory() &&
        (uid === undefined || stat.uid === uid) &&
        now - stat.mtimeMs > oneDay &&
        processGone(Number(match[1]))
      )
        rmSync(path, { recursive: true, force: true });
    } catch {}
  }
}

/** How long a stopped website build's model answers can be used (website-answers.ts). */
export const SAVED_ANSWERS_LIFE_MS = oneDay;

export const savedAnswersRoot = () =>
  join(process.env.XDG_CACHE_HOME || join(homedir(), ".cache"), "smithable", "website-answers");

/** A file's text, only when it is an ordinary file of this user's. */
export function privateText(path: string): string {
  const stat = lstatSync(path);
  if (!stat.isFile() || (process.getuid && stat.uid !== process.getuid()) || stat.size > 4 << 20)
    throw new Error("Not a saved answer.");
  return readFileSync(path, "utf8");
}

/** Removes every saved run past its life, whatever else is wrong with it, but the one being retried. */
export function sweepSavedAnswers(now = Date.now(), retried?: string): void {
  try {
    const dir = savedAnswersRoot();
    const top = lstatSync(dir);
    // A link or another user's folder is not ours to delete from.
    if (!top.isDirectory() || (process.getuid && top.uid !== process.getuid())) return;
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name === retried) continue;
      const run = join(dir, entry.name);
      try {
        let made: number;
        try {
          made = Number(JSON.parse(privateText(join(run, "run.json"))).createdAt);
        } catch {
          made = lstatSync(run).mtimeMs;
        }
        if (!(now - made < SAVED_ANSWERS_LIFE_MS && made <= now + 60_000))
          rmSync(run, { recursive: true, force: true });
      } catch {
        // Another command may have removed it; the rest are still looked at.
      }
    }
  } catch {}
}

/** Record which prepared entries may have moved before the build could be interrupted. */
export function markBuild(at: string): void {
  const dir = dirname(at);
  const prepared = PREPARED.filter((name) => {
    const path = join(dir, name);
    return lstatSync(path, { throwIfNoEntry: false }) && copyable(path);
  });
  // This name is already ignored by generated projects' Git configuration.
  writeFileSync(join(at, BUILDING), JSON.stringify({ pid: process.pid, prepared }), {
    flag: "wx",
    mode: 0o600,
  });
}

/** Recover a build only before its final move, and only while holding the build setup lock. */
export function recoverBuild(at: string): boolean {
  const stat = lstatSync(at, { throwIfNoEntry: false });
  if (!stat) return true;
  const uid = process.getuid?.();
  const marker = join(at, BUILDING);
  if (!stat.isDirectory() || (uid !== undefined && stat.uid !== uid)) return false;
  if (lstatSync(join(at, MOVING), { throwIfNoEntry: false })) return false;
  const record = lstatSync(marker, { throwIfNoEntry: false });
  if (!record?.isFile() || (uid !== undefined && (record.uid !== uid || record.mode & 0o022)))
    return false;
  let owner: { pid?: number; prepared?: unknown };
  try {
    owner = JSON.parse(readFileSync(marker, "utf8"));
  } catch {
    return false;
  }
  if (!owner || !processGone(owner.pid ?? 0) || !Array.isArray(owner.prepared)) return false;
  const { prepared } = owner;
  const moved = PREPARED.filter(
    (name) => prepared.includes(name) && lstatSync(join(at, name), { throwIfNoEntry: false }),
  );
  for (const name of moved) {
    const from = join(at, name);
    const to = join(dirname(at), name);
    const entry = lstatSync(from);
    if (name === "node_modules" ? !entry.isDirectory() : !entry.isFile()) return false;
    if (lstatSync(to, { throwIfNoEntry: false })) return false;
  }
  for (const name of moved) renameSync(join(at, name), join(dirname(at), name));
  rmSync(at, { recursive: true, force: true });
  return true;
}

/** Recovery copies are bounded per kind. Keep the just-written ref even for equal timestamps. */
export function pruneRecoveryRefs(dir: string, kept: string): void {
  const group = kept.slice(0, kept.lastIndexOf("/") + 1);
  const list = git(dir, [
    "for-each-ref",
    "--sort=-refname",
    "--sort=-committerdate",
    "--format=%(refname) %(objectname)",
    group,
  ]);
  if (!list.ok) return;
  const drop = list.out
    .split("\n")
    .filter((line) => line.startsWith(group) && !line.startsWith(`${kept} `))
    .slice(19);
  if (drop.length)
    git(
      dir,
      ["update-ref", "--no-deref", "--stdin"],
      undefined,
      Buffer.from(drop.map((line) => `delete ${line}\n`).join("")),
    );
}
