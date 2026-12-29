import { columnOf } from "@smithable/adapter-tanstack";
import {
  applyOperations,
  type Consequence,
  type OperationArgs,
  type SpecIR,
  type Verification,
  validateAuth,
  verificationBefore,
} from "@smithable/core";
import { misfits, requiredMisfits, saysMisfits } from "./convert-fields.js";
import { heldRecords } from "./database.js";
import { projectFiles } from "./op.js";
import {
  choicesJoined,
  namesIn,
  requiredButEmpty,
  requiredElsewhere,
  rolesGone,
  rolesTaken,
  stepsBack,
} from "./op-data.js";
import { loadPlugins } from "./plugins.js";
import { projectRevision } from "./project-revision.js";
import { specOf } from "./spec-of.js";
import { trashImpact } from "./trash-off.js";
import { countConsequences, customUsers, environment, type Where } from "./verify.js";

/** What a proposal does to the project as it is now, before its yes (change-verified.md §4). */
export interface ProposalShown {
  /** The revision it was worked out on. */
  base: string;
  verification?: Verification;
  /**
   * Of a proposal that takes something away: the records and roles there are, as one short text.
   * Records change with no commit, so a yes holds only for these (§4.1).
   */
  held?: string;
  /**
   * One of several steps no longer fits the app, and why. Each is applied on its own, so none may
   * begin: the ones before it would stay.
   */
  unfit?: string;
  /** It could not be worked out: no yes counts. */
  failed?: true;
}

const AUTH = "smithable.auth.yml";

/** Every record of the app, and who has which role: no sessions and no logs. */
const everything = (ir: SpecIR) => [
  ...ir.models.map((m) => `SELECT * FROM "${columnOf(m.name, "id").table}" ORDER BY "id"`),
  'SELECT "id", "role" FROM "user" ORDER BY "id"',
];

/** Throws when it cannot be worked out. */
export function proposalShown(
  dir: string,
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
  const before = specOf(files);
  const after = result.ok && specOf({ ...result.files, plugins });
  const read = (ir: SpecIR) => ({ held: heldRecords(dir, everything(ir)) });
  if (result.ok && !before && result.destructive) {
    // The first step mends a spec that has errors: the app is then what that step leaves.
    const first = applyOperations(files, steps.slice(0, 1));
    const mended = first.ok && specOf({ ...first.files, plugins });
    return { base, verification, ...(mended ? read(mended) : {}) };
  }
  if (!result.ok)
    return { base, verification, ...(steps.length > 1 ? { unfit: result.message } : {}) };
  if (!before || !after) return { base, verification };
  const { effects } = result;
  const names = namesIn(effects);
  const auth = (text: string | undefined, ir: SpecIR) =>
    text ? validateAuth({ path: AUTH, text }, ir).auth : undefined;
  const [was, now] =
    result.files.auth === files.auth
      ? []
      : [auth(files.auth, before), auth(result.files.auth, after)];
  const takes =
    result.destructive ||
    verification.consequences.some((c) => c.undo !== "full") ||
    rolesGone(was, now).length > 0;
  // Before the counts: what comes in between makes Apply ask once more, and never too little.
  const held = takes ? read(before) : {};
  // Values that stop a change are not cleared by it, and it takes nothing.
  const stops =
    steps.length === 1
      ? (requiredButEmpty(dir, before, after, effects) ??
        requiredMisfits(dir, before, after, names))
      : undefined;
  if (stops) verification.consequences = verification.consequences.filter((c) => c.undo === "full");
  const { consequences } = verification;
  countConsequences(dir, before, effects, consequences);
  const say = (about: Consequence["about"], undo: Consequence["undo"], all: string[]) => {
    for (const s of all)
      consequences.push({ about, says: `${s.charAt(0).toUpperCase()}${s.slice(1)}`, undo });
  };
  say("access", "full", rolesTaken(dir, was, now));
  // What a form says of its one change. Of several, a later one finds what those before it left,
  // which nothing here can count.
  if (stops) say("records", "full", [stops]);
  else if (steps.length === 1) {
    const trash = trashImpact(dir, before, effects);
    say("records", "data-snapshot", [
      ...misfits(dir, before, after, names)
        .filter((m) => m.lost > 0)
        .map(saysMisfits),
      ...choicesJoined(dir, before, effects, []).map((says) => says()),
      ...(trash ? [trash] : []),
    ]);
  }
  say("records", "full", requiredElsewhere(before, after, stepsBack(effects)));
  return { base, verification, ...held };
}

/** What is said of a proposal with a step that no longer fits. */
export const saysUnfit = (why: string): string =>
  `The app changed, and this no longer fits it. ${why} Nothing was changed: describe the change again.`;

/** Whether a yes to what was shown is none to what is there now. */
export const heldOther = (shown: string | undefined, now: ProposalShown): boolean =>
  now.held !== undefined && now.held !== shown;
