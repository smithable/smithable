import { randomUUID } from "node:crypto";
import { customizePage } from "./customize.js";
import {
  git,
  gitRead,
  gitUnusable,
  history,
  ownRepository,
  standing,
  trailer,
  uncommittedRefusal,
} from "./git.js";
import type { Io } from "./io.js";
import { managedOnDisk, showAt, validateManaged } from "./managed.js";
import { hostRecord, type MediaSource } from "./media-cache.js";
import {
  type FilesPlan,
  type LockedOperation,
  type Outcome,
  runFilesChange,
  withOperationMutation,
} from "./op.js";
import type { OpFlags } from "./op-flags.js";
import { recoverOrAsk, stillCutOff } from "./op-recovery.js";
import { sha256 } from "./picture-style.js";
import { projectRevision } from "./project-revision.js";
import { restore } from "./restore.js";
import { revertedFiles } from "./undo.js";
import { broughtPictures, revertedPictures } from "./undo-files.js";
import { WEBSITE_ASSETS } from "./website-assets.js";

interface RedoFlags {
  /** The answer to a loss: a change that takes values away asks again, with today's records. */
  yes?: boolean;
  /** Studio's: what is lost is offered with a digest, and only that digest is the answer. */
  confirmation?: OpFlags["confirmation"];
  mcp?: boolean;
  plan?: string;
  outcome?: Outcome;
  cutOffApart?: boolean;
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
 * time (a reload's come from the history, since what it asked may answer otherwise); the new commit names the undo it takes back (Smithable-Redo), so several undos are
 * redone in turn. The pictures it brought come from its own commit, and what it takes away is
 * asked about again: records may have been written since.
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
    io.err(gitUnusable(dir) ?? "There is nothing to redo: this project has no history yet.\n");
    return 1;
  }
  // A change that was cut off goes back first, as before any other change.
  // Not offered to an agent, so no plan is spent here.
  if (recoverOrAsk(dir, io, flags) === "stop") return 1;
  if (stillCutOff(dir)) return 1;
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
  if (recorded.op === "customizePage")
    return customizePage(
      dir,
      io,
      `page:${String(recorded.args?.page)}`,
      {
        trailer: `Smithable-Redo: ${target.undo}`,
        ...(flags.mcp ? { mcp: true } : {}),
        ...(flags.outcome ? { outcome: flags.outcome } : {}),
      },
      run,
    );
  // The library and the model may answer otherwise by now: what they gave comes from the history.
  if (recorded.op === "reloadPicture" || recorded.op === "reloadSamples") {
    const { op, args = {} } = recorded;
    return runFilesChange(
      dir,
      io,
      { op, build: (root) => madeAgain(root, target, { op, args }) },
      {
        yes: false,
        trailer: `Smithable-Redo: ${target.undo}`,
        ...(flags.mcp ? { mcp: true } : {}),
        ...(flags.outcome ? { outcome: flags.outcome } : {}),
        ...(flags.cutOffApart ? { cutOffApart: true } : {}),
      },
      run,
    );
  }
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
    const path = `public/${picture[0]}`;
    const file = gitRead(dir, ["show", `${target.change}:${path}`], 2 * 1024 * 1024);
    if (!file.ok || sha256(file.bytes) !== picture[1]) {
      io.err("The original library picture could not be read from this change.\n");
      return 1;
    }
  }
  // The pictures and the film it brought, as they were committed, even if the library's live version
  // has changed. A picture style places its own again.
  const steps = Array.isArray(args.operations) ? (args.operations as { op?: string }[]) : [];
  const styled = [recorded, ...steps].some((step) => step.op === "setPictureStyle");
  const brought = styled ? { files: [] } : broughtPictures(dir, target.change);
  if ("conflict" in brought) {
    io.err(`This change cannot be redone: ${brought.conflict} is another file since.\n`);
    return 1;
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
    // A picture chosen for a section takes nothing away that the photo library does not keep.
    yes: flags.yes === true || !!flags.confirmation || recorded.op === "setSectionPicture",
    ...(flags.confirmation ? { confirmation: flags.confirmation } : {}),
    ...(flags.mcp ? { mcp: true } : {}),
    ...(filled || picture ? { from: "host" as const } : {}),
    ...(brought.files.length ? { files: brought.files } : {}),
    expectedRevision: projectRevision(dir),
    ...(recorded.op === "applyTheme" ? { requestId: randomUUID() } : {}),
    trailer: `Smithable-Redo: ${target.undo}`,
    ...(flags.outcome ? { outcome: flags.outcome } : {}),
  });
}

/**
 * An undone change of files alone, as its undo taken back: its texts merged into what is there now,
 * its pictures with their records, and the list of the website's pictures.
 */
function madeAgain(
  dir: string,
  { undo, change }: { undo: string; change: string },
  recorded: FilesPlan["recorded"],
): FilesPlan | string {
  const conflict = (path: string) => `This change cannot be redone: ${path} is another file since.`;
  const texts = revertedFiles(dir, undo);
  if ("conflict" in texts) return conflict(texts.conflict);
  const files = { ...texts.files };
  const after = Object.values({ ...managedOnDisk(dir), ...files }).filter((text) => text !== null);
  const pictures = revertedPictures(dir, undo, after);
  if ("conflict" in pictures) return conflict(pictures.conflict);
  for (const { path, bytes } of pictures.files) if (!bytes) files[path] = null;
  const listed = showAt(dir, `${undo}^`, WEBSITE_ASSETS);
  const left = showAt(dir, undo, WEBSITE_ASSETS);
  if (listed !== left) {
    if (showAt(dir, "HEAD", WEBSITE_ASSETS) !== left) return conflict(WEBSITE_ASSETS);
    files[WEBSITE_ASSETS] = listed;
  }
  const problems = validateManaged(dir, files);
  if (problems.length)
    return `This change cannot be redone: it does not fit the app as it is now.\n${problems.map((p) => `  ${p}`).join("\n")}`;
  const subject = git(dir, ["show", "-s", "--format=%s", change]).out;
  return {
    files,
    brings: pictures.files.flatMap(({ path, bytes }) => (bytes ? [{ path, bytes }] : [])),
    filesOnly: true,
    subject,
    body: "",
    description: subject.replace(/^smithable: /, ""),
    recorded,
  };
}

/**
 * The operation a change recorded, with the arguments to run it again; undefined when it cannot be:
 * the change came from no operation, or edited a whole file's text, which is not kept.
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
  if (op === "editSpec" && !Array.isArray(args?.path)) return undefined;
  return { op, ...(args ? { args } : {}) };
}

/** The answer as last given, by the head it was read at: Studio asks for it at every project read. */
let answered: { dir: string; head: string; can: boolean } | undefined;

/** Whether Redo has a change it can make again: not one that `redo` would refuse as unrepeatable. */
export function canRedo(dir: string, { own, head } = standing(dir)): boolean {
  if (head.ok && answered?.dir === dir && answered.head === head.out) return answered.can;
  const target = redoTarget(dir, own);
  const can = Boolean(target && recordedOperation(dir, target.change));
  answered = head.ok ? { dir, head: head.out, can } : undefined;
  return can;
}

/**
 * What Redo would make again: from the newest commit back, a redo takes back the undo it names,
 * an undo not taken back is the one, and any other change ends what can be redone.
 */
function redoTarget(
  dir: string,
  own = ownRepository(dir),
): { undo: string; change: string } | undefined {
  if (!own) return undefined;
  const log = history(dir, ["--format=%H%x1f%s%x1f%b%x1e"]);
  const redone = new Set<string>();
  for (const entry of log) {
    const [sha = "", subject = "", body = ""] = entry.trim().split("\x1f");
    const redid = trailer(body, "Smithable-Redo");
    if (redid) {
      redone.add(redid);
      continue;
    }
    // The app's runtime brought up to date is no change of the person's: an undo before it stands.
    if (trailer(body, "Smithable-Runtime")) continue;
    const reverted = /This reverts commit ([0-9a-f]{40})/.exec(body)?.[1];
    if (!subject.startsWith('Revert "smithable: ') || !reverted) return undefined;
    if (!redone.has(sha)) return { undo: sha, change: reverted };
  }
  return undefined;
}
