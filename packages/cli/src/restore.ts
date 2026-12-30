import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { columnOf } from "@smithable/adapter-tanstack";
import {
  type AuthIR,
  type Effect,
  GRANT_KEYS,
  type KeptNames,
  keptConsequences,
  type ModelIR,
  opensRecords,
  renameKept,
  type SpecIR,
  settleKept,
  storageOf,
  typeKey,
  validateAuth,
  validateKept,
  YamlEditor,
  type YamlValue,
} from "@smithable/core";
import { misfits, retypedFields } from "./convert-fields.js";
import { countValue, countValues, databasePath, roleHolders } from "./database.js";
import {
  changeRefusal,
  git,
  HistoryError,
  history,
  isChangeMessage,
  ownRepository,
  trailer,
} from "./git.js";
import type { Io } from "./io.js";
import { managedAt, managedDiff, managedOnDisk, SPEC_FILES, validateManaged } from "./managed.js";
import {
  type FilesPlan,
  type LockedOperation,
  type Outcome,
  runFilesChange,
  withOperationMutation,
} from "./op.js";
import { namesIn, requiredElsewhere, versionBack } from "./op-data.js";
import { recoverOrAsk, stillCutOff } from "./op-recovery.js";
import { loadPlugins } from "./plugins.js";
import { ProjectBusyError, ProjectLockError, withProjectMutationSync } from "./project-mutation.js";
import { projectRevision } from "./project-revision.js";
import { mayBeAnother, noteChange, type Remade, stepsDone } from "./recorded-steps.js";
import { specOf } from "./spec-of.js";
import { trashGoes } from "./trash-off.js";

/**
 * Apply this version (docs/design/apply-old-version.md): an earlier version's definition made
 * the app's again, as a new change through the pipeline. A version is a change on the main line,
 * the undone ones included.
 */

/** A change on the main line, newest first. */
export interface Version {
  sha: string;
  /** Without "smithable: ". */
  subject: string;
  /** When it was made, in seconds. */
  time: number;
  number?: number;
  /** Undone by a later change. */
  undone: boolean;
}

/** Every change on the main line (first parents), newest first, the undone ones included. */
export function versions(dir: string): Version[] {
  if (!ownRepository(dir)) return [];
  const log = history(dir, ["--first-parent", "--format=%H%x1f%ct%x1f%B%x1e"]);
  const reverted = new Set<string>();
  const list: Version[] = [];
  for (const entry of log) {
    const [sha = "", time = "0", message = ""] = entry.trim().split("\x1f");
    for (const match of message.matchAll(/This reverts commit ([0-9a-f]{40})/g))
      reverted.add(match[1] ?? "");
    if (!isChangeMessage(message)) continue;
    const subject = (message.split("\n")[0] ?? "").replace(/^smithable: /, "");
    const number = Number(trailer(message, "Smithable-Change"));
    list.push({
      sha,
      subject,
      time: Number(time),
      ...(number ? { number } : {}),
      undone: reverted.has(sha),
    });
  }
  return list;
}

/** A version by its id (a commit, at least seven characters) or its change number (12, #12). */
export function findVersion(dir: string, change: string): Version | undefined {
  const all = versions(dir);
  const number = /^#?(\d{1,6})$/.exec(change)?.[1];
  if (number) return all.find((v) => v.number === Number(number));
  if (/^[0-9a-f]{7,40}$/.test(change)) return all.find((v) => v.sha.startsWith(change));
  return undefined;
}

/** "12 November, 14:02": when a version was made, in the machine's time zone. */
export function versionDate(time: number): string {
  const at = new Date(time * 1000);
  const month = at.toLocaleString("en-GB", { month: "long" });
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${at.getDate()} ${month}, ${pad(at.getHours())}:${pad(at.getMinutes())}`;
}

/** The auth keys that say who gets in: today's are kept, whatever the version had (§3). */
const KEPT = ["admins", "signIn", "api"] as const;

/** The version's auth file with today's values for the kept keys (a key today lacks removed). */
export function keepAccessKeys(version: string, today: string): string {
  const editor = new YamlEditor(version);
  const now = new YamlEditor(today);
  for (const key of KEPT) {
    if (now.has([key])) {
      const value = now.get([key]) as YamlValue;
      if (editor.has([key])) editor.set([key], value);
      else editor.add([], key, value);
    } else if (editor.has([key])) editor.remove([key]);
  }
  return editor.text;
}

/** What applying a version would do, or why it is refused. */
export interface RestorePlan {
  version: Version;
  /** The managed files that change: each new text, null for one that goes. */
  files: Record<string, string | null>;
  /** The access block (§3): every way the version's roles and rules widen today's, in words. */
  access: string[];
  /** The models and stored fields that come back and that go, in words. */
  comesBack: string[];
  goes: string[];
  /** What the records lose: values with no place in the version (§4.5). */
  lost: { key: string; says: string }[];
  /** The roles the version lacks that people hold now (§4.6). */
  rolesGone: { role: string; people: number }[];
  /** What the version does to the rules the owner keeps checked, in words. */
  kept: string[];
  /** The required fields that come back without a default: a published app with records does not start. */
  required: string[];
  effects: Effect[];
  /** The renames taken back, for the record. */
  renamed: { model?: string; from: string; to: string }[];
}

/**
 * The plan of applying a version, every check of §4 that needs no answer made: the history, a
 * clean folder, the main line, the version stored, its files valid together. A refusal is a
 * sentence. The checks that ask (a loss, a role people hold) are in the plan, for the caller.
 */
export function restorePlan(dir: string, change: string): RestorePlan | string {
  try {
    return planned(dir, change);
  } catch (error) {
    if (error instanceof HistoryError) return error.message;
    throw error;
  }
}

function planned(dir: string, change: string): RestorePlan | string {
  if (!ownRepository(dir)) return "There is no version to apply: this project has no history yet.";
  const refused = changeRefusal(dir, "so applying a version can be undone on its own");
  if (refused) return refused.trimEnd();
  const branch = git(dir, ["rev-parse", "--abbrev-ref", "HEAD"]).out;
  if (branch.startsWith("fix/"))
    return `The project stands on the fix ${branch.slice(4)}: finish or drop the fix, then apply the version.`;
  const version = findVersion(dir, change);
  if (!version) return `No version ${change} in this app's history.`;
  const then = managedAt(dir, version.sha);
  const thenAuth = then?.[SPEC_FILES.auth];
  if (!then?.[SPEC_FILES.spec] || thenAuth === undefined)
    return "This version is no longer stored.";
  const now = managedOnDisk(dir);
  const auth = now[SPEC_FILES.auth];
  // Today's sign-in, admins and API are what the version gets (§2): without them, nothing to keep.
  if (!auth?.trim())
    return `The app has no ${SPEC_FILES.auth} to keep its sign-in settings from: put it back, then apply the version.`;
  const wanted: Record<string, string> = {
    ...then,
    [SPEC_FILES.auth]: keepAccessKeys(thenAuth, auth),
  };
  // The rules the owner keeps checked are today's too: an old version is when they matter most.
  delete wanted[SPEC_FILES.kept];
  const kept = now[SPEC_FILES.kept];
  if (kept !== undefined) wanted[SPEC_FILES.kept] = kept;
  const files = managedDiff(now, wanted);
  const problems = validateManaged(dir, files);
  if (problems.length)
    return `This version does not fit the app as it is today:\n${problems.map((p) => `  ${p}`).join("\n")}`;

  const plugins = loadPlugins(dir);
  const read = (all: typeof wanted) => {
    const spec = all[SPEC_FILES.spec];
    return spec ? specOf({ spec, auth: all[SPEC_FILES.auth], plugins }) : undefined;
  };
  const today = read(now);
  const target = read(wanted);
  if (!today || !target) return "This version does not fit the app as it is today.";
  const renames = recordedRenames(dir, version.sha, today, target);
  if (renames.unresolved) return UNFOLLOWED;
  const shape = shapeChange(dir, today, target, renames);
  const authOf = (text: string | undefined, ir: SpecIR) =>
    text ? validateAuth({ path: SPEC_FILES.auth, text }, ir).auth : undefined;
  const holders = roleHolders(dir);
  // What cannot be counted is never taken as nothing to lose.
  if (shape.unread || !holders) return UNREAD;
  const todayAuth = authOf(auth, today);
  const targetAuth = authOf(wanted[SPEC_FILES.auth], target);
  const rules =
    kept === undefined
      ? undefined
      : keptThen(
          dir,
          version.sha,
          kept,
          renames,
          { ir: today, auth: todayAuth },
          { ir: target, auth: targetAuth },
        );
  if (rules && rules.text !== kept) files[SPEC_FILES.kept] = rules.text;
  const access = [
    ...accessBlock(todayAuth, targetAuth, holders),
    ...(todayAuth && targetAuth
      ? opensRecords(
          { ir: today, auth: todayAuth },
          { ir: target, auth: targetAuth },
          shape.effects,
        )
      : []),
  ];
  const roles = new Set(targetAuth?.roles.map((r) => r.name) ?? []);
  const rolesGone = [...holders]
    .filter(([role, people]) => people > 0 && !roles.has(role))
    .map(([role, people]) => ({ role, people }));
  return {
    version,
    files,
    access,
    comesBack: shape.comesBack,
    goes: shape.goes,
    lost: shape.lost,
    rolesGone,
    kept: rules?.says ?? [],
    required: [
      ...requiredElsewhere(today, target, versionBack(shape.effects)),
      // Those this project's own records lose are named among what is lost.
      ...retypedFields(today, target, namesIn(shape.effects))
        .filter(({ was }) => !shape.lost.some((l) => l.key === `${was.model}.${was.field.name}`))
        .map(
          ({ model, field }) =>
            `${model}.${field.name} gets a different type. The records of an app that is already published are not counted here: a value there that does not fit is cleared or changed.`,
        ),
    ],
    effects: shape.effects,
    renamed: [
      ...renames.models.map((m) => ({ from: m.now, to: m.was })),
      ...renames.fields.map((f) => ({ model: f.model, from: f.now, to: f.was })),
    ],
  };
}

const UNFOLLOWED =
  "The changes since this version could not be followed (an undo of an undo too many levels deep, or a change Git cannot find or read), so what was renamed since is not known: nothing was changed.";

const UNREAD =
  "The app's records could not be read to see what this version would delete or who holds which role: try again when nothing else is using the database.";

/** The refusal of a plan's loss or roles, said as Studio says it; undefined when none. */
export function lossRefusal(plan: RestorePlan): string | undefined {
  const lines = [
    ...(plan.lost.length
      ? [`This version has no place for: ${plan.lost.map((l) => l.says).join(", ")}.`]
      : []),
    ...plan.rolesGone.map(
      (r) =>
        `The role ${r.role} is not in this version; ${r.people} ${r.people === 1 ? "person has" : "people have"} it.`,
    ),
  ];
  return lines.length ? lines.join("\n") : undefined;
}

/**
 * A short name for what a plan asks to be agreed to: the version, the files, the access it widens,
 * what comes and goes, the values lost, the roles taken (not their counts, which a running app
 * changes) and the kept rules it breaks. Given back with the answer (`--plan`), it binds the answer to the plan that was seen.
 */
export function planDigest(plan: RestorePlan): string {
  const seen = {
    version: plan.version.sha,
    files: Object.keys(plan.files).sort(),
    access: plan.access,
    comesBack: plan.comesBack,
    goes: plan.goes,
    lost: plan.lost.map((l) => l.key).sort(),
    rolesGone: plan.rolesGone.map((r) => r.role).sort(),
    ...(plan.kept.length ? { kept: plan.kept } : {}),
    ...(plan.required.length ? { required: plan.required } : {}),
  };
  return createHash("sha256").update(JSON.stringify(seen)).digest("hex").slice(0, 12);
}

/** Whether a plan that loses nothing asks all the same. */
const asksFirst = (plan: RestorePlan) => plan.access.length + plan.required.length > 0;

/** How to answer yes to exactly this plan, on the command line or through MCP. */
const answer = (plan: RestorePlan, mcp?: boolean) =>
  mcp ? `confirm: true and plan: "${planDigest(plan)}"` : `--yes --plan ${planDigest(plan)}`;

const NOTHING_TO_APPLY = "This version is the app as it is now: applying it changes nothing.";

/** Studio receives a digest only for a plan it lets the person apply. */
interface StudioRestoreReview {
  output: string;
  plan?: string;
}

function studioReview(plan: RestorePlan): StudioRestoreReview {
  if (!Object.keys(plan.files).length) return { output: NOTHING_TO_APPLY };
  const output = planText(plan).trimEnd();
  if (lossRefusal(plan)) {
    const reason = plan.lost.length
      ? "This version was not applied because it would delete saved values."
      : "This version was not applied because it would remove a role someone has.";
    return { output: `${reason}\n\n${output}` };
  }
  return { output, plan: planDigest(plan) };
}

/** What a version does to the rules the owner keeps. */
const keptWords = (plan: RestorePlan) =>
  ["Rules you keep:", ...plan.kept.map((a) => `  ${a}`)].join("\n");

/** What `--check` and the confirmation say: the access block first, then the shape, then the records. */
export function planText(plan: RestorePlan): string {
  const lines = [
    `Applying the version from ${versionDate(plan.version.time)} (after "${plan.version.subject}"):`,
  ];
  if (plan.access.length) lines.push("Access:", ...plan.access.map((a) => `  ${a}`));
  if (plan.comesBack.length) lines.push("Comes back:", ...plan.comesBack.map((a) => `  ${a}`));
  if (plan.goes.length) lines.push("Goes:", ...plan.goes.map((a) => `  ${a}`));
  if (plan.kept.length) lines.push(keptWords(plan));
  lines.push(...plan.required);
  const refusal = lossRefusal(plan);
  // What a published app's may lose is said above (required).
  const kept = plan.required.length
    ? "No record here loses a value."
    : "Your records stay as they are.";
  lines.push(refusal ?? kept);
  return `${lines.join("\n")}\n`;
}

/**
 * `smithable apply-version <change>`: applies a version. `check` says what it would do and changes
 * nothing; a loss, a role people hold or access that widens asks first, and `yes` is the answer. The plan is made
 * again under the project's lock, so every check sees the project as the change finds it.
 */
export async function restore(
  dir: string,
  io: Io,
  change: string,
  flags: {
    check?: boolean;
    yes?: boolean;
    expectedRevision?: string;
    trailer?: string;
    mcp?: boolean;
    /** The plan's digest as seen (`--check` or the first refusal): applied only if it is still the plan. */
    plan?: string;
    /** Studio cannot agree to a loss or apply without the digest it showed. */
    studio?: (review: StudioRestoreReview) => void;
    outcome?: Outcome;
    /** Studio puts the question about an interrupted change itself: `yes` never answers it. */
    cutOffApart?: boolean;
  } = {},
  run?: LockedOperation,
): Promise<number> {
  if (flags.check) {
    const review = flags.studio;
    if (review) {
      try {
        return withProjectMutationSync(dir, (root) => {
          if (projectRevision(root) !== flags.expectedRevision) {
            io.err(
              "The app changed while you were looking. See the latest change, then apply again.\n",
            );
            return 1;
          }
          const plan = restorePlan(root, change);
          if (typeof plan === "string") {
            io.err(`${plan}\n`);
            return 1;
          }
          review(studioReview(plan));
          return 0;
        });
      } catch (error) {
        if (!(error instanceof ProjectBusyError || error instanceof ProjectLockError)) throw error;
        io.err(`${error.message}\n`);
        return 1;
      }
    }
    const plan = restorePlan(dir, change);
    if (typeof plan === "string") {
      io.err(`${plan}\n`);
      return 1;
    }
    if (!Object.keys(plan.files).length) {
      io.out(`${NOTHING_TO_APPLY}\n`);
      return 0;
    }
    io.out(planText(plan));
    const needs = lossRefusal(plan) || asksFirst(plan);
    io.out(
      `Plan ${planDigest(plan)}${needs ? `: to apply this plan, run again with ${answer(plan, flags.mcp)}` : ""}.\n`,
    );
    return 0;
  }
  // An agent's plan may be the answer about an interrupted change: spent there, it is none to what
  // the version asks.
  if (flags.mcp && !run)
    return withOperationMutation(dir, io, async (root, locked) => {
      const went = recoverOrAsk(root, io, flags);
      if (went === "stop" || stillCutOff(root)) return 1;
      const { yes: _yes, plan: _plan, ...unanswered } = flags;
      return restore(root, io, change, went === "answered" ? unanswered : flags, locked);
    });
  // Through MCP an agent answers for the user, so its yes counts only with the plan the user saw.
  const agreed = flags.yes === true && (!flags.mcp || flags.plan !== undefined);
  return runFilesChange(
    dir,
    io,
    {
      op: "restoreVersion",
      build: (root) => {
        const plan = restorePlan(root, change);
        if (typeof plan === "string") return plan;
        if (flags.studio) {
          const review = studioReview(plan);
          if (!flags.expectedRevision || !flags.yes || !review.plan || flags.plan !== review.plan) {
            flags.studio(review);
            return review.output;
          }
        }
        // An answer given to another plan is not an answer to this one: the app or its records
        // changed since it was seen.
        if (flags.plan !== undefined && flags.plan !== planDigest(plan))
          return `What applying this version does changed since plan ${flags.plan} was seen; nothing was changed. It is now:\n${planText(plan)}Run again with ${answer(plan, flags.mcp)} to apply this.`;
        const refusal = lossRefusal(plan);
        // A loss, a role people hold, access that widens, or a required field without a default:
        // asked first (§3, §4.5, §4.6). The plan says all that the change itself would ask.
        if ((refusal || asksFirst(plan)) && !agreed)
          return [
            ...(plan.access.length
              ? [`This version lets more in:\n${plan.access.map((a) => `  ${a}`).join("\n")}`]
              : []),
            // All the digest binds is said before it is asked for, not only what asks first.
            ...(plan.comesBack.length
              ? [`Comes back:\n${plan.comesBack.map((a) => `  ${a}`).join("\n")}`]
              : []),
            ...(plan.goes.length ? [`Goes:\n${plan.goes.map((a) => `  ${a}`).join("\n")}`] : []),
            ...(plan.kept.length ? [keptWords(plan)] : []),
            ...plan.required,
            ...(refusal ? [refusal] : []),
            `${plan.rolesGone.length ? "With the answer yes, those people are left without that role. " : ""}Run again with ${answer(plan, flags.mcp)} to apply it${plan.lost.length ? "; those values are deleted" : ""}.`,
          ].join("\n");
        if (!Object.keys(plan.files).length) return NOTHING_TO_APPLY;
        if (plan.access.length) io.out(`Access:\n${plan.access.map((a) => `  ${a}\n`).join("")}`);
        // Said with the answer given beforehand too, so what goes is never deleted unseen.
        if (refusal) io.out(`${refusal}\n`);
        if (plan.kept.length) io.out(`${keptWords(plan)}\n`);
        const lost = plan.lost.map((l) => l.key);
        const result: FilesPlan = {
          files: plan.files,
          subject: `smithable: Applied the version from ${versionDate(plan.version.time)} (after "${plan.version.subject}")`,
          body: `Applies the version of commit ${plan.version.sha}.`,
          description: `Applied the version from ${versionDate(plan.version.time)}`,
          recorded: {
            op: "restoreVersion",
            args: {
              version: plan.version.sha,
              ...(lost.length ? { lost } : {}),
              ...(plan.renamed.length ? { renamed: plan.renamed } : {}),
            },
          },
          effects: plan.effects,
          lost,
        };
        return result;
      },
    },
    {
      yes: agreed,
      ...(flags.expectedRevision ? { expectedRevision: flags.expectedRevision } : {}),
      ...(flags.trailer ? { trailer: flags.trailer } : {}),
      ...(flags.mcp ? { mcp: true } : {}),
      ...(flags.outcome ? { outcome: flags.outcome } : {}),
      ...(flags.cutOffApart ? { cutOffApart: true } : {}),
    },
    run,
  );
}

/**
 * The rules the owner keeps, as they stand after a version is applied: today's, on the version's
 * names, each with its yes only while what it is about is the same since the version (a field or a
 * role taken away and made again is another), and what the version does to them, in words.
 */
function keptThen(
  dir: string,
  version: string,
  text: string,
  { names, remade }: Renames,
  today: { ir: SpecIR; auth: AuthIR | undefined },
  target: { ir: SpecIR; auth: AuthIR | undefined },
): { text: string; says: string[] } {
  const editor = new YamlEditor(text);
  renameKept(editor, names, today.ir);
  const { rules } = validateKept({ path: SPEC_FILES.kept, text: editor.text });
  const lasting = new Set(
    rolesSince(
      dir,
      version,
      rules.map((r) => r.as),
    ),
  );
  for (const rule of rules)
    if (rule.confirmed && (mayBeAnother(remade, rule.as) || !lasting.has(rule.as)))
      editor.remove(["rules", rule.name, "confirmed"]);
  settleKept(editor, target, { text, ir: today.ir, names });
  const says = keptConsequences({ ...today, text }, { ...target, text: editor.text }, names);
  return { text: editor.text, says: says.map((c) => c.says) };
}

/** Of these roles, the ones every commit from the version to now has; one that cannot be read has none. */
function rolesSince(dir: string, version: string, roles: string[]): string[] {
  const range = git(dir, ["rev-list", "--first-parent", `${version}..HEAD`]);
  if (!range.ok) return [];
  let left = [...new Set(roles)];
  for (const sha of [version, ...range.out.split("\n").filter(Boolean)]) {
    if (!left.length) break;
    const shown = git(dir, ["show", `${sha}:./${SPEC_FILES.auth}`]);
    const has = shown.ok
      ? validateAuth({ path: SPEC_FILES.auth, text: shown.out }).auth?.roles.map((r) => r.name)
      : undefined;
    left = left.filter((role) => has?.includes(role));
  }
  return left;
}

/** A model or field as it is now and as the version names it. */
interface Renames {
  models: { now: string; was: string }[];
  fields: { model: string; now: string; was: string; reference: boolean }[];
  /** Today's names as the version has them: undefined for what is not the version's, by its history. */
  names: KeptNames;
  /** What several operations in one change may have taken away and made again, which its files do not show. */
  remade: Remade;
  /** The history since the version could not be followed: what was renamed is not known. */
  unresolved?: boolean;
}

const NO_NAMES: KeptNames = { model: () => undefined, field: () => undefined };

/**
 * The renames between a version and now, read from the recorded operations (each commit's
 * Smithable-Op) on the main line, a change undone since left out (one from before the version
 * undone since played backwards, a revert of a revert forwards again), and kept only where the two
 * shapes bear them out: a rename is never guessed from the shapes alone (§4.5).
 */
function recordedRenames(dir: string, version: string, today: SpecIR, then: SpecIR): Renames {
  const entries = history(dir, [
    "--first-parent",
    "--reverse",
    "--format=%H%x1f%B%x1e",
    `${version}..HEAD`,
  ]).map((e) => {
    const [sha = "", message = ""] = e.trim().split("\x1f");
    return { sha, message };
  });
  // Each of the version's models and fields, by the name it has after each rename in turn
  // (undefined once it has gone).
  const models = new Map<string, string | undefined>(then.models.map((m) => [m.name, m.name]));
  const fields = new Map<string, string | undefined>(
    then.models.flatMap((m) => m.fields.map((f) => [`${m.name}\x1f${f.name}`, f.name] as const)),
  );
  const rename = (op: string | undefined, args: Record<string, unknown>, back = false) => {
    // A removal ends an identity at once, so a newer one on the name in the same commit is another.
    if (back && op === "addModel" && typeof args.model === "string") {
      for (const [name, current] of models) if (current === args.model) models.set(name, undefined);
    }
    if (
      ((back && op === "addField") || (!back && op === "removeField")) &&
      typeof args.model === "string" &&
      typeof args.field === "string"
    ) {
      const owner = [...models].find(([, current]) => current === args.model)?.[0];
      for (const [key, current] of fields)
        if (owner && key.startsWith(`${owner}\x1f`) && current === args.field)
          fields.set(key, undefined);
    }
    if (op === "renameModel" && typeof args.from === "string" && typeof args.to === "string") {
      for (const [name, current] of models) if (current === args.from) models.set(name, args.to);
    }
    if (
      op === "renameField" &&
      typeof args.model === "string" &&
      typeof args.from === "string" &&
      typeof args.to === "string"
    ) {
      const owner = [...models].find(([, current]) => current === args.model)?.[0];
      for (const [key, current] of fields)
        if (owner && key.startsWith(`${owner}\x1f`) && current === args.from)
          fields.set(key, args.to);
    }
  };
  // The models and their fields as a commit left its spec; undefined when it cannot be read or
  // is not a map of models each with a map of fields.
  const shapeAt = (sha: string): Map<string, Set<string>> | undefined => {
    const shown = git(dir, ["show", `${sha}:./${SPEC_FILES.spec}`]);
    if (!shown.ok) return undefined;
    const isMap = (v: unknown): v is Record<string, unknown> =>
      typeof v === "object" && v !== null && !Array.isArray(v);
    try {
      const all = new YamlEditor(shown.out).get(["models"]) ?? {};
      if (!isMap(all)) return undefined;
      const shape = new Map<string, Set<string>>();
      for (const [name, m] of Object.entries(all)) {
        const fields = isMap(m) ? (m.fields ?? {}) : undefined;
        if (!isMap(fields)) return undefined;
        shape.set(name, new Set(Object.keys(fields)));
      }
      return shape;
    } catch {
      return undefined;
    }
  };
  // Every commit in turn, a revert as its change backwards. A model or field that is not in a
  // commit's spec under the name followed has gone, and one on that name later is another: its
  // identity ends there and no rename brings today's back as the version's.
  const remade: Remade = { records: false, roles: [] };
  for (const { sha, message } of entries) {
    const done = stepsDone(dir, message);
    const shape = shapeAt(sha);
    if (!done || !shape)
      return { models: [], fields: [], names: NO_NAMES, remade, unresolved: true };
    for (const step of done) rename(step.op, step.args, step.back);
    noteChange(remade, done);
    for (const [name, current] of models)
      if (current !== undefined && !shape.has(current)) models.set(name, undefined);
    for (const [key, current] of fields) {
      const owner = models.get(key.split("\x1f")[0] ?? "");
      if (current !== undefined && (owner === undefined || !shape.get(owner)?.has(current)))
        fields.set(key, undefined);
    }
  }
  const model = (ir: SpecIR, name: string) => ir.models.find((m) => m.name === name);
  const modelThen = (now: string) => [...models].find(([, current]) => current === now)?.[0];
  const names: KeptNames = {
    model: modelThen,
    field: (owner, now) => {
      const prefix = `${modelThen(owner)}\x1f`;
      const found = [...fields].find(([key, is]) => is === now && key.startsWith(prefix));
      return found?.[0].slice(prefix.length);
    },
  };
  const result: Renames = { models: [], fields: [], names, remade };
  // A newer model on the old name goes (shapeChange counts what it holds); the rename stands.
  for (const [name, current] of models)
    if (current !== undefined && current !== name && model(today, current))
      result.models.push({ now: current, was: name });
  const nowName = (name: string) => result.models.find((m) => m.was === name)?.now ?? name;
  for (const [key, current] of fields) {
    const [owner = "", name = ""] = key.split("\x1f");
    if (current === undefined || current === name) continue;
    const was = model(then, owner)?.fields.find((f) => f.name === name);
    const is = model(today, nowName(owner))?.fields.find((f) => f.name === current);
    if (!was || !is || storageOf(was) === "none" || storageOf(was) !== storageOf(is)) continue;
    result.fields.push({
      model: owner,
      now: current,
      was: name,
      reference: storageOf(was) === "reference",
    });
  }
  return result;
}

/**
 * The difference between today's shape and the version's, as effects and in words (§4.5): what
 * comes back, what goes, and what the records lose (a stored field or model with values gone, a
 * value that does not fit a field's type there, a choice value in use that is gone).
 */
function shapeChange(dir: string, today: SpecIR, then: SpecIR, renames: Renames) {
  const effects: Effect[] = [];
  const comesBack: string[] = [];
  const goes: string[] = [];
  const lost: { key: string; says: string }[] = [];
  const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  // A count the database did not give, while there is one, is unknown, never none.
  const database = existsSync(databasePath(dir));
  let unread = false;
  const read = <T>(value: T | undefined): T | undefined => {
    if (value === undefined && database) unread = true;
    return value;
  };
  // Today's model as the version names it, and back.
  const thenModel = (name: string) =>
    renames.models.find((m) => m.now === name)?.was ??
    (renames.models.some((m) => m.was === name) ? undefined : name);
  const nowModel = (name: string) => renames.models.find((m) => m.was === name)?.now ?? name;
  for (const m of renames.models) effects.push({ kind: "rename-model", from: m.now, to: m.was });
  for (const f of renames.fields)
    effects.push({
      kind: "rename-field",
      model: f.model,
      from: f.now,
      to: f.was,
      storage: f.reference ? "reference" : "value",
    });
  const converted = misfits(dir, today, then, {
    models: renames.models.map((m) => ({ from: m.now, to: m.was })),
    renames: renames.fields.map((f) => ({ model: f.model, from: f.now, to: f.was })),
  });
  const stored = (model: ModelIR) => model.fields.filter((f) => storageOf(f) !== "none");
  for (const model of today.models) {
    const name = thenModel(model.name);
    const old = name ? then.models.find((m) => m.name === name) : undefined;
    if (!old) {
      const rows =
        read(countValues(dir, columnOf(model.name, "id", false).table, "id"))?.total ?? 0;
      goes.push(model.name);
      if (rows)
        lost.push({ key: model.name, says: `${model.name} (${count(rows, "record", "records")})` });
      continue;
    }
    if (model.trash && !old.trash) effects.push({ kind: "remove-trash", model: old.name });
    for (const field of stored(model)) {
      const renamed = renames.fields.find((f) => f.model === old.name && f.now === field.name);
      const taken = renames.fields.some((f) => f.model === old.name && f.was === field.name);
      const match = renamed
        ? old.fields.find((f) => f.name === renamed.was)
        : taken
          ? undefined
          : old.fields.find((f) => f.name === field.name);
      const reference = storageOf(field) === "reference";
      const { table, column } = columnOf(model.name, field.name, reference);
      const filled = () => read(countValues(dir, table, column))?.filled ?? 0;
      const where = `${model.name} · ${field.name}`;
      if (!match || storageOf(match) === "none") {
        goes.push(where);
        const n = filled();
        if (n)
          lost.push({
            key: `${model.name}.${field.name}`,
            says: `${where} (${count(n, "value", "values")})`,
          });
        continue;
      }
      const nowType = typeKey(field.type);
      const thenType = typeKey(match.type).replace(/^(\w+)/, (t) => nowModel(t));
      if (nowType !== thenType) {
        // Values that are plainly of the other type are kept (T5411); a reference has a column of its own.
        const fit = converted.find((c) => c.model === old.name && c.field.name === match.name);
        const n = fit ? fit.lost : filled();
        if (n)
          lost.push({
            key: `${model.name}.${field.name}`,
            says: `${where} (${count(n, "value that does", "values that do")} not ${fit?.lost && (fit.cut || fit.replaced) ? "go whole into" : "fit"} the type it has there)`,
          });
        continue;
      }
      if (field.type.kind === "choice" && match.type.kind === "choice") {
        const kept = match.type.values;
        const gone = field.type.values.filter((v) => !kept.includes(v));
        const cleared: Record<string, string> = {};
        for (const value of gone) {
          const n = read(countValue(dir, table, column, value)) ?? 0;
          if (!n) continue;
          cleared[value] = "";
          lost.push({
            key: `${model.name}.${field.name}`,
            says: `${where} = ${value} (${count(n, "record", "records")})`,
          });
        }
        if (Object.keys(cleared).length)
          effects.push({
            kind: "change-field",
            model: old.name,
            field: match.name,
            choices: kept,
            renamed: cleared,
            picture: false,
          });
      }
    }
  }
  for (const { model, n } of trashGoes(dir, today, effects))
    lost.push({ key: model, says: `${model} in the trash (${count(n, "record", "records")})` });
  for (const model of then.models) {
    const current = today.models.find((m) => m.name === nowModel(model.name));
    if (!current) {
      comesBack.push(model.name);
      continue;
    }
    for (const field of stored(model)) {
      const renamed = renames.fields.find((f) => f.model === model.name && f.was === field.name);
      if (renamed) continue;
      if (!current.fields.some((f) => f.name === field.name))
        comesBack.push(`${model.name} · ${field.name}`);
    }
  }
  return { effects, comesBack, goes, lost, unread };
}

/**
 * The access block (§3): every way the version's roles and rules let more in than today's, in
 * plain words, with the people it concerns counted from today's records. Empty when no rule or
 * role widens.
 */
export function accessBlock(
  today: AuthIR | undefined,
  then: AuthIR | undefined,
  holders: Map<string, number>,
): string[] {
  if (!today || !then) return [];
  const lines: string[] = [];
  const people = (n: number) =>
    n ? `${n} ${n === 1 ? "person has" : "people have"} it` : "nobody has it now";
  const added = (was: string[], is: string[]) => is.filter((x) => !was.includes(x));
  for (const model of added(today.public.read, then.public.read))
    lines.push(`Anyone can read ${model} again.`);
  for (const model of added(today.public.create, then.public.create))
    lines.push(`Anyone can add ${model} records again.`);
  for (const page of added(today.public.pages, then.public.pages))
    lines.push(`Anyone can open the page ${page} again.`);
  if (today.defaultAccess === "private" && then.defaultAccess === "shared")
    lines.push("Everyone who signs in can read each other's records again.");
  if (then.defaultRole !== today.defaultRole)
    lines.push(`People who sign up get the role ${then.defaultRole} again.`);
  for (const role of then.roles) {
    const now = today.roles.find((r) => r.name === role.name);
    if (!now) {
      lines.push(`The role ${role.name} comes back; ${people(holders.get(role.name) ?? 0)}.`);
      continue;
    }
    if (role.grants === "all") {
      if (now.grants !== "all") lines.push(`The role ${role.name} may do everything again.`);
      continue;
    }
    if (now.grants === "all") continue;
    for (const key of GRANT_KEYS) {
      const was = now.grants[key];
      const is = role.grants[key];
      if (!is || was === "all") continue;
      const more = is === "all" ? ["everything"] : added(was ?? [], is);
      if (more.length) lines.push(`The role ${role.name} may ${key} ${more.join(", ")} again.`);
    }
  }
  return lines;
}
