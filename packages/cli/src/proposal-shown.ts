import {
  applyOperation,
  applyOperations,
  type Effect,
  type OperationArgs,
  type ProjectFiles,
  type Verification,
  verificationBefore,
} from "@smithable/core";
import { atOneMoment } from "./database.js";
import { projectFiles } from "./op.js";
import { loadPlugins } from "./plugins.js";
import { projectRevision } from "./project-revision.js";
import { specOf } from "./spec-of.js";
import { takenAway } from "./taken-away.js";
import { countConsequences, customUsers, environment, type Where } from "./verify.js";

/** What a proposal does to the project as it is now, before its yes (change-verified.md §4). */
export interface ProposalShown {
  /** The revision it was worked out on. */
  base: string;
  verification?: Verification;
  /**
   * What each step takes away, by its name (taken-away.ts). Records change with no commit, so a
   * yes holds only for these (§4.1).
   */
  takes?: (string | undefined)[];
  /** It could not be worked out: no yes counts. */
  failed?: true;
}

/** Throws when it cannot be worked out. */
export function proposalShown(
  dir: string,
  steps: { op: string; args: OperationArgs }[],
  where?: Where,
): ProposalShown {
  return atOneMoment(dir, (records, had) => workedOut(dir, records, had, steps, where));
}

function workedOut(
  dir: string,
  records: string,
  had: boolean,
  steps: { op: string; args: OperationArgs }[],
  where?: Where,
): ProposalShown {
  // Before the files: what is changed after this makes the base an old one, and is asked about.
  const base = projectRevision(dir);
  const plugins = loadPlugins(dir);
  const files = projectFiles(dir, plugins);
  const result = applyOperations(files, steps);
  const custom = result.ok ? customUsers(dir) : undefined;
  const verification = verificationBefore(files, result, {
    base,
    environment: environment(where),
    depth: "change",
    ...(custom ? { custom } : {}),
  });
  const first = specOf(files);
  if (result.ok && first)
    countConsequences(records, first, result.effects, verification.consequences, had);
  // Step by step, as they are applied: what one clears, a later one may hide.
  const takes: ProposalShown["takes"] = [];
  let current: ProjectFiles = files;
  const earlier: Effect[] = [];
  for (const { op, args } of result.ok ? steps : []) {
    const step = applyOperation(current, op, args);
    const before = specOf(current);
    const after = step.ok && specOf({ ...step.files, plugins });
    // The whole of it was accepted, so this is no refusal.
    if (!step.ok || !before || !after) throw new Error(`the step ${op} could not be followed`);
    const away = takenAway(dir, records, current, step, before, after, earlier);
    for (const c of away.says)
      if (!verification.consequences.some(({ says }) => says === c.says))
        verification.consequences.push(c);
    takes.push(away.takes);
    earlier.push(...step.effects);
    current = { ...step.files, plugins };
  }
  return { base, verification, takes };
}

/** Whether a yes to what was shown is none to what the steps take away now. */
export const takesOther = (
  shown: ProposalShown["takes"] = [],
  now: ProposalShown["takes"] = [],
): boolean => now.some((takes, i) => takes !== undefined && takes !== shown[i]);
