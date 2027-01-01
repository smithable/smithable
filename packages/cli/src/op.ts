import "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";
import "@smithable/adapter-tanstack";
import {
  BATCH_STEPS,
  findOperation,
  type OperationArgs,
  OperationError,
  type OperationResult,
  operationsFor,
  parseOperationArgs,
  refusedArgs,
} from "@smithable/core";
import "./database.js";
import "./generate.js";
import { HistoryError } from "./git.js";
import { seeHelp, unknownOperation } from "./help.js";
import "./import.js";
import "./io.js";
import type { Io } from "./io.js";
import "./managed.js";
import "./op-recovery.js";
import { sectionLibraryPicture } from "./picture-style.js";
import { loadPlugins } from "./plugins.js";
import {
  ProjectBusyError,
  ProjectLockError,
  sayLongWork,
  withProjectMutation,
} from "./project-mutation.js";
import { projectRevision } from "./project-revision.js";
import { afterFailure, recordFailure } from "./report.js";
import "./rules.js";
import "./secrets.js";
import "./theme-transaction.js";
import "./tree-files.js";
import "./validate.js";
import "./verify.js";

export { actionNote } from "./op-apply.js";
export { lostFields, outsideBounds, requiredButEmpty } from "./op-data.js";
export { projectFiles } from "./op-files.js";
export type { OpFlags, Outcome } from "./op-flags.js";
export type { FilesPlan, PlanBuilder } from "./op-plan.js";

import { applyAndCheckpoint, FAILED } from "./op-apply.js";
import type { OpFlags } from "./op-flags.js";
import type { FilesPlan, PlanBuilder } from "./op-plan.js";
import { recoverRuntime } from "./op-recovery.js";
import type { UpdateFirst } from "./runtime-preflight.js";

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
    const operations = operationsFor(plugins);
    // An unknown name is a usage error: the nearest one, and not the whole list.
    if (name !== undefined) {
      io.err(unknownOperation(name, operations));
      return 2;
    }
    // `smithable op` alone lists the operations (docs/site/start-local.md).
    io.out("Available operations:\n");
    for (const o of operations)
      io.out(`  ${o.name} ${o.positional.map((p) => `<${p}>`).join(" ")}  ${o.summary}\n`);
    return 0;
  }
  // A word "@path" stands for that file's text (a theme file for addTheme).
  const fileWords = new Set<number>();
  const words = values.map((w, i) => {
    if (!(w.startsWith("@") && existsSync(w.slice(1)))) return w;
    fileWords.add(i);
    return readFileSync(w.slice(1), "utf8");
  });
  let args: ReturnType<typeof parseOperationArgs>;
  try {
    // editSpec's help says null takes the part away: the typed word null does, a file that says null is text (T4197).
    args = parseOperationArgs(operation, words, {
      fileWords,
      nullKeys: operation.name === "editSpec" ? ["value"] : [],
    });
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
  if (
    operation.name === "setSectionPicture" &&
    typeof args.src === "string" &&
    args.src.startsWith("library:")
  ) {
    const refusal = refusedArgs(operation, args, "person");
    const selector = args.src.slice("library:".length).trim();
    if (refusal || !selector) {
      io.err(`${refusal ?? "Give a picture id or concept after library:."}\n`);
      return 2;
    }
    return withOperationMutation(dir, io, async (root, run) => {
      const picture = await sectionLibraryPicture(root, selector, flags.fetch ?? fetch);
      if (typeof picture === "string") {
        io.err(`${picture}\n`);
        return 1;
      }
      const { files, ...placed } = picture;
      return run(
        operation.name,
        { ...args, ...placed, alt: args.alt ?? placed.alt },
        {
          ...flags,
          from: "host",
          files: [...(flags.files ?? []), ...files],
        },
      );
    });
  }
  const code = runOperation(dir, io, operation.name, args, flags);
  const required = (operation.schema.required as string[] | undefined) ?? [];
  if (required.every((key) => args[key] !== undefined)) return code;
  // An argument left out: after the operation's refusal, where its arguments are listed.
  return code.then((ended) => {
    if (ended !== 0) io.err(seeHelp(`op ${operation.name}`));
    return ended;
  });
}

/** What the host of a command that is a change of files is told of the update before it (updateFirst's own). */
export const updateTold = (
  dir: string,
  { outcome, runtimeChecking, runtimeProgress }: UpdateFirst = {},
): Pick<OpFlags, "outcome" | "runtimeChecking" | "runtimeProgress"> => ({
  ...(outcome ? { outcome } : {}),
  ...(runtimeProgress ? { runtimeProgress } : {}),
  runtimeChecking: (checking) => {
    // It runs the app's own tests, which may never end: nobody waits behind them without a word.
    if (checking) sayLongWork(dir, "The app has been updating to this version of Smithable");
    runtimeChecking?.(checking);
  },
});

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

/** The most steps one batch change takes, as core has it. */
export { BATCH_STEPS };

/**
 * Applies an operation given its arguments, for the CLI and the MCP server alike: checks,
 * edits the spec, regenerates, migrates, and commits a checkpoint that `undo` reverts.
 */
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
      recoverRuntime(root, io)
        ? work(root, (name, args, flags, plan) =>
            runOperationLocked(root, io, name, args, flags, plan),
          )
        : Promise.resolve(1),
    );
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
  const progress = given.flags.runtimeProgress;
  let runtimeActive = false;
  if (progress)
    given.flags = {
      ...given.flags,
      runtimeProgress(stage) {
        runtimeActive = stage !== null;
        progress(stage);
      },
    };
  let code: number;
  try {
    code = await applyAndCheckpoint(dir, kept, name, given.args, given.flags, plan, result);
  } finally {
    if (runtimeActive) progress?.(null);
  }
  if (code === 0 && flags.onSuccessRevision) flags.onSuccessRevision(projectRevision(dir));
  if (result.r) flags.onResult?.(result.r);
  // Undo by a new change, redo and restore have no CLI verification formatter of their own.
  // Point to the asynchronous result without treating the saved change as a failure.
  if (!flags.onResult && !flags.outcome && !flags.mcp && result.r?.verification?.revision) {
    const tests = result.r.verification.checks.find((c) => c.id === "tests");
    if (tests?.evidence?.ownOnly)
      io.out(`${tests.says}${tests.evidence.pendingSince ? " See smithable verify." : ""}\n`);
  }
  if (code !== FAILED) return code;
  if (flags.outcome) flags.outcome.failed = true;
  recordFailure(dir, name, given.args, said.join(""), flags.trace);
  if (!flags.reportLater) afterFailure(dir, io);
  return 1;
}
