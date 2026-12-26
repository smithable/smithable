import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type AuthIR,
  type SpecIR,
  type UxIR,
  validateSpec,
  writeActionGrants,
  writeCardTexts,
  writeNamedBy,
  writeUniqueScopes,
} from "@smithable/core";
import { readGenerationLock } from "./generation-lock.js";
import { git } from "./git.js";
import { treeText } from "./secrets.js";
import { loadSpec } from "./validate.js";

/** The files a rule's value is said in, by what they are called here. */
const RULE_FILES = {
  spec: "smithable.yml",
  auth: "smithable.auth.yml",
  ux: "smithable.ux.yml",
} as const;
type RuleTexts = { spec: string; auth?: string; ux?: string };
export const RULE_PATHS: readonly string[] = Object.values(RULE_FILES);

/** When a record's title and a role's `actions: all` got the meaning they have today. */
const RULES_CHANGED = Date.parse("2026-10-21T09:07:39+03:00");

/** What of the app was left to a rule, and the files that say it. */
export interface Rules extends RuleTexts {
  titles: string[];
  cards: string[];
  scopes: string[];
  grants: string[];
  /** Titles not written, since the app does not tell which rules it was made by. */
  unsure: string[];
  /** The grants were written though the app does not tell. */
  unsureGrants: boolean;
}

/**
 * Whether the app as it stands was generated before the rules changed. A lock that names its kit is
 * from a later engine. In an older one the first commit of the record as it is now tells: undoing an
 * update brings that record back, and its age with it.
 */
function rulesAge(dir: string): "older" | "unknown" | "today" {
  const lock = readGenerationLock(dir);
  if (!lock || typeof lock.kitRevision === "string") return "today";
  const record = git(dir, ["rev-parse", "HEAD:./.smithable/files.json"]);
  if (!record.ok) return "unknown";
  const since = git(dir, ["log", "--format=%at", `--find-object=${record.out}`]);
  const first = Number(since.out.split("\n").at(-1));
  return since.ok && first && first * 1000 < RULES_CHANGED ? "older" : "unknown";
}

/** The files' texts as they are in a folder. */
export const ruleTexts = (dir: string): RuleTexts => {
  const text = (name: "auth" | "ux") => {
    const path = join(dir, RULE_FILES[name]);
    return existsSync(path) ? { [name]: treeText(path) } : {};
  };
  return { spec: treeText(join(dir, RULE_FILES.spec)), ...text("auth"), ...text("ux") };
};

/** The files that say something new, to write in a folder. */
export const ruleChanges = (dir: string, before: RuleTexts, after: RuleTexts) =>
  (["spec", "auth", "ux"] as const).flatMap((name) => {
    const data = after[name];
    return data === undefined || data === before[name]
      ? []
      : [{ path: join(dir, RULE_FILES[name]), data }];
  });

/**
 * Says outright what the app has from a rule: where a value is unique, and, for an app made before
 * the rules changed, the title and the grants it had. Of one that does not tell, the grants alone. Its cards' text too
 * where its lock is from before that rule: from then on a lock names the rules it follows.
 * `dir` is the project, for its age.
 */
export function writeRules(
  dir: string,
  { spec, auth, ux }: RuleTexts,
  loaded: { ir?: SpecIR; auth?: AuthIR; ux?: UxIR },
): Rules {
  const rules: Rules = {
    spec,
    titles: [],
    cards: [],
    scopes: [],
    grants: [],
    unsure: [],
    unsureGrants: false,
  };
  if (auth !== undefined) rules.auth = auth;
  if (ux !== undefined) rules.ux = ux;
  if (!loaded.ir) return rules;
  const age = rulesAge(dir);
  if (age !== "today") {
    const titles = writeNamedBy(spec, loaded.ir);
    if (age === "unknown") rules.unsure = titles.written;
    else {
      rules.spec = titles.text;
      rules.titles = titles.written;
    }
    // A right nobody gave is worse than a button lost, so a role keeps the narrower list either way.
    if (loaded.auth && auth !== undefined) {
      const grants = writeActionGrants(auth, loaded.ir, loaded.auth);
      rules.auth = grants.text;
      rules.grants = grants.written;
      rules.unsureGrants = age === "unknown" && grants.written.length > 0;
    }
  }
  if (beforeCards(dir)) {
    // Read again after a title was written: it may be the text a card said.
    const titled = rules.titles.length
      ? validateSpec({ path: RULE_FILES.spec, text: rules.spec }).ir
      : loaded.ir;
    const cards = writeCardTexts(ux ?? "smithableUx: 0.1\n", titled ?? loaded.ir, loaded.ux);
    if (cards.written.length) rules.ux = cards.text;
    rules.cards = cards.written;
  }
  if (loaded.auth) {
    const scopes = writeUniqueScopes(rules.spec, loaded.ir, loaded.auth);
    rules.spec = scopes.text;
    rules.scopes = scopes.written;
  }
  return rules;
}

/** Whether the app was generated before the text on a card was chosen by today's rule. */
function beforeCards(dir: string): boolean {
  const lock = readGenerationLock(dir);
  return lock !== undefined && typeof lock.rules !== "number";
}

/** Whether today's rules may give the app other titles, cards or rights than it was made with. */
export function hasOlderRules(dir: string): boolean {
  if ((rulesAge(dir) === "today" && !beforeCards(dir)) || !existsSync(join(dir, "smithable.yml")))
    return false;
  const loaded = loadSpec(dir, { out() {}, err() {} });
  const { titles, cards, grants, unsure } = writeRules(dir, ruleTexts(dir), loaded);
  return titles.length + cards.length + grants.length + unsure.length > 0;
}

/**
 * What was written, for the person and for the history; empty when nothing was. An app that does not
 * tell its age is told once: from here its lock names its kit, so it is one of today's rules.
 */
export function rulesSaid({ titles, cards, scopes, grants, unsure, unsureGrants }: Rules): string {
  const said = [
    ["smithable.yml", [...titles, ...scopes]],
    ["smithable.auth.yml", grants],
    ["smithable.ux.yml", cards],
  ].flatMap(([file, lines]) =>
    lines?.length ? [`${file}: ${(lines as string[]).join("; ")}`] : [],
  );
  const roles = grants.map((line) => line.split(":")[0]).join(" and ");
  return [
    ...(said.length ? [`Written out as the app had it from a rule: ${said.join(". ")}.`] : []),
    ...(unsureGrants || unsure.length
      ? [
          "The app does not tell whether it is from before 21 October 2026, when these rules changed. This is said once.",
        ]
      : []),
    ...(unsureGrants
      ? [
          `If ${roles} may run every action, write actions: all there again in smithable.auth.yml: it stays from now on.`,
        ]
      : []),
    ...(unsure.length
      ? [
          `Not changed: ${unsure.join("; ")}. If a record had that title before, write it so in smithable.yml.`,
        ]
      : []),
  ]
    .map((line) => `${line}\n`)
    .join("");
}
