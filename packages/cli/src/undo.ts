import { createHash, randomUUID } from "node:crypto";
import { existsSync, lstatSync, rmSync, writeFileSync } from "node:fs";
import { join, sep } from "node:path";
import { OWN_TIMES, SIGN_IN_ROWS } from "@smithable/adapter-tanstack";
import {
  humanize,
  keptAfterUndo,
  signInsGoneText,
  validateAuth,
  validateKept,
  YamlEditor,
} from "@smithable/core";
import {
  databasePath,
  hasSnapshot,
  type ImportedRows,
  importedThere,
  migrationsWait,
  replayedMigrations,
  restoreDatabase,
  type SnapshotRows,
  signInsGone,
  snapshotDatabase,
  snapshotRows,
} from "./database.js";
import { applyPending, type MigrationPlan, migrationHashes, runTools } from "./generate.js";
import {
  detachedNote,
  discardChanges,
  git,
  gitRead,
  gitUnusable,
  HistoryError,
  history,
  ownRepository,
  trailer,
  uncommitted,
  uncommittedRefusal,
} from "./git.js";
import { exec, type Io } from "./io.js";
import { leftRecords } from "./leaves-records.js";
import { runtimeDrift } from "./maintenance.js";
import { isManaged, managedOnDisk, SPEC_FILES, showAt, validateManaged } from "./managed.js";
import {
  type FilesPlan,
  type LockedOperation,
  type Outcome,
  runFilesChange,
  withOperationMutation,
} from "./op.js";
import { agentAnswer, agentQuestion, type OpFlags } from "./op-flags.js";
import {
  beginOp,
  endOp,
  finishRuntimeDependencies,
  markWrite,
  recoverOrAsk,
  recoverRuntime,
  runtimeDependencyBackup,
  stillCutOff,
} from "./op-recovery.js";
import { markUndoTests } from "./own-tests.js";
import { otherData, pendingStops } from "./pending-first.js";
import { loadPlugins } from "./plugins.js";
import { ProjectBusyError, ProjectLockError, withProjectMutation } from "./project-mutation.js";
import { projectRevision } from "./project-revision.js";
import { mayBeAnother, undoneNames } from "./recorded-steps.js";
import { reopenScratchForCleanup, scratchDir, sealScratch, treeText } from "./secrets.js";
import { specOf } from "./spec-of.js";
import { scratchPrefix } from "./stale-work.js";
import { migrationsOf, takenBack as pairs, projectMigrations, startOf } from "./taken-back.js";
import { changeTree, copyCoderPackages, removeTree } from "./tree-files.js";
import { nothingBack, revertedPictures } from "./undo-files.js";
import {
  carriesMigration,
  deletesPublished,
  goesBetween,
  heldBeyond,
  type StudioUndoLoss,
  saysStay,
  takenBack,
  undoMigration,
} from "./undo-forward.js";
import { undoLookFields } from "./undo-look-fields.js";
import {
  dropOlderStartNote,
  KEEPS,
  keepStart,
  noteOlderStart,
  olderStartNoted,
  olderStartSays,
  oursNow,
  startFits,
} from "./undone-start.js";
import { installing, PACKAGE_INPUTS } from "./vite-cache.js";

/** A change in the history that can still be undone, newest first. */
interface Change {
  sha: string;
  /** Without "smithable: ". */
  subject: string;
  /** The copy of the database to put back: none for a change that left the records alone. */
  snapshot?: string;
  /** It touched nothing of the database (leaves-records.ts), so its undo touches nothing there either. */
  left?: true;
  /** The operation it recorded (Smithable-Op). */
  op?: string;
  runtime?: true;
  /** The records it added, when it was an import (Smithable-Imported). */
  imported?: ImportedRows;
  /** It applied a version that deleted values (its recorded `lost`). */
  lost?: true;
}

export interface UndoPreview extends SnapshotRows {
  change: string;
  subject: string;
  added: number;
  changed: number;
  confirmation: string;
  warning: string;
}

export interface StudioUndoWords {
  output?: string;
  warning?: string;
  preview?: string;
}

const ANOTHER_CAME = "Another change came between. Review the newest change before undoing it.\n";

interface UndoFlags {
  check?: boolean;
  yes?: boolean;
  /**
   * Asked over MCP: a question names `confirm` and the plan, which an agent can answer, not --yes,
   * and its yes counts only with that plan as the `confirmation`.
   */
  mcp?: boolean;
  requirePreview?: boolean;
  confirmation?: string;
  onPreview?: (preview: UndoPreview) => void;
  onRestored?: () => void;
  /** The change shown as the newest: when another one is by now, that one is not undone for it. */
  newest?: string;
  /** Why the change that would be undone may not be, asked once the project is held. */
  refuses?: (dir: string, change: string) => string | undefined;
  outcome?: Outcome;
  studio?: StudioUndoWords;
  cutOffApart?: boolean;
  /** Look Cancel after a standalone removal reverses owned fields without rewinding history. */
  lookRevision?: { expected: string; onResult: (revision: string) => void };
}

/** Which records an import's commit says it added; an import from before that was written says none. */
function importedRows(body: string): ImportedRows | undefined {
  try {
    const { table, at } = JSON.parse(trailer(body, "Smithable-Imported") ?? "{}");
    return typeof table === "string" && Number.isSafeInteger(at) ? { table, at } : undefined;
  } catch {
    return undefined;
  }
}

/** The changes that are a person's own and not undone, newest first. */
export function undoableChanges(dir: string): Change[] {
  const log = history(dir, ["--format=%H%x1f%s%x1f%b%x1e"]);
  const reverted = new Set<string>();
  const changes: Change[] = [];
  for (const entry of log) {
    const [sha = "", subject = "", body = ""] = entry.trim().split("\x1f");
    for (const match of body.matchAll(/This reverts commit ([0-9a-f]{40})/g))
      reverted.add(match[1] ?? "");
    if (!subject.startsWith("smithable: ") || subject === "smithable: start of history") continue;
    // A change that set the project up for its owner (op --setup) is not the owner's to undo.
    if (reverted.has(sha) || trailer(body, "Smithable-Setup")) continue;
    const snapshot = trailer(body, "Smithable-Snapshot");
    let recorded: { op?: string; args?: { lost?: unknown } } = {};
    try {
      recorded = JSON.parse(trailer(body, "Smithable-Op") ?? "{}");
    } catch {}
    const imported = importedRows(body);
    const left = leftRecords(body);
    changes.push({
      sha,
      subject: subject.slice(11),
      ...(snapshot && snapshot !== "none" && !left ? { snapshot } : {}),
      ...(left ? { left } : {}),
      ...(recorded.op ? { op: recorded.op } : {}),
      ...(trailer(body, "Smithable-Runtime") ? { runtime: true } : {}),
      ...(imported ? { imported } : {}),
      ...(Array.isArray(recorded.args?.lost) && recorded.args.lost.length ? { lost: true } : {}),
    });
  }
  return changes;
}

/** Each numbered change in the history (ask-flows.md §8), newest first. */
export function numberedChanges(
  dir: string,
): { number: number; sha: string; subject: string; reverts?: string }[] {
  return history(dir, ["--format=%H%x1f%s%x1f%b%x1e"]).flatMap((entry) => {
    const [sha = "", subject = "", body = ""] = entry.trim().split("\x1f");
    const number = Number(trailer(body, "Smithable-Change"));
    if (!number) return [];
    const reverts = /This reverts commit ([0-9a-f]{40})/.exec(body)?.[1];
    return [{ number, sha, subject, ...(reverts ? { reverts } : {}) }];
  });
}

/**
 * `smithable undo 12` and `smithable undo 12..14`: changes by their numbers, by the same rule as
 * Studio, newest first, each through undoChange (the newest with its records, an earlier one as
 * a new change), stopping at the first refusal. A number already undone, or an undo's, is named
 * and passed over in a range, and refused alone.
 */
export async function undoNumbers(
  dir: string,
  io: Io,
  numbers: string,
  flags: UndoFlags = {},
): Promise<number> {
  // An id may be all digits, and no change's number is that long (findVersion in restore.ts).
  if (/^[0-9a-f]{7,40}$/.test(numbers)) {
    io.err(`"${numbers}" is a change's id, not its number: smithable undo --change ${numbers}\n`);
    return 2;
  }
  const range = /^#?(\d+)(?:\.\.#?(\d+))?$/.exec(numbers);
  if (!range) {
    io.err(`"${numbers}" is not a change number: say 12, or 12..14 for a range.\n`);
    return 2;
  }
  const from = Number(range[1]);
  const to = Number(range[2] ?? range[1]);
  return withOperationMutation(dir, io, (root, run) =>
    undoNumbersLocked(root, io, from, to, flags, run),
  );
}

async function undoNumbersLocked(
  dir: string,
  io: Io,
  from: number,
  to: number,
  flags: UndoFlags,
  run: LockedOperation,
): Promise<number> {
  const changes = numberedChanges(dir);
  const newest = changes.reduce((n, c) => Math.max(n, c.number), 0);
  const undoneBy = new Map(changes.flatMap((c) => (c.reverts ? [[c.reverts, c.number]] : [])));
  const numberOf = new Map(changes.map((c) => [c.sha, c.number]));
  const one = from === to;
  for (let n = Math.max(from, to); n >= Math.min(from, to); n--) {
    const found = changes.filter((c) => c.number === n);
    if (found.length > 1) {
      io.err(
        `Two changes are #${n}: ${found.map((c) => `${c.sha.slice(0, 12)} (${c.subject})`).join(" and ")}. Choose one with --change <id>.\n`,
      );
      return 1;
    }
    const change = found[0];
    const passed = (text: string) => {
      io[one ? "err" : "out"](`${text}\n`);
      return one;
    };
    if (!change) {
      if (passed(`There is no change #${n}; the newest is #${newest}.`)) return 1;
      continue;
    }
    if (change.reverts) {
      if (passed(`#${n} undid #${numberOf.get(change.reverts) ?? "?"}; redo takes it back.`))
        return 1;
      continue;
    }
    const by = undoneBy.get(change.sha);
    if (by) {
      if (passed(`#${n} is undone already (by #${by}).`)) return 1;
      continue;
    }
    const status = await undoChangeLocked(dir, io, change.sha, flags, run);
    if (status !== 0) return status;
  }
  return 0;
}

/**
 * Undoes one change by its id, not only the newest (docs/design/studio-v3.md §3). The newest is
 * undone as `undo` does, its commit reverted and the database snapshot put back. An earlier one
 * is reversed as a new change: its managed files (managed.ts) are merged back three ways (revertedFiles), only
 * they, and go through the ordinary pipeline (validated, regenerated, migrated forward,
 * committed) once two checks pass: the merge applies (a later change did not edit the same
 * part), and the spec after it is valid, which is
 * the dependency check: the validator's words name what a later change still needs ("page orders:
 * model Order does not exist"). A column that goes with it is a data loss and asks first, like
 * any change. `check` only says whether it is safe, and changes nothing.
 */
export async function undoChange(
  dir: string,
  io: Io,
  change: string,
  flags: UndoFlags = {},
): Promise<number> {
  return withOperationMutation(dir, io, async (root, run) => {
    if (flags.lookRevision && projectRevision(root) !== flags.lookRevision.expected) {
      io.err("Another change came between. Look left its changes in history.\n");
      return 1;
    }
    const status = await undoChangeLocked(root, io, change, flags, run);
    if (status === 0 && !flags.check) flags.lookRevision?.onResult(projectRevision(root));
    return status;
  });
}

async function undoChangeLocked(
  dir: string,
  io: Io,
  change: string | undefined,
  flags: UndoFlags,
  run: LockedOperation,
): Promise<number> {
  if (!ownRepository(dir)) {
    io.err(gitUnusable(dir) ?? "There is nothing to undo: this project has no history yet.\n");
    return 1;
  }
  // A change that was cut off goes back first, as before any other change.
  const went = recoverOrAsk(dir, io, { ...flags, plan: flags.confirmation });
  if (went === "stop") return 1;
  if (went === "answered") {
    const { confirmation: _, ...unanswered } = flags;
    flags = { ...unanswered, yes: false };
  }
  if (stillCutOff(dir)) return 1;
  const refused = uncommittedRefusal(dir);
  if (refused) {
    io.err(refused);
    return 1;
  }
  const changes = undoableChanges(dir);
  if (flags.newest !== undefined && changes[0] && changes[0].sha !== flags.newest) {
    io.err(ANOTHER_CAME);
    return 1;
  }
  const target =
    change === undefined
      ? changes[0]
      : /^[0-9a-f]{7,40}$/.test(change)
        ? changes.find((c) => c.sha.startsWith(change))
        : undefined;
  if (!target) {
    if (change === undefined) return undoLocked(dir, io, flags);
    io.err(`No change ${change} to undo: it is not in the history, or it is undone already.\n`);
    return 1;
  }
  const why = flags.refuses?.(dir, target.sha);
  if (why) {
    io.err(why);
    return 1;
  }
  const forward = forwardOnly(dir, target);
  if (target.sha === changes[0]?.sha && !forward && !flags.lookRevision)
    return undoLocked(dir, io, flags, target.sha);
  if (target.runtime) {
    io.err("Undo the later app changes first, then undo the runtime update.\n");
    return 1;
  }
  // The files as they would be with the change taken out: each spec file three-way merged, what
  // the change left as the base, what it started from as the other side, the file now as ours.
  // Only the spec files: the change's generated files and migration stay, the pipeline makes new
  // ones, and a revert of the whole commit would clash on them with every later change.
  const reverted = revertedFiles(
    dir,
    target.sha,
    !!flags.lookRevision || target.op === "removeLookOverride",
  );
  if ("conflict" in reverted) {
    io.err(
      `Cannot undo "${target.subject}": a later change edited the same part (${reverted.conflict}). Undo that one first.\n`,
    );
    return 1;
  }
  const files = reverted.files;
  // The pictures an earlier style placed are in the sample records too, which no file holds.
  if (target.op === "setPictureStyle") {
    io.err(
      `Cannot undo "${target.subject}": the sample records would keep its pictures. Choose the picture style you want again instead.\n`,
    );
    return 1;
  }
  const now = managedOnDisk(dir);
  const texts = Object.values({ ...now, ...files }).filter((text) => text !== null);
  const pictures = revertedPictures(dir, target.sha, texts);
  if ("conflict" in pictures) {
    io.err(
      `Cannot undo "${target.subject}": a later change replaced the same picture (${pictures.conflict}). Undo that one first.\n`,
    );
    return 1;
  }
  const same = Object.entries(files).every(([path, text]) => (now[path] ?? null) === text);
  if (same && !pictures.files.length && !flags.lookRevision) {
    io.err(`Cannot undo "${target.subject}": ${nothingBack(dir, target)}\n`);
    return 1;
  }
  for (const { path, bytes } of pictures.files) if (!bytes) files[path] = null;
  const dropped =
    forward && target.lost
      ? "The values deleted when this version was applied do not come back: the copy of the database from before it is gone."
      : "";
  if (dropped) io.out(`${dropped}\n`);
  if (files["smithable.yml"] === null) {
    io.err(`Cannot undo "${target.subject}": it made the app itself.\n`);
    return 1;
  }
  // The dependency check: the spec without the change, valid or not.
  const problems = validateManaged(dir, files);
  if (problems.length) {
    io.err(
      `Cannot undo "${target.subject}": later changes depend on it.\n${problems.map((p) => `  ${p}`).join("\n")}\n`,
    );
    return 1;
  }
  const kept = keptAfter(dir, files, target.sha);
  if (kept !== undefined) files[SPEC_FILES.kept] = kept;
  const spec = files["smithable.yml"];
  const { effects, lost, stay, asks, keeps, records } = recordsAfter(
    dir,
    target.sha,
    spec,
    { ...now, ...files }[SPEC_FILES.auth],
  );
  const stays = [existsSync(databasePath(dir)) ? saysStay(stay) : "", ...keeps]
    .filter(Boolean)
    .join(" ");
  const take = (io: Io, answer: Partial<OpFlags>) =>
    runFilesChange(
      dir,
      io,
      {
        files,
        effects,
        lost,
        asks,
        records,
        subject: `Revert "smithable: ${target.subject}"`,
        body: `This reverts commit ${target.sha}.`,
        description: `Undid: ${target.subject}`,
        recorded: { op: "undo", args: { change: target.sha } },
      },
      {
        yes: flags.yes === true,
        files: pictures.files.flatMap(({ path, bytes }) => (bytes ? [{ path, bytes }] : [])),
        ...answer,
      },
      run,
    );
  // Studio's yes holds for exactly what was shown: the plan, and the records that lose something.
  let offered = false;
  let asked = { says: "", asks: false };
  const shownFirst = (outcome: Outcome | undefined, only?: true): Partial<OpFlags> => ({
    yes: flags.confirmation !== undefined,
    ...(outcome ? { outcome } : {}),
    confirmation: {
      project: "studio",
      mediaChoice: false,
      ...(flags.confirmation === undefined ? {} : { digest: flags.confirmation }),
      ...(only ? { only } : {}),
      offer: (confirmation, _, { asks }) => {
        offered = true;
        const warning =
          [dropped, stays, asks && `${asks.charAt(0).toUpperCase()}${asks.slice(1)}`]
            .filter(Boolean)
            .join(" ") || (only ? "" : "It takes nothing away now.");
        flags.onPreview?.({
          change: target.sha,
          subject: target.subject,
          tables: [],
          unknown: [],
          reshaped: [],
          added: 0,
          changed: 0,
          confirmation,
          warning,
        });
        asked = { says: warning, asks: asks !== "" };
      },
    },
  });
  if (flags.check && flags.requirePreview) {
    // The question itself, by the change that would be made: what refuses it refuses here too.
    const said: string[] = [];
    const quiet: Io = { out: () => {}, err: (text) => void said.push(text) };
    const status = await take(quiet, shownFirst(undefined, true));
    if (!offered) {
      io.err(said.join(""));
      return status || 1;
    }
    io.out(
      `${asked.asks ? "Can undo" : "Safe to undo"} "${target.subject}".${asked.says ? ` ${asked.says}` : ""}\n`,
    );
    if (asked.says && flags.outcome) flags.outcome.summary = asked.says;
    return 0;
  }
  if (flags.check) {
    const says = [
      stays,
      lost.length
        ? `It deletes the ${lost.join(", ")} ${lost.length === 1 ? "column" : "columns"} and the values in ${lost.length === 1 ? "it" : "them"}, so it asks first.`
        : "",
      asks.length ? `It asks first: ${asks.map((a) => a.says).join(" Also ")}` : "",
    ]
      .filter(Boolean)
      .join(" ");
    io.out(
      `${lost.length || asks.length ? "Can undo" : "Safe to undo"} "${target.subject}".${says ? ` ${says}` : ""}\n`,
    );
    return 0;
  }
  if (stays) io.out(`${stays}\n`);
  if (flags.requirePreview && !flags.mcp) {
    const status = await take(io, shownFirst(flags.outcome));
    if (offered && flags.outcome) flags.outcome.summary = asked.says;
    return status;
  }
  return take(io, {
    ...(flags.mcp ? agentAnswer(flags.yes, flags.confirmation) : {}),
    ...(flags.outcome ? { outcome: flags.outcome } : {}),
  });
}

/**
 * The rules the owner keeps once these files are in, when the undo leaves one without its yes
 * (docs/design/keep-checking.md §6); undefined when they stay as the files say.
 */
function keptAfter(dir: string, files: FilesPlan["files"], undone: string): string | undefined {
  const now = managedOnDisk(dir);
  const next = { ...now, ...files };
  const text = next[SPEC_FILES.kept];
  if (!text) return undefined;
  const plugins = loadPlugins(dir);
  const read = (all: Record<string, string | null | undefined>) => {
    const auth = all[SPEC_FILES.auth];
    const ir = specOf({ spec: all[SPEC_FILES.spec] ?? "", auth, plugins });
    return (
      ir && {
        ir,
        auth: auth ? validateAuth({ path: SPEC_FILES.auth, text: auth }, ir).auth : undefined,
      }
    );
  };
  const [today, after] = [read(now), read(next)];
  if (!today || !after) return undefined;
  // The renames the change made are taken back with it.
  const { names, remade } = undoneNames(dir, undone);
  const before = { text: now[SPEC_FILES.kept], ir: today.ir, names };
  const editor = new YamlEditor(keptAfterUndo(text, after, before));
  for (const rule of validateKept({ path: SPEC_FILES.kept, text: editor.text }).rules)
    if (rule.confirmed && mayBeAnother(remade, rule.as))
      editor.remove(["rules", rule.name, "confirmed"]);
  const settled = editor.text;
  return settled === text ? undefined : settled;
}

/**
 * The managed files with one change taken out, or the file a later change edited in the same place.
 * For each file: as the change left it (the base), as it was before the change (the other side)
 * and as it is now (ours), merged three ways by git; a file the change added goes only when
 * nothing edited it since, one the change removed comes back only when nothing re-added it.
 */
export function revertedFiles(
  dir: string,
  sha: string,
  lookFields = false,
): { files: FilesPlan["files"] } | { conflict: string } {
  const files: FilesPlan["files"] = {};
  const touched = git(dir, ["diff-tree", "--no-commit-id", "-r", "--name-only", "--root", sha])
    .out.split("\n")
    .filter(isManaged);
  for (const path of touched) {
    const base = showAt(dir, sha, path);
    const other = showAt(dir, `${sha}^`, path);
    if (base === other) continue;
    const at = join(dir, path);
    const ours = existsSync(at) ? treeText(at) : null;
    if (ours === base) {
      files[path] = other;
      continue;
    }
    if (
      lookFields &&
      path === "smithable.ux.yml" &&
      ours !== null &&
      base !== null &&
      other !== null
    ) {
      const merged = undoLookFields(ours, base, other);
      if (merged === undefined) return { conflict: path };
      files[path] = merged;
      continue;
    }
    if (base === null || other === null || ours === null) return { conflict: path };
    let scratch: string | undefined;
    try {
      scratch = scratchDir(scratchPrefix("smithable-undo-"));
      const names = ["ours", "base", "other"].map((n) => join(scratch as string, n));
      writeFileSync(names[0] as string, ours, { flag: "wx" });
      writeFileSync(names[1] as string, base, { flag: "wx" });
      writeFileSync(names[2] as string, other, { flag: "wx" });
      const merged = gitRead(dir, ["merge-file", "-p", ...names]);
      if (!merged.ok) return { conflict: path };
      files[path] = merged.out;
    } finally {
      if (scratch) rmSync(scratch, { recursive: true, force: true });
    }
  }
  return { files };
}

/**
 * What the records go through when a change is taken back and the spec is this text, with this
 * sign-in file (takenBack).
 */
function recordsAfter(
  dir: string,
  sha: string,
  text: string | null | undefined,
  auth: string | null | undefined,
): ReturnType<typeof takenBack> & Omit<ReturnType<typeof heldBeyond>, "effects"> {
  const none = { effects: [], lost: [], stay: [], asks: [], keeps: [], records: [] };
  if (text === undefined || text === null) return none;
  const plugins = loadPlugins(dir);
  const today = managedOnDisk(dir);
  const now = specOf({
    spec: today[SPEC_FILES.spec] ?? "",
    auth: today[SPEC_FILES.auth],
    plugins,
  });
  const then = specOf({ spec: text, auth, plugins });
  if (!now || !then) return none;
  const taken = takenBack(dir, sha, now, then);
  // Another migration may stand between, so a published app may run this one whichever it has.
  const held = heldBeyond(dir, now, then, taken.effects, carriesMigration(dir, sha));
  return { ...taken, ...held, effects: [...taken.effects, ...held.effects] };
}

/**
 * Whether the change is taken out as a new change even when it is the newest: a version applied
 * whose copy of the database is gone, or that had none to copy and has a database now
 * (apply-old-version.md §6). Reverting its commit would put
 * back the code and migrations from before it over a database migrated past them. So is any
 * operation with a migration whose copy is gone: the values it deletes are asked about there.
 */
function forwardOnly(dir: string, change: Change): boolean {
  if (change.left) return false;
  const copied = change.snapshot !== undefined && hasSnapshot(dir, change.snapshot);
  if (change.op && !copied && existsSync(databasePath(dir)) && carriesMigration(dir, change.sha))
    return true;
  if (change.op !== "restoreVersion") return false;
  // No database when it was applied, and one since: it was made on the applied schema.
  if (change.snapshot === undefined) return existsSync(databasePath(dir));
  return !hasSnapshot(dir, change.snapshot);
}

/**
 * `smithable undo` with nothing named: the newest change, as `undo` takes it back, or forward
 * when it applied a version whose database copy is gone (forwardOnly).
 */
export async function undoLatest(dir: string, io: Io, flags: UndoFlags = {}): Promise<number> {
  return withOperationMutation(dir, io, (root, run) =>
    undoChangeLocked(root, io, undefined, flags, run),
  );
}

/**
 * `smithable undo`: reverts the most recent operation that is not undone yet. The revert is
 * a new commit, so an undo can itself be undone with Git. The dev database goes back to
 * its snapshot from before the operation, unless that left the records alone. The operation's
 * migration stays, with one after it that takes it back (revertNewest).
 */
export async function undo(
  dir: string,
  io: Io,
  guard?: { change: string; revision: string; onResult?: (revision: string) => void },
  flags: UndoFlags = {},
  expectedChange?: string,
): Promise<number> {
  try {
    return await withProjectMutation(dir, async (root) => {
      if (!recoverRuntime(root, io)) return 1;
      if (guard && projectRevision(root) !== guard.revision) {
        io.err("Another change came between. The look picker's changes were left in history.\n");
        return 1;
      }
      const result = await undoLocked(root, io, flags, guard?.change ?? expectedChange);
      if (result === 0 && !flags.check) guard?.onResult?.(projectRevision(root));
      return result;
    });
  } catch (error) {
    if (
      !(
        error instanceof ProjectBusyError ||
        error instanceof ProjectLockError ||
        error instanceof HistoryError
      )
    )
      throw error;
    io.err(`${error.message}\n`);
    return 1;
  }
}

/** SQLite's fixed result text or a system error code, of whatever was thrown. */
function ownReason(error: unknown): string | undefined {
  const { errstr, code = "" } =
    error instanceof Error ? (error as NodeJS.ErrnoException & { errstr?: string }) : {};
  if (code === "ERR_SQLITE_ERROR") return errstr;
  return /^E[A-Z]+$/.test(code) ? code : undefined;
}

async function undoLocked(
  dir: string,
  io: Io,
  flags: UndoFlags,
  expectedChange?: string,
): Promise<number> {
  if (!ownRepository(dir)) {
    io.err(gitUnusable(dir) ?? "There is nothing to undo: this project has no history yet.\n");
    return 1;
  }
  // A change that was cut off goes back first, as before any other change.
  const went = recoverOrAsk(dir, io, { ...flags, plan: flags.confirmation });
  if (went === "stop") return 1;
  if (went === "answered") {
    const { confirmation: _, ...unanswered } = flags;
    flags = { ...unanswered, yes: false };
  }
  if (stillCutOff(dir)) return 1;
  const refused = uncommittedRefusal(dir);
  if (refused) {
    io.err(refused);
    return 1;
  }
  const newest = undoableChanges(dir)[0];
  if (!newest) {
    io.err("There is no operation to undo.\n");
    return 1;
  }
  // The database never had this change: what is in it now is what stays, not the copy from before.
  const waits = waitsAlone(dir, newest);
  const target = waits ? { ...newest, snapshot: undefined } : newest;
  if (expectedChange !== undefined && target.sha !== expectedChange) {
    io.err(ANOTHER_CAME);
    return 1;
  }
  // An import's records are in no file: without the copy from before it they would only stay.
  const kept =
    target.op === "importRecords" || target.imported
      ? existsSync(databasePath(dir)) &&
        !(target.snapshot && hasSnapshot(dir, target.snapshot)) &&
        (!target.imported || importedThere(dir, target.imported))
      : false;
  if (kept) {
    io.err(`Cannot undo "${target.subject}": ${nothingBack(dir, target)}\n`);
    return 1;
  }
  let preview: UndoPreview | undefined;
  let gap: StudioUndoLoss | undefined;
  // What does not come back, in words, where another migration stands after the change.
  let gone: string | undefined;
  // What the next publish deletes in the published app, which this project's copy cannot show.
  let deletes: string | undefined;
  let older: string | undefined;
  try {
    const rows = target.snapshot
      ? snapshotRows(dir, target.snapshot, target.imported, SIGN_IN_ROWS, undefined, OWN_TIMES)
      : undefined;
    // A table whose columns changed asks nothing by itself (adding a field does that): it is
    // only named beside records that are counted.
    gone =
      rows && target.snapshot && !target.runtime
        ? goesBetween(
            dir,
            target.sha,
            target.snapshot,
            flags.studio ? (words) => (gap = words) : undefined,
          )
        : undefined;
    // Tried before: the newer start does not work with the version from before this change.
    older = target.runtime ? undefined : olderStartNoted(dir, target.sha);
    deletes = target.runtime
      ? undefined
      : [deletesPublished(dir, target.sha), older].filter(Boolean).join(" ") || undefined;
    const counted = rows && (rows.tables.length || rows.unknown.length || gone) ? rows : undefined;
    if (counted || deletes) {
      const rows: SnapshotRows = counted ?? { tables: [], unknown: [], reshaped: [] };
      const added = rows.tables.reduce((total, table) => total + table.added, 0);
      const changed = rows.tables.reduce((total, table) => total + table.changed, 0);
      const records = (n: number) => `${n} ${n === 1 ? "record" : "records"}`;
      const per = (key: "added" | "changed", label: (name: string) => string) =>
        rows.tables
          .filter((t) => t[key])
          .map((t) => `${label(t.table)}: ${t[key]}`)
          .join(", ");
      const confirmation = createHash("sha256")
        .update(
          JSON.stringify([
            target.sha,
            target.snapshot,
            rows,
            ...(gone ? [gone] : []),
            ...(deletes ? [deletes] : []),
          ]),
        )
        .digest("hex")
        .slice(0, 12);
      const warningFor = (label: (name: string) => string, loss = "") =>
        [
          added
            ? `Undo also loses ${records(added)} added since this change (${per("added", label)}).`
            : "",
          changed
            ? `It puts back the earlier values of ${records(changed)} edited since (${per("changed", label)}).`
            : "",
          rows.reshaped.length
            ? `Edits since to ${rows.reshaped.map(label).join(", ")} are undone too.`
            : "",
          rows.unknown.length
            ? `Could not count added records in ${rows.unknown.map(label).join(", ")}.`
            : "",
          loss,
          deletes,
        ]
          .filter(Boolean)
          .join(" ");
      const warning = warningFor((name) => name, gone);
      preview = {
        ...rows,
        change: target.sha,
        subject: target.subject,
        added,
        changed,
        confirmation,
        warning,
      };
      if (flags.studio) {
        const label = gap?.label ?? ((name: string) => humanize(name).toLowerCase() || "records");
        flags.studio.preview = warningFor(label, gap?.warning);
      }
      flags.onPreview?.(
        flags.studio?.preview ? { ...preview, warning: flags.studio.preview } : preview,
      );
    }
  } catch (error) {
    // Only SQLite's fixed result text or a system error code: a message can name paths or values,
    // and what was thrown may be anything. Once there is a preview, it came from the caller.
    const why = preview ? undefined : ownReason(error);
    io.err(
      `Cannot compare the current database with the undo snapshot${why ? ` (${why})` : ""}. Nothing was undone.\n`,
    );
    return 1;
  }
  if (flags.check) {
    io.out(
      `${deletes ? "Can undo" : "Safe to undo"} "${target.subject}": it is the newest change.${preview ? ` ${preview.warning}` : ""}\n`,
    );
    return 0;
  }
  if (flags.confirmation !== undefined && !preview) {
    io.err(
      flags.mcp
        ? `This is not what plan ${flags.confirmation} was shown for; nothing was undone. The newest change is now "${target.subject}", and undoing it loses nothing: run again without a plan to undo it.\n`
        : "The undo preview changed. Review the undo again.\n",
    );
    return 1;
  }
  const agreed =
    flags.confirmation === preview?.confirmation
      ? !flags.mcp || flags.yes === true
      : flags.yes === true && !flags.requirePreview && !flags.mcp;
  if (preview && !agreed) {
    if (flags.outcome)
      Object.assign(flags.outcome, {
        needsConfirm: true,
        summary: flags.studio?.preview ?? preview.warning,
      });
    io.err(
      flags.mcp
        ? agentQuestion(
            `Undoing "${target.subject}": ${preview.warning}`,
            preview.confirmation,
            flags.confirmation,
            "undo it",
          )
        : `${preview.warning}\nRun again with --yes to undo anyway.\n`,
    );
    return 1;
  }
  if (waits !== waitsAlone(dir, newest)) {
    io.err("The development database changed meanwhile. Nothing was undone. Try Undo again.\n");
    return 1;
  }
  const stops = waits ? undefined : pendingStops(dir, true);
  if (stops) {
    if (flags.outcome) flags.outcome.summary = stops;
    io.err(`${stops}\n`);
    return 1;
  }
  const had = projectMigrations(dir).length;
  const touched = git(dir, ["show", "--name-only", "--format=", target.sha]).out.split("\n");
  const forward = !target.runtime && carriesMigration(dir, target.sha);
  const packages = touched.includes("package.json") || touched.includes("pnpm-lock.yaml");
  let ended = 0;
  let keeps = false;
  if (target.runtime && (packages || touched.includes("pnpm-workspace.yaml"))) {
    if (!undoRuntimePackages(dir, io, target)) return 1;
  } else {
    const reverted = await revertNewest(
      dir,
      io,
      target,
      touched.filter(Boolean),
      forward,
      had,
      flags.studio,
      { waits, older: older !== undefined },
    );
    if (!reverted) return 1;
    if (reverted === "older start") {
      // All of it is back as it was. No yes so far was to this: it is asked with what is now known.
      const { confirmation: _, ...unanswered } = flags;
      return undoLocked(dir, io, { ...unanswered, yes: false }, expectedChange);
    }
    dropOlderStartNote(dir);
    ended = reverted.signInsGone;
    keeps = reverted.keeps;
    // A change that swapped packages (e.g. a theme's font) removed some from node_modules.
    if (!forward && packages && installing(dir, () => exec("pnpm", ["install", "--silent"], dir))) {
      io.err("Reinstalling the packages failed: run pnpm install.\n");
      if (flags.studio)
        flags.studio.warning = [
          flags.studio.warning,
          "Some parts the app needs could not be set up. Reopen the preview. If the problem continues, report it.",
        ]
          .filter(Boolean)
          .join(" ");
    }
  }
  const restored = target.snapshot !== undefined && hasSnapshot(dir, target.snapshot);
  if (restored) flags.onRestored?.();
  const again = updateAgain(dir, target);
  markUndoTests(dir, io, !!flags.studio);
  if (flags.outcome)
    Object.assign(flags.outcome, {
      summary: `Undid: ${target.subject}.${again}`,
      ...(ended ? { signInsGone: ended } : {}),
    });
  const records = waits
    ? " Your development database never had its change, so your records are as they were."
    : gone
      ? ` ${gone}`
      : restored
        ? " The dev database is back as it was before."
        : target.left
          ? " It touched no records, so they are as they were."
          : "";
  io.out(
    `Undid: ${target.subject}.${records}${signInsGoneText(ended)}${keeps ? ` ${KEEPS}` : ""}${again}\n`,
  );
  const left = detachedNote(dir);
  if (left) io.out(left);
  return 0;
}

/** Whether all the development database has yet to run is what this change wrote, and all of that. */
function waitsAlone(dir: string, change: Change): boolean {
  if (change.runtime || otherData(dir)) return false;
  const own = migrationsOf(dir, change.sha);
  return own.length > 0 && migrationsWait(dir)?.join() === own.join();
}

/** What follows the undo of an update to another Smithable: it can be taken back, not declined. */
function updateAgain(dir: string, target: { sha: string; runtime?: boolean }): string {
  const body = git(dir, ["log", "-1", "--format=%B", target.sha]).out;
  if (!target.runtime && !trailer(body, "Smithable-Upgrade")) return "";
  const { compatible, differences } = runtimeDrift(dir);
  if (!differences.length) return "";
  return compatible
    ? " The next change brings the update back."
    : ' The app cannot be changed again until "smithable upgrade" brings the update back.';
}

/** Whether a revert stopped at files that a later change edited too. */
const clashes = (dir: string) => git(dir, ["ls-files", "-u"]).out !== "";

/** Why a revert stopped: a later change's edits, or else what Git said. */
const notReverted = (dir: string, said: string) =>
  clashes(dir)
    ? "a later change edited the same part. Undo that one first."
    : `Git could not revert it (${said}).`;

/**
 * Reverts the newest change: its files, and the database to the copy from before it, before the
 * commit that says so. Its migration (`forward`) stays, since a published app may have applied it: a
 * new one takes it back, and says so. In development it runs on the copy from before the change,
 * after the change's own, so it has run on real records before anyone publishes it; then the copy is
 * put back once more and gets what it has yet to run, as a published app does at its start: not the
 * change and its undo, which leave the values alone (taken-back.ts). Each time, a session that ended
 * since goes out of the copy first; the answer is how many sign-ins since are gone with it. A start
 * that would run both is not brought back (undone-start.ts), unless its owner said so (`older`); when
 * the newer one does not fit, all of it goes back and the answer says that. All of it
 * or nothing: a marker is there from the first write to the commit, and stays while the way back is
 * not whole. A change that `waits` never ran here: the copy is then today's, so nothing entered since
 * goes, and its migration and the undo's have to be a pair that is listed and not run.
 */
async function revertNewest(
  dir: string,
  io: Io,
  target: Change,
  touched: string[],
  forward: boolean,
  before: number,
  studio?: StudioUndoWords,
  { waits = false, older = false } = {},
): Promise<{ signInsGone: number; keeps: boolean } | "older start" | undefined> {
  const id = randomUUID();
  const database = existsSync(databasePath(dir));
  const was = target.snapshot && hasSnapshot(dir, target.snapshot) ? target.snapshot : undefined;
  const snapshot = database && (forward || was !== undefined) && snapshotDatabase(dir, id);
  const copy = waits && snapshot ? id : was;
  const today = { ...(snapshot ? { snapshot: id } : {}), signIn: SIGN_IN_ROWS };
  let reopenWarning: string | undefined;
  const warn = (line: string) => {
    reopenWarning = line;
  };
  let ended = true;
  // Before the undo's first write there, the database is as people left it and stays.
  let written = false;
  const ours = forward && !older && startOf(dir).pairs ? oursNow(dir) : undefined;
  let keeps = false;
  let installed = false;
  const putBackPackages = () => {
    const args = ["install", "--frozen-lockfile", "--prefer-offline", "--silent"];
    if (installed && installing(dir, () => exec("pnpm", args, dir)))
      io.err("The app's own packages could not be put back: run pnpm install.\n");
    installed = false;
  };
  const partial =
    "Undo stopped. Some changes may remain. Report the problem before trying Undo again.";
  const unchanged =
    "The change is still in place. Try Undo again. If the problem continues, report it.";
  const fail = (why: string, sayInStudio = false) => {
    git(dir, ["revert", "--quit"]);
    const back = discardChanges(dir);
    let restored = !(written && database && (forward || copy));
    try {
      if (snapshot && written) restored = restoreDatabase(dir, id, undefined, warn);
    } catch (error) {
      ended = false;
      if (studio && sayInStudio) studio.output = partial;
      io.err(
        `${why} The development database could not be put back (${error instanceof Error ? error.message : String(error)}). The next change tries again.\n`,
      );
      return undefined;
    }
    if (back) putBackPackages();
    if (studio && (!back || sayInStudio)) studio.output = back && restored ? unchanged : partial;
    if (!why) return undefined;
    io.err(
      `${why} ${back ? "Nothing was undone." : "Its files could not all be put back: look at git status, then commit or discard them."}\n`,
    );
    return undefined;
  };
  if (waits && !snapshot) {
    io.err("A copy of your records could not be made first. Nothing was undone. Try again.\n");
    return undefined;
  }
  if (!beginOp(dir, { id, snapshot, importing: false })) {
    io.err("The undo could not start: the project changed. Nothing was undone.\n");
    return undefined;
  }
  try {
    const own = migrationsOf(dir, target.sha);
    const from = before - own.length;
    const replay = waits
      ? { from, hashes: migrationHashes(dir).slice(from) }
      : forward && copy && database && snapshot
        ? replayedMigrations(dir, copy, id)
        : undefined;
    if (forward && copy && database && !replay)
      return fail(
        "The undo could not verify the migrations it would replay from the saved copy.",
        true,
      );
    // The migrations stay as they are now. The revert clashes there with any written since (an
    // undo of a later change writes one), which is no clash of the changes themselves.
    const revert = git(dir, ["revert", "--no-commit", target.sha]);
    const failed = !revert.ok && !clashes(dir);
    if (forward) git(dir, ["checkout", "HEAD", "--", "drizzle"]);
    if (failed || clashes(dir)) {
      const why = notReverted(dir, revert.out);
      return fail(
        `Cannot undo "${target.subject}": ${why}`,
        why.startsWith("Git could not revert it ("),
      );
    }
    if ((forward || !copy) && git(dir, ["diff", "--quiet", "HEAD"]).ok)
      return fail(`Cannot undo "${target.subject}": nothing of it is left to take back.`);
    git(dir, ["revert", "--quit"]);
    const first = projectMigrations(dir).findIndex(
      (f) => f.tag === migrationsOf(dir, target.sha)[0],
    );
    /** Nothing of it stays, and what it would take is written down for the question. */
    const unfit = () => {
      const says = olderStartSays(dir, target.sha, first);
      fail("");
      if (!ended || uncommitted(dir).length > 0) return undefined;
      noteOlderStart(dir, target.sha, says);
      return "older start" as const;
    };
    if (ours && first > 0 && !startOf(dir).pairs) {
      if (!keepStart(dir, ours)) return unfit();
      keeps = true;
    }
    written = true;
    markWrite(dir);
    if (copy) restoreDatabase(dir, copy, today, warn);
    if (forward) {
      const name = `undo_${target.sha.slice(0, 7)}`;
      const plan: MigrationPlan = {
        ...undoMigration(dir, target.sha, name, database),
        before,
        replay,
        trial: true,
      };
      installed =
        existsSync(join(dir, "node_modules")) && touched.some((p) => PACKAGE_INPUTS.includes(p));
      if ((await runTools(dir, io, plan, [...touched, "src/db/schema.ts"])) !== 0)
        return fail("The migration that takes the change back failed.", true);
      const files = projectMigrations(dir);
      const { skipped } = pairs(files, from);
      if (waits && !files.every((_, i) => i < from || skipped.has(i)))
        return fail(
          `"${target.subject}" cannot be taken back without running what it does to your records first.`,
          true,
        );
      if (keeps && !startFits(dir, first, copy)) return unfit();
      if (
        copy &&
        database &&
        !(
          restoreDatabase(dir, copy, today, warn) &&
          (await applyPending(dir, io, undefined, { ...plan, trial: false }))
        )
      )
        return fail("The development database could not be put back.");
      git(dir, ["add", "-A"]);
    }
    const gone = copy && snapshot ? signInsGone(dir, id, SIGN_IN_ROWS) : 0;
    const commit = git(dir, [
      "commit",
      "-q",
      "--allow-empty",
      "-m",
      `Revert "smithable: ${target.subject}"\n\nThis reverts commit ${target.sha}.\n${keeps ? `\n${KEEPS}\n` : ""}`,
    ]);
    if (!commit.ok) return fail(`Could not commit the undo: ${commit.out}`, true);
    if (studio && reopenWarning) studio.warning = reopenWarning;
    return { signInsGone: gone, keeps };
  } catch (error) {
    return fail(`The undo stopped (${error instanceof Error ? error.message : String(error)}).`);
  } finally {
    if (ended) endOp(dir);
    if (reopenWarning) io.err(`${reopenWarning}\n`);
  }
}

/** Stage the revert under the mutation lock, retaining the current runtime until commit. */
function undoRuntimePackages(dir: string, io: Io, target: Change): boolean {
  const id = randomUUID();
  const modules = join(dir, "node_modules");
  const previous = lstatSync(modules, { throwIfNoEntry: false }) ? "present" : "missing";
  const branch = () => git(dir, ["symbolic-ref", "-q", "HEAD"]).out;
  const originalBranch = branch();
  const base = git(dir, ["rev-parse", "HEAD"]).out;
  let scratch: string | undefined;
  try {
    const backup = runtimeDependencyBackup(dir);
    if (lstatSync(backup, { throwIfNoEntry: false }))
      throw new Error("a prior dependency backup needs recovery.");
    if (
      !beginOp(dir, {
        id,
        snapshot: false,
        importing: false,
        runtime: previous,
        runtimeUndo: target.sha,
      })
    )
      throw new Error("could not start a recoverable revert.");
    const revert = git(dir, ["revert", "--no-commit", target.sha]);
    if (!revert.ok) {
      git(dir, ["revert", "--abort"]);
      throw new Error(revert.out);
    }
    const quit = git(dir, ["revert", "--quit"]);
    if (!quit.ok) throw new Error(quit.out);
    const staged = git(dir, ["write-tree"]);
    if (!staged.ok) throw new Error(staged.out);
    // If the installer outlives this process, it only has the staged app to write to.
    scratch = scratchDir(scratchPrefix("smithable-runtime-undo-"), true);
    const app = join(scratch, "app");
    changeTree([{ path: app, folder: true }]);
    const checkout = git(dir, ["checkout-index", "--all", `--prefix=${app}${sep}`]);
    if (!checkout.ok) throw new Error(checkout.out);
    const frozen = existsSync(join(app, "pnpm-lock.yaml"));
    const args = [
      "install",
      "--silent",
      frozen ? "--frozen-lockfile" : "--no-lockfile",
      "--virtual-store-dir=node_modules/.pnpm",
      ...(process.env.pnpm_config_virtual_store_dir || process.env.SMITHABLE_HOSTED_LEVEL
        ? ["--offline"]
        : []),
    ];
    // The lock's versions are installed as they are: no publication time is asked for (T4151).
    const env = {
      DATA_DIR: join(app, "data"),
      ...(frozen ? { pnpm_config_minimum_release_age_ignore_missing_time: "true" } : {}),
    };
    if (exec("pnpm", args, app, env) !== 0) throw new Error("reinstalling the packages failed.");
    sealScratch(scratch);
    const installed = join(app, "node_modules");
    const packages = lstatSync(installed, { throwIfNoEntry: false });
    if (packages && !packages.isDirectory())
      throw new Error("the installer did not leave a package directory.");
    if (previous === "present") changeTree([{ from: modules, path: backup }]);
    if (packages) copyCoderPackages(installed, modules);
    if (
      git(dir, ["rev-parse", "HEAD"]).out !== base ||
      branch() !== originalBranch ||
      git(dir, ["write-tree"]).out !== staged.out ||
      !git(dir, ["diff", "--quiet"]).ok ||
      uncommitted(dir).some((entry) => entry.startsWith("??"))
    )
      throw new Error("the project changed during the install.");
    const commit = git(dir, [
      "commit",
      "-q",
      "-m",
      `Revert "smithable: ${target.subject}"\n\nThis reverts commit ${target.sha}.\n\nSmithable-Runtime-Undo: ${id}`,
    ]);
    if (!commit.ok) throw new Error(commit.out);
  } catch (error) {
    io.err(`Runtime undo stopped: ${error instanceof Error ? error.message : String(error)}\n`);
    if (!recoverRuntime(dir, io))
      io.err("The interrupted undo needs recovery before another change can start.\n");
    return false;
  } finally {
    if (scratch) {
      try {
        reopenScratchForCleanup(scratch);
        removeTree(join(scratch, "app"));
        rmSync(scratch, { force: true, recursive: true });
      } catch {
        io.err("The temporary runtime undo files could not be removed.\n");
      }
    }
  }
  try {
    finishRuntimeDependencies(dir, previous, true);
    endOp(dir);
  } catch {
    io.err(
      "The runtime undo committed. The prior dependency backup will be cleaned up on the next change.\n",
    );
  }
  return true;
}
