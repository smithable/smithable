import type { Assumption } from "./draft.js";

/** The parts of the presentation an assumption may belong to, checked after the answer. */
const PARTS = new Set(["app", "pages", "roles", "visitors", "signedIn"]);

/** The answer's assumptions, kept only as far as they are whole. */
export function assumptionsOf(answer: { assumptions?: unknown }): Assumption[] {
  if (!Array.isArray(answer.assumptions)) return [];
  return answer.assumptions
    .filter(
      (a): a is Assumption =>
        typeof a === "object" &&
        a !== null &&
        PARTS.has((a as Assumption).part) &&
        typeof (a as Assumption).question === "string" &&
        typeof (a as Assumption).chosen === "string" &&
        Array.isArray((a as Assumption).options),
    )
    .map((a) => ({
      part: a.part,
      question: a.question.trim(),
      chosen: a.chosen.trim(),
      options: a.options
        .filter((o) => typeof o === "string" && o.trim())
        .map((o) => o.trim())
        .slice(0, 4),
    }))
    .filter((a) => a.question && a.chosen)
    .slice(0, 4);
}
