import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  type AuthIR,
  type SpecIR,
  writeActionGrants,
  writeNamedBy,
  writeUniqueScopes,
} from "@smithable/core";
import { readGenerationLock } from "./generation-lock.js";
import { git } from "./git.js";
import { treeText } from "./secrets.js";
import { loadSpec } from "./validate.js";

/** When a record's title and a role's `actions: all` got the meaning they have today. */
const RULES_CHANGED = Date.parse("2026-10-21T09:07:39+03:00");

/** What of the app was left to a rule, and the two files that say it. */
export interface Rules {
  spec: string;
  auth?: string;
  titles: string[];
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

/** The two files' texts as they are in a folder. */
export const ruleTexts = (dir: string): Pick<Rules, "spec" | "auth"> => {
  const auth = join(dir, "smithable.auth.yml");
  return {
    spec: treeText(join(dir, "smithable.yml")),
    ...(existsSync(auth) ? { auth: treeText(auth) } : {}),
  };
};

/**
 * Says outright what the app has from a rule: where a value is unique, and, for an app made before
 * the rules changed, the title and the grants it had. Of one that does not tell, the grants alone.
 * `dir` is the project, for its age.
 */
export function writeRules(
  dir: string,
  { spec, auth }: Pick<Rules, "spec" | "auth">,
  loaded: { ir?: SpecIR; auth?: AuthIR },
): Rules {
  const rules: Rules = {
    spec,
    titles: [],
    scopes: [],
    grants: [],
    unsure: [],
    unsureGrants: false,
  };
  if (auth !== undefined) rules.auth = auth;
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
  if (loaded.auth) {
    const scopes = writeUniqueScopes(rules.spec, loaded.ir, loaded.auth);
    rules.spec = scopes.text;
    rules.scopes = scopes.written;
  }
  return rules;
}

/** Whether today's rules may give the app other titles or rights than it was made with. */
export function hasOlderRules(dir: string): boolean {
  if (rulesAge(dir) === "today" || !existsSync(join(dir, "smithable.yml"))) return false;
  const loaded = loadSpec(dir, { out() {}, err() {} });
  const { titles, grants, unsure } = writeRules(dir, ruleTexts(dir), loaded);
  return titles.length + grants.length + unsure.length > 0;
}

/**
 * What was written, for the person and for the history; empty when nothing was. An app that does not
 * tell its age is told once: from here its lock names its kit, so it is one of today's rules.
 */
export function rulesSaid({ titles, scopes, grants, unsure, unsureGrants }: Rules): string {
  const said = [
    ["smithable.yml", [...titles, ...scopes]],
    ["smithable.auth.yml", grants],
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
