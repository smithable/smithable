// A change cut off mid-way (the process killed between its first write and its commit, T1996):
// the next change, holding the project's lock, puts the project back as before it, as the cut-off
// change's own rollback would have, and keeps what it put back reachable.
import { createHash, randomInt } from "node:crypto";
import { existsSync, lstatSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { OWN_TIMES, SIGN_IN_ROWS } from "@smithable/adapter-tanstack";
import {
  cutOffName,
  databaseMark,
  databasePath,
  hasSnapshot,
  keepCutOff,
  migratedSince,
  newestCutOff,
  restoreDatabase,
  snapshotRows,
  sweepTrials,
  tellCutOff,
} from "./database.js";
import {
  discardChanges,
  git,
  indexLock,
  OP_MARKER,
  ownRepository,
  trailer,
  uncommitted,
  uncommittedRefusal,
  underWayRefusal,
} from "./git.js";
import { dropImport } from "./import.js";
import type { Io } from "./io.js";
import { agentQuestion, type CutOffQuestion, type OpFlags, type Outcome } from "./op-flags.js";
import { withProjectMutation } from "./project-mutation.js";
import { pruneRecoveryRefs } from "./stale-work.js";
import { changeTree, removeTree } from "./tree-files.js";

export type RuntimeDependencies = "keep" | "present" | "missing";

/** What a change writes before its first write; removed whenever it ends, so only a kill leaves it. */
export interface OpMarker {
  /** The change's id (its database snapshot's name). */
  id: string;
  /** The commit the change started from. */
  base: string;
  /** The branch it was on (empty when detached): another branch at the same commit is not it. */
  branch: string;
  /** The project had no uncommitted changes when it started: recovery needs it. */
  clean: true;
  /** It took a database snapshot. */
  snapshot: boolean;
  /** It was about to write in the database beside its migration, which its tables would not show.
   * Absent in a marker of an earlier version, which did not say. */
  wrote?: boolean;
  /** The tries at putting the database back, the latest last, each written before it does so: the
   * number that is in the database once this one has, and that of the copy made of it before. What
   * is in the database then came after that, and stays. */
  tries?: { mark: number; kept: number }[];
  /** The tree of the commit a theme Apply is about to make on `base` while this waits to go back. */
  next?: string;
  /** It was importing data (its kept file is dropped on rollback). */
  importing: boolean;
  runtime?: RuntimeDependencies;
  /** The runtime commit being reverted. */
  runtimeUndo?: string;
}

/** Inside the repository's own folder, where status, clean and commits never see it. */
function markerPath(dir: string): string | undefined {
  const gitDir = git(dir, ["rev-parse", "--absolute-git-dir"]);
  return gitDir.ok ? join(gitDir.out, OP_MARKER) : undefined;
}

/** Marks a change as begun: only for the project's own repository and a clean tree. */
export function beginOp(
  dir: string,
  marker: Omit<OpMarker, "base" | "branch" | "clean" | "wrote" | "tries" | "next">,
): boolean {
  if (!ownRepository(dir) || uncommitted(dir).length > 0) return false;
  const path = markerPath(dir);
  let at: ReturnType<typeof placeOf>;
  try {
    at = placeOf(dir);
  } catch {
    return false;
  }
  if (!path) return false;
  writeMarker(path, {
    ...marker,
    base: at.head,
    branch: at.branch,
    clean: true,
    wrote: false,
  });
  return true;
}

function writeMarker(path: string, value: OpMarker): void {
  writeFileSync(`${path}.incoming`, JSON.stringify(value));
  renameSync(`${path}.incoming`, path);
}

/**
 * The marker from the commit a theme Apply made while the change waited, known by its parent and its
 * tree, both written down before it. One a person makes of the same files after a kill counts too:
 * it holds nothing of the waiting change either. Any other commit leaves the marker as it is. Throws
 * when Git could not tell, which is not the same as another commit.
 */
function followed(dir: string, marker: OpMarker): OpMarker {
  if (!marker.next) return marker;
  const { next, ...rest } = marker;
  const read = git(dir, ["rev-parse", "HEAD", "HEAD^@", "HEAD^{tree}"]);
  if (!read.ok) throw new Error("The project's last commit could not be read.");
  const made = read.out.split("\n");
  return made.length === 3 && made[1] === marker.base && made[2] === next
    ? { ...rest, base: made[0] as string }
    : marker;
}

/** The commit and branch the project is at. Throws when Git could not tell. */
function placeOf(dir: string): { head: string; branch: string } {
  const head = git(dir, ["rev-parse", "HEAD"]);
  // On no branch it answers HEAD, so an empty answer or a failed one is never taken for that.
  const ref = git(dir, ["rev-parse", "--symbolic-full-name", "HEAD"]);
  if (!head.ok || !head.out || !ref.ok || !ref.out)
    throw new Error("The project's commit could not be read.");
  return { head: head.out, branch: ref.out === "HEAD" ? "" : ref.out };
}

/** The change that was cut off, and whether the project is still where it would go back. Throws when Git could not tell. */
function cutOffAt(dir: string, path: string) {
  const found = readMarker(path);
  if (!found) return { marker: undefined, branch: "", here: false };
  const { head, branch } = placeOf(dir);
  const marker = followed(dir, found);
  return { marker, branch, here: head === marker.base && branch === marker.branch };
}

/**
 * Whether a change that waits to go back left files that are not committed. A theme Apply commits
 * the source files as they are, so it would take those in with it.
 */
export function cutOffLeftFiles(dir: string): boolean {
  const path = markerPath(dir);
  if (!path) return false;
  try {
    const { marker, here } = cutOffAt(dir, path);
    return here && !marker?.runtime && uncommittedRefusal(dir) !== undefined;
  } catch {
    return true;
  }
}

/**
 * Before a theme Apply commits what is staged: a change that waits to go back then does so from
 * that commit on, and the theme stays. False when that could not be written down.
 */
export function cutOffFollows(dir: string): boolean {
  const path = markerPath(dir);
  if (!path) return false;
  try {
    const { marker, here } = cutOffAt(dir, path);
    // None of a change that would go back: the next change takes it away.
    if (!marker || !here || marker.runtime) return true;
    const tree = git(dir, ["write-tree"]);
    if (!tree.ok) return false;
    writeMarker(path, { ...marker, next: tree.out });
    return true;
  } catch {
    return false;
  }
}

/** Before a change's first write in the database that is not its migration: cut off from here on, it goes back. */
export function markWrite(dir: string): void {
  const path = markerPath(dir);
  const marker = path ? readMarker(path) : undefined;
  if (path && marker && !marker.wrote) writeMarker(path, { ...marker, wrote: true });
}

/**
 * The try that put the database back already, and was killed after it: the one whose mark it has.
 * Asked before anything reads the database, also with no try yet: one killed half way through a
 * restore is whole again after it.
 */
function wentBack(dir: string, marker: OpMarker) {
  const mark = marker.tries?.length || marker.wrote !== false ? databaseMark(dir) : 0;
  return marker.tries?.find((t) => t.mark === mark);
}
const marksOf = (marker: OpMarker) => marker.tries?.map((t) => t.mark);

/** Whether a change that was cut off is still not put back, which recoverCutOff said why. */
export function stillCutOff(dir: string): boolean {
  const path = markerPath(dir);
  try {
    return path !== undefined && lstatSync(path, { throwIfNoEntry: false }) !== undefined;
  } catch {
    return true;
  }
}

/**
 * What the cleaning leaves of the database while a cut-off change is not put back: the snapshot it
 * goes back to, which no commit names, and of the copies the first, as it was found, and the newest,
 * whatever their number and age. Undefined when it cannot be told: then nothing is cleaned.
 */
export function keptForCutOff(dir: string): string[] | undefined {
  const path = markerPath(dir);
  if (!path) return undefined;
  let marker: OpMarker | undefined;
  try {
    marker = readMarker(path);
  } catch {
    return undefined;
  }
  if (!marker?.snapshot) return [];
  const newest = newestCutOff(dir, marker.id);
  const copies = newest ? [...new Set([1, newest])] : [];
  return [marker.id, ...copies.map((copy) => cutOffName(marker.id, copy))];
}

/** The change ended (committed, rolled back or refused): its marker goes. */
export function endOp(dir: string): void {
  const path = markerPath(dir);
  if (path) rmSync(path, { force: true });
}

export function runtimeDependencyBackup(dir: string): string {
  const marker = markerPath(dir);
  if (!marker) throw new Error("The runtime update needs its own project history.");
  return join(dirname(marker), "smithable-runtime-node_modules");
}

export function finishRuntimeDependencies(
  dir: string,
  previous: RuntimeDependencies,
  committed: boolean,
): void {
  if (previous === "keep") return;
  const backup = runtimeDependencyBackup(dir);
  if (committed) {
    removeTree(backup);
    return;
  }
  const modules = join(dir, "node_modules");
  if (previous === "missing") {
    removeTree(modules);
    return;
  }
  if (lstatSync(backup, { throwIfNoEntry: false })) {
    removeTree(modules);
    changeTree([{ from: backup, path: modules }]);
  }
}

/** Recover a runtime publication before any subsequent writer touches its files or packages. */
export function recoverRuntime(dir: string, io: Io): boolean {
  const path = markerPath(dir);
  if (!path) return true;
  try {
    const marker = readMarker(path);
    if (!marker?.runtime) return true;
    const finishedUndo = marker.runtimeUndo && git(dir, ["rev-parse", "HEAD"]).out !== marker.base;
    const recovered = recoverCutOff(dir);
    if (recovered) io.err(recovered);
    // The attempted undo did commit. An unqualified retry must not undo the preceding change.
    if (finishedUndo) return false;
    return !stillCutOff(dir);
  } catch (error) {
    io.err(
      `Cannot recover the runtime update: ${error instanceof Error ? error.message : String(error)}\n`,
    );
    return false;
  }
}

/** The marker, or undefined when there is none or it is not one of ours. Throws when it could not be read. */
function readMarker(path: string): OpMarker | undefined {
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    // A link that leads nowhere answers the same, and is there.
    if (
      (error as NodeJS.ErrnoException).code === "ENOENT" &&
      !lstatSync(path, { throwIfNoEntry: false })
    )
      return undefined;
    throw new Error("The note of an interrupted change could not be read.");
  }
  try {
    const m = JSON.parse(text) as Partial<OpMarker>;
    const ok =
      typeof m.id === "string" &&
      /^[0-9A-Za-z-]{1,40}$/.test(m.id) &&
      typeof m.base === "string" &&
      /^[0-9a-f]{40,64}$/.test(m.base) &&
      typeof m.branch === "string" &&
      m.clean === true &&
      typeof m.snapshot === "boolean" &&
      typeof m.importing === "boolean" &&
      (m.wrote === undefined || typeof m.wrote === "boolean") &&
      (m.next === undefined || (typeof m.next === "string" && /^[0-9a-f]{40,64}$/.test(m.next))) &&
      (m.tries === undefined ||
        (Array.isArray(m.tries) &&
          m.tries.every(
            (t) =>
              Number.isInteger(t?.mark) && t.mark > 0 && Number.isInteger(t.kept) && t.kept >= 0,
          ))) &&
      (m.runtime === undefined || ["keep", "present", "missing"].includes(m.runtime)) &&
      (m.runtimeUndo === undefined ||
        (m.runtime !== undefined &&
          typeof m.runtimeUndo === "string" &&
          /^[0-9a-f]{40,64}$/.test(m.runtimeUndo)));
    return ok ? (m as OpMarker) : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Keeps the working tree as it is, new files too (ignored ones not), as a commit on `ref`, whose
 * second parent holds what was staged. False when it could not, or the ref is there already.
 */
function keepTree(dir: string, ref: string, base: string, what: string): boolean {
  const gitDir = git(dir, ["rev-parse", "--absolute-git-dir"]);
  if (!gitDir.ok) return false;
  const index = join(gitDir.out, `smithable-keep-${ref.split("/").at(-1)}.index`);
  const env = { GIT_INDEX_FILE: index };
  try {
    if (!git(dir, ["read-tree", base], env).ok || !git(dir, ["add", "-A", "--", "."], env).ok)
      return false;
    const tree = git(dir, ["write-tree"], env);
    // The real index too, as a second parent: a staged version differs from the file's.
    const staged = git(dir, ["write-tree"]);
    if (!tree.ok || !staged.ok) return false;
    const indexCommit = git(dir, [
      "commit-tree",
      staged.out,
      "-p",
      base,
      "-m",
      `smithable: the staged files of ${what}`,
    ]);
    if (!indexCommit.ok) return false;
    const commit = git(dir, [
      "commit-tree",
      tree.out,
      "-p",
      base,
      "-p",
      indexCommit.out,
      "-m",
      `smithable: the files of ${what}`,
    ]);
    // Created only, never moved: "" as the old value refuses an existing ref.
    if (!commit.ok || !git(dir, ["update-ref", ref, commit.out, ""]).ok) return false;
    pruneRecoveryRefs(dir, ref);
    return true;
  } finally {
    rmSync(index, { force: true });
  }
}

/**
 * Before a failed change's files are put back: the tree as it is, with what anyone else wrote
 * while the change ran, kept on a ref of its own. The ref, "" when nothing differs from the last
 * commit, or undefined when it could not be kept.
 */
export function keepFailed(dir: string, id: string): string | undefined {
  const status = git(dir, ["status", "--porcelain", "--untracked-files=normal"]);
  const head = git(dir, ["rev-parse", "HEAD"]);
  if (!status.ok || !head.ok) return undefined;
  if (!status.out) return "";
  const ref = `refs/smithable/failed/${id}`;
  return keepTree(dir, ref, head.out, `a change that failed (${id}), as they were`)
    ? ref
    : undefined;
}

/**
 * Puts back a change that was cut off, when one was: called by the next change under the
 * project's lock, so no change is still running. Returns what it did, to be said, or undefined;
 * `outcome` gets the plain sentence for a host that does not show that text (Studio). `agreed` is
 * the digest of the question that was agreed to, "" when there was none to ask: with the copy made,
 * the question must still be that one, or it is asked again. Left out where nobody is asked.
 */
export function recoverCutOff(dir: string, outcome?: Outcome, agreed?: string): string | undefined {
  if (!ownRepository(dir)) return undefined;
  const path = markerPath(dir);
  if (!path) return undefined;
  // In the middle of a person's merge the files are theirs; the change goes back once it has ended.
  const busy = stillCutOff(dir) ? underWayRefusal(dir) : undefined;
  if (busy) return busy;
  let at: ReturnType<typeof cutOffAt>;
  try {
    at = cutOffAt(dir, path);
  } catch {
    // The marker stays: whether the change was committed is not known.
    return "A change was cut off before it finished, and the project's history could not be read to put it back. Nothing was changed. The next change tries again.\n";
  }
  const { marker, branch, here } = at;
  // A copy of the records that the change tried something on goes with it.
  if (marker) sweepTrials(dir);
  if (marker?.runtime && !here) {
    const parent = git(dir, ["rev-parse", "HEAD^"]);
    const message = git(dir, ["log", "-1", "--format=%B"]);
    if (
      branch !== marker.branch ||
      parent.out !== marker.base ||
      (marker.runtimeUndo
        ? trailer(message.out, "Smithable-Runtime-Undo") !== marker.id
        : !trailer(message.out, "Smithable-Runtime"))
    ) {
      throw new Error(
        "The branch changed during a runtime update. Return to that branch before writing again.",
      );
    }
    finishRuntimeDependencies(dir, marker.runtime, true);
    if (marker.runtimeUndo) {
      endOp(dir);
      return "The prior runtime undo was already committed. Review Changes before undoing again.\n";
    }
  }
  // Not a marker this code wrote, or the change's commit landed before it could remove it:
  // nothing to put back.
  if (!marker || !here) {
    rmSync(path, { force: true });
    return undefined;
  }
  if (marker.runtimeUndo) {
    const revert = git(dir, ["rev-parse", "-q", "--verify", "REVERT_HEAD"]);
    if (revert.ok) {
      // An unmerged index cannot be kept by write-tree. Abort only our own conflicted revert.
      const conflicted = git(dir, ["ls-files", "-u"]).out;
      if (
        revert.out !== marker.runtimeUndo ||
        !git(dir, ["revert", conflicted ? "--abort" : "--quit"]).ok
      )
        throw new Error("The interrupted revert state could not be cleared.");
    }
  }
  const files = uncommitted(dir);
  const said: string[] = [];
  let copy = 0;
  const refExists = (ref: string) => git(dir, ["rev-parse", "-q", "--verify", ref]).ok;
  if (files.length > 0) {
    // The tree as found (someone may have edited since the kill), kept on a ref of its own.
    const ref = `refs/smithable/cut-off/${marker.id}`;
    // A recovery cut off in turn already kept the files as first found: that ref stays.
    const kept =
      refExists(ref) ||
      keepTree(dir, ref, marker.base, `a change cut off (${marker.id}), as found`);
    // Nothing is put back that could not be kept first. With Git's lock there neither can be done,
    // and once it is gone the next change does both.
    if (!kept) {
      const lock = indexLock(dir);
      return `A change was cut off before it finished, and its files could not be kept aside, so they were left as they are. ${lock ? `${lock} The next change then puts them back.` : "Commit or discard them to continue."}\n`;
    }
    if (!discardChanges(dir)) {
      const lock = indexLock(dir);
      return `A change was cut off before it finished (${marker.id}), and its files could not all be put back. What was there is kept in ${ref}. ${lock ? `${lock} The next change then puts them back.` : "Commit or discard the files to continue."}\n`;
    }
    // An undo cut off between its revert and its commit: Git still holds that revert as begun.
    git(dir, ["revert", "--quit"]);
    said.push(
      `A change was cut off before it finished (${marker.id}). Its files were put back as they were before it:\n${files.map((l) => `  ${l}\n`).join("")}What was there is kept in ${ref} (git diff ${marker.base} ${ref}; its second parent holds what was staged).`,
    );
  }
  if (marker.snapshot) {
    // The marker stays: the next change tries again rather than going on half put back.
    const left = (why: string) =>
      `${said.join("\n")}${said.length ? "\n" : ""}A change was cut off before it finished (${marker.id}), and the development database could not be ${why}, so it was left as it is, ahead of the files. The next change tries again.\n`;
    let restored: boolean | undefined;
    let step = "kept aside";
    try {
      let back = wentBack(dir, marker);
      // Until something of the change is in, the database is as people left it and stays.
      if (!back && (marker.wrote !== false || migratedSince(dir, marker.id))) {
        // The database as it is now is kept too, beside the snapshot it goes back to.
        const number = keepCutOff(dir, marker.id, false, marksOf(marker));
        step = "put back";
        // A try that was killed may still finish, and one did just now.
        if (number === undefined) back = wentBack(dir, marker);
        else {
          // Of the copy, so that what is agreed to is what goes, whatever is entered or taken back now.
          const asks = agreed === undefined ? undefined : cutOffQuestion(dir, number);
          if (agreed !== undefined && (asks?.digest ?? "") !== agreed) {
            if (outcome) outcome.cutOff = asks;
            return left(`${step} (something in it changed after the question)`);
          }
          const warn = (warning: string) => said.push(warning);
          // Of its own for each copy, so that the database tells which one was made of it.
          const now = marker.tries?.find((t) => t.kept === number) ?? {
            mark: randomInt(1, 2 ** 31),
            kept: number,
          };
          const before = marker.tries?.filter((t) => t !== now) ?? [];
          const tried = { ...marker, tries: [...before, now] };
          writeMarker(path, tried);
          const over = { mark: now.mark, kept: cutOffName(marker.id, number) };
          try {
            restored = restoreDatabase(dir, marker.id, undefined, warn, over);
            if (restored) back = now;
          } catch (error) {
            // Refused since such a try was just then finishing: with a WAL it shows only now.
            back = wentBack(dir, tried);
            if (!back) throw error;
          }
        }
      }
      // Nor does the change show any more once such a try has finished since the look above.
      back ??= wentBack(dir, marker);
      if (back) {
        restored = true;
        copy = back.kept;
        tellCutOff(dir, marker.id, [1, copy]);
      }
    } catch (error) {
      return left(`${step} (${error instanceof Error ? error.message : String(error)})`);
    }
    if (restored) {
      said.push(
        `The development database went back to the snapshot ${marker.id}${copy ? `; as it was, it is kept as the snapshot ${cutOffName(marker.id, copy)}${copy > 1 ? `, and as it was first found as ${cutOffName(marker.id, 1)}` : ""}` : ""}.`,
      );
    } else if (restored === false)
      said.push(
        `The development database snapshot ${marker.id} is gone, so the database was left as it is.`,
      );
    else if (said.length)
      said.push("It had not reached the development database, which was left as it is.");
  }
  if (marker.importing) dropImport(dir, marker.id);
  if (marker.runtime) finishRuntimeDependencies(dir, marker.runtime, false);
  rmSync(path, { force: true });
  if (outcome && said.length)
    outcome.recovered = `An earlier change was interrupted, so the app first went back to before it.${copy ? ` Its records as they were are kept in the copy ${cutOffName(marker.id, copy)}${copy > 1 ? `, and as they were first found in ${cutOffName(marker.id, 1)}` : ""}.` : ""}`;
  return said.length ? `${said.join("\n")}\n` : undefined;
}

/**
 * What a person is asked before a cut-off change goes back: records entered since go with the
 * database. Nothing to ask when none were, or when the database stays as it is. With `made`, about
 * the database as that copy of it has it.
 */
export function cutOffQuestion(dir: string, made = 0): CutOffQuestion | undefined {
  if (!ownRepository(dir)) return undefined;
  const path = markerPath(dir);
  if (!path) return undefined;
  let at: ReturnType<typeof cutOffAt>;
  try {
    at = cutOffAt(dir, path);
  } catch {
    // The recovery says so.
    return undefined;
  }
  const { marker } = at;
  if (!at.here || !marker?.snapshot || marker.runtime || !existsSync(databasePath(dir)))
    return undefined;
  if (!hasSnapshot(dir, marker.id)) return undefined;
  let since = "anything added or changed in the app since goes";
  let counted: unknown;
  try {
    if (!made && wentBack(dir, marker)) return undefined;
    if (!made && marker.wrote === false && !migratedSince(dir, marker.id)) return undefined;
    const of = made ? cutOffName(marker.id, made) : undefined;
    const rows = snapshotRows(dir, marker.id, undefined, SIGN_IN_ROWS, of, OWN_TIMES);
    counted = rows;
    const n = rows.tables.reduce((sum, t) => sum + t.added + t.changed, 0);
    const unsure = rows.unknown.length > 0 || rows.reshaped.length > 0;
    if (!n && !unsure) return undefined;
    // Rows the change wrote itself, beside its migration, would be counted as someone's.
    if (!unsure && marker.wrote === false && !marker.importing)
      since = `${n} ${n === 1 ? "record" : "records"} added or changed in the app since ${n === 1 ? "goes" : "go"}`;
  } catch {
    // Not to be told: said as something that may be.
  }
  // The copy that will have the records as they are now; not named when it cannot be told.
  let copy = made;
  try {
    const would = made || keepCutOff(dir, marker.id, true, marksOf(marker));
    if (would === undefined) return undefined;
    copy = would;
  } catch {}
  const [first, now] = [cutOffName(marker.id, 1), cutOffName(marker.id, copy)];
  const kept =
    copy > 1
      ? `Two copies are kept: ${now}, as it is now, and ${first}, as it was first found.`
      : `A copy is kept${copy ? `: ${first}` : ""}.`;
  return {
    digest: createHash("sha256")
      .update(JSON.stringify([marker.id, counted ?? null, copy]))
      .digest("hex")
      .slice(0, 12),
    question: `An earlier change was interrupted. To go on, the app first goes back to before it, and ${since} with it. ${kept}`,
  };
}

/**
 * Puts back a change that was cut off, before another starts. Where that takes records with it, a
 * person or an agent is asked first and the project stays as it is until then; a run that sets a
 * project up has nobody to ask, so it goes back and says so. Nothing starts while Git itself is in
 * the middle of a rebase or a merge. `stop`: the caller stops here. `answered`: an agent's plan was the answer to
 * this question, so it is none to what the change itself may ask.
 */
export function recoverOrAsk(
  dir: string,
  io: Io,
  flags: Partial<Pick<OpFlags, "yes" | "mcp" | "setup" | "cutOffApart" | "outcome">> & {
    plan?: string;
  },
): "go" | "stop" | "answered" {
  const busy = underWayRefusal(dir);
  if (busy) {
    io.err(busy);
    return "stop";
  }
  const asked = flags.setup ? undefined : cutOffQuestion(dir);
  if (asked) {
    const { digest, question } = asked;
    const agreed = !flags.cutOffApart && flags.yes && (!flags.mcp || flags.plan === digest);
    if (!agreed) {
      if (flags.outcome) flags.outcome.cutOff = asked;
      io.err(
        flags.mcp
          ? agentQuestion(question, digest, flags.plan, "go back and continue")
          : `${question} Nothing was changed.\n${flags.cutOffApart ? "" : "Run again with --yes to go back and continue.\n"}`,
      );
      return "stop";
    }
  }
  const recovered = recoverCutOff(
    dir,
    flags.outcome,
    flags.setup ? undefined : (asked?.digest ?? ""),
  );
  if (recovered) io.err(recovered);
  return asked && flags.mcp ? "answered" : "go";
}

/** Studio's answer: goes back when `digest` is still what would be asked, else asks again. */
export async function goBack(dir: string, io: Io, digest: string, outcome: Outcome) {
  return withProjectMutation(dir, async (root) => {
    const asked = cutOffQuestion(root);
    if (asked && asked.digest !== digest) {
      outcome.cutOff = asked;
      return 1;
    }
    const recovered = recoverCutOff(root, outcome, asked?.digest ?? "");
    if (recovered) io.err(recovered);
    return stillCutOff(root) ? 1 : 0;
  });
}
