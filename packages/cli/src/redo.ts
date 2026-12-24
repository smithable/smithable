import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { imageAt } from "@smithable/core";
import { git, gitRead, ownRepository, trailer, uncommittedRefusal } from "./git.js";
import type { Io } from "./io.js";
import { hostRecord, type MediaSource } from "./media-cache.js";
import { type LockedOperation, type Outcome, withOperationMutation } from "./op.js";
import { queryRemovalArgs } from "./op-files.js";
import { sha256 } from "./picture-style.js";
import { projectRevision } from "./project-revision.js";
import { restore } from "./restore.js";
import { readTreeOrNone } from "./secrets.js";

interface RedoFlags {
  yes?: boolean;
  mcp?: boolean;
  plan?: string;
  outcome?: Outcome;
  /**
   * The hosted service's source, for a stored picture put back: its sizes and origin are read from
   * the service's record again, never taken from the change's own, so a picture the service no longer
   * allows is not put back (picture-providers.md §4).
   */
  media?: MediaSource;
}

/**
 * `smithable redo`: makes again the most recent change that was undone, as long as no other
 * change came after the undo. It runs the operation again from its own record (the commit's
 * Smithable-Op), so the files, the migration and the database snapshot are made as the first
 * time; the new commit names the undo it takes back (Smithable-Redo), so several undos are
 * redone in turn.
 */
export async function redo(dir: string, io: Io, flags: RedoFlags = {}): Promise<number> {
  return withOperationMutation(dir, io, (root, run) => redoLocked(root, io, flags, run));
}

async function redoLocked(
  dir: string,
  io: Io,
  flags: RedoFlags,
  run: LockedOperation,
): Promise<number> {
  if (!ownRepository(dir)) {
    io.err("There is nothing to redo: this project has no history yet.\n");
    return 1;
  }
  const refused = uncommittedRefusal(dir);
  if (refused) {
    io.err(refused);
    return 1;
  }
  const target = redoTarget(dir);
  if (!target) {
    io.err(
      "There is nothing to redo: Redo makes again a change you undid, until you make another.\n",
    );
    return 1;
  }
  const recorded = recordedOperation(dir, target.change);
  if (!recorded) {
    io.err("This change cannot be redone: make it again.\n");
    return 1;
  }
  // An applied version is planned again against the project as it is now (apply-old-version.md
  // §6): what it would cost may have changed since, so a loss or a role people hold asks again.
  if (recorded.op === "restoreVersion" && typeof recorded.args?.version === "string")
    return restore(
      dir,
      io,
      recorded.args.version,
      {
        ...flags,
        expectedRevision: projectRevision(dir),
        trailer: `Smithable-Redo: ${target.undo}`,
      },
      run,
    );
  // A theme Apply's precondition and request id are the host's, not the record's: this redo is
  // a request of its own, against the source as it is now. A record from before 2026-11-03 still
  // has them among its arguments; they are left out.
  const { expectedRevision: _revision, requestId: _request, ...args } = recorded.args ?? {};
  const picture =
    recorded.op === "setSectionPicture" &&
    typeof args.generated === "boolean" &&
    typeof args.src === "string" &&
    /^images\/section-([a-f0-9]{64})\.(?:webp|avif|jpe?g|png)$/.exec(args.src);
  if (picture) {
    // Redo uses what was committed, even if the library's live version has changed.
    const path = `public/${picture[0]}`;
    const file = gitRead(dir, ["show", `${target.change}:${path}`], 2 * 1024 * 1024);
    if (!file.ok || sha256(file.bytes) !== picture[1]) {
      io.err("The original library picture could not be read from this change.\n");
      return 1;
    }
    const files: { path: string; bytes: Buffer; fresh?: boolean }[] = [{ path, bytes: file.bytes }];
    // Its smaller copies, as they were committed beside it (T3770).
    const { widths = [] } = (args.rendition ?? {}) as { widths?: number[] };
    for (const width of widths) {
      const copy = `public/${imageAt(picture[0], width)}`;
      const saved = gitRead(dir, ["show", `${target.change}:${copy}`], 2 * 1024 * 1024);
      const there = existsSync(join(dir, copy));
      if (!saved.ok || (there && !readTreeOrNone(join(dir, copy))?.equals(saved.bytes))) {
        io.err(`The picture's copy ${copy} could not be put back as it was in this change.\n`);
        return 1;
      }
      if (!there) files.push({ path: copy, bytes: saved.bytes, fresh: true });
    }
    for (const recordPath of ["public/images/pictures.json", "public/images/CREDITS.md"]) {
      const saved = gitRead(dir, ["show", `${target.change}:${recordPath}`]);
      if (saved.ok) files.push({ path: recordPath, bytes: saved.bytes });
    }
    return run(recorded.op, args, {
      yes: true,
      from: "host",
      files,
      expectedRevision: projectRevision(dir),
      trailer: `Smithable-Redo: ${target.undo}`,
      outcome: flags.outcome,
    });
  }
  // A stored picture put back is filled by the host from the service's record now, as when it was
  // chosen; a record the service refuses leaves it without sizes, and the operation refuses it.
  let again = recorded.op === "applyTheme" ? args : (recorded.args ?? {});
  let filled = false;
  if (recorded.op === "setSectionPicture" && typeof again.asset === "string" && flags.media) {
    again = structuredClone(again);
    try {
      filled = await hostRecord(recorded.op, again, flags.media);
    } catch {
      io.err("The service could not be reached just now: the picture was not put back.\n");
      return 1;
    }
  }
  return run(recorded.op, again, {
    yes: true,
    ...(filled ? { from: "host" as const } : {}),
    expectedRevision: projectRevision(dir),
    ...(recorded.op === "applyTheme" ? { requestId: randomUUID() } : {}),
    trailer: `Smithable-Redo: ${target.undo}`,
    ...(flags.outcome ? { outcome: flags.outcome } : {}),
  });
}

/**
 * The operation a change recorded, with the arguments to run it again; undefined when it cannot be:
 * the change came from no operation, or edited the spec's text, whose arguments are not kept.
 */
function recordedOperation(
  dir: string,
  change: string,
): { op: string; args?: Record<string, unknown> } | undefined {
  const body = git(dir, ["show", "-s", "--format=%b", change]).out;
  let recorded: { op?: string; args?: Record<string, unknown> } = {};
  try {
    recorded = JSON.parse(trailer(body, "Smithable-Op") ?? "{}");
  } catch {}
  const { op, args } = recorded;
  if (!op) return undefined;
  if (op !== "editSpec") return { op, ...(args ? { args } : {}) };
  const removal = queryRemovalArgs(args);
  return removal && { op, args: removal };
}

/** Whether Redo has a change it can make again: not one that `redo` would refuse as unrepeatable. */
export function canRedo(dir: string): boolean {
  const target = redoTarget(dir);
  return Boolean(target && recordedOperation(dir, target.change));
}

/**
 * What Redo would make again: from the newest commit back, a redo takes back the undo it names,
 * an undo not taken back is the one, and any other change ends what can be redone.
 */
function redoTarget(dir: string): { undo: string; change: string } | undefined {
  if (!ownRepository(dir)) return undefined;
  const log = git(dir, ["log", "--format=%H%x1f%s%x1f%b%x1e"])
    .out.split("\x1e")
    .filter((e) => e.trim());
  const redone = new Set<string>();
  for (const entry of log) {
    const [sha = "", subject = "", body = ""] = entry.trim().split("\x1f");
    const redid = trailer(body, "Smithable-Redo");
    if (redid) {
      redone.add(redid);
      continue;
    }
    const reverted = /This reverts commit ([0-9a-f]{40})/.exec(body)?.[1];
    if (!subject.startsWith('Revert "smithable: ') || !reverted) return undefined;
    if (!redone.has(sha)) return { undo: sha, change: reverted };
  }
  return undefined;
}
