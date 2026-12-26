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
  /** Titles and grants not written, since the app does not tell which rules it was made by. */
  unsure: string[];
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
 * the rules changed, the title and the grants it had. `dir` is the project, for its age.
 */
export function writeRules(
  dir: string,
  { spec, auth }: Pick<Rules, "spec" | "auth">,
  loaded: { ir?: SpecIR; auth?: AuthIR },
): Rules {
  const rules: Rules = { spec, titles: [], scopes: [], grants: [], unsure: [] };
  if (auth !== undefined) rules.auth = auth;
  if (!loaded.ir) return rules;
  const age = rulesAge(dir);
  if (age !== "today") {
    const titles = writeNamedBy(spec, loaded.ir);
    const grants =
      loaded.auth && auth !== undefined
        ? writeActionGrants(auth, loaded.ir, loaded.auth)
        : undefined;
    if (age === "unknown") rules.unsure = [...titles.written, ...(grants?.written ?? [])];
    else {
      rules.spec = titles.text;
      rules.titles = titles.written;
      if (grants) {
        rules.auth = grants.text;
        rules.grants = grants.written;
      }
    }
  }
  if (loaded.auth) {
    const scopes = writeUniqueScopes(rules.spec, loaded.ir, loaded.auth);
    rules.spec = scopes.text;
    rules.scopes = scopes.written;
  }
  return rules;
}

/** Whether today's rules would give the app other titles or rights than it was made with. */
export function hasOlderRules(dir: string): boolean {
  if (rulesAge(dir) !== "older") return false;
  const loaded = loadSpec(dir, { out() {}, err() {} });
  const { titles, grants } = writeRules(dir, ruleTexts(dir), loaded);
  return titles.length + grants.length > 0;
}

/** What was written, for the person and for the history; empty when nothing was. */
export function rulesSaid({ titles, scopes, grants }: Rules): string {
  const said = [
    ["smithable.yml", [...titles, ...scopes]],
    ["smithable.auth.yml", grants],
  ].flatMap(([file, lines]) =>
    lines?.length ? [`${file}: ${(lines as string[]).join("; ")}`] : [],
  );
  return said.length ? `Written out as the app had it from a rule: ${said.join(". ")}.\n` : "";
}
