// Which strings of a model's answer are names in the app's own structure (T3660). A model called
// "Booking" is no person, though a picture labelled "Class Booking Discounts" made "Booking" one
// of the source's names: such strings are checked as code, as the written spec's names are
// (website-personal-files.ts). Every other string, and an argument not listed here, is text.

import { answerOf } from "@smithable/ai";
import { findOperation } from "@smithable/core";

/** The arguments that name a model, field, page, section, role or action, or hold a setting's word. */
export const STRUCTURE = new Set(
  (
    "action actions address after amount as ask at author available away background before body breaks button " +
    "by byModel cancelTo cancelUntil chart clock closes column columns component concept cover " +
    "create cron currency custom date defaultRole detail duration ends except field fields filter " +
    "filters font for form formula from gap hours into key left limit lines list look max menu merge " +
    "model models move names note number numbers of on ours outgoing page pages parts path per " +
    "picture preset price primary quantity query read reads recipient records refundBy reply replyFields resource " +
    "returns role route run secondButton section sections series show side split starts steps " +
    "style subtitle summary tile timezone title to totals triggers week with within writes"
  ).split(" "),
);
/** The arguments that hold records' values: a choice or a formula is code, words are text. */
export const VALUES = new Set(
  "add copy default locked paidSet refundWhen replySet replyThen required set then value when where while".split(
    " ",
  ),
);
/** The operations whose `name` is the spec's own, not an app's, a sample person's or an assistant's. */
const NAMED =
  /^(?:(?:add|set|remove)(?:Timer|Payment|Incoming)|setIncomingReply|a(?:dd|pply)Theme)$/;

type Path = (string | number)[];
type Context = "text" | "code";

/** A choice ("new | paid"), a number, a call (TODAY()) or a sum of fields; never words side by side. */
const ATOM = String.raw`(?:[a-z][A-Za-z0-9]*(?:\.[a-z][A-Za-z0-9]*)*|[A-Z]+\([^()]*\)|\d+(?:\.\d+)?)`;
const EXPRESSION = new RegExp(String.raw`^\s*${ATOM}(?:\s*[-+*/|]\s*${ATOM})*\s*$`);
export const ofValue = (value: string): Context => (EXPRESSION.test(value) ? "code" : "text");
/** A field's shorthand: a type ("Booking!"), with its default after "=". */
export const ofType = (value: string): Context => {
  const at = value.indexOf("=");
  return at < 0 ? "code" : ofValue(value.slice(at + 1));
};

function ofArgument(op: string, [key, ...rest]: Path, value: string): Context {
  const properties = (findOperation(op)?.schema as { properties?: Record<string, unknown> })
    ?.properties;
  const choices = (properties?.[String(key)] as { enum?: unknown[] } | undefined)?.enum;
  if (choices?.includes(value)) return "code";
  if (key === "name") return NAMED.test(op) ? "code" : "text";
  if (key === "type") return ofType(value);
  if ((key === "fields" || key === "calculator") && typeof rest[0] === "string") {
    if (rest.length === 1 || rest[1] === "type") return ofType(value);
    return rest[1] === "formula" || rest[1] === "by" ? "code" : ofValue(value);
  }
  // "Booking created", what an outgoing message waits for.
  if (key === "when" && !rest.length) return "code";
  if (VALUES.has(String(key))) return ofValue(value);
  return STRUCTURE.has(String(key)) ? "code" : "text";
}

/** A draft's answer as the draft reads it: out of a call's wrapper, its operations no longer a string. */
export function draftAnswer(parsed: unknown): unknown {
  const answer = answerOf(parsed) as { operations?: unknown } | null;
  if (!answer || typeof answer !== "object" || !("operations" in answer)) return parsed;
  if (typeof answer.operations !== "string") return answer;
  try {
    return { ...answer, operations: JSON.parse(answer.operations) };
  } catch {
    return answer;
  }
}

/** How the string at `path` in a model's parsed `answer` is checked for the source's people. */
export function answerContext(answer: unknown, path: Path, value: string): Context {
  const [part, index, key, ...rest] = path;
  // The choice of a starter, and the part of the app an assumption is about.
  if (part === "starter" && path.length === 1) return "code";
  if (part === "assumptions" && key === "part") return "code";
  if (part !== "operations" || typeof index !== "number") return "text";
  if (key === "op" && !rest.length) return "code";
  const op = (answer as { operations: ({ op?: unknown } | null)[] }).operations[index]?.op;
  return key === "args" && rest.length && typeof op === "string"
    ? ofArgument(op, rest, value)
    : "text";
}
