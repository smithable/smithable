// What a model's proposal takes away, checked by rule before it is proposed (T3269): T2085's run had
// a proposal list "customer can no longer create SupportCase records" under what else it touches,
// beside the change asked for, which took away the portal's first purpose. A create, read or write
// a role, each person (their own records) or visitors had and lose is never a side line: the model
// is told once to keep it, and a plan that still takes it away is put to the person as its own
// question. The request's words are not read for permission: every way of reading them had
// wordings that let a loss through unasked, and a loss asked for costs one click.
import {
  type AccessOperation,
  modelAccess,
  type ProjectFiles,
  validateAuth,
  validateSpec,
} from "@smithable/core";

/** The answer that keeps it, as the question offers it. */
export const LOSS_NO = "No, keep it";

/**
 * The answer that lets these losses through, naming them: a yes counts only for the losses it
 * names, whether sent alone or as Studio sends an option, after the request ("… (Yes, take it
 * away: …)"), and never for others the next plan might add.
 */
export function lossYes(lines: string[]): string {
  return `Yes, take it away: ${lines.join("; ")}`;
}

const OPERATIONS: AccessOperation[] = ["create", "read", "write"];

const parsed = (files: ProjectFiles) => {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  const auth =
    ir && files.auth !== undefined
      ? validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth
      : undefined;
  return { ir, auth };
};

/**
 * What the change takes away, one plain line each ("customer can no longer create SupportCase
 * records"); empty when nothing is lost, or when the person has just said yes to this very loss.
 */
export function lostAccess(
  before: ProjectFiles,
  after: ProjectFiles,
  request: string,
  operations: readonly { op: string; args: Record<string, unknown> }[] = [],
): string[] {
  const was = parsed(before);
  const now = parsed(after);
  if (!was.ir || !now.ir || !was.auth || !now.auth) return [];
  // Each model's name before the plan, through its renames (renameModel carries the grants, and a
  // grant changed after a rename is compared with the model it was). No operation removes a model.
  const named = new Map<string, string>();
  // A name renamed away and then used again names a new model, with nothing before it.
  const gone = new Set<string>();
  for (const { op, args } of operations)
    if (op === "renameModel" && typeof args.from === "string" && typeof args.to === "string") {
      // A new model renamed stays new: it had nothing before the plan.
      const first = named.get(args.from) ?? (gone.has(args.from) ? undefined : args.from);
      named.delete(args.from);
      gone.add(args.from);
      if (first === undefined) {
        named.delete(args.to);
        gone.add(args.to);
      } else {
        gone.delete(args.to);
        named.set(args.to, first);
      }
    }
  const everyone = now.auth.roles.length;
  const lines: string[] = [];
  for (const model of now.ir.models) {
    const first = named.get(model.name) ?? (gone.has(model.name) ? undefined : model.name);
    const old = was.ir.models.find((m) => m.name === first);
    if (!old) continue;
    const was_ = modelAccess(old, was.auth);
    const now_ = modelAccess(model, now.auth);
    // A renamed model is named with what it was, so a yes names that very model (T3269).
    const name = first === model.name ? model.name : `${model.name} (was ${first})`;
    for (const op of OPERATIONS) {
      // Open to everyone now: no role has lost it.
      if (!now_[op].public)
        for (const role of was_[op].roles)
          if (!now_[op].roles.includes(role))
            // Each person's own stays theirs: said, so the loss reads as it is.
            lines.push(
              `${role} can no longer ${op} ${name} records${now_[op].owner ? " other than their own" : ""}`,
            );
      // Each person's own: lost where it was and is not now, unless everyone now has every record.
      if (was_[op].owner && !now_[op].owner && !now_[op].public && now_[op].roles.length < everyone)
        lines.push(`people can no longer ${op} their own ${name} records`);
      if (was_[op].public && !now_[op].public) {
        lines.push(`visitors can no longer ${op} ${name} records`);
        // Opened to all, every role had it: each role left without it now is named, so a yes
        // names who loses it (T3269).
        for (const role of now.auth.roles.map((r) => r.name))
          if (!was_[op].roles.includes(role) && !now_[op].roles.includes(role))
            lines.push(
              `${role} can no longer ${op} ${name} records${now_[op].owner ? " other than their own" : ""}`,
            );
      }
    }
  }
  // The person said yes to these very losses: they are theirs.
  // Matched as offered: the model names keep their case (Order is not ORDER).
  const yes = lossYes(lines);
  const said = request.trim();
  if (lines.length && (said === yes || said.endsWith(`(${yes})`))) return [];
  return lines;
}

/** The question a loss is put as, when the model keeps proposing it. */
export function lossQuestion(lines: string[]): { question: string; options: string[] } {
  return {
    question: `To do this as planned, ${lines.join(", and ")}. Is that what you want?`,
    options: [lossYes(lines), LOSS_NO],
  };
}

/** What the model is told when its plan takes something away (one repair round). */
export function lossProblem(lines: string[]): string {
  return `It takes away: ${lines.join("; ")}. Keep that access as it is, unless the request itself asks to take it away: then send the same plan again, and the person will be asked to confirm.`;
}
