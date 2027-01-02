// No promise of a mail that is never sent (T7337): a draft said "the customer gets a confirmation if
// they give an email", and the app mails no address a visitor types. A choice that promises it is not
// asked for a yes, and what is so is said instead.
//
// A limit to know: the promise is found by a rule over words, in English and Swedish, and may miss one.
import {
  channelsOf,
  humanize,
  type ModelIR,
  modelAccess,
  type ProjectFiles,
  untoldVisitors,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import type { Assumption } from "./draft.js";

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

/** A confirmation where they are, which the app gives: "a confirmation on screen". */
const SHOWN =
  /(?<!\p{L})(?:(?:on|in)\s+(?:the\s+|their\s+)?(?:screen|page|site|app|browser)|på\s+(?:skärmen|sidan|sajten)|i\s+appen)(?!\p{L})/iu;
const POSTED = /(?:mail|mejl|e-post)/iu;

/** Whether a text says that whoever sends something without signing in gets a mail about it. */
export function promisesVisitorMail(text: string): boolean {
  return text.split(/[.!?;\n](?:\s|$)/u).some((sentence) =>
    PROMISES.some((pattern) => {
      const found = pattern.exec(sentence);
      if (!found) return false;
      if (SHOWN.test(sentence) && !POSTED.test(found[0])) return false;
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

/**
 * Whether a choice's promise is one the app breaks. Where a mail does go to who makes another kind
 * of record, signed in, the promise may be that one's: it is broken only if it names what visitors send.
 */
function broken(text: string, open: ModelIR[], kept: ModelIR[]): boolean {
  if (!promisesVisitorMail(text)) return false;
  const named = (models: ModelIR[]) =>
    models.some((m) => new RegExp(`(?<!\\p{L})${humanize(m.name)}`, "iu").test(text));
  return !kept.length || (named(open) && !named(kept));
}

/**
 * A draft's choices without the promise of a mail its visitors would never get, and with what is so
 * said instead. The mail itself stays: it goes for what somebody signed in adds, an order taken by
 * phone, and Studio's mail window says that a visitor gets none.
 */
export function withoutVisitorMail(files: ProjectFiles, assumptions: Assumption[]): Assumption[] {
  const { ir, auth } = readOf(files);
  // An auth file that does not hold says nothing of who visits.
  if (!ir || (files.auth !== undefined && !auth)) return assumptions;
  const open = ir.models.filter((m) => !auth || modelAccess(m, auth).create.public);
  if (!open.length) return assumptions;
  const untold = untoldVisitors(ir, auth);
  const kept = ir.models.filter(
    (m) =>
      !open.includes(m) &&
      ir.outgoing.some(
        (o) =>
          "event" in o.when &&
          o.when.event === "created" &&
          o.when.model === m.name &&
          channelsOf(o)?.includes("mail") &&
          o.recipient?.kind !== "role",
      ),
  );
  const honest = assumptions
    .filter((a) => !broken(a.chosen, open, kept))
    .map((a) => ({ ...a, options: a.options.filter((o) => !broken(o, open, kept)) }));
  if (!untold.length && honest.length === assumptions.length) return honest;
  const staff = untold.some(({ model }) => auth && modelAccess(model, auth).create.roles.length);
  const said: Assumption = {
    part: "visitors",
    question: "Does a visitor get a mail about what they send in?",
    chosen: `No. The app mails no address that a visitor types, so nobody can make it write to a stranger. The page tells them that it came in.${staff ? " The mail goes only for what somebody signed in adds." : ""}`,
    options: [],
  };
  return [...honest, said];
}
