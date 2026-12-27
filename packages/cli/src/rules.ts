import { existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { implementationIndex } from "@smithable/adapter-tanstack";
import { type AuthIR, conceptsWithRules, type Effect, ruleId, type SpecIR } from "@smithable/core";
import { buildIndex, hashRule, type ProjectIndex, type RuleStatus } from "@smithable/index";
import { treeText } from "./secrets.js";
import { writeTreeFile } from "./tree-files.js";

/** Where the texts of rules are recorded when they get an id; committed with the project. */
export const RULE_BASELINE = ".smithable/rules.json";
/** The last `smithable test` results; local, like the rest of data/. */
export const TEST_RESULTS = "data/.smithable/test-results.json";

export const STATUS_TEXT: Record<RuleStatus, string> = {
  "not-implemented": "Not implemented",
  untested: "Implemented, untested",
  "not-run": "Implemented and tested, but the tests have not run (smithable test)",
  failing: "Implemented, test failing",
  tested: "Implemented and tested",
  changed: "Changed since it was implemented: review the code",
};

/**
 * Keeps the recorded texts with a change, so later edits show as "changed": a rule that gets an id
 * is recorded, and the rules of what is renamed go to their new ids. `after` is the spec it leaves.
 */
export function recordRules(dir: string, effects: readonly Effect[], after: SpecIR): void {
  const was = readJson<Record<string, string>>(join(dir, RULE_BASELINE)) ?? {};
  const baseline = { ...was };
  // A page and a query of one name share their rules' ids: the one not renamed keeps its record.
  const still = new Set(conceptsWithRules(after).flatMap((c) => c.rules.map((r) => ruleId(c, r))));
  for (const effect of effects) {
    if (effect.kind === "rule-identified") baseline[effect.rule] = hashRule(effect.text);
    if (!("from" in effect && "to" in effect)) continue;
    const model = effect.kind === "rename-field" ? `${effect.model}.` : "";
    const from = `${model}${effect.from}.`;
    for (const [id, hash] of Object.entries(baseline)) {
      if (!id.startsWith(from)) continue;
      baseline[`${model}${effect.to}.${id.slice(from.length)}`] = hash;
      if (!still.has(id)) delete baseline[id];
    }
  }
  if (JSON.stringify(baseline) === JSON.stringify(was)) return;
  const sorted = Object.fromEntries(Object.entries(baseline).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeTreeFile(join(dir, RULE_BASELINE), `${JSON.stringify(sorted, null, 2)}\n`);
}

/**
 * The project's implementation index (ARCHITECTURE §7), built from the spec, what the adapter
 * generates, the custom code, the rule baselines and the last test run. Cheap enough to build
 * on every use, so it is never stale.
 */
export function projectIndex(dir: string, ir: SpecIR, auth: AuthIR): ProjectIndex {
  return buildIndex({
    ir,
    generated: implementationIndex(ir, auth),
    custom: sourceFiles(join(dir, "src", "custom")).map((file) => ({
      path: relative(dir, file),
      text: treeText(file),
    })),
    ruleBaseline: readJson<Record<string, string>>(join(dir, RULE_BASELINE)) ?? {},
    testResults: testResults(dir),
  });
}

function testResults(dir: string): { title: string; passed: boolean }[] {
  const json = readJson<{
    testResults?: { assertionResults?: { title: string; status: string }[] }[];
  }>(join(dir, TEST_RESULTS));
  return (json?.testResults ?? []).flatMap((file) =>
    (file.assertionResults ?? []).map((a) => ({ title: a.title, passed: a.status === "passed" })),
  );
}

function sourceFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) return sourceFiles(path);
      return /\.tsx?$/.test(entry.name) ? [path] : [];
    });
}

function readJson<T>(path: string): T | undefined {
  try {
    return JSON.parse(treeText(path)) as T;
  } catch {
    return undefined;
  }
}
