// The fixes an update brings to an app, said to its owner: read before anything is generated, from
// what the app's lock lists and what its spec and files are then.
import {
  affects,
  allFixes,
  type Fix,
  opensModels,
  opensReading,
  SEVERITIES,
  specOnce,
} from "./fixes.js";
import { recordedFixes } from "./generation-lock.js";
import type { loadSpec } from "./validate.js";

type Spec = ReturnType<typeof loadSpec>;

export interface NewFixes {
  /** Those that concern the app and are new to it, the most severe first. */
  fixes: Fix[];
  /** The ones of them with which visitors may read more records: brought only after a yes. */
  opens: Fix[];
  /** The models of those records. */
  models: string[];
  /** False for an app from before its lock listed them: some may be in it already. */
  sure: boolean;
}

export function newFixes(dir: string, all: Fix[] = allFixes()): NewFixes {
  const had = recordedFixes(dir);
  const spec = specOnce(dir);
  const fixes = all
    .filter((fix) => !had?.has(fix.id) && affects(dir, fix, spec).answer !== "no")
    .sort((a, b) => SEVERITIES.indexOf(a.severity) - SEVERITIES.indexOf(b.severity));
  return { fixes, ...opening(fixes, spec()), sure: !!had };
}

function opening(fixes: Fix[], spec: Spec): Pick<NewFixes, "opens" | "models"> {
  const opens = fixes.filter((fix) => opensReading(fix, spec));
  return { opens, models: [...new Set(opens.flatMap((fix) => opensModels(fix, spec)))] };
}

/**
 * What a publish lets visitors read more of though no rule changed, since a fix reads the rules in
 * another way: said to whoever publishes, who may not be the one who said yes to the update. `had`
 * are the fixes of the version visitors use now, undefined when it does not tell.
 */
export function publishOpens(dir: string, had: Set<string> | undefined, spec: Spec): string {
  const now = recordedFixes(dir);
  const { opens, models } = opening(
    allFixes().filter((fix) => now?.has(fix.id) && !had?.has(fix.id)),
    spec,
  );
  if (!opens.length) return "";
  return `When you publish, visitors may read more records than in the published app${named(models)}: a fix in this version reads the app's rules in another way. ${actions(opens)}${had ? "" : " The published app does not tell whether it has this already."}`;
}

const named = (models: string[]) => (models.length ? ` (${models.join(", ")})` : "");
const actions = (fixes: Fix[]) => fixes.map((fix) => fix.ownerAction).join(" ");

const UNSURE =
  "The app does not tell which fixes it had, so some may be in it already. This is said once.";
/** As many titles as a person reads; the update's commit has them all. */
const SHOWN = 10;

/** The new fixes by title, and what the owner does themselves; empty when there is none. */
export function fixesSaid({ fixes, sure }: NewFixes, shown = fixes.length): string {
  if (!fixes.length) return "";
  const actions = fixes.flatMap((fix) => fix.ownerAction ?? []);
  const more = fixes.length - shown;
  return [
    `Fixes in this update:${sure ? "" : ` ${UNSURE}`}`,
    ...fixes.slice(0, shown).map((fix) => `- ${fix.title}`),
    ...(more > 0 ? [`- and ${more} more, all named in the update's commit (git log).`] : []),
    ...(actions.length ? ["For you to do:", ...actions.map((action) => `- ${action}`)] : []),
    "",
  ].join("\n");
}

export const fixesShown = (news: NewFixes): string => fixesSaid(news, SHOWN);

/** What is said before the yes to an update that lets visitors read more; empty when it does not. */
export function opensSaid({ opens, models, sure }: NewFixes): string {
  if (!opens.length) return "";
  return `With this update visitors may read more records than before${named(models)}. ${actions(opens)}${sure ? "" : " The app does not tell whether it has this already."}`;
}
