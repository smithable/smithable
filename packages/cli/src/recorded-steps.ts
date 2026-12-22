import { git, trailer } from "./git.js";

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
    return (args.renamed as { model?: string; from: string; to: string }[]).map((r) => ({
      op: r.model ? "renameField" : "renameModel",
      args: r,
    }));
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
