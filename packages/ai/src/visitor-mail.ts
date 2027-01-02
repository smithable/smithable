// No promise of a mail that is never sent (T7337): a draft said "the customer gets a confirmation if
// they give an email", and the app mails no address a visitor types. The mail that would be silent is
// taken out of a draft, a choice that promises it is not asked for a yes, and what is so is said instead.
//
// A limit to know: the promise is found by a rule over words, in English and Swedish, and may miss one.
import {
  applyOperation,
  type ProjectFiles,
  untoldVisitors,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import type { Assumption } from "./draft.js";
import type { Step } from "./draft-access.js";

const OUTSIDER =
  "(?:customers?|visitors?|clients?|guests?|buyers?|senders?|whoever|kund(?:en|er|erna)?|besökare(?:n|na)?|gäst(?:en|er|erna)?)";
const INSIDER =
  "(?:admins?|administrators?|owners?|staff|team|you|we|us|ägaren?|personalen?|du|ni|vi|oss)";
const MAIL = "(?:confirmations?|e-?mails?|mails?|bekräftelser?|mejl|mail)";
const GETS = "(?:gets?|receives?|(?:is|are|be)\\s+sent|får|mottar)";
const word = (pattern: string) => `(?<![\\p{L}\\p{N}-])${pattern}(?![\\p{L}\\p{N}])`;
/** Up to this many words in between, none of them somebody of the app's own. */
const few = (most: number) => `(?:\\s+(?!${INSIDER}(?!\\p{L}))[^\\s.;:]+){0,${most}}?`;
const PROMISES = [
  `${word(OUTSIDER)}${few(6)}\\s+${GETS}${few(3)}\\s+${word(MAIL)}`,
  `${word(MAIL)}${few(4)}\\s+(?:to|till)\\s+(?:(?:the|each|every|any|a)\\s+)?${word(OUTSIDER)}`,
  `${word("(?:e-?mails?|mails?|mejlar?|mailar)")}\\s+(?:(?:the|each|every)\\s+)?${word(OUTSIDER)}`,
  `${word(OUTSIDER)}${few(4)}\\s+(?:is|are)\\s+(?:e-?mailed|mailed)`,
].map((pattern) => new RegExp(pattern, "iu"));
const NO = /(?<!\p{L})(?:no|not|never|without|nobody|inga|ingen|inget|inte|aldrig|utan)(?!\p{L})/iu;
/** A mail the staff's own step sends, which goes: "a mail to the customer when the order is ready". */
const LATER =
  /(?<!\p{L})(?:when|once|after|until|if|när|om|efter)\s+(?:[\p{L}'’-]+\s+){0,5}?(?:ready|declin|refus|reject|cancel|accept|approv|ship|deliver|collect|answer|repl|chang|remind|confirmed|klar|avb|nek|godkän|skicka|svar|ändra)/iu;

/** Whether a text says that whoever sends something without signing in gets a mail about it. */
export function promisesVisitorMail(text: string): boolean {
  return text.split(/[.!?;\n](?:\s|$)/u).some((sentence) =>
    PROMISES.some((pattern) => {
      const found = pattern.exec(sentence);
      if (!found) return false;
      const clause = sentence.slice(0, found.index).split(",").at(-1) ?? "";
      return !NO.test(clause + found[0]) && !LATER.test(sentence);
    }),
  );
}

const readOf = (files: ProjectFiles) => {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  const auth =
    ir && files.auth !== undefined
      ? validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth
      : undefined;
  return { ir, auth };
};

/** What is so, asked in place of the promise. */
const SAID: Assumption = {
  part: "visitors",
  question: "Does a visitor get a mail about what they send in?",
  chosen:
    "No. The app mails no address that a visitor types, so nobody can make it write to a stranger. The page tells them that it came in.",
  options: [],
};

/**
 * A draft without the mails its visitors would never get, and its choices without the promise of
 * one. The operations that took them out are added to `done`.
 */
export function withoutVisitorMail(
  files: ProjectFiles,
  done: Step[],
  assumptions: Assumption[],
): { files: ProjectFiles; assumptions: Assumption[] } {
  const { ir, auth } = readOf(files);
  if (!ir || !auth?.public.create.length) return { files, assumptions };
  let next = files;
  let silent = false;
  for (const { entry } of untoldVisitors(ir, auth)) {
    const step: Step = { op: "removeOutgoing", args: { outgoing: entry.name } };
    const result = applyOperation(next, step.op, step.args);
    if (!result.ok) continue;
    next = { ...next, ...result.files };
    done.push(step);
    silent = true;
  }
  const kept = assumptions
    .filter((a) => !promisesVisitorMail(a.chosen))
    .map((a) => ({ ...a, options: a.options.filter((o) => !promisesVisitorMail(o)) }));
  const say = silent || kept.length < assumptions.length;
  return { files: next, assumptions: say ? [...kept, SAID] : kept };
}
