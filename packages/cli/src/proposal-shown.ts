import { createHash } from "node:crypto";
import {
  applyOperations,
  type Consequence,
  type OperationArgs,
  type Verification,
  validateAuth,
  verificationBefore,
} from "@smithable/core";
import { conversionRecords, misfits, saysMisfits } from "./convert-fields.js";
import { heldRecords } from "./database.js";
import { projectFiles } from "./op.js";
import { choicesJoined, namesIn, requiredElsewhere, rolesTaken } from "./op-data.js";
import { loadPlugins } from "./plugins.js";
import { projectRevision } from "./project-revision.js";
import { specOf } from "./spec-of.js";
import { countConsequences, customUsers, environment, type Where } from "./verify.js";

/** What a proposal does to the project as it is now, before its yes (change-verified.md §4). */
export interface ProposalShown {
  /** The revision it was worked out on. */
  base: string;
  verification?: Verification;
  /**
   * Names what it takes away, with the records that lose something; none when it takes nothing.
   * Records change with no commit, so a yes holds only while this is the same (§4.1).
   */
  takes?: string;
}

const AUTH = "smithable.auth.yml";
const sentence = (says: string) => `${says.charAt(0).toUpperCase()}${says.slice(1)}`;

/** Throws when it cannot be worked out: `takesOther` says what that means for a yes. */
export function proposalShown(
  dir: string,
  steps: { op: string; args: OperationArgs }[],
  where?: Where,
): ProposalShown {
  const plugins = loadPlugins(dir);
  const files = projectFiles(dir, plugins);
  const result = applyOperations(files, steps);
  const base = projectRevision(dir);
  const custom = result.ok ? customUsers(dir) : undefined;
  const verification = verificationBefore(files, result, {
    base,
    environment: environment(where),
    depth: "change",
    ...(custom ? { custom } : {}),
  });
  const before = result.ok ? specOf(files) : undefined;
  const after = result.ok ? specOf({ ...result.files, plugins: files.plugins }) : undefined;
  if (!result.ok || !before || !after) return { base, verification };
  const { effects } = result;
  const { consequences } = verification;
  countConsequences(dir, before, effects, consequences);
  // What a form's question says besides (op-apply.ts).
  const auth = (text: string | undefined, spec: typeof before) =>
    text ? validateAuth({ path: AUTH, text }, spec).auth : undefined;
  const taken =
    result.files.auth === files.auth
      ? []
      : rolesTaken(dir, auth(files.auth, before), auth(result.files.auth, after));
  const names = namesIn(effects);
  const records = conversionRecords(before, after, names);
  const joined = choicesJoined(dir, before, effects, records).map((says) => says());
  const elsewhere = requiredElsewhere(before, after, effects);
  const cleared = misfits(dir, before, after, names).filter((m) => m.lost > 0);
  const add = (about: Consequence["about"], undo: Consequence["undo"], all: string[]) => {
    for (const says of all) consequences.push({ about, says: sentence(says), undo });
  };
  add("access", "full", taken);
  add("records", "data-snapshot", [...cleared.map(saysMisfits), ...joined]);
  add("records", "full", elsewhere);
  const takes =
    result.destructive ||
    taken.length + joined.length + elsewhere.length > 0 ||
    consequences.some((c) => c.asks);
  if (!takes) return { base, verification };
  const held = records.length ? heldRecords(dir, records, true) : "";
  return {
    base,
    verification,
    takes: createHash("sha256")
      .update(JSON.stringify([consequences.map((c) => [c.about, c.says, c.undo]), held]))
      .digest("hex"),
  };
}

/** Whether a yes to what was shown is none to what the proposal takes away now. */
export const takesOther = (shown: string | undefined, now: ProposalShown): boolean =>
  now.takes !== undefined && now.takes !== shown;
