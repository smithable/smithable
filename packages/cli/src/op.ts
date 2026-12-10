import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { columnOf, plural } from "@smithable/adapter-tanstack";
import {
  AI_BADGE_OFF_REFUSAL,
  applyOperation,
  applyOperations,
  BATCH_STEPS,
  broughtMedia,
  checkOf,
  type Depth,
  type Effect,
  editAsRename,
  findOperation,
  formatDiagnostic,
  kebab,
  type OperationArgs,
  OperationError,
  type OperationResult,
  operationsFor,
  PEOPLE_PATH,
  parseOperationArgs,
  parseTheme,
  refusedArgs,
  resolveLook,
  type SpecIR,
  setCheck,
  slotName,
  storageOf,
  translationPath,
  validateAuth,
  validateContent,
  validateSpec,
  validateUx,
  verificationBefore,
  YamlEditor,
} from "@smithable/core";
import {
  countOutside,
  countValue,
  countValues,
  pruneSnapshots,
  restoreDatabase,
  snapshotDatabase,
} from "./database.js";
import { generate, type MigrationPlan } from "./generate.js";
import {
  discardChanges,
  ensureRepository,
  git,
  ownRepository,
  trailer,
  uncommittedRefusal,
} from "./git.js";
import {
  dropImport,
  importOwner,
  insertImport,
  keepImport,
  prepareImport,
  refusalText,
} from "./import.js";
import type { InkWashColours } from "./ink-wash-raster.js";
import { type Io, lap, lapFrom } from "./io.js";
import { SPEC_FILES } from "./managed.js";
import { beginOp, endOp, recoverCutOff } from "./op-recovery.js";
import {
  currentHashes,
  type PlacedStyle,
  placedRealistic,
  placeStyle,
  reseedPictures,
} from "./picture-style.js";
import { loadPlugins } from "./plugins.js";
import { ProjectBusyError, ProjectLockError, withProjectMutation } from "./project-mutation.js";
import { projectRevision, sourceDigests } from "./project-revision.js";
import { afterFailure, recordFailure } from "./report.js";
import { recordRule } from "./rules.js";
import { treeText } from "./secrets.js";
import { themeTransaction } from "./theme-transaction.js";
import { changeTree, type TreeChange, writeTreeFile } from "./tree-files.js";
import { projectThemeFiles, projectThemes, projectTranslations } from "./validate.js";
import {
  browserNotRun,
  countConsequences,
  countModels,
  customUsers,
  dataCheck,
  environment,
  keep,
  runDeeper,
  typecheckCheck,
  type Where,
} from "./verify.js";

const SPEC = "smithable.yml";
const CONTENT = "smithable.content.yml";
const AUTH = "smithable.auth.yml";
const UX = "smithable.ux.yml";
const OPLOG = ".smithable/oplog.jsonl";

/** What a change did, filled in for a host to read instead of its printed words. */
export interface Outcome {
  /** It failed partway and its files and database were put back as they were. */
  rolledBack?: boolean;
  /** It stopped to ask first: given again confirmed, it goes ahead. */
  needsConfirm?: boolean;
  /** What it did, or what it asks about, without the command to run next. */
  summary?: string;
}

export interface OpFlags {
  /** Host-only identity guard, checked after acquiring the project mutation queue. */
  projectCheck?: () => boolean;
  /**
   * Host-only optimistic precondition for a queued redo or files plan, and for a theme Apply the
   * source revision the draft was opened on (the look editor's), checked again before it writes.
   */
  expectedRevision?: string;
  /**
   * Host-only id of a theme Apply request (the look editor's), recorded with the base revision in
   * the commit's Smithable-Apply trailer and never among the operation's arguments: a retry of
   * the same request after a lost answer is answered as already done.
   */
  requestId?: string;
  /** Confirms a destructive operation. */
  yes: boolean;
  /** Studio binds a confirmation to the operation, project revision and impact it showed. */
  confirmation?: {
    project: string;
    digest?: string;
    /** A direct media choice in Look already showed the affected slots at this revision. */
    mediaChoice: boolean;
    offer: (digest: string, impact: string) => void;
  };
  /** Studio's formatting-only check runs on the same revision as a text save. */
  skipUnchanged?: (root: string) => boolean;
  /** Called through MCP: messages name the tools instead of CLI commands. */
  mcp?: boolean;
  /**
   * Who gave the arguments (refusedArgs in core): a person when unsaid; a model's proposal or an
   * MCP client may not name a stored file, and only the host fills what it reads from a record.
   */
  from?: "model" | "host";
  /** An extra commit trailer, e.g. what the model that proposed the change used. */
  trailer?: string;
  /**
   * A change that sets the project up for its owner (the hosted service making the person who
   * claimed a workspace its administrator), not one of the owner's own: the history does not
   * show it and undo passes over it.
   */
  setup?: boolean;
  /** Who imported records belong to (a user id or email); else the first admin who signed in. */
  owner?: string;
  /** The trace id of the request that asked for it (Studio's, from the front door), for a report. */
  trace?: string;
  /** The caller offers a report of a failure itself (Studio, with its log). */
  reportLater?: boolean;
  /**
   * Files the change brings with it, by their path in the project (a logo Studio was given):
   * written with the change and committed in it, so an undo takes them back too.
   */
  files?: { path: string; bytes: Uint8Array; fresh?: boolean }[];
  /** How the image library is reached (setPictureStyle); the global fetch when unsaid. */
  fetch?: typeof fetch;
  /** Studio's prepared tint, accepted only with the offer's checked project revision. */
  preparedPictures?: PlacedStyle;
  /** How deep to verify the change (change-verified.md §3.3); `change` when unsaid. */
  verify?: Depth;
  /** Where the change is made, for its result; local (or hosted, in a workspace) when unsaid. */
  where?: Where;
  /** Given the change's result (`--json`), kept or not, whenever the change got as far as one. */
  onResult?: (result: OperationResult) => void;
  /** The revision after a successful operation, while it still holds the mutation lock. */
  onSuccessRevision?: (revision: string) => void;
  /** Filled in with what the change did. */
  outcome?: Outcome;
}

/** `smithable op <name> [args…]`: applies an operation, regenerates, migrates and checkpoints. */
export function op(
  dir: string,
  io: Io,
  name: string | undefined,
  values: string[],
  flags: OpFlags,
): Promise<number> | number {
  const plugins = loadPlugins(dir);
  const operation = name === undefined ? undefined : findOperation(name, plugins);
  if (!operation) {
    // `smithable op` alone lists the operations (docs/site/start-local.md): a use, so on stdout and
    // status 0; an unknown name is a usage error, the same list on stderr with status 2.
    const say = name === undefined ? io.out : io.err;
    say(`${name ? `Unknown operation "${name}". ` : ""}Available operations:\n`);
    for (const o of operationsFor(plugins))
      say(`  ${o.name} ${o.positional.map((p) => `<${p}>`).join(" ")}  ${o.summary}\n`);
    return name === undefined ? 0 : 2;
  }
  // A word "@path" stands for that file's text (a theme file for addTheme).
  const words = values.map((w) =>
    w.startsWith("@") && existsSync(w.slice(1)) ? readFileSync(w.slice(1), "utf8") : w,
  );
  let args: ReturnType<typeof parseOperationArgs>;
  try {
    args = parseOperationArgs(operation, words);
  } catch (error) {
    // A word no argument takes, said with what to write instead.
    if (!(error instanceof OperationError)) throw error;
    io.err(`${error.message}\n`);
    return 2;
  }
  // A file to import named on the command line is the person's own choice, wherever it is: its
  // text goes in. A path that comes any other way (Studio, MCP, a model) must be in the project.
  if (
    operation.name === "importRecords" &&
    typeof args.from === "string" &&
    args.text === undefined
  ) {
    const file = resolve(dir, args.from);
    if (!existsSync(file) || !statSync(file).isFile()) {
      io.err(`There is no file ${args.from}.\n`);
      return 1;
    }
    args = { ...args, text: readFileSync(file, "utf8") };
  }
  return runOperation(dir, io, operation.name, args, flags);
}

/**
 * What applyAndCheckpoint returns when Smithable failed at a change it took on: the result was
 * not a valid file, the app did not regenerate, or it stopped halfway. That is worth a report.
 * A refusal in the operation's own words (a name that does not fit, records in the way,
 * uncommitted edits) is the person's to act on, and is not.
 */
const FAILED = -1;

/**
 * Applies an operation given its arguments, for the CLI and the MCP server alike: checks,
 * edits the spec, regenerates, migrates, and commits a checkpoint that `undo` reverts.
 */
/**
 * A change given as the files it ends with, not as an operation: the undo of an earlier change
 * (undo.ts), whose files are the change's commit reverted, or a version applied (restore.ts). It
 * goes through the same pipeline as an operation: validated, written, regenerated, migrated
 * forward and committed, with a data loss asking first.
 */
export interface FilesPlan {
  /** Each managed file's new text by its path (managed.ts), or null for one the change takes away. */
  files: Record<string, string | null>;
  /**
   * What the change does to the records' shape that the files alone do not say: the renames a
   * version applied takes back, so the migration renames the columns instead of dropping them.
   */
  effects?: Effect[];
  /** The stored fields (Model.field) and models the change empties, when the plan worked them out. */
  lost?: string[];
  /** The commit's subject (the trace reads it) and the lines of its body before the trailers. */
  subject: string;
  body: string;
  /** What the change is, for the log and the answer ("Undid: …"). */
  description: string;
  /** The operation recorded for the change, in the Smithable-Op trailer. */
  recorded: { op: string; args: Record<string, unknown> };
}

/**
 * A plan made under the project's lock, after the revision check and before anything else: its
 * checks see the project as the change will find it. A string is a refusal, said as it is.
 */
export type PlanBuilder = (dir: string) => FilesPlan | string;

export async function runFilesChange(
  dir: string,
  io: Io,
  plan: FilesPlan | { op: string; build: PlanBuilder },
  flags: OpFlags,
  run: LockedOperation = (name, args, opFlags, filesPlan) =>
    runOperation(dir, io, name, args, opFlags, filesPlan),
): Promise<number> {
  if ("build" in plan)
    return run(
      plan.op,
      {},
      { ...flags, expectedRevision: flags.expectedRevision ?? projectRevision(dir) },
      plan.build,
    );
  return run(
    plan.recorded.op,
    plan.recorded.args,
    { ...flags, expectedRevision: flags.expectedRevision ?? projectRevision(dir) },
    plan,
  );
}

/** The project's files as the operation layer reads them: the spec files, plugins and themes. */
export function projectFiles(dir: string, plugins: ReturnType<typeof loadPlugins>) {
  const contentPath = join(dir, CONTENT);
  const authPath = join(dir, AUTH);
  const uxPath = join(dir, UX);
  const contextPath = join(dir, "smithable.context.yml");
  const peoplePath = join(dir, PEOPLE_PATH);
  return {
    spec: treeText(join(dir, SPEC)),
    ...(existsSync(contentPath) ? { content: treeText(contentPath) } : {}),
    ...(existsSync(authPath) ? { auth: treeText(authPath) } : {}),
    ...(existsSync(uxPath) ? { ux: treeText(uxPath) } : {}),
    ...(existsSync(contextPath) ? { context: treeText(contextPath) } : {}),
    ...(existsSync(peoplePath) ? { people: treeText(peoplePath) } : {}),
    plugins,
    themes: projectThemes(dir),
    themePaths: Object.fromEntries(
      projectThemeFiles(dir).flatMap((path) => {
        const theme = parseTheme({ path, text: treeText(path) }).theme;
        return theme ? [[theme.name, `themes/${path.slice(path.lastIndexOf("/") + 1)}`]] : [];
      }),
    ),
    translations: projectTranslations(dir),
  };
}

/** The most steps one batch change takes, as core has it. */
export { BATCH_STEPS };

export async function runOperation(
  dir: string,
  io: Io,
  name: string,
  args: OperationArgs,
  flags: OpFlags,
  plan?: FilesPlan | PlanBuilder,
): Promise<number> {
  return withOperationMutation(dir, io, (_root, run) => run(name, args, flags, plan));
}

export type LockedOperation = (
  name: string,
  args: OperationArgs,
  flags: OpFlags,
  plan?: FilesPlan | PlanBuilder,
) => Promise<number>;

/** Lets a caller select and apply an operation under the same project mutation lock. */
export async function withOperationMutation(
  dir: string,
  io: Io,
  work: (root: string, run: LockedOperation) => Promise<number>,
): Promise<number> {
  try {
    return await withProjectMutation(dir, (root) =>
      work(root, (name, args, flags, plan) =>
        runOperationLocked(root, io, name, args, flags, plan),
      ),
    );
  } catch (error) {
    if (!(error instanceof ProjectBusyError || error instanceof ProjectLockError)) throw error;
    io.err(`${error.message}\n`);
    return 1;
  }
}

async function runOperationLocked(
  dir: string,
  io: Io,
  name: string,
  args: OperationArgs,
  flags: OpFlags,
  plan?: FilesPlan | PlanBuilder,
): Promise<number> {
  // A theme Apply's envelope given among the arguments, as callers before the flags sent it (an
  // MCP client, an older host): it is the envelope when the flags have none, and never an argument
  // of the operation (its schema takes none, and the record stays clean of it).
  const { expectedRevision, requestId, ...rest } = args;
  const given =
    name === "applyTheme" && ("expectedRevision" in args || "requestId" in args)
      ? {
          args: rest,
          flags: {
            ...flags,
            expectedRevision:
              flags.expectedRevision ??
              (typeof expectedRevision === "string" ? expectedRevision : undefined),
            requestId: flags.requestId ?? (typeof requestId === "string" ? requestId : undefined),
          },
        }
      : { args, flags };
  // What it says is kept, so that a failure can be reported (report.ts).
  const said: string[] = [];
  const kept: Io = {
    out: (text) => {
      said.push(text);
      io.out(text);
    },
    err: (text) => {
      said.push(text);
      io.err(text);
    },
  };
  const result: { r?: OperationResult } = {};
  const code = await applyAndCheckpoint(dir, kept, name, given.args, given.flags, plan, result);
  if (code === 0 && flags.onSuccessRevision) flags.onSuccessRevision(projectRevision(dir));
  if (result.r) flags.onResult?.(result.r);
  if (code !== FAILED) return code;
  recordFailure(dir, name, given.args, said.join(""), flags.trace);
  if (!flags.reportLater) afterFailure(dir, io);
  return 1;
}

async function applyAndCheckpoint(
  dir: string,
  io: Io,
  name: string,
  args: OperationArgs,
  flags: OpFlags,
  given: FilesPlan | PlanBuilder | undefined,
  out: { r?: OperationResult },
): Promise<number> {
  let plan = typeof given === "function" ? undefined : given;
  if (flags.projectCheck && !flags.projectCheck()) {
    io.err("The current project changed while this request waited. Reopen its editor.\n");
    return 1;
  }
  const started = Date.now();
  lapFrom();
  const plugins = loadPlugins(dir);
  // "batch": a list of operations as one change (args.operations), the wizard's edited proposal.
  const batch =
    name === "batch" ? (args.operations as { op: string; args: OperationArgs }[]) : undefined;
  if (batch !== undefined && !Array.isArray(batch)) {
    io.err("batch needs operations: a list of { op, args }.\n");
    return 2;
  }
  const wholeFile = (op: string, input: OperationArgs) =>
    op === "editSpec" && typeof input?.text === "string";
  const replacesFile =
    !!flags.confirmation &&
    (wholeFile(name, args) || !!batch?.some((step) => wholeFile(step?.op, step?.args)));
  if (replacesFile && !flags.expectedRevision) {
    io.err("Saving a whole file requires the project revision the draft was opened on.\n");
    return 1;
  }
  let operation = given || batch ? undefined : findOperation(name, plugins);
  if (!given && !batch && !operation) {
    io.err(`Unknown operation "${name}".\n`);
    return 2;
  }
  // A list a person can still read back as one change, and its own name for the history.
  if (batch && batch.length > BATCH_STEPS) {
    io.err(`A change takes at most ${BATCH_STEPS} steps; this one has ${batch.length}.\n`);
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
  if (
    name === "applyTheme" &&
    ((flags.requestId !== undefined && !/^[A-Za-z0-9_-]{8,80}$/.test(flags.requestId)) ||
      (flags.expectedRevision !== undefined && !/^[a-f0-9]{64}$/.test(flags.expectedRevision)))
  ) {
    io.err("The Apply request's id or source revision is malformed; reopen the look editor.\n");
    return 2;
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
  if (flags.expectedRevision && projectRevision(dir) !== flags.expectedRevision) {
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
  if (typeof given === "function") {
    const built = given(dir);
    if (typeof built === "string") {
      io.err(built.endsWith("\n") ? built : `${built}\n`);
      return 1;
    }
    plan = built;
  }
  lap("start");
  if (name !== "applyTheme") ensureRepository(dir);
  lap("repository");
  // A change cut off before (killed mid-way) is put back first, under this lock (T1996). A plan a
  // caller built before the lock from the half-written files is refused by its revision check
  // first, so the person may see that conflict before this recovery's message: retrying works.
  const recovered = name === "applyTheme" ? undefined : recoverCutOff(dir);
  if (recovered) io.err(recovered);
  if (replacesFile && recovered && projectRevision(dir) !== flags.expectedRevision) {
    io.err("The project changed during recovery. Reload the file before saving.\n");
    return 1;
  }
  const own = ownRepository(dir);
  const refused = own
    ? uncommittedRefusal(dir, "so the operation can be undone on its own")
    : undefined;
  // Only the project's own repository, clean at the start, has nothing staged of someone else's:
  // its rollback may unstage, and only it gets a marker (T1996).
  const startedClean = own && !refused;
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
  const files = projectFiles(dir, plugins);
  // An edit of the whole spec that only renames a key is the rename operation (core does the
  // same inside applyOperation); recorded as that, so the history says what happened.
  if (operation?.name === "editSpec" && typeof args.text === "string" && !args.file) {
    const rename = editAsRename(files.spec, args.text);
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
      : applyOperation(files, operation?.name ?? name, args);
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
    io.err(`${result.message}\n`);
    for (const d of result.diagnostics) io.err(`${formatDiagnostic(d)}\n`);
    // A refusal, said in words: not a failure to report (only what throws below is one).
    return 1;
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
      (["spec", "content", "auth", "ux", "context", "people"] as const).every(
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
  const before = validateSpec({ path: SPEC, text: files.spec }, { plugins: files.plugins })
    .ir as SpecIR;
  const after = validateSpec({ path: SPEC, text: result.files.spec }, { plugins: files.plugins })
    .ir as SpecIR;
  const v = verifyBefore();
  result.verification = v;
  const consequences = flags.confirmation ? v.consequences.map((entry) => ({ ...entry })) : [];
  countConsequences(dir, before, result.effects, v.consequences);

  lap("apply and validate");
  // A plan's data loss: the stored fields the files no longer have.
  const lost = plan ? (plan.lost ?? lostFields(before, after)) : [];
  const destructive = plan ? lost.length > 0 : result.destructive;
  const reviewedRevision =
    flags.confirmation && (destructive || replacesFile || flags.confirmation.digest !== undefined)
      ? projectRevision(dir)
      : undefined;
  const required = requiredButEmpty(dir, before, after, result.effects);
  // A required field over empty values is a consequence too, still refused (§4).
  if (required) v.consequences.push({ about: "records", says: required, undo: "full" });
  // Records already outside a field's narrowed bounds (T758): said with the change, not refused;
  // they keep their values until edited, when the new bounds apply.
  for (const says of outsideBounds(dir, before, after))
    v.consequences.push({ about: "records", says, undo: "full" });
  const blocker = required ?? choicesInUse(dir, before, after, result.effects);
  lap("required but empty");
  if (blocker) {
    setCheck(v, "spec", "passed", "The spec and its companion files have no errors.");
    for (const id of ["generate", "migrate"] as const)
      setCheck(v, id, "not-run", "Not run.", { reason: "refused before anything was written" });
    setCheck(v, "data", "failed", blocker, { reason: "refused before anything was written" });
    io.err(`${blocker}\n`);
    return 1;
  }
  // An import reads its file and looks its references up before anything is written: a dry
  // run, or a file with problems, stops here with every one of them.
  const importing = result.effects.find((e) => e.kind === "import-records");
  const auth = files.auth ? validateAuth({ path: AUTH, text: files.auth }, before).auth : undefined;
  const prepared =
    importing &&
    prepareImport(
      dir,
      importing,
      before,
      files.content
        ? validateContent({ path: CONTENT, text: files.content }, before).content
        : undefined,
    );
  const owner = prepared && auth ? importOwner(dir, auth, flags.owner) : null;
  if (prepared && importing) {
    if ((flags.owner || process.env.SMITHABLE_IMPORT_OWNER) && !owner)
      prepared.refusals.push({
        line: 0,
        message: `No user "${flags.owner ?? process.env.SMITHABLE_IMPORT_OWNER}" has signed in to the app.`,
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
  const placing = result.effects.find((e) => e.kind === "place-pictures");
  const recolourRevision = placing?.recolour ? projectRevision(dir) : undefined;
  let recolour: InkWashColours | undefined;
  if (placing?.recolour) {
    const themeSource = result.files.ux ?? files.ux;
    const themes = files.themes ?? [];
    const ux = themeSource && validateUx({ path: UX, text: themeSource }, after, themes).ux;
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
  const confirmation = flags.confirmation;
  if (reviewedRevision && projectRevision(dir) !== reviewedRevision) {
    io.err(
      "The project changed while this change was prepared. Review the current project before retrying.\n",
    );
    return 1;
  }
  if ((destructive && (confirmation || !flags.yes)) || confirmation?.digest !== undefined) {
    // A stored file taken out of its place (media-storage.md §2): each place named; the photo
    // library keeps the file, and undo puts it back.
    const places = (result.lostMedia ?? []).map(slotName);
    const media = places.length
      ? `this takes the stored file out of ${places.join(", ")}; the photo library keeps it, and undo puts it back.`
      : "";
    // The operation's own loss is said whenever it has one, a stored file's beside it.
    const data = plan || !result.mediaOnly;
    const effect = destructive
      ? [
          data
            ? plan
              ? `this deletes the ${lost.join(", ")} ${lost.length === 1 ? "column" : "columns"} and the values in ${lost.length === 1 ? "it" : "them"}.`
              : dataImpact(dir, result.effects, args)
            : "",
          media,
        ]
          .filter(Boolean)
          .join(" ")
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
      countConsequences(dir, before, result.effects, consequences);
      const shown = [impact, ...consequences.map((entry) => entry.says)].join("\n");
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
          ]),
        )
        .digest("hex");
      if (!flags.yes || digest !== confirmation.digest) {
        confirmation.offer(digest, shown);
        if (flags.outcome) Object.assign(flags.outcome, { needsConfirm: true, summary: shown });
        io.err(`${shown}\n`);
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
  if (name === "applyTheme") {
    if (applyBaseRevision && projectRevision(dir) !== applyBaseRevision) {
      io.err(
        "The project source changed before Apply could write it. The draft was not written.\n",
      );
      return 1;
    }
    // Establish existing history only for a real change. Its initial checkpoint changes HEAD,
    // which is our own change; verify all working source bytes independently across it.
    const workingRevision = projectRevision(dir, false);
    ensureRepository(dir);
    if (projectRevision(dir, false) !== workingRevision) {
      io.err(
        "The project source changed while history was initialized. The draft was not written.\n",
      );
      return 1;
    }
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
  const fail = (message: string) => {
    if (name === "applyTheme" && sourceMoved()) {
      io.err(
        `${message} While Apply ran, these files were changed by something else: ${movedFiles().join(", ")}. They were kept as they are now, so what Apply wrote before it failed was not rolled back. Operations are refused until the project's files are committed or discarded: look at the working diff (git status, git diff), keep or drop the changes, then continue.\n`,
      );
      return FAILED;
    }
    // A tree that had someone's edits at the start keeps what it kept before (staged ones).
    const discarded = discardChanges(dir, startedClean);
    if (snapshot) restoreDatabase(dir, id);
    if (prepared) dropImport(dir, id);
    if (discarded && flags.outcome) flags.outcome.rolledBack = true;
    io.err(
      discarded
        ? `${message} Nothing was changed.\n`
        : `${message} Its files could not all be put back: look at git status, then commit or discard them.\n`,
    );
    return FAILED;
  };

  if (name === "applyTheme" && projectRevision(dir) !== applyBaseRevision) {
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
  try {
    // A fresh file the change brings goes first: one that is there by now stops it before any other write.
    const changes: TreeChange[] = (flags.files ?? []).map((file) => ({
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
    for (const [language, text] of Object.entries(result.files.translations ?? {}))
      write(join(dir, translationPath(language)), text);
    for (const path of result.removed) changes.push({ path: join(dir, path), data: null });
    for (const file of result.added) write(join(dir, file.path), file.text);
    for (const file of placed?.files ?? []) write(join(dir, file.path), file.bytes);
    for (const file of placed?.texts ?? [])
      changes.push({ path: join(dir, file.path), data: file.text || null });
    // One child for all of them where the project has its own user.
    changeTree(changes);
    if (placed) {
      const reseeded = reseedPictures(dir, placed.swaps);
      if (placed.asDrawn) io.out(`${placed.asDrawn}\n`);
      io.out(
        `Pictures placed: ${placed.files.length ? placed.files.map((f) => f.path.replace("public/images/", "")).join(", ") : "none needed changing"}.${placed.kept.length ? ` Your own pictures stay: ${placed.kept.join(", ")}.` : ""}${reseeded ? ` Sample records with the new pictures: ${reseeded}.` : ""}\n`,
      );
    }
    // A plan's files are written as they are: its samples already follow its own names.
    if (!plan) followInSamples(dir, result.effects);
    // The imported file is kept beside the checkpoint; the log names it instead of holding it.
    const recordedArgs = plan
      ? plan.recorded.args
      : prepared && operation?.name === "importRecords"
        ? { ...args, text: undefined, from: keepImport(dir, id, prepared.text) }
        : operation?.name === "editSpec"
          ? { ...(args.file ? { file: args.file } : {}) }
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
    if (name === "applyTheme") {
      expectedSource = projectRevision(dir);
      expectedSourceFiles = sourceDigests(dir);
    }
    setCheck(v, "spec", "passed", "The spec and its companion files have no errors.");
    const migration = {
      name: migrationName(result.description),
      renames,
      values,
      models,
      apply: true,
    } as MigrationPlan;
    const code = await generate(dir, io, {
      tools: true,
      onlyChanged: true,
      force: false,
      migration,
    });
    if (code !== 0 && migration.outcome === "failed") {
      setCheck(v, "generate", "passed", "The app was regenerated.");
      setCheck(
        v,
        "migrate",
        "failed",
        "The migration could not be applied to the development database.",
      );
      return fail("Migrating the development database failed.");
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
    if (name === "applyTheme" && sourceMoved())
      return fail("The project changed before its checkpoint.");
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
    if (args.trash === false && typeof args.model === "string") mayLose.add(args.model);
    for (const key of lost) mayLose.add(key);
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

    for (const effect of result.effects) {
      if (effect.kind === "rule-identified") recordRule(dir, effect.rule, effect.text);
    }
    if (prepared && auth) insertImport(dir, prepared, before, auth, owner?.id ?? null);
    if (themeWrites) {
      if (!themeWrites.stage()) return fail("Could not stage the theme change.");
      if (sourceMoved()) return fail("The project changed while its checkpoint was staged.");
    } else git(dir, ["add", "-A"]);
    // A whole edited spec is in the diff; the trailer stays short.
    const recorded = recordedArgs;
    // A theme Apply's request id and the source revision it was made against: the host's
    // envelope, in a trailer of their own (the retry check reads it), not in the operation's record.
    const applied =
      name === "applyTheme" && flags.requestId
        ? `Smithable-Apply: ${JSON.stringify({ requestId: flags.requestId, revision: applyBaseRevision })}\n`
        : "";
    // A look is presentation only: its snapshot rolls back a failed apply, but its undo puts no
    // database back and asks nothing about records added since, a sign-in among them (T2846).
    const lookOnly = name === "applyTheme";
    const message = `${plan ? plan.subject : `smithable: ${result.description}`}\n\n${plan ? `${plan.body}\n\n` : ""}Smithable-Op: ${JSON.stringify({ op: recordedName, args: recorded })}\n${applied}Smithable-Snapshot: ${snapshot && !lookOnly ? id : "none"}\nSmithable-Duration: ${Date.now() - started} ms\n${flags.setup ? "Smithable-Setup: yes\n" : ""}${flags.trailer ? `${flags.trailer}\n` : ""}`;
    const commit = git(dir, ["commit", "-q", "-m", message]);
    if (!commit.ok) return fail(`Could not commit the change: ${commit.out}`);
    committed = true;
    v.revision = git(dir, ["rev-parse", "HEAD"]).out.trim();
    lap("commit");
    // Undo goes back through recent changes: their snapshots stay, older ones go.
    const recent = git(dir, [
      "log",
      "-50",
      "--format=%(trailers:key=Smithable-Snapshot,valueonly)",
    ]);
    pruneSnapshots(
      dir,
      new Set(
        recent.out
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean),
      ),
    );
    // The deeper checks run on the committed revision and never roll back (§3.2).
    try {
      if (depth !== "change") runDeeper(dir, v, false);
    } catch (error) {
      setCheck(v, "tests", "inconclusive", "The tests could not be run.", {
        reason: error instanceof Error ? error.message : String(error),
      });
    }
    if (depth === "browser") browserNotRun(v);
    try {
      keep(dir, v);
    } catch (error) {
      io.err(`The change's result could not be kept: ${(error as Error).message}\n`);
    }
    const summary = `${result.description}${prepared ? `: ${prepared.rows.length} added` : ""}.`;
    if (flags.outcome) flags.outcome.summary = summary;
    io.out(`${summary} Undo with: ${flags.mcp ? "smithable_undo" : "smithable undo"}\n`);
    // A merge or a split is the app's own work; any other action without "on" is custom code.
    if (operation?.name === "addAction" && !args.on && !args.merge && !args.split)
      io.out(actionNote(String(args.action)));
    return checkOf(v, "tests").state === "failed" ? 1 : 0;
  } catch (error) {
    const why = error instanceof Error ? error.message : String(error);
    // After the commit nothing rolls back (§3.2): the change stands, and undo is one step.
    if (committed) {
      io.err(`The change was committed, but what followed stopped (${why}).\n`);
      return 1;
    }
    return fail(
      `The change stopped halfway (${why}), so it is rolled back${snapshot ? ` to the database snapshot ${id}` : ""}.`,
    );
  } finally {
    if (began) endOp(dir);
  }
}

/** A plan's files as an operation's result: the texts given over the project's, a removed one out. */
function planResult(
  files: Parameters<typeof applyOperation>[0],
  plan: FilesPlan,
): ReturnType<typeof applyOperation> {
  const next = { ...files };
  const removed: string[] = [];
  const added: { path: string; text: string }[] = [];
  const keys = Object.fromEntries(
    Object.entries(SPEC_FILES).map(([key, path]) => [path, key]),
  ) as Record<string, keyof typeof SPEC_FILES>;
  const translations = { ...(files.translations ?? {}) };
  for (const [path, text] of Object.entries(plan.files)) {
    const key = keys[path] ?? (path === PEOPLE_PATH ? "people" : undefined);
    const language = /^smithable\.content\.([A-Za-z-]+)\.yml$/.exec(path)?.[1];
    if (text === null) {
      removed.push(path);
      if (key && key !== "spec") delete next[key];
      if (language) delete translations[language];
    } else if (key) next[key] = text;
    else if (language) translations[language] = text;
    else added.push({ path, text });
  }
  next.translations = translations;
  return {
    ok: true,
    files: next,
    added,
    removed,
    description: plan.description,
    destructive: false,
    effects: plan.effects ?? [],
  };
}

/** The stored fields `before` has and `after` has not: columns a change from files drops. */
export function lostFields(before: SpecIR, after: SpecIR): string[] {
  return before.models.flatMap((model) =>
    model.fields
      .filter((f) => storageOf(f) !== "none")
      .filter(
        (f) =>
          !after.models.find((m) => m.name === model.name)?.fields.some((g) => g.name === f.name),
      )
      .map((f) => `${model.name}.${f.name}`),
  );
}

/** A new custom action does nothing until its code is written: where, and what it can look like. */
export function actionNote(action: string): string {
  return `This action needs its code: src/custom/actions/${kebab(action)}.ts (until then it says it is not implemented). For example, to send a mail:
  import { sendMail } from "#/kit/mail";
  await sendMail({ to: "orders@example.com", subject: "New order", text: JSON.stringify(input) });
`;
}

/**
 * The records a narrowed bound leaves outside, for each field whose min or max now lets less in
 * (T758): a number by its value (an amount in its stored cents), a text by its length.
 */
export function outsideBounds(dir: string, before: SpecIR, after: SpecIR): string[] {
  const told: string[] = [];
  for (const model of after.models)
    for (const field of model.fields) {
      if (field.min === undefined && field.max === undefined) continue;
      const old = before.models
        .find((m) => m.name === model.name)
        ?.fields.find((f) => f.name === field.name);
      if (!old) continue;
      // Only the bounds that now let less in: a record already outside an unchanged one is not
      // this change's doing.
      const min =
        field.min !== undefined && (old.min === undefined || field.min > old.min)
          ? field.min
          : undefined;
      const max =
        field.max !== undefined && (old.max === undefined || field.max < old.max)
          ? field.max
          : undefined;
      if ((min === undefined && max === undefined) || field.type.kind !== "scalar") continue;
      const name = field.type.name;
      const text = ["string", "text", "markdown"].includes(name);
      const scale = name === "money" ? 100 : 1;
      if (!text && !["int", "decimal", "money"].includes(name)) continue;
      const { table, column } = columnOf(model.name, field.name);
      const n = countOutside(dir, table, column, {
        // An amount in its stored cents, rounded (0.14 * 100 is 14.000000000000002).
        ...(min !== undefined ? { min: Math.round(min * scale) } : {}),
        ...(max !== undefined ? { max: Math.round(max * scale) } : {}),
        length: text,
      });
      if (!n) continue;
      const bounds = [
        min !== undefined ? `${text ? "shorter than" : "below"} ${min}` : "",
        max !== undefined ? `${text ? "longer than" : "above"} ${max}` : "",
      ]
        .filter(Boolean)
        .join(" or ");
      told.push(
        `${n} ${n === 1 ? model.name.toLowerCase() : plural(model.name).toLowerCase()} already ${n === 1 ? "has" : "have"} ${field.name} ${bounds}${text ? " characters" : ""}; ${n === 1 ? "it keeps" : "they keep"} it until edited, when the new bounds apply.`,
      );
    }
  return told;
}

/**
 * Stops a choice field losing a value that records or samples still hold, unless the change
 * says what they get instead: it names the value, how many hold it, and how to say it.
 */
function choicesInUse(
  dir: string,
  before: SpecIR,
  after: SpecIR,
  effects: Effect[],
): string | undefined {
  for (const effect of effects) {
    if (effect.kind !== "change-field" || !effect.choices.length) continue;
    const old = before.models
      .find((m) => m.name === effect.model)
      ?.fields.find((f) => f.name === effect.field);
    if (old?.type.kind !== "choice") continue;
    const gone = old.type.values.filter(
      (v) => !effect.choices.includes(v) && !(v in (effect.renamed ?? {})),
    );
    const { table, column } = columnOf(effect.model, effect.field);
    const file = join(dir, "samples", `${effect.model}.yml`);
    const rows = existsSync(file) ? new YamlEditor(treeText(file)).get([]) : [];
    const samples = Array.isArray(rows) ? (rows as Record<string, unknown>[]) : [];
    for (const value of gone) {
      const records = countValue(dir, table, column, value) ?? 0;
      const inSamples = samples.filter((row) => row?.[effect.field] === value).length;
      if (!records && !inSamples) continue;
      const held = [
        records ? `${records} ${records === 1 ? "record" : "records"}` : "",
        inSamples ? `${inSamples} ${inSamples === 1 ? "sample" : "samples"}` : "",
      ]
        .filter(Boolean)
        .join(" and ");
      // Left empty only where the field may be empty.
      const field = after.models
        .find((m) => m.name === effect.model)
        ?.fields.find((f) => f.name === effect.field);
      const empty = field && !field.required ? ` (or ${value}= to leave them empty)` : "";
      return `${held} of ${effect.model} still hold "${value}" in ${effect.field}. Say what they get instead: --renames ${value}=${effect.choices[0]}${empty}.`;
    }
  }
  return undefined;
}

/**
 * A renamed or removed field follows into the project's sample records (samples/<Model>.yml),
 * as it does into the companions: the key is renamed or dropped in every record, comments kept.
 */
function followInSamples(dir: string, effects: Effect[]): void {
  for (const effect of effects) {
    // A sample file is named after its model.
    if (effect.kind === "rename-model") {
      const file = join(dir, "samples", `${effect.from}.yml`);
      if (existsSync(file))
        changeTree([{ path: join(dir, "samples", `${effect.to}.yml`), from: file }]);
      continue;
    }
    // A choice value that goes: each sample holding it gets the new one, or loses it.
    if (effect.kind === "change-field" && effect.renamed) {
      const file = join(dir, "samples", `${effect.model}.yml`);
      if (!existsSync(file)) continue;
      const editor = new YamlEditor(treeText(file));
      const rows = editor.get([]);
      for (let i = 0; Array.isArray(rows) && i < rows.length; i++) {
        const path = [String(i), effect.field];
        const value = editor.has(path) ? String(editor.get(path)) : undefined;
        if (value === undefined || !(value in effect.renamed)) continue;
        const to = effect.renamed[value];
        if (to) editor.set(path, to);
        else editor.remove(path);
      }
      writeTreeFile(file, editor.text);
      continue;
    }
    if (effect.kind !== "rename-field" && effect.kind !== "remove-field") continue;
    const file = join(dir, "samples", `${effect.model}.yml`);
    if (!existsSync(file)) continue;
    const editor = new YamlEditor(treeText(file));
    const rows = editor.get([]);
    const key = effect.kind === "rename-field" ? effect.from : effect.field;
    for (let i = 0; Array.isArray(rows) && i < rows.length; i++) {
      if (!editor.has([String(i), key])) continue;
      if (effect.kind === "rename-field") editor.renameKey([String(i), key], effect.to);
      else editor.remove([String(i), key]);
    }
    writeTreeFile(file, editor.text);
  }
}

/** "Add field phone (phone) to Customer" → "add_field_phone_phone_to_customer". */
function migrationName(description: string): string {
  return description
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "_")
    .replace(/^_|_$/g, "")
    .slice(0, 60);
}

/**
 * Stops changes the migration could not apply to existing rows: a field becoming required
 * while some rows have no value, or a new required column without a default on a table that
 * already has rows (including a field whose storage changes).
 */
export function requiredButEmpty(
  dir: string,
  before: SpecIR,
  after: SpecIR,
  effects: Effect[],
): string | undefined {
  // A renamed field is not new: look it up under its old name.
  const oldName = new Map(
    effects.flatMap((e) =>
      e.kind === "rename-field" ? [[`${e.model}.${e.to}`, e.from] as const] : [],
    ),
  );
  for (const model of after.models) {
    for (const field of model.fields) {
      const storage = storageOf(field);
      if (!field.required || field.default !== undefined || storage === "none") continue;
      const name = oldName.get(`${model.name}.${field.name}`) ?? field.name;
      const old = before.models
        .find((m) => m.name === model.name)
        ?.fields.find((f) => f.name === name);
      const reference = storage === "reference";
      const noun = (n: number) =>
        n === 1 ? model.name.toLowerCase() : plural(model.name).toLowerCase();
      if (!old || storageOf(old) !== storage) {
        const rows = countValues(dir, columnOf(model.name, "id").table, "id")?.total ?? 0;
        if (rows > 0) {
          const change = old
            ? `Change ${field.name} to optional first`
            : `Add ${field.name} as optional first`;
          return `There ${rows === 1 ? "is" : "are"} already ${rows} ${noun(rows)}, and a new required column needs a value for each. ${change} (without "!"), fill it in, then make it required${reference ? "" : ", or give it a default"}.`;
        }
        continue;
      }
      if (old.required) continue;
      const { table, column } = columnOf(model.name, name, reference);
      const counts = countValues(dir, table, column);
      const empty = counts ? counts.total - counts.filled : 0;
      if (empty > 0) {
        return `${empty} ${noun(empty)} ${empty === 1 ? "has" : "have"} no ${field.name}. Fill ${empty === 1 ? "it" : "them"} in${reference ? "" : ", or give the field a default,"} before making it required.`;
      }
    }
  }
  return undefined;
}

/** What a destructive change does to existing data, in plain words. */
function dataImpact(dir: string, effects: Effect[], args: Record<string, unknown>): string {
  // Turning a model's trash off: what is in it goes for good.
  if (args.trash === false && typeof args.model === "string") {
    const { table } = columnOf(args.model, "id");
    const counts = countValues(dir, table, "deleted_at");
    const n = counts?.filled ?? 0;
    return `this removes the ${n} ${n === 1 ? plural(args.model).toLowerCase().replace(/s$/, "") : plural(args.model).toLowerCase()} in the trash for good.`;
  }
  const removed = effects.find((e) => e.kind === "remove-field");
  const changed = effects.find((e) => e.kind === "change-field");
  const model = removed?.model ?? changed?.model ?? args.model;
  const field = removed?.field ?? changed?.field ?? args.field;
  // An operation that loses something other than a field's values (a section's kind, a language,
  // a timer) names it in its own description; no field is invented for it.
  if (typeof model !== "string" || typeof field !== "string")
    return "what it takes away is lost; undo brings it back.";
  const { table, column } = columnOf(model, field, removed?.storage === "reference");
  const counts = countValues(dir, table, column);
  const values = counts
    ? `${counts.filled} of ${counts.total} ${plural(model).toLowerCase()} have a value for it`
    : "";
  if (removed) return `this deletes the ${field} column${values ? `; ${values}` : ""}.`;
  return `this converts ${model}.${field} to a different type; values that do not fit are lost${values ? ` (${values})` : ""}.`;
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
