// Which strings of a model's answer are names in the app's own structure (T3660). A model called
// "Booking" is no person, though a picture labelled "Class Booking Discounts" made "Booking" one
// of the source's names: such strings are checked as code, as the written spec's names are
// (website-personal-files.ts). Every other string, and an argument not listed here, is text.

import { answerOf } from "@smithable/ai";
import { findOperation, parseFormula } from "@smithable/core";

/** The arguments that name a model, field, page, section, role or action, or hold a setting's word. */
export const STRUCTURE = new Set(
  (
    "action actions address after amount as ask at author available away background before body breaks button buttonSection " +
    "by byModel cancelTo cancelUntil chart clock closes column columns component concept cover " +
    "create cron currency custom date defaultRole detail duration ends except field fields filter " +
    "filters font for form formula from gap group hours into key left limit lines list look max menu merge " +
    "model models move names note number numbers of on opening order ours outgoing page pages parts path per " +
    "picture preset price primary quantity query read reads recipient records refundBy reply replyFields replyTo resource " +
    "returns role route run secondButton secondButtonSection section sections series settings show side sound split starts steps " +
    "style subtitle summary tile timezone title to totals triggers wanted week with within writes"
  ).split(" "),
);
/** The arguments that hold records' values: text, unless the field's own choices hold it. */
export const VALUES = new Set(
  "add copy default locked paidSet refundWhen replySet replyThen required set then value when where while".split(
    " ",
  ),
);
/** Those where the engine works out a formula; a condition's value is compared as it stands. */
const EVALUATED = new Set("add copy default paidSet replySet replyThen set then".split(" "));
/** The operations whose `name` is the spec's own, not an app's, a sample person's or an assistant's. */
const NAMED =
  /^(?:(?:add|set|remove)(?:Timer|Payment|Incoming)|setIncomingReply|a(?:dd|pply)Theme)$/;

type Path = (string | number)[];
type Context = "text" | "code";

const IDENT = "[A-Za-z][A-Za-z0-9]*";
/** "string! unique", "Customer[]" or "open | closed!", and nothing a sentence could be. */
const TYPE = new RegExp(
  String.raw`^\s*(?:${IDENT}(?:\[\])?!?(?:\s+unique)?|${IDENT}(?:\s*\|\s*${IDENT})+!?)\s*$`,
);
/** One name, path or address of the spec's: "Invoice.total", "-createdAt", "/book". */
const NAME = /^[-/]?[\w-]+(?:[./][\w-]+)*(?:\[\])?!?$/;

/** Fields by name, each with the choices of every declaration of it; none for another type. */
export type Declared = Map<string, (Set<string> | undefined)[]>;

const shorthandOf = (field: unknown) =>
  typeof field === "string" ? field : (field as { type?: unknown } | null)?.type;

/** Adds the fields that `node`, an answer or a spec, declares: the evidence a value is judged by. */
export function declare(node: unknown, into: Declared): Declared {
  const add = (name: string, type: unknown) => {
    if (typeof type !== "string") return;
    const [head = ""] = type.split("=");
    const choices = head.includes("|") && TYPE.test(head);
    into.set(name, [
      ...(into.get(name) ?? []),
      choices ? new Set(head.split("|").map((c) => c.replace("!", "").trim())) : undefined,
    ]);
  };
  if (Array.isArray(node)) for (const child of node) declare(child, into);
  else if (node && typeof node === "object") {
    const data = node as Record<string, unknown>;
    const one = data.field ?? data.name;
    if (typeof one === "string" && typeof data.type === "string") add(one, data.type);
    for (const [key, child] of Object.entries(data)) {
      if (["fields", "input", "output"].includes(key) && child && typeof child === "object")
        for (const [name, field] of Object.entries(child)) add(name, shorthandOf(field));
      declare(child, into);
    }
  }
  return into;
}

/**
 * A value of `field`: code only when every declaration of the field is a choice that holds it, or
 * each part of "requested | confirmed". "torvald" in a text field looks the same, so without that
 * evidence a value is text (T3660). `evaluated`: the engine works a formula out at this place.
 */
export function ofValue(
  value: string,
  field: string | undefined,
  declared: Declared,
  evaluated = false,
): Context {
  const known = field === undefined ? undefined : declared.get(field);
  const parts = value.split("|").map((part) => part.trim());
  return known?.every((choices) => parts.every((part) => choices?.has(part))) ||
    (evaluated && value.includes("(") && ofFormula(value, declared) === "code")
    ? "code"
    : "text";
}

/**
 * A formula by the engine's own parser, whose names are all declared fields and whose texts are
 * choices of a field it uses. Where a value may be either, the engine reads one with "(" as a
 * formula and any other as it stands (core's readSetValue): the caller asks for that.
 */
export function ofFormula(value: string, declared: Declared): Context {
  try {
    parseFormula(value);
  } catch {
    return "text";
  }
  const names = (value.replace(/"[^"]*"/g, " ").match(/[A-Za-z_]\w*\b(?!\s*\()/g) ?? []).filter(
    (name) => !/^(?:true|false)$/i.test(name),
  );
  const texts = [...value.matchAll(/"([^"]*)"/g)]
    .map(([, text = ""]) => text)
    .filter((text) => /\p{L}/u.test(text) && !["day", "month", "year"].includes(text));
  return names.every((name) => declared.has(name)) &&
    texts.every((text) =>
      names.some((name) => declared.get(name)?.every((choices) => choices?.has(text))),
    )
    ? "code"
    : "text";
}

/** A field's shorthand: its type is code; so is a default that is its own choice or a formula. */
export function ofType(value: string, declared: Declared): Context {
  const at = value.indexOf("=");
  const head = at < 0 ? value : value.slice(0, at);
  if (!TYPE.test(head)) return "text";
  if (at < 0) return "code";
  const given = value.slice(at + 1).trim();
  return head.includes("|") &&
    head.split("|").some((choice) => choice.replace("!", "").trim() === given)
    ? "code"
    : ofValue(given, undefined, declared, true);
}

function ofArgument(
  op: string,
  args: unknown,
  [key, ...rest]: Path,
  value: string,
  declared: Declared,
): Context {
  const properties = (findOperation(op)?.schema as { properties?: Record<string, unknown> })
    ?.properties;
  const choices = (properties?.[String(key)] as { enum?: unknown[] } | undefined)?.enum;
  if (choices?.includes(value)) return "code";
  if (key === "name") return NAMED.test(op) ? "code" : "text";
  // The firm's own details: an address or hours of one word is no name of the app's.
  if (op === "setBusiness") return "text";
  if (key === "type") return ofType(value, declared);
  if ((key === "fields" || key === "calculator") && typeof rest[0] === "string") {
    if (rest.length === 1 || rest[1] === "type") return ofType(value, declared);
    if (rest[1] === "formula") return ofFormula(value, declared);
    if (rest[1] === "by") return NAME.test(value) ? "code" : "text";
    return ofValue(value, fieldAt(rest), declared);
  }
  // "Booking created", what an outgoing message waits for.
  if (key === "when" && !rest.length)
    return /^[A-Z]\w* (?:created|changed|deleted)$/.test(value) ? "code" : "text";
  if (key === "formula") return ofFormula(value, declared);
  if (VALUES.has(String(key))) {
    const field = (args as { field?: unknown } | null)?.field;
    return ofValue(
      value,
      fieldAt(rest) ?? (field === undefined ? field : String(field)),
      declared,
      EVALUATED.has(String(key)) || op === "setFieldDefault",
    );
  }
  return STRUCTURE.has(String(key)) && NAME.test(value) ? "code" : "text";
}

/** The field a value stands under: the last name on its path. */
export const fieldAt = (path: Path) =>
  path.findLast((part): part is string => typeof part === "string");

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
export function answerContext(
  answer: unknown,
  path: Path,
  value: string,
  declared: Declared = declare(answer, new Map()),
): Context {
  const [part, index, key, ...rest] = path;
  // The choice of a starter, and the part of the app an assumption is about.
  if (part === "starter" && path.length === 1) return "code";
  if (part === "assumptions" && key === "part") return "code";
  if (part !== "operations" || typeof index !== "number") return "text";
  if (key === "op" && !rest.length) return "code";
  const step = (answer as { operations: ({ op?: unknown; args?: unknown } | null)[] }).operations[
    index
  ];
  return key === "args" && rest.length && typeof step?.op === "string"
    ? ofArgument(step.op, step.args, rest, value, declared)
    : "text";
}
