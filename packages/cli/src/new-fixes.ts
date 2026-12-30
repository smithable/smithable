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
  const opens = fixes.filter((fix) => opensReading(fix, spec()));
  const models = [...new Set(opens.flatMap((fix) => opensModels(fix, spec())))];
  return { fixes, opens, models, sure: !!had };
}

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
  return `With this update visitors may read more records than before${models.length ? ` (${models.join(", ")})` : ""}. ${opens
    .map((fix) => fix.ownerAction)
    .join(" ")}${sure ? "" : " The app does not tell whether it has this already."}`;
}
