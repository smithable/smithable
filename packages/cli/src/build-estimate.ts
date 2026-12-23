// How long building a plan's custom work may take, and what it may cost (docs/design/honest-plan.md
// §4): from this app's own builds, never a model's guess. Read from their commits, and the ones that
// failed, which leave no commit, from a log beside the app's local data.
import { join } from "node:path";
import type { Currency } from "@smithable/ai";
import type { Built } from "./code.js";
import { git, trailer } from "./git.js";
import { readTreeOrNone } from "./secrets.js";
import { changeTree } from "./tree-files.js";

/** Each build tried here: its kinds of place, whether it was made and its time. Never sent anywhere. */
const BUILD_LOG = "data/.smithable/builds.jsonl";
/** Fewer earlier builds than this say nothing. */
const ENOUGH = 3;

export interface Estimate {
  minutes: [number, number];
  /** Left out when any of the builds has no reported cost. */
  cost?: { from: number; to: number; currency: Currency };
  /** How many of this app's builds it is made from. */
  of: number;
  /** How many more failed; left out when none was ever written down here. */
  failed?: number;
}

/** "action:planRoute" and "hooks" → "action hooks": builds of the same kinds are alike. */
const kindsOf = (places: readonly string[]) =>
  places
    .map((place) => place.split(":")[0])
    .sort()
    .join(" ");

export function logBuild(dir: string, places: string[], built: boolean, ms: number): void {
  const entry = { at: new Date().toISOString(), kinds: kindsOf(places), built, ms };
  try {
    changeTree([{ path: join(dir, BUILD_LOG), data: `${JSON.stringify(entry)}\n`, append: true }]);
  } catch {
    // A build is made, or not, whatever becomes of its line here.
  }
}

/** This app's builds that were committed, an undone one too: it took its time all the same. */
function earlierBuilds(dir: string) {
  const log = git(dir, ["log", "--grep=^Smithable-Code: ", "--format=%s%x1f%b%x1e"]);
  if (!log.ok) return [];
  return log.out.split("\x1e").flatMap((entry) => {
    const [subject = "", body = ""] = entry.trim().split("\x1f");
    const ms = /^(\d+) ms$/.exec(trailer(body, "Smithable-Duration") ?? "")?.[1];
    if (!ms || subject.startsWith("Revert ")) return [];
    try {
      const code = JSON.parse(trailer(body, "Smithable-Code") ?? "{}") as { places?: string[] };
      const ai = JSON.parse(trailer(body, "Smithable-AI") ?? "{}") as {
        cost?: number;
        currency?: Currency;
      };
      // A build from before its places were written down names its one in the subject.
      const one = /^smithable: Write the code of (\S+)$/.exec(subject)?.[1];
      const places = code.places ?? (one ? [one] : undefined);
      return places ? [{ kinds: kindsOf(places), ms: Number(ms), ...ai }] : [];
    } catch {
      return [];
    }
  });
}

function failedBuilds(dir: string, kinds: string): number | undefined {
  const log = readTreeOrNone(join(dir, BUILD_LOG), 1024 * 1024)?.toString("utf8");
  if (log === undefined) return undefined;
  return log.split("\n").filter((line) => {
    try {
      const entry = JSON.parse(line) as { kinds?: string; built?: boolean };
      return entry.kinds === kinds && entry.built === false;
    } catch {
      return false;
    }
  }).length;
}

/** The shortest and the longest of this app's builds of the same kinds of place; none from too few. */
export function estimateFor(dir: string, places: readonly string[]): Estimate | undefined {
  const kinds = kindsOf(places);
  const builds = earlierBuilds(dir).filter((b) => b.kinds === kinds);
  if (builds.length < ENOUGH) return undefined;
  const times = builds.map(({ ms }) => ms / 60_000);
  const costs = builds.map(({ cost }) => cost ?? 0);
  const currency = builds[0]?.currency;
  // A coder that reports none is written down as 0: that is unknown, never free.
  const known = costs.every((c) => c > 0) && builds.every((b) => b.currency === currency);
  const failed = failedBuilds(dir, kinds);
  return {
    minutes: [Math.max(1, Math.floor(Math.min(...times))), Math.ceil(Math.max(1, ...times))],
    ...(known && currency
      ? { cost: { from: Math.min(...costs), to: Math.max(...costs), currency } }
      : {}),
    of: builds.length,
    ...(failed === undefined ? {} : { failed }),
  };
}

const money = (amount: number, currency: Currency) =>
  `${currency === "EUR" ? "€" : "$"}${amount.toFixed(2)}`;
const range = (from: string, to: string) => (from === to ? `about ${from}` : `${from} to ${to}`);
const minutes = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;
const span = ([from, to]: Estimate["minutes"]) =>
  from === to ? `about ${minutes(from)}` : `${from} to ${minutes(to)}`;

const costs = ({ from, to, currency }: NonNullable<Estimate["cost"]>) =>
  range(money(from, currency), money(to, currency));

/** The estimate as a person reads it, always with what it is made from. */
export function estimateText(estimate: Estimate | undefined): string {
  if (!estimate)
    return "I have too few earlier builds like it in this app to say how long it takes or what it costs.";
  const { minutes: times, cost, of, failed } = estimate;
  const others =
    failed === undefined
      ? "failed ones are not counted"
      : failed
        ? `${failed} more failed`
        : "none failed";
  return [
    `Estimate: ${span(times)}, from ${of} earlier builds like it in this app (${others}). That is the build, not the time to read and try it afterwards.`,
    cost
      ? `Cost: ${costs(cost)}, as the coder reported it; a bill may differ.`
      : "I don't know what it costs.",
  ].join(" ");
}

/** What it took, beside what was said before it. */
export function builtText({ ms, cost }: Built, estimate: Estimate | undefined): string {
  const took = minutes(Math.max(1, Math.round(ms / 60_000)));
  const said = estimate ? ` (the estimate was ${span(estimate.minutes)})` : "";
  const thought = estimate?.cost ? ` (the estimate was ${costs(estimate.cost)})` : "";
  return `It took ${took}${said}. ${cost ? `It cost ${money(cost.amount, cost.currency)}, as the coder reported it${thought}.` : `I don't know what it cost${thought}.`}`;
}
