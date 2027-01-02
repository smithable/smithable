import { createHash } from "node:crypto";
import { existsSync, lstatSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { recordTable, SIGN_IN_ROWS, samplePeople } from "@smithable/adapter-tanstack";
import {
  AI_BADGE_OFF_REFUSAL,
  applyOperation,
  applyOperations,
  BATCH_STEPS,
  broughtMedia,
  type Consequence,
  checkOf,
  type Effect,
  editRename,
  findOperation,
  formatDiagnostic,
  humanize,
  KEPT_PATH,
  kebab,
  type OperationArgs,
  type OperationResult,
  PEOPLE_PATH,
  plainReason,
  refusedArgs,
  resolveLook,
  type SpecIR,
  sectionImages,
  setCheck,
  slotName,
  specBefore,
  translationPath,
  validateAuth,
  validateContent,
  validatePeople,
  validateUx,
  verificationBefore,
} from "@smithable/core";
import {
  conversionFills,
  conversionRecords,
  conversions,
  requiredFills,
  requiredMisfits,
} from "./convert-fields.js";
import { movedInList, ownTaken } from "./custom-code.js";
import {
  databasePath,
  endSessions,
  heldRecords,
  type ImportedRows,
  keepForPerson,
  migratedSince,
  pruneSnapshots,
  restoreDatabase,
  snapshotBeforeRepeat,
  snapshotDatabase,
  snapshotRows,
} from "./database.js";
import { generate, type MigrationPlan } from "./generate.js";
import {
  detachedNote,
  discardChanges,
  git,
  gitUnusable,
  historyReady,
  ownRepository,
  ROUTE_TREE,
  trailer,
  uncommittedRefusal,
  underWayRefusal,
} from "./git.js";
import { handEdits } from "./hand-edits.js";
import type { Agreed } from "./held-records.js";
import {
  dropImport,
  importFileRefusal,
  importOwner,
  insertImport,
  keepImport,
  prepareImport,
  refusalText,
} from "./import.js";
import type { InkWashColours } from "./ink-wash-raster.js";
import { type Io, lap, lapFrom } from "./io.js";
import { keptAtFirst } from "./kept-run.js";
import { leavesRecords, RECORDS_LEFT } from "./leaves-records.js";
import {
  choicesInUse,
  choicesJoined,
  choicesKept,
  dataImpact,
  everyRecord,
  lostFields,
  namesIn,
  outsideBounds,
  requiredButEmpty,
  requiredElsewhere,
  rolesGone,
  rolesTaken,
  samplesWithout,
  stepsBack,
} from "./op-data.js";
import { AUTH, CONTENT, editedPart, lastValidSpec, projectFiles, SPEC, UX } from "./op-files.js";
import { agentQuestion, type OpFlags } from "./op-flags.js";
import { type FilesPlan, type PlanBuilder, planResult } from "./op-plan.js";
import {
  beginOp,
  cutOffFollows,
  cutOffLeftFiles,
  endOp,
  keepFailed,
  keptForCutOff,
  markWrite,
  recoverOrAsk,
  stillCutOff,
} from "./op-recovery.js";
import { followInSamples } from "./op-samples.js";
import { markOwnTests } from "./own-tests.js";
import { pendingStops } from "./pending-first.js";
import { currentHashes, placedRealistic, placeStyle, reseedPictures } from "./picture-style.js";
import { loadPlugins } from "./plugins.js";
import { projectRevision, sourceDigests } from "./project-revision.js";
import { ProjectWrites } from "./project-writes.js";
import { RULE_BASELINE, recordRules } from "./rules.js";
import {
  runtimeContinues,
  runtimeMatches,
  runtimePreflight,
  writtenByUpdate,
} from "./runtime-preflight.js";
import { specOf, specOptions } from "./spec-of.js";
import { migrationsOf, projectMigrations } from "./taken-back.js";
import { themeTransaction } from "./theme-transaction.js";
import { trashMayLose, trashStillNeeded } from "./trash-off.js";
import { changeTree, type TreeChange } from "./tree-files.js";
import {
  browserNotRun,
  countConsequences,
  countModels,
  countsSaidAfter,
  customUsers,
  dataCheck,
  environment,
  keep,
  runDeeper,
  typecheckCheck,
} from "./verify.js";
import { moveCode } from "./written-code.js";

const OPLOG = ".smithable/oplog.jsonl";
const RECORDS_UNREAD =
  "The records this change takes values from could not be read. Nothing was changed.\n";

/**
 * What applyAndCheckpoint returns when Smithable failed at a change it took on: the result was
 * not a valid file, the app did not regenerate, or it stopped halfway. That is worth a report.
 * A refusal in the operation's own words (a name that does not fit, records in the way,
 * uncommitted edits) is the person's to act on, and is not.
 */
export const FAILED = -1;

/** The pages and sections a change takes away, by their names. */
const namesGone = (effects: Effect[]): string[] =>
  effects.flatMap((e) =>
    e.kind === "remove-page"
      ? [`This takes away the page ${e.page}.`]
      : e.kind === "remove-section"
        ? [`This takes away the section ${e.section} of ${e.page}.`]
        : [],
  );

/**
 * What a change does beside its loss, for a caller who may not read the app's texts: that there is
 * more, never the words. A removed field's own line only says the loss again, and a changed one's
 * holds its choices and a count, so it is said. A new field's default is no such line, also where
 * the same list of changes changes that field after.
 */
function besides(consequences: Consequence[], effects: Effect[]): string[] {
  const field = (kind: "remove-field" | "change-field", c: Consequence) =>
    c.about === "records" &&
    !c.fills &&
    effects.some((e) => e.kind === kind && e.model === c.model && e.field === c.field);
  const more = consequences.some(
    (c) =>
      !["kept", "media"].includes(c.about) &&
      !field("remove-field", c) &&
      !field("change-field", c),
  );
  return [
    ...consequences.filter((c) => field("change-field", c)).map((c) => c.says),
    consequences.some((c) => c.about === "kept")
      ? "A rule the app's owner keeps is affected: Studio shows which."
      : "",
    more ? "It affects more than that: Studio shows what." : "",
  ];
}

/** Local pictures already in the app must be ordinary files under its own public folder. */
function pageFile(dir: string, path: string): boolean {
  const parts = path.split("/");
  for (const [i, part] of parts.entries()) {
    dir = join(dir, part);
    const stat = lstatSync(dir, { throwIfNoEntry: false });
    if (i === parts.length - 1) return !!stat?.isFile();
    if (!stat?.isDirectory()) return false;
  }
  return false;
}

export async function applyAndCheckpoint(
  dir: string,
  io: Io,
  name: string,
  args: OperationArgs,
  flags: OpFlags,
  given: FilesPlan | PlanBuilder | undefined,
  out: { r?: OperationResult },
): Promise<number> {
  let plan = typeof given === "function" ? undefined : given;
  const requestedRevision = flags.expectedRevision;
  if (flags.projectCheck && !flags.projectCheck()) {
    io.err("The current project changed while this request waited. Reopen its editor.\n");
    return 1;
  }
  const started = Date.now();
  lapFrom();
  const plugins = loadPlugins(dir);
  // A page offer uses the same batch, but always against the source it was prepared for.
  const pageChoices = name === "applyPageChoices";
  const lookDraft = pageChoices || name === "applyTheme";
  const batch =
    name === "batch" || pageChoices
      ? (args.operations as { op: string; args: OperationArgs }[])
      : undefined;
  if ((pageChoices || batch !== undefined) && !Array.isArray(batch)) {
    io.err("batch needs operations: a list of { op, args }.\n");
    return 2;
  }
  // A list a person can still read back as one change, and its own name for the history.
  if (batch && batch.length > BATCH_STEPS) {
    io.err(`A change takes at most ${BATCH_STEPS} steps; this one has ${batch.length}.\n`);
    return 2;
  }
  if (pageChoices && batch) {
    if (!requestedRevision || !/^[a-f0-9]{64}$/.test(requestedRevision)) {
      io.err("Page choices need the revision the offer was made on.\n");
      return 2;
    }
    const page = batch[0]?.args?.page;
    if (
      typeof page !== "string" ||
      !batch.every(
        (step) =>
          step?.args?.page === page &&
          [
            "setTheme",
            "setSectionLook",
            "setLandingWidth",
            "setSectionPicture",
            "setSectionFilm",
          ].includes(step.op),
      )
    ) {
      io.err("Give looks and pictures for just one page.\n");
      return 2;
    }
  }
  const wholeFile = (op: string, input: OperationArgs) =>
    op === "editSpec" && typeof input?.text === "string";
  const replacesSpec =
    wholeFile(name, args) || !!batch?.some((step) => wholeFile(step?.op, step?.args));
  const replacesFile = !!flags.confirmation && replacesSpec;
  if (replacesFile && !flags.expectedRevision) {
    io.err("Saving a whole file requires the project revision the draft was opened on.\n");
    return 1;
  }
  let operation = given || batch ? undefined : findOperation(name, plugins);
  if (!given && !batch && !operation) {
    io.err(`Unknown operation "${name}".\n`);
    return 2;
  }
  const label =
    batch && typeof args.label === "string"
      ? args.label.replace(/\s+/g, " ").trim().slice(0, 120)
      : "";
  for (const step of batch ?? (operation ? [{ op: operation.name, args }] : [])) {
    const found = findOperation(step.op, plugins);
    const refusal = found && refusedArgs(found, step.args ?? {}, flags.from ?? "person");
    if (refusal) {
      io.err(`${refusal}\n`);
      return 2;
    }
  }
  if (batch?.some((step) => step.op === "applyTheme")) {
    io.err("applyTheme is already atomic; run it as a single operation.\n");
    return 2;
  }
  // Undo takes back one import by its own records, and its file is kept out of the history.
  if (batch?.some((step) => step.op === "importRecords")) {
    io.err(
      "Records are imported on their own, not in a list of changes, so that each import can be undone: run importRecords by itself. Nothing was changed.\n",
    );
    return 2;
  }
  if (
    name === "applyTheme" &&
    ((flags.requestId !== undefined && !/^[A-Za-z0-9_-]{8,80}$/.test(flags.requestId)) ||
      (flags.expectedRevision !== undefined && !/^[a-f0-9]{64}$/.test(flags.expectedRevision)))
  ) {
    io.err("The Apply request's id or source revision is malformed; reopen the look editor.\n");
    return 2;
  }
  // A dry run of an import writes nothing, so nothing uncommitted stands in its way, no history is
  // started for it and no runtime update made (docs/design/import-file-in-project.md).
  const onlyShows = operation?.name === "importRecords" && args.dryRun === true;
  // Before anything reads the history or writes: a Git that cannot answer is not a new folder, and
  // one in the middle of a rebase or a merge gets no commit in between.
  const unusable = onlyShows ? undefined : (gitUnusable(dir) ?? underWayRefusal(dir));
  if (unusable) {
    io.err(unusable);
    return 1;
  }
  if (name === "applyTheme" && flags.requestId) {
    // The same request again (its first answer was lost): done already, when the last commit is
    // its Apply of the same draft. Before the revision check, since that Apply moved the revision.
    const head = git(dir, ["log", "-1", "--format=%B"]).out;
    let previous: { op?: string; args?: OperationArgs } | undefined;
    let request: { requestId?: string; revision?: string } | undefined;
    try {
      const op = trailer(head, "Smithable-Op");
      const apply = trailer(head, "Smithable-Apply");
      previous = op ? JSON.parse(op) : undefined;
      request = apply ? JSON.parse(apply) : undefined;
    } catch {}
    if (previous?.op === "applyTheme" && request?.requestId === flags.requestId) {
      if (JSON.stringify(canonical(previous.args)) !== JSON.stringify(canonical(args))) {
        io.err("This Apply request id was already used for another draft.\n");
        return 1;
      }
      // The same id against another source revision is not that Apply again but a conflict.
      if (flags.expectedRevision !== undefined && request.revision !== flags.expectedRevision) {
        io.err(
          "This Apply request id was already used against another version of the project source.\n",
        );
        return 1;
      }
      if (uncommittedRefusal(dir)) {
        io.err("The project changed after this Apply; reload before retrying.\n");
        return 1;
      }
      io.out("This theme Apply was already committed; nothing changed.\n");
      return 0;
    }
  }
  const pastCutOff = () => {
    const went = recoverOrAsk(dir, io, { ...flags, plan: flags.confirmation?.digest });
    if (went === "answered" && flags.confirmation) {
      const { digest: _, ...unanswered } = flags.confirmation;
      flags = { ...flags, yes: false, confirmation: unanswered };
    }
    return went !== "stop";
  };
  // An interruption after publishing the runtime leaves its commit at HEAD. First recover a
  // possible half-written app edit on top of it, then use the runtime commit's original revision.
  const revisionMoved = !!requestedRevision && projectRevision(dir) !== requestedRevision;
  if (revisionMoved && name !== "applyTheme" && runtimeMatches(dir, requestedRevision)) {
    if (!pastCutOff()) return 1;
  }
  const resumedRuntime = revisionMoved && runtimeContinues(dir, requestedRevision);
  if (revisionMoved && !resumedRuntime) {
    io.err(
      name === "applyTheme"
        ? "The project source changed since this draft opened. Reload the saved look; the draft was not written.\n"
        : name === "restoreVersion"
          ? "The app changed while you were looking. See the latest change, then apply again.\n"
          : "The project changed while this change waited. Reload before retrying.\n",
    );
    return 1;
  }
  if (flags.skipUnchanged?.(dir)) {
    io.out("Nothing to change.\n");
    return 0;
  }
  // Recover the prior authored operation before evaluating drift against its generation lock.
  const cutOff = name !== "applyTheme" && stillCutOff(dir);
  if (cutOff && !pastCutOff()) return 1;
  // Not put back whole: this change would go on from files and a database that do not belong together.
  if (name !== "applyTheme" && stillCutOff(dir)) return 1;
  if (name === "applyTheme" && cutOffLeftFiles(dir)) {
    io.err(
      "An earlier change was interrupted, and what it left in the project's files waits to be put back. The theme was not applied. Make any other change first, which puts them back, then apply the theme.\n",
    );
    return 1;
  }
  if (replacesFile && cutOff && !resumedRuntime && projectRevision(dir) !== requestedRevision) {
    io.err("The project changed during recovery. Reload the file before saving.\n");
    return 1;
  }
  const runtime: Awaited<ReturnType<typeof runtimePreflight>> = onlyShows
    ? { ok: true }
    : await runtimePreflight(
        dir,
        io,
        flags.setup,
        flags.runtimeChecking,
        flags.runtimeProgress,
        flags.moves?.length ? { keep: flags.moves } : {},
      );
  if (runtime.update && flags.outcome)
    flags.outcome.runtime = { commit: runtime.update.commit, revision: projectRevision(dir) };
  if (!runtime.ok) {
    if (flags.outcome) {
      flags.outcome.runtimeFailed = true;
      if (runtime.updateNeeded) flags.outcome.updateNeeded = true;
      if (runtime.asks) flags.outcome.updateAsks = runtime.asks;
    }
    // A question is no failure.
    if (runtime.asks) return 1;
    // The runtime update stopped on our side (its dependencies, routes or checks), and nothing of
    // the person's was wrong: a failure worth a report (T4140).
    return FAILED;
  }
  if (runtime.update || resumedRuntime) {
    // A whole file as it was before the update would take out again what the update wrote there.
    const stale = Object.keys(writtenByUpdate(dir)).find(
      (file) => plan?.files[file] !== undefined || (replacesSpec && file === "smithable.yml"),
    );
    if (stale) {
      io.err(
        `The app's update wrote in ${stale} what was left to a rule before. Your change was not made: reload, then make it again.\n`,
      );
      return 1;
    }
    const revision = projectRevision(dir);
    if (
      (flags.projectCheck && !flags.projectCheck()) ||
      (runtime.update && !runtimeContinues(dir, runtime.update.base))
    ) {
      io.err(
        "The app changed during the runtime update. Review the current app before applying the pending edit.\n",
      );
      return 1;
    }
    flags = {
      ...flags,
      expectedRevision: revision,
      ...(flags.confirmation
        ? { confirmation: { ...flags.confirmation, mediaChoice: false } }
        : {}),
    };
    flags.runtimeProgress?.("applying-edit");
  }
  if (typeof given === "function") {
    const built = given(dir);
    if (typeof built === "string") {
      io.err(built.endsWith("\n") ? built : `${built}\n`);
      return 1;
    }
    plan = built;
  }
  lap("start");
  if (!lookDraft && !onlyShows) {
    // Before the first commit of a new history too, which takes every file in the folder.
    const inTheWay =
      operation?.name === "importRecords" && typeof args.from === "string"
        ? importFileRefusal(dir, args.from)
        : undefined;
    if (inTheWay) {
      io.err(inTheWay);
      return 1;
    }
    if (!historyReady(dir, io)) return 1;
  }
  lap("repository");
  const own = ownRepository(dir);
  const refused =
    own && !onlyShows
      ? uncommittedRefusal(dir, "so the operation can be undone on its own")
      : undefined;
  // Only the project's own repository, clean at the start, has nothing staged of someone else's:
  // its rollback may unstage, and only it gets a marker (T1996).
  let startedClean = own && !refused;
  lap("uncommitted");
  if (refused && name !== "applyTheme") {
    io.err(refused);
    return 1;
  }

  const contentPath = join(dir, CONTENT);
  const authPath = join(dir, AUTH);
  const uxPath = join(dir, UX);
  const contextPath = join(dir, "smithable.context.yml");
  const peoplePath = join(dir, PEOPLE_PATH);
  const keptPath = join(dir, KEPT_PATH);
  const read = projectFiles(dir, plugins);
  const files = { ...read, ...(name === "editSpec" ? lastValidSpec(dir, read) : {}) };
  // An edit of the whole spec that only renames a key is the rename operation (core does the
  // same inside applyOperation); recorded as that, so the history says what happened.
  const asked = { name: operation?.name ?? name, args };
  if (operation?.name === "editSpec" && typeof args.text === "string" && !args.file) {
    const rename = editRename(files, args.text);
    const renamer = rename && findOperation(rename.op, plugins);
    if (rename && renamer) {
      operation = renamer;
      args = rename.args;
    }
  }
  const result = plan
    ? planResult(files, plan)
    : batch
      ? applyOperations(files, batch)
      : applyOperation(files, asked.name, asked.args);
  // The group's one line in the history (and the undo's), not one per step.
  if (result.ok && label) result.description = label;
  const depth = flags.verify ?? "change";
  // What the change will do, every check not run (change-verified.md §4); filled as it runs.
  const verifyBefore = () => {
    const custom = result.ok ? customUsers(dir) : undefined;
    return verificationBefore(files, result, {
      base: flags.expectedRevision ?? projectRevision(dir),
      environment: environment(flags.where),
      depth,
      ...(custom ? { custom } : {}),
    });
  };
  out.r = result;
  if (!result.ok) {
    result.verification = verifyBefore();
    io.err(`${result.message}\n${result.hint ? `    hint: ${result.hint}\n` : ""}`);
    const plain = plainReason(result);
    if (plain && flags.outcome) flags.outcome.plain = plain;
    for (const d of result.diagnostics) io.err(`${formatDiagnostic(d)}\n`);
    // A refusal, said in words: not a failure to report (only what throws below is one).
    return 1;
  }
  // Check paths only after core has validated the picture and film arguments.
  if (pageChoices && batch) {
    const slots = new Set<string>();
    for (const { op, args } of batch) {
      if (op !== "setSectionPicture" && op !== "setSectionFilm") continue;
      const slot = JSON.stringify([op, args.section, args.item]);
      if (slots.has(slot)) {
        io.err("Choose just one file for each place on the page. Nothing was changed.\n");
        return 1;
      }
      slots.add(slot);
      if (typeof args.asset === "string") continue;
      const path = `public/${args.src}`;
      if (
        typeof args.src !== "string" ||
        (!flags.files?.some((file) => file.path === path) && !pageFile(dir, path))
      ) {
        io.err("Every picture or film in the offer needs its file. Nothing was changed.\n");
        return 1;
      }
    }
  }
  // A model never brings in a stored file, by any operation (media-storage.md §2): the argument
  // check above stops the known routes, and this the outcome.
  const brought = flags.from === "model" && broughtMedia(files, result.files);
  if (brought) {
    io.err(`The stored file ${brought} is placed from a person's choice only, never a model's.\n`);
    return 2;
  }
  if (name === "applyTheme") {
    const unchanged =
      (["spec", "content", "auth", "ux", "context", "people", "kept"] as const).every(
        (key) => result.files[key] === files[key],
      ) &&
      result.removed.length === 0 &&
      result.added.every(
        (file) =>
          existsSync(join(dir, file.path)) &&
          readFileSync(join(dir, file.path), "utf8") === file.text,
      );
    if (unchanged) {
      io.out("The saved look already matches this draft; nothing changed.\n");
      return 0;
    }
    if (refused) {
      io.err(refused);
      return 1;
    }
    if (!existsSync(join(dir, ".smithable/files.json"))) {
      io.err(
        "Generate this project before applying a look, so its compiler-owned output can be checked safely.\n",
      );
      return 1;
    }
  }
  const after = specOf({ ...result.files, plugins: files.plugins }) as SpecIR;
  // A mended file with nothing to compare with: core asks first, and nothing here is counted.
  const known = specBefore(files, specOptions(files))?.ir;
  const before = known ?? after;
  // What was edited by hand before this change would go into its migration, unasked. A change that
  // puts back what the edit took is the way on.
  const byHand = handEdits(dir, before);
  if (
    byHand &&
    (handEdits(dir, after) ||
      result.effects.some((e) => e.kind === "rename-field" || e.kind === "rename-model"))
  ) {
    result.verification = verifyBefore();
    io.err(byHand);
    return 1;
  }
  const v = verifyBefore();
  result.verification = v;
  // The written code of an action or a query goes or moves with it.
  const written = moveCode(dir, result.effects);
  if (typeof written === "string") {
    io.err(`${written}\n`);
    return 1;
  }
  // The project's other files that take the code from where it was.
  for (const file of new Set(ownTaken(dir, written.gone).map((t) => t.file))) {
    const says = `${file} uses what changes and may need updating.`;
    if (!v.consequences.some((c) => c.says === says))
      v.consequences.push({ about: "custom-code", says, undo: "full" });
  }
  // Records opened to visitors ask as a loss does: said in the question, so not again under it.
  const opens = v.consequences.filter((c) => c.asks).map((c) => c.says);
  const consequences = flags.confirmation
    ? v.consequences.filter((c) => !c.asks).map((entry) => ({ ...entry }))
    : [];
  const auth = files.auth ? validateAuth({ path: AUTH, text: files.auth }, before).auth : undefined;
  const authAfter =
    result.files.auth === files.auth
      ? auth
      : result.files.auth
        ? validateAuth({ path: AUTH, text: result.files.auth }, after).auth
        : undefined;
  // A yes to a loss holds for the records and roles the question was worked out on, as one to a
  // proposal does (proposal-shown.ts), not for their number. Read before anything is counted: what
  // comes in between makes this ask once more, and never too little. A plan says which records itself.
  const takes =
    flags.confirmation !== undefined &&
    !plan &&
    ((result.destructive && !result.mediaOnly) ||
      v.consequences.some((c) => c.undo !== "full") ||
      rolesGone(auth, authAfter).length > 0);
  let shownFor: string | undefined;
  let unread = false;
  try {
    if (takes) shownFor = heldRecords(dir, everyRecord(before));
  } catch {
    unread = true;
  }
  countConsequences(dir, before, result.effects, v.consequences);

  lap("apply and validate");
  // A plan's data loss: the stored fields the files no longer have.
  const lost = plan ? (plan.lost ?? lostFields(before, after)) : [];
  const asks = plan?.asks ?? [];
  // A role people hold is a loss for them, whichever change takes it away.
  const taken = result.files.auth === files.auth ? [] : rolesTaken(dir, auth, authAfter);
  for (const says of taken) v.consequences.push({ about: "access", says, undo: "full" });
  const destroys = plan ? lost.length + asks.length > 0 : result.destructive;
  const elsewhere = requiredElsewhere(before, after, stepsBack(result.effects));
  // A plan's own questions name its choices.
  const choiceRecords: string[] = [];
  const joined = plan ? [] : choicesJoined(dir, before, result.effects, choiceRecords);
  const destructive =
    destroys || taken.length > 0 || opens.length > 0 || elsewhere.length > 0 || joined.length > 0;
  const reviewedRevision =
    flags.confirmation &&
    (destructive ||
      replacesFile ||
      flags.confirmation.only ||
      flags.confirmation.digest !== undefined)
      ? projectRevision(dir)
      : undefined;
  const names = namesIn(result.effects);
  // Of the records and of the samples, both said at once. A plan brings its own samples with it.
  const required =
    [
      requiredButEmpty(dir, before, after, result.effects) ??
        requiredMisfits(dir, before, after, names),
      plan ? undefined : samplesWithout(dir, before, after, result.effects),
    ]
      .filter(Boolean)
      .join(" ") || undefined;
  // A required field over empty values is a consequence too, still refused (§4).
  if (required) v.consequences.push({ about: "records", says: required, undo: "full" });
  // Records already outside a field's narrowed bounds (T758): said with the change, not refused;
  // they keep their values until edited, when the new bounds apply.
  for (const says of outsideBounds(dir, before, after))
    v.consequences.push({ about: "records", says, undo: "full" });
  const blocker =
    required ??
    trashStillNeeded(dir, before, result.effects) ??
    choicesInUse(dir, before, after, result.effects);
  lap("required but empty");
  if (blocker) {
    setCheck(v, "spec", "passed", "The spec and its companion files have no errors.");
    for (const id of ["generate", "migrate"] as const)
      setCheck(v, id, "not-run", "Not run.", { reason: "refused before anything was written" });
    setCheck(v, "data", "failed", blocker, { reason: "refused before anything was written" });
    io.err(`${blocker}\n`);
    return 1;
  }
  for (const says of elsewhere) v.consequences.push({ about: "records", says, undo: "full" });
  for (const says of plan ? [] : choicesKept(before, result.effects))
    v.consequences.push({ about: "records", says, undo: "full" });
  // An import reads its file and looks its references up before anything is written: a dry
  // run, or a file with problems, stops here with every one of them.
  const importing = result.effects.find((e) => e.kind === "import-records");
  const owner = importing && auth ? importOwner(dir, auth, flags.owner) : null;
  const prepared =
    importing &&
    prepareImport(
      dir,
      importing,
      before,
      files.content
        ? validateContent({ path: CONTENT, text: files.content }, before).content
        : undefined,
      auth,
      owner?.id ?? null,
    );
  if (prepared && importing) {
    if ((flags.owner || process.env.SMITHABLE_IMPORT_OWNER) && !owner)
      prepared.refusals.push({
        line: 0,
        message: `No user "${flags.owner ?? process.env.SMITHABLE_IMPORT_OWNER}" has signed in to the app.`,
      });
    // An owner every record needs is whoever imports: with nobody, no record can go in.
    const { model } = prepared;
    const owned = model.fields.find((f) => f.name === model.ownedBy);
    if (!owner && owned?.required && model.ownerKind === "user")
      prepared.refusals.push({
        line: 0,
        message: `Every ${humanize(model.name).toLowerCase()} needs its "${owned.name}", the one who imports, and no admin has signed in to the app yet.`,
      });
    prepared.shown += `\n${owner ? `They will belong to ${owner.email}.` : "They will belong to no one (no admin has signed in yet)."}`;
    if (prepared.refusals.length || importing.dryRun) {
      const problems = prepared.refusals.length
        ? `\n\nNothing ${importing.dryRun ? "would be" : "was"} imported:\n${refusalText(prepared.refusals)}`
        : "\n\nA dry run: nothing was added.";
      (prepared.refusals.length ? io.err : io.out)(`${prepared.shown}${problems}\n`);
      return prepared.refusals.length ? 1 : 0;
    }
  }
  // A picture style: every file fetched and checked before anything is written, or nothing is.
  // Of several in a batch the last is the style the app then has.
  const placing = result.effects.findLast((e) => e.kind === "place-pictures");
  const recolourRevision = placing?.recolour ? projectRevision(dir) : undefined;
  let recolour: InkWashColours | undefined;
  if (placing?.recolour) {
    const themeSource = result.files.ux ?? files.ux;
    const themes = files.themes ?? [];
    const contentText = result.files.content ?? files.content;
    const content = contentText
      ? validateContent({ path: CONTENT, text: contentText }, after).content
      : undefined;
    const ux =
      themeSource &&
      validateUx({ path: UX, text: themeSource }, after, themes, auth, sectionImages(content)).ux;
    if (!ux) {
      io.err("The current theme could not be read for recolouring.\n");
      return 1;
    }
    const { primary, foreground, background } = resolveLook(ux, themes).tokens.light;
    recolour = { primary, foreground, background };
    const prepared = flags.preparedPictures?.recolour;
    if (
      flags.preparedPictures &&
      (prepared?.style !== placing.style ||
        prepared.colours.primary !== primary ||
        prepared.colours.foreground !== foreground ||
        prepared.colours.background !== background)
    ) {
      io.err("The prepared pictures no longer match this theme. Nothing was changed.\n");
      return 1;
    }
  }
  const placed =
    placing &&
    ((placing.recolour && flags.preparedPictures) ||
      (await placeStyle(dir, placing.style, flags.fetch ?? fetch, undefined, recolour)));
  if (typeof placed === "string") {
    io.err(`${placed}\n`);
    return 1;
  }
  // The AI badge switched off: core read the content file; the placed pictures are the host's.
  if (result.effects.some((e) => e.kind === "ai-badge-off") && placedRealistic(dir)) {
    io.err(`${AI_BADGE_OFF_REFUSAL}\n`);
    return 1;
  }
  const stops = pendingStops(dir);
  if (stops) {
    if (flags.outcome) flags.outcome.summary = stops;
    io.err(`${stops}\n`);
    return 1;
  }
  const had = projectMigrations(dir).length;
  const confirmation = flags.confirmation;
  if (reviewedRevision && projectRevision(dir) !== reviewedRevision) {
    io.err(
      "The project changed while this change was prepared. Review the current project before retrying.\n",
    );
    return 1;
  }
  // The records the yes is given for, looked at once more in the transaction that migrates.
  let agreed: Agreed | undefined;
  const forwardRecords = plan ? [] : [...conversionRecords(before, after, names), ...choiceRecords];
  const hadDatabase = forwardRecords.length > 0 && existsSync(databasePath(dir));
  const readHeld = (queries: string[], strict: boolean) => {
    try {
      return heldRecords(dir, queries, strict);
    } catch {
      io.err(RECORDS_UNREAD);
      return undefined;
    }
  };
  if (forwardRecords.length) {
    const held = readHeld(forwardRecords, true);
    if (held === undefined) return 1;
    agreed = { queries: forwardRecords, held, strict: true };
  }
  const choices = joined.map((say) => say());
  for (const says of choices)
    v.consequences.push({ about: "records", says, undo: "data-snapshot" });
  if (
    (destructive && (confirmation || !flags.yes)) ||
    confirmation?.only ||
    confirmation?.digest !== undefined
  ) {
    // A stored file taken out of its place (media-storage.md §2): each place named; the photo
    // library keeps the file, and undo puts it back.
    const places = (result.lostMedia ?? []).map(slotName);
    const media = places.length
      ? `this takes the stored file out of ${places.join(", ")}; the photo library keeps it, and undo puts it back.`
      : "";
    // The operation's own loss is said whenever it has one, a stored file's beside it.
    const data = destroys && (plan || !result.mediaOnly);
    const loses = !data
      ? ""
      : plan
        ? [
            ...(lost.length
              ? [
                  `this deletes the ${lost.join(", ")} ${lost.length === 1 ? "column" : "columns"} and the values in ${lost.length === 1 ? "it" : "them"}.`,
                ]
              : []),
            ...asks.map((a) => a.says),
          ].join(" Also ")
        : dataImpact(dir, before, after, result.effects, args);
    const sentences = (all: string[]) => all.filter(Boolean).join(" ");
    const effect = destructive
      ? sentences([loses, ...choices, media, ...taken, ...opens, ...elsewhere])
      : "";
    const impact = effect ? `${result.description}: ${effect}` : result.description;
    const pictureChoice =
      name === "setSectionPicture" || batch?.every((step) => step.op === "setSectionPicture");
    const alreadyShown =
      flags.yes &&
      confirmation?.digest === undefined &&
      confirmation?.mediaChoice &&
      result.mediaOnly &&
      pictureChoice &&
      !plan;
    if (confirmation && !alreadyShown) {
      if (unread) {
        io.err(RECORDS_UNREAD);
        return 1;
      }
      countConsequences(dir, before, result.effects, consequences);
      const shown = [impact, ...consequences.map((entry) => entry.says)].join("\n");
      if (plan?.records?.length) {
        const held = readHeld(plan.records, false);
        if (held === undefined) return 1;
        agreed = { queries: plan.records, held };
      }
      if (agreed?.strict) {
        const held = readHeld(agreed.queries, true);
        if (held === undefined) return 1;
        if (held !== agreed.held) {
          io.err(
            "The affected records changed while the question was prepared. Review it again.\n",
          );
          return 1;
        }
      }
      const digest = createHash("sha256")
        .update(
          JSON.stringify([
            confirmation.project,
            reviewedRevision,
            name,
            canonical(args),
            shown,
            (flags.files ?? []).map(({ path, bytes }) => [
              path,
              createHash("sha256").update(bytes).digest("hex"),
            ]),
            ...(agreed ? [agreed.held] : []),
            ...(shownFor ? [shownFor] : []),
          ]),
        )
        .digest("hex")
        .slice(0, 12);
      if (confirmation.only || !flags.yes || digest !== confirmation.digest) {
        confirmation.offer(digest, shown, {
          opens: opens.length > 0,
          inNames: sentences([
            sentences([
              ...namesGone(result.effects),
              loses,
              ...choices,
              media,
              ...taken,
              ...elsewhere,
            ]) || "This takes nothing away.",
            ...besides(consequences, result.effects),
          ]),
          asks: effect,
        });
        if (flags.outcome) Object.assign(flags.outcome, { needsConfirm: true, summary: shown });
        io.err(
          flags.mcp ? agentQuestion(shown, digest, confirmation.digest, "apply it") : `${shown}\n`,
        );
        return 1;
      }
    } else if (!flags.yes) {
      if (flags.outcome) Object.assign(flags.outcome, { needsConfirm: true, summary: impact });
      io.err(`${impact}\nRun again with ${flags.mcp ? "confirm: true" : "--yes"} to apply it.\n`);
      return 1;
    }
  }

  if (flags.projectCheck && !flags.projectCheck()) {
    io.err("The current project changed before this request could write. Reopen its editor.\n");
    return 1;
  }
  // The source revision Apply writes against: the host's precondition, or the source as it is
  // now (the CLI, MCP), checked again across every step until the commit.
  let applyBaseRevision = flags.expectedRevision;
  if (lookDraft) {
    if (applyBaseRevision && projectRevision(dir) !== applyBaseRevision) {
      io.err(
        "The project source changed before Apply could write it. The draft was not written.\n",
      );
      return 1;
    }
    // Establish existing history only for a real change. Its initial checkpoint changes HEAD,
    // which is our own change; verify all working source bytes independently across it.
    const workingRevision = projectRevision(dir, false);
    if (!historyReady(dir, io)) return 1;
    if (projectRevision(dir, false) !== workingRevision) {
      io.err(
        "The project source changed while history was initialized. The draft was not written.\n",
      );
      return 1;
    }
    if (pageChoices && !own) startedClean = true;
    applyBaseRevision = projectRevision(dir);
  }

  // The data check's counts before (§3.1): every stored column of the models the change touches.
  const renamedTo = new Map(
    result.effects.flatMap((e) => (e.kind === "rename-model" ? [[e.from, e.to] as const] : [])),
  );
  const countedBefore = countModels(
    dir,
    before,
    before.models
      .map((m) => m.name)
      .filter((m) => v.changed.models.includes(renamedTo.get(m) ?? m)),
  );
  const id = new Date().toISOString().replace(/[-:.]/g, "").replace("T", "-").slice(0, 17);
  const snapshot = snapshotDatabase(dir, id);
  lap("database snapshot");
  const themeWrites =
    name === "applyTheme"
      ? themeTransaction(dir, [
          SPEC,
          CONTENT,
          AUTH,
          UX,
          "smithable.context.yml",
          PEOPLE_PATH,
          KEPT_PATH,
          ...Object.keys(result.files.translations ?? {}).map(translationPath),
          ...result.added.map((file) => file.path),
        ])
      : undefined;
  let expectedSource: string | undefined;
  let expectedSourceFiles: Record<string, string> = {};
  const sourceMoved = () => {
    if (expectedSource === undefined) return false;
    try {
      return projectRevision(dir) !== expectedSource || !!themeWrites?.externalChange();
    } catch {
      return true;
    }
  };
  /** The files someone else changed while Apply ran: the source files, and those outside it. */
  const movedFiles = () => {
    try {
      const now = sourceDigests(dir);
      const source = Object.keys({ ...expectedSourceFiles, ...now }).filter(
        (file) => expectedSourceFiles[file] !== now[file],
      );
      return [...new Set([...source, ...(themeWrites?.externalChanges() ?? [])])];
    } catch {
      return ["(the source files could not be read)"];
    }
  };
  /** A failed change left its files, so its marker stays: the next change tries to put it back. */
  let leftAsIs = false;
  // What the change itself wrote in the database beside its migration. Until either is in, the
  // database is as people left it, with what they entered meanwhile, and a failure leaves it so: a
  // migration and an import are a transaction each, which takes itself back.
  let wrote: "import" | "rows" | undefined;
  let imported: ImportedRows | undefined;
  /** What people entered since the change began goes with a database that is put back: said here. */
  const enteredMeanwhile = (): string => {
    let [some, one] = ["Anything", true];
    try {
      const { tables, unknown, reshaped } = snapshotRows(dir, id, imported, SIGN_IN_ROWS);
      const n = tables.reduce((sum, t) => sum + t.added + t.changed, 0);
      if (wrote !== "rows" && !unknown.length && !reshaped.length) {
        if (!n) return "";
        [some, one] = n === 1 ? ["1 record", true] : [`${n} records`, false];
      }
    } catch {
      // Not to be told: said as something that may be.
    }
    return `${some} added or changed in the running app while the change ran ${one ? "is" : "are"} gone: the development database is as it was before the change.\n`;
  };
  const fail = (message: string) => {
    if (name === "applyTheme" && sourceMoved()) {
      io.err(
        `${message} While Apply ran, these files were changed by something else: ${movedFiles().join(", ")}. They were kept as they are now, so what Apply wrote before it failed was not rolled back. Operations are refused until the project's files are committed or discarded: look at the working diff (git status, git diff), keep or drop the changes, then continue.\n`,
      );
      return FAILED;
    }
    // Everything not committed goes, whoever wrote it: kept on a ref first, or left where it is.
    const kept = keepFailed(dir, id);
    if (kept === undefined) {
      leftAsIs = true;
      io.err(
        `${message} Its files could not be kept aside, so nothing was put back: look at git status, then commit or discard them.${snapshot ? ` The development database from before the change is the snapshot ${keepForPerson(dir, id)}.` : ""}\n`,
      );
      return FAILED;
    }
    // Asked before the files go back: the migrations that ran are among them.
    const goesBack = snapshot && (wrote !== undefined || migratedSince(dir, id));
    const entered = goesBack ? enteredMeanwhile() : "";
    // A tree that had someone's edits at the start keeps what it kept before (staged ones).
    const discarded = discardChanges(dir, startedClean);
    let ahead: string | undefined;
    try {
      if (goesBack) restoreDatabase(dir, id, undefined, (warning) => io.err(`${warning}\n`));
    } catch (error) {
      // The marker stays, so that the next change puts the database back before anything else.
      leftAsIs = true;
      ahead = error instanceof Error ? error.message : String(error);
    }
    if (prepared && !ahead) dropImport(dir, id);
    if (discarded && !ahead && flags.outcome) flags.outcome.rolledBack = true;
    // Before the failure's own line, which stays the last: a report takes that one.
    if (kept)
      io.err(
        `The project's files as they were when the change failed, with anything else written meanwhile, are kept in ${kept} (git show ${kept}:<file>).\n`,
      );
    if (ahead) {
      io.err(
        `${message} The development database could not be put back (${ahead}), so it is ahead of the files. ${began ? "The next change tries again." : `From before the change it is the snapshot ${keepForPerson(dir, id)}.`}\n`,
      );
      return FAILED;
    }
    if (entered) io.err(entered);
    io.err(
      discarded
        ? `${message} ${entered ? "The project's files were restored." : "Nothing was changed."}\n`
        : `${message} Its files could not all be put back: look at git status, then commit or discard them.\n`,
    );
    return FAILED;
  };

  if (lookDraft && projectRevision(dir) !== applyBaseRevision) {
    io.err("The project source changed before Apply could write it. The draft was not written.\n");
    return 1;
  }
  if (recolourRevision && projectRevision(dir) !== recolourRevision) {
    io.err("The project changed while the pictures were prepared. Nothing was changed.\n");
    return 1;
  }
  // The pictures were planned before their files were fetched: someone may have changed one since.
  if (placed && JSON.stringify(currentHashes(dir)) !== JSON.stringify(placed.planned)) {
    io.err("A picture changed while the style's pictures were fetched. Nothing was changed.\n");
    return 1;
  }
  // From the first write to the commit: rollback only while no newer editor files would be lost.
  let committed = false;
  // Only a kill leaves this marker: every way out of the try below removes it.
  // Not for a theme Apply: it may run on a tree with edits, and never touches another's marker.
  const began =
    startedClean && name !== "applyTheme" && beginOp(dir, { id, snapshot, importing: !!prepared });
  // What the change writes, so that its commit takes that and nothing else; a theme Apply has its own.
  const writes = themeWrites ? undefined : new ProjectWrites(dir);
  try {
    // A fresh file the change brings goes first: one that is there by now stops it before any other write.
    const changes: TreeChange[] = [...(flags.files ?? []), ...(plan?.brings ?? [])].map((file) => ({
      path: join(dir, file.path),
      data: file.bytes,
      fresh: file.fresh,
    }));
    changes.push({ path: join(dir, SPEC), data: result.files.spec });
    const write = (path: string, data: string | Uint8Array | undefined) => {
      if (data !== undefined) changes.push({ path, data });
    };
    write(contentPath, result.files.content);
    write(authPath, result.files.auth);
    write(uxPath, result.files.ux);
    write(contextPath, result.files.context);
    write(peoplePath, result.files.people);
    write(keptPath, result.files.kept);
    for (const [language, text] of Object.entries(result.files.translations ?? {}))
      write(join(dir, translationPath(language)), text);
    for (const path of result.removed) changes.push({ path: join(dir, path), data: null });
    for (const file of result.added) write(join(dir, file.path), file.text);
    changes.push(...written.changes, ...movedInList(dir, written.moved));
    for (const file of placed?.files ?? []) write(join(dir, file.path), file.bytes);
    for (const file of placed?.texts ?? [])
      changes.push({ path: join(dir, file.path), data: file.text || null });
    // One child for all of them where the project has its own user.
    if (writes) writes.change(changes);
    else changeTree(changes);
    if (placed) {
      if (began && placed.swaps.length) markWrite(dir);
      const reseeded = reseedPictures(dir, placed.swaps);
      if (reseeded) wrote = "rows";
      if (placed.asDrawn) io.out(`${placed.asDrawn}\n`);
      io.out(
        `Pictures placed: ${placed.files.length ? placed.files.map((f) => f.path.replace("public/images/", "")).join(", ") : "none needed changing"}.${placed.kept.length ? ` Your own pictures stay: ${placed.kept.join(", ")}.` : ""}${reseeded ? ` Sample records with the new pictures: ${reseeded}.` : ""}\n`,
      );
    }
    // A plan's files are written as they are: its samples already follow its own names.
    if (!plan) {
      const samples = result.effects.flatMap((e) =>
        e.kind === "rename-model" ? [e.from, e.to] : "model" in e ? [e.model] : [],
      );
      const finish = writes?.watch(() => samples.map((m) => join(dir, "samples", `${m}.yml`)));
      followInSamples(dir, result.effects);
      finish?.();
    }
    // The imported file is kept beside the checkpoint; the log names it instead of holding it.
    const recordedArgs = plan
      ? plan.recorded.args
      : prepared && operation?.name === "importRecords"
        ? { ...args, text: undefined, from: keepImport(dir, id, prepared.text) }
        : operation?.name === "editSpec"
          ? editedPart(args)
          : args;
    const recordedName = plan ? plan.recorded.op : (operation?.name ?? name);
    changeTree([
      {
        path: join(dir, OPLOG),
        data: `${JSON.stringify({ id, op: recordedName, args: recordedArgs, description: result.description })}\n`,
        append: true,
      },
    ]);
    // Only stored fields have a column to rename; a list of related records stores nothing.
    // A renamed model keeps its rows: its tables are renamed, never dropped and made anew.
    const models = result.effects.flatMap((e) =>
      e.kind === "rename-model" ? [{ from: e.from, to: e.to }] : [],
    );
    const renames = result.effects.flatMap((e) =>
      e.kind === "rename-field" && e.storage !== "none"
        ? [{ model: e.model, from: e.from, to: e.to, reference: e.storage === "reference" }]
        : [],
    );
    // Records holding a choice value that goes get what the change says.
    const values = result.effects.flatMap((e) =>
      e.kind === "change-field" && e.renamed
        ? Object.entries(e.renamed).map(([from, to]) => ({
            model: e.model,
            field: e.field,
            from,
            to,
          }))
        : [],
    );
    if (lookDraft) {
      expectedSource = projectRevision(dir);
      expectedSourceFiles = sourceDigests(dir);
    }
    setCheck(v, "spec", "passed", "The spec and its companion files have no errors.");
    const migration = {
      name: migrationName(result.description),
      renames,
      values,
      models,
      converts: conversions(before, after, names),
      fill: [...conversionFills(before, after, names), ...requiredFills(before, after, names)],
      ...(plan?.recorded.op === "undo"
        ? { takesBack: migrationsOf(dir, String(plan.recorded.args.change)) }
        : {}),
      // No database, no records: whatever makes one now has nothing in it that was asked about.
      ...(agreed && (hadDatabase || existsSync(databasePath(dir))) ? { agreed } : {}),
      before: had,
      apply: true,
    } as MigrationPlan;
    const code = await generate(dir, io, {
      tools: true,
      onlyChanged: true,
      force: false,
      migration,
      ...(flags.moves?.length ? { overwrite: flags.moves } : {}),
      ...(writes ? { writes } : {}),
    });
    if (code !== 0 && migration.outcome === "stale") {
      // The app was in use meanwhile: nobody's fault to report, and the yes was for other records.
      fail(
        "A record this change takes a value from was changed while it was prepared. Review it again.",
      );
      return 1;
    }
    if (code !== 0 && migration.outcome === "failed") {
      setCheck(v, "generate", "passed", "The app was regenerated.");
      setCheck(
        v,
        "migrate",
        "failed",
        "The migration could not be applied to the development database.",
      );
      // A migration applied twice before (docs/design/doubled-migration.md): the newest change's copy
      // may be from before it. Asked while the database is still as the refusal found it.
      const { undoableChanges } = await import("./undo.js");
      const { repeated } = migration;
      let copy: string | undefined;
      try {
        if (repeated !== undefined) copy = undoableChanges(dir)[0]?.snapshot;
      } catch {
        // A history that cannot be read names no way out; the failed change still goes back.
      }
      return fail(
        copy && repeated !== undefined && snapshotBeforeRepeat(dir, copy, repeated)
          ? "Migrating the development database failed. Undo of the newest change is a way out: it puts back the database from before that change, so records added or edited since then go, and it says first how many."
          : "Migrating the development database failed.",
      );
    }
    if (code !== 0) {
      setCheck(v, "generate", "failed", "Regenerating the app failed.");
      return fail(`Regenerating the app failed.`);
    }
    setCheck(v, "generate", "passed", "The app was regenerated with its tools.");
    setCheck(
      v,
      "migrate",
      "passed",
      migration.outcome === "applied"
        ? "The development database was migrated."
        : "No migration was needed: the database's shape did not change.",
    );
    if (sourceMoved()) return fail("The project changed before its checkpoint.");
    lap("generate and tools");
    // What a confirmed change may empty: a type converted, a choice value cleared, the trash.
    const typeOf = (ir: SpecIR, model: string, field: string) =>
      ir.models.find((m) => m.name === model)?.fields.find((f) => f.name === field)?.type;
    const mayLose = new Set(
      result.effects.flatMap((e) =>
        e.kind === "change-field" &&
        ((result.destructive &&
          typeOf(before, e.model, e.field) !== typeOf(after, e.model, e.field)) ||
          Object.values(e.renamed ?? {}).includes(""))
          ? [`${e.model}.${e.field}`]
          : [],
      ),
    );
    for (const key of trashMayLose(before, result.effects)) mayLose.add(key);
    for (const key of [...lost, ...asks.map((a) => a.key)]) mayLose.add(key);
    const data = dataCheck(
      countedBefore,
      countModels(dir, after, v.changed.models),
      result.effects,
      mayLose,
    );
    setCheck(v, "data", data.state, data.says, data.reason ? { reason: data.reason } : {});
    if (data.state === "failed") return fail(`The data check failed: ${data.says}`);
    // The app's own code failing its type check is the person's to fix, not a failure to report.
    if (depth !== "change" && !typecheckCheck(dir, v)) {
      const setup = checkOf(v, "dependencies");
      fail(setup.state === "failed" ? setup.says : "The app's type check failed.");
      return 1;
    }
    lap("data and type check");

    const finishRules = writes?.watch(() => [join(dir, RULE_BASELINE)]);
    followLast(dir, result.effects, after);
    finishRules?.();
    // A sample user who is gone is signed out of the preview with the change that removed them.
    if (auth && files.people !== result.files.people) {
      const listed = (text = "") =>
        samplePeople(validatePeople({ path: PEOPLE_PATH, text }, auth).people);
      const now = listed(result.files.people);
      const gone = listed(files.people).filter(
        (was) => !now.some((is) => is.id === was.id && is.name === was.name),
      );
      if (began && gone.length) markWrite(dir);
      if (
        gone.length &&
        endSessions(
          dir,
          gone.map((person) => person.id),
        )
      )
        wrote = "rows";
    }
    if (prepared && auth) {
      const at = Date.now();
      if (began) markWrite(dir);
      insertImport(dir, prepared, before, auth, owner?.id ?? null, at);
      imported = { table: recordTable(prepared.model), at };
      wrote = "import";
    }
    if (themeWrites) {
      if (!themeWrites.stage()) return fail("Could not stage the theme change.");
      if (sourceMoved()) return fail("The project changed while its checkpoint was staged.");
      if (!cutOffFollows(dir))
        return fail(
          "An earlier change was interrupted and still waits to go back, and that this theme comes before it could not be written down.",
        );
    }
    // A whole edited spec is in the diff; the trailer stays short.
    const recorded = recordedArgs;
    // A theme Apply's request id and the source revision it was made against: the host's
    // envelope, in a trailer of their own (the retry check reads it), not in the operation's record.
    const applied =
      name === "applyTheme" && flags.requestId
        ? `Smithable-Apply: ${JSON.stringify({ requestId: flags.requestId, revision: requestedRevision ?? applyBaseRevision })}\n`
        : "";
    // A look is presentation only: its snapshot rolls back a failed apply, but its undo puts no
    // database back and asks nothing about records added since, a sign-in among them (T2846).
    // So is a plan of files alone, unless a migration ran with it.
    const lookOnly =
      name === "applyTheme" ||
      name === "removeLookOverride" ||
      ((pageChoices || plan?.filesOnly) && migration.outcome !== "applied");
    // One that touched nothing of the database: its undo leaves the records as they are.
    const recordsLeft =
      !wrote &&
      migration.outcome === undefined &&
      !!writes &&
      leavesRecords(writes.changedPaths(), { ir: known, auth }, { ir: after, auth: authAfter });
    const message = `${plan ? plan.subject : `smithable: ${result.description}`}\n\n${plan?.body ? `${plan.body}\n\n` : ""}Smithable-Op: ${JSON.stringify({ op: recordedName, args: recorded })}\n${applied}Smithable-Snapshot: ${snapshot && !lookOnly ? id : "none"}\n${recordsLeft ? RECORDS_LEFT : ""}${imported ? `Smithable-Imported: ${JSON.stringify(imported)}\n` : ""}Smithable-Duration: ${Date.now() - started} ms\n${flags.setup ? "Smithable-Setup: yes\n" : ""}${flags.trailer ? `${flags.trailer}\n` : ""}`;
    // The log is only ever added to, and the route tree is Studio's generated file, which the
    // preview may have written first (uncommittedRefusal): both as they are now.
    const commit: ReturnType<ProjectWrites["commitWritten"]> = writes
      ? writes.commitWritten(message, [OPLOG, ROUTE_TREE])
      : git(dir, ["commit", "-q", "-m", message]);
    if (!commit.ok) return fail(`Could not commit the change: ${commit.out}`);
    committed = true;
    v.revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
    if (flags.outcome) flags.outcome.change = v.revision;
    countsSaidAfter(v.consequences);
    lap("commit");
    // Undo goes back through recent changes: their snapshots stay, older ones go. Those a message
    // named to a person stay too, the newest of them (database.ts).
    const recent = git(dir, [
      "log",
      "-50",
      "--format=%(trailers:key=Smithable-Snapshot,valueonly)",
    ]);
    // A theme Apply may commit while a cut-off change still waits to go back.
    const waiting = keptForCutOff(dir);
    const named = recent.out
      .split("\n")
      .map((l) => l.trim())
      .filter(Boolean);
    // Not known which ones are needed: the next change cleans.
    if (recent.ok && waiting) pruneSnapshots(dir, new Set([...named, ...waiting]));
    // The deeper checks run on the committed revision and never roll back (§3.2).
    try {
      if (depth !== "change") runDeeper(dir, v, false);
      else markOwnTests(dir, v);
    } catch (error) {
      setCheck(v, "tests", "inconclusive", "The tests could not be run.", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    if (depth === "browser") browserNotRun(v);
    if (flags.outcome)
      flags.outcome.testing = checkOf(v, "tests").evidence?.pendingSince ? v.revision : undefined;
    keptAtFirst(dir, v);
    try {
      keep(dir, v);
    } catch (error) {
      io.err(`The change's result could not be kept: ${(error as Error).message}\n`);
    }
    const summary = `${result.description}${prepared ? `: ${prepared.rows.length} added` : ""}.`;
    if (flags.outcome) flags.outcome.summary = summary;
    io.out(`${summary} Undo with: ${flags.mcp ? "smithable_undo" : "smithable undo"}\n`);
    const left = detachedNote(dir);
    if (left) io.out(left);
    if (commit.behind)
      io.err(
        `The change is made, but Git's index does not have it yet, and until it does the next change is refused. ${commit.behind}\n`,
      );
    if (written.gone.length) {
      const to = [...written.moved].map(([from, path]) => `${from} is now ${path}`);
      const taken = written.gone.filter((path) => !written.moved.has(path));
      if (taken.length) to.push(`${taken.join(" and ")} went with it`);
      const others = v.consequences.filter((c) => c.about === "custom-code").map((c) => c.says);
      io.out(`${[`${to.join("; ")}.`, ...others].join("\n")}\n`);
    }
    // A merge or a split is the app's own work; any other action without "on" is custom code.
    if (operation?.name === "addAction" && !args.on && !args.merge && !args.split)
      io.out(actionNote(String(args.action)));
    // A finding after a saved edit must not cause Studio or an agent to retry that edit.
    return depth !== "change" && checkOf(v, "tests").state === "failed" ? 1 : 0;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    // After the commit nothing rolls back (§3.2): the change stands, and undo is one step.
    if (committed) {
      io.err(`The change was committed, but what followed stopped (${why}).\n`);
      return 1;
    }
    return fail(`The change stopped halfway (${why}), so it is rolled back.`);
  } finally {
    if (began && !leftAsIs) endOp(dir);
  }
}

/** The last of what a change's effects ask of this host. */
function followLast(dir: string, effects: readonly Effect[], after: SpecIR): void {
  recordRules(dir, effects, after);
  for (const effect of effects) accountedFor(effect);
}

/**
 * The one place that names every kind of effect: a new one does not compile until it is here,
 * with where it is followed or among those that need nothing.
 */
function accountedFor(effect: Effect): void {
  switch (effect.kind) {
    // The recorded texts (recordRules), once for all of a change's effects.
    case "rule-identified":
      return;
    // Followed by name in applyAndCheckpoint, which refuses or prepares them before the first write.
    case "import-records":
    case "place-pictures":
    case "ai-badge-off":
      return;
    // The code written for it went or moved with the change's files (moveCode).
    case "remove-action":
    case "remove-query":
    case "rename-action":
    case "rename-query":
      return;
    // The samples (followInSamples), the migration and the data check took these from the effects.
    case "rename-model":
    case "rename-field":
    case "remove-field":
    case "change-field":
    case "remove-trash":
      return;
    // Nothing for the host: the files core gave say it all, and generate goes by them.
    case "remove-model":
    case "rename-page":
    case "move-page":
    case "remove-page":
    case "remove-section":
    case "remove-outgoing":
      return;
    default:
      effect satisfies never;
  }
}

/** A new custom action does nothing until its code is written: where, and what it can look like. */
export function actionNote(action: string): string {
  return `This action needs its code: src/custom/actions/${kebab(action)}.ts (until then it says it is not implemented). For example, to send a mail:
  import { sendMail } from "#/kit/mail";
  await sendMail({ to: "orders@example.com", subject: "New order", text: JSON.stringify(input) });
`;
}

/** "Add field phone (phone) to Customer" → "add_field_phone_phone_to_customer". */
function migrationName(description: string): string {
  return description
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 60);
}

/** Stable payload identity for a retry with the same object keys in a different order. */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([key, item]) => [key, canonical(item)]),
    );
  return value;
}
