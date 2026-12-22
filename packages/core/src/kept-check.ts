import {
  forecastKept,
  isConfirmed,
  type KeptAnswer,
  type KeptApp,
  type KeptMoment,
  type KeptRule,
  keptDeadline,
  missingWords,
  momentPhrase,
  noDeadline,
  readMoment,
} from "./kept-rules.js";
import { humanize } from "./naming.js";
import { article } from "./sections/timers.js";
import type { Check, CheckState } from "./verification.js";

// What a run says of the rules the owner asked to keep checked (docs/design/keep-checking.md §5).
// Pure: the host runs the examples and hands over what it found.

/** What a run found for one example: what happened, or why it cannot be told. */
export interface KeptFound {
  rule: string;
  /** The example's place in its rule. */
  index: number;
  /** `nothing`: the app said yes and did nothing. `unclear`: it cannot be told, `says` why. */
  found: KeptAnswer | "nothing" | "unclear";
  says?: string;
}

/** A kept rule's own result, in the check's evidence. */
export interface KeptResult {
  rule: string;
  /** The owner's sentence. */
  asked: string;
  state: CheckState;
  says: string;
}

const sentence = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/**
 * One rule after a run; `found` is undefined when there was none for this revision. The order is
 * the design's: what came out the other way is said first, and what the spec says can only take a
 * pass away.
 */
export function keptResult(
  rule: KeptRule,
  app: KeptApp,
  found: readonly KeptFound[] | undefined,
  /** What is said when nothing was found: not run yet, or a run that told nothing. */
  none: { state: "not-run" | "inconclusive"; says: string } = {
    state: "not-run",
    says: "Not checked since your last change.",
  },
): KeptResult {
  const is = (state: CheckState, says: string): KeptResult => ({
    rule: rule.name,
    asked: rule.says,
    state,
    says,
  });
  const forecast = forecastKept(rule, app);
  if (forecast.missing.length)
    return is(
      "inconclusive",
      `${missingWords(forecast.missing)} Say what this rule should be about now, or stop keeping it.`,
    );
  if (!isConfirmed(rule))
    return is("inconclusive", "You have not confirmed this rule as it stands now.");
  if (!found) return is(none.state, none.says);
  const mine = found.filter((f) => f.rule === rule.name);
  const answers = rule.examples.map((example, index) => {
    const all = mine.filter((f) => f.index === index);
    return { example, one: all.length === 1 ? all[0] : undefined };
  });
  // Each example answers exactly once: one that is missing, skipped or there twice tells nothing.
  if (answers.some(({ one }) => !one) || mine.length !== answers.length)
    return is("inconclusive", "The check did not try every moment, so it tells nothing.");
  const when = (at: string) => sentence(momentPhrase(readMoment(at) as KeptMoment));
  const who = article(humanize(rule.as).toLowerCase());
  const other = answers.filter(
    ({ example, one }) => one && one.found !== "unclear" && one.found !== example.answer,
  );
  if (other.length)
    return is(
      "failed",
      other
        .map(({ example, one }) =>
          one?.found === "nothing"
            ? `${when(example.at)}, the app told ${who} that they had cancelled, and their place was still taken.`
            : example.answer === "refused"
              ? `${when(example.at)}, ${who} could cancel. You said they may not.`
              : `${when(example.at)}, ${who} could not cancel. You said they may.`,
        )
        .join(" "),
    );
  const unclear = answers.find(({ one }) => one?.found === "unclear");
  if (unclear)
    return is(
      "inconclusive",
      `${when(unclear.example.at)}: ${unclear.one?.says ?? "it cannot be told what happened."}`,
    );
  if (!keptDeadline(rule, app)) return is("inconclusive", noDeadline(rule, app));
  if (forecast.conflicts.length)
    return is(
      "inconclusive",
      "The app still does as you confirmed, but its deadline now says otherwise. Which one is right?",
    );
  if (forecast.unclear.length)
    return is(
      "inconclusive",
      "The deadline counts from another date than your answers, so they cannot be compared with it.",
    );
  if (forecast.asks)
    return is(
      "inconclusive",
      `The deadline is now ${momentPhrase(forecast.asks)}. At that moment, may ${who} cancel?`,
    );
  const n = rule.examples.length;
  return is("passed", `${humanize(rule.name)}: still as you confirmed (${n} of ${n}).`);
}

const WORST: readonly CheckState[] = ["failed", "inconclusive", "not-run", "passed"];
const COUNTED: Record<CheckState, (n: number) => string> = {
  failed: (n) => `${n} ${n === 1 ? "does" : "do"} not hold`,
  inconclusive: (n) => `${n} cannot be told`,
  "not-run": (n) => `${n} not checked`,
  passed: (n) => `${n} ${n === 1 ? "holds" : "hold"}`,
  "not-configured": () => "",
};

/** The `kept` check from its rules' results: the worst of their states, and every state counted. */
export function keptCheck(
  results: readonly KeptResult[],
): Pick<Check, "state" | "says" | "reason" | "evidence"> {
  if (!results.length)
    return { state: "not-configured", says: "The app has no rule you asked to keep checked." };
  const of = (state: CheckState) => results.filter((r) => r.state === state);
  const state = WORST.find((s) => of(s).length) as CheckState;
  const counts = WORST.filter((s) => of(s).length).map((s) => COUNTED[s](of(s).length));
  const first = of(state)[0] as KeptResult;
  return {
    state,
    says:
      results.length === 1
        ? first.says
        : `Of the ${results.length} rules you asked to keep, ${counts.join(", ")}.${state === "passed" ? "" : ` “${first.asked}” ${first.says}`}`,
    ...(state === "passed" ? {} : { reason: REASON[state] }),
    evidence: {
      ran: results.filter((r) => r.state === "passed" || r.state === "failed").length,
      failed: of("failed").length,
      rules: [...results],
    },
  };
}

const REASON: Record<CheckState, string> = {
  failed: "a kept rule does not hold",
  inconclusive: "a kept rule cannot be told",
  "not-run": "not run for this revision",
  passed: "",
  "not-configured": "",
};
