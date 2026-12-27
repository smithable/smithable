import type { KeptNames, KeptRename } from "@smithable/core";
import { namesAfter } from "@smithable/core";
import { git, trailer } from "./git.js";
import { SPEC_FILES } from "./managed.js";

/** One operation as a commit recorded it; `back` when a revert did it backwards. */
export interface RecordedStep {
  op?: string | undefined;
  args: Record<string, unknown>;
  back?: boolean;
}

/** A commit's recorded steps, in order: a batch's operations, an applied version's renames. */
function recordedSteps(message: string): RecordedStep[] {
  let recorded: { op?: string; args?: Record<string, unknown> } = {};
  try {
    recorded = JSON.parse(trailer(message, "Smithable-Op") ?? "{}");
  } catch {}
  const args = recorded.args ?? {};
  if (recorded.op === "batch" && Array.isArray(args.operations))
    return (args.operations as { op?: string; args?: Record<string, unknown> }[]).map((s) => ({
      op: s.op,
      args: s.args ?? {},
    }));
  if (recorded.op === "restoreVersion" && Array.isArray(args.renamed))
    return [
      ...(args.renamed as { model?: string; from: string; to: string }[]).map((r) => ({
        op: r.model ? "renameField" : "renameModel",
        args: r,
      })),
      { op: recorded.op, args: {} },
    ];
  return [{ op: recorded.op, args }];
}

/** Steps done backwards: the last first, each rename from its new name to its old one. */
export const stepsBack = (steps: RecordedStep[]): RecordedStep[] =>
  [...steps].reverse().map((step) => ({
    ...step,
    back: !step.back,
    args: { ...step.args, from: step.args.to, to: step.args.from },
  }));

/**
 * What a commit did, a revert being what it reverted done backwards; undefined when the chain of
 * reverts cannot be followed to its end (too deep, or a commit Git cannot find).
 */
export function stepsDone(dir: string, message: string, depth = 0): RecordedStep[] | undefined {
  const target = /This reverts commit ([0-9a-f]{40})/.exec(message)?.[1];
  if (!target) return recordedSteps(message);
  const reverted = depth < 8 ? git(dir, ["log", "-1", "--format=%B", target]) : undefined;
  const done = reverted?.ok ? stepsDone(dir, reverted.out, depth + 1) : undefined;
  return done && stepsBack(done);
}

/** What several operations in one change may have taken away and made again, which its files do not show. */
export interface Remade {
  /** A model or a field may be another than the version's. */
  records: boolean;
  /** The roles there were at a step inside a change, at each that sets them; none when it is not known. */
  roles: Set<string>[];
}

/** Notes what a change's operations may have taken away and made again. */
export function noteChange(remade: Remade, steps: RecordedStep[]): void {
  // A version applied puts back what was there before, under names that may be another's since.
  for (const { op, args } of steps)
    if (op === "restoreVersion") remade.records = true;
    else if (steps.length > 1) noteRemade(remade, op, args);
}

/** Notes what one operation of several may take away, for a later one to make again. */
function noteRemade(remade: Remade, op: string | undefined, args: Record<string, unknown>): void {
  if (op === "setRoles")
    remade.roles.push(new Set(["admin", ...Object.keys((args.roles as object | undefined) ?? {})]));
  if (op === "setSignUp") remade.roles.push(new Set());
  if (op !== "editSpec") return;
  const path = Array.isArray(args.path) ? args.path : [];
  const file = args.file ?? SPEC_FILES.spec;
  if (file === SPEC_FILES.auth && (!path.length || (path[0] === "roles" && path.length < 3)))
    remade.roles.push(new Set());
  // A whole file, all models, a model or its fields, or one field taken away.
  if (
    file === SPEC_FILES.spec &&
    (!path.length ||
      (path[0] === "models" &&
        (path.length < 3 || (path[2] === "fields" && (path.length < 4 || args.value === null)))))
  )
    remade.records = true;
}

/** Whether a rule for this role may be about another role, model or field than its name says. */
export const mayBeAnother = (remade: Remade, role: string): boolean =>
  remade.records || remade.roles.some((roles) => !roles.has(role));

/** The names a list of steps gives, in order. */
export const renamesOf = (steps: RecordedStep[]): KeptRename[] =>
  steps.flatMap(({ op, args: { model, from, to } }): KeptRename[] => {
    if (typeof from !== "string" || typeof to !== "string") return [];
    if (op === "renameModel") return [{ kind: "rename-model", from, to }];
    return op === "renameField" && typeof model === "string"
      ? [{ kind: "rename-field", model, from, to }]
      : [];
  });

/**
 * The names the undo of a change gives, and what the change may have made again. A name the change
 * renamed away and gave to something new is the new thing's, which goes with the undo: it does not
 * come back to itself when the renames are done again.
 */
export function undoneNames(dir: string, sha: string): { names: KeptNames; remade: Remade } {
  const steps = stepsDone(dir, git(dir, ["log", "-1", "--format=%B", sha]).out);
  const remade: Remade = { records: !steps, roles: [] };
  noteChange(remade, steps ?? []);
  if (steps && steps.length > 1 && steps.some(({ op }) => op === "removeField"))
    remade.records = true;
  const back = namesAfter(renamesOf(stepsBack(steps ?? [])));
  const again = namesAfter(renamesOf(steps ?? []));
  return {
    remade,
    names: {
      model: (name) => {
        const was = back.model(name);
        return was !== undefined && again.model(was) === name ? was : undefined;
      },
      field: (model, name) => {
        const [on, was] = [back.model(model), back.field(model, name)];
        const same = on !== undefined && was !== undefined && again.field(on, was) === name;
        return same ? was : undefined;
      },
    },
  };
}
