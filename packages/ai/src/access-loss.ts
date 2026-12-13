// What a model's proposal takes away from a role, checked by rule before it is proposed (T3269):
// T2085's run had a proposal list "customer can no longer create SupportCase records" under what
// else it touches, beside the change asked for, which took away the portal's first purpose. A
// create, read or write a role had and loses is never a side line: the model is told to keep it,
// and a proposal that still takes it away is put to the person as its own question.
//
// Asked for, and so let through: a request that keeps the role out ("customers can no longer open
// cases", rolesExcluded) or limits to other roles ("only staff"), and names the model and the kind
// of access ("only admins may add customers": create of Customer, nothing else); and the person's
// yes to the very question this check asked.
import {
  type AccessOperation,
  type AuthIR,
  modelAccess,
  type ProjectFiles,
  validateAuth,
  validateSpec,
} from "@smithable/core";
import { rolesExcluded } from "./audience.js";

/** The answer that lets a loss through, as the question offers it. */
export const LOSS_YES = "Yes, take it away";
export const LOSS_NO = "No, keep it";

const OPERATIONS: AccessOperation[] = ["create", "read", "write"];

const parsed = (files: ProjectFiles) => {
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir;
  const auth =
    ir && files.auth !== undefined
      ? validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir).auth
      : undefined;
  return { ir, auth };
};

/**
 * What the change takes away that the request did not ask for, one plain line each ("customer can
 * no longer create SupportCase records"); empty when nothing is lost or the request asks for it.
 */
export function lostAccess(
  before: ProjectFiles,
  after: ProjectFiles,
  request: string,
  conversation: { request: string; reply: string }[] = [],
  operations: readonly { op: string; args: Record<string, unknown> }[] = [],
): string[] {
  // Each model's name before the plan, through its renames (renameModel carries the grants, and a
  // grant changed after a rename is compared with the model it was).
  const was_ = new Map<string, string>();
  for (const { op, args } of operations)
    if (op === "renameModel" && typeof args.from === "string" && typeof args.to === "string") {
      was_.set(args.to, was_.get(args.from) ?? args.from);
      was_.delete(args.from);
    }
  const was = parsed(before);
  const now = parsed(after);
  if (!was.ir || !now.ir || !was.auth || !now.auth) return [];
  const auth = was.auth;
  const losses = (words: string) => {
    // Asked for only where one clause names the role kept out, the model and the kind of access
    // ("only admins may add customers, and staff may edit orders" excuses no loss of orders).
    // Split where a new instruction starts: a sentence, or a comma before and/but; a bare "and"
    // joins roles, verbs or models of one ("only admins and managers may add customers").
    const clauses = words.split(
      /[.;:!?\n]|,\s*(?:and|but|while|whereas|och|men)\b|\b(?:but|while|whereas|men)\b/i,
    );
    const asked = (role: string, model: string, op: AccessOperation) =>
      clauses.some((c) => askedAway(auth, c)(role) && actsOn(c, model, op));
    // The private words on the model itself, within two words either way ("make customers
    // private", "hide customers"); "keep customers public and hide the button" privates nothing.
    const privated = (model: string) => {
      const name = `${nameOf(model)}${NOUN_END}`;
      const no = "not|never|don't|dont|do not|no|inte|aldrig";
      const gap = `(?:\\s+(?!(?:and|or|but|public|${no}|och|eller|men|offentliga?)\\b)[\\p{L}'-]+){0,2}\\s+`;
      // "do not hide customers", "customers must not be hidden": kept public, not made private.
      const near = new RegExp(
        `(?<!\\b(?:${no})\\s+)\\b(?:${PRIVATE.source})${gap}${name}|\\b${name}${gap}(?:${PRIVATE.source})`,
        "iu",
      );
      return clauses.some((c) => near.test(c));
    };
    const lines: string[] = [];
    // No operation removes a model; a renamed one is compared with what it was.
    for (const model of now.ir?.models ?? []) {
      const before_ = was_.get(model.name) ?? model.name;
      const old = was.ir?.models.find((m) => m.name === before_);
      if (!old || !now.auth) continue;
      const before = modelAccess(old, auth);
      const after = modelAccess(model, now.auth);
      for (const op of OPERATIONS)
        for (const role of before[op].roles)
          if (!after[op].roles.includes(role) && !asked(role, model.name, op))
            lines.push(`${role} can no longer ${op} ${model.name} records`);
      // Each person's own: lost where it was and is not now, unless everyone now has every record.
      const everyone = now.auth.roles.length;
      for (const op of OPERATIONS)
        if (
          before[op].owner &&
          !after[op].owner &&
          !after[op].public &&
          after[op].roles.length < everyone
        )
          lines.push(`people can no longer ${op} their own ${model.name} records`);
      // Visitors: a public read or create gone, unless a clause makes those records private.
      for (const op of OPERATIONS)
        if (before[op].public && !after[op].public && !privated(model.name))
          lines.push(`visitors can no longer ${op} ${model.name} records`);
    }
    return lines;
  };
  // The person said yes to this very question, asked of the request before: the loss is theirs.
  const last = conversation.at(-1);
  if (last && request.trim().toLowerCase() === LOSS_YES.toLowerCase()) {
    const earlier = losses(last.request);
    if (earlier.length && last.reply.includes(lossQuestion(earlier).question)) return [];
  }
  return losses(request);
}

/** The words of each kind of access, in English and Swedish. */
const VERBS: Record<AccessOperation, RegExp> = {
  create:
    /\b(?:add|adds|adding|create|creates|creating|make|makes|new|raise|raises|submit|submits|lägga till|skapa|skapar|ny|nya)\b/i,
  read: /\b(?:see|sees|read|reads|view|views|list|lists|look|looks|se|ser|läsa|läser|visa)\b/i,
  write:
    /\b(?:change|changes|edit|edits|update|updates|write|writes|modify|modifies|ändra|ändrar|redigera)\b/i,
  delete: /\b(?:delete|deletes|remove|removes|ta bort|radera)\b/i,
};

/**
 * Whether the words do this kind of access to the model's records: the verb, then the model within
 * two words ("add customers", "create and edit support cases", "add new companies"); never a verb
 * on something of the record ("add a phone number to customers").
 */
function actsOn(words: string, model: string, op: AccessOperation): boolean {
  const name = nameOf(model);
  // Up to two words between, none of them a preposition: "add notes to customers" acts on notes.
  const gap = `(?:(?!(?:${PREPOSITIONS})\\s)[\\p{L}']+\\s+){0,2}`;
  return new RegExp(`(?:${VERBS[op].source})\\s+${gap}${name}${NOUN_END}`, "iu").test(words);
}

/** The model's name as a request writes it: its words, singular or plural ("support cases", "keys", "companies"). */
function nameOf(model: string): string {
  const literal = (w: string) => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const spaced = model.replace(/([a-z])([A-Z])/g, "$1 $2").toLowerCase();
  const form = (w: string) =>
    w.endsWith("y") ? `${literal(w.slice(0, -1))}(?:y|ys|ies)` : `${literal(w)}(?:s|es)?`;
  return `(?:${form(model.toLowerCase())}|${form(spaced)})`;
}

/**
 * The name ends there: not the first word of a longer one ("customer notes" names notes). A word
 * after it may only be one that ends a noun's phrase (and, or, to, any, anymore …).
 */
const NOUN_END =
  "(?![\\p{L}'])(?!\\s+(?!(?:and|or|to|for|in|on|with|that|who|which|any|anymore|now|again|from|by|at|without|unless|records?|private|public|only|hidden|visible|och|eller|för|till|i|på|med|som|längre|privata?|synliga?)\\b)\\p{L})";

/** Words that make records private: sign-in only, hidden from visitors. */
const PRIVATE =
  /\b(?:private|not public|no longer public|sign(?:ed)?[- ]in|log(?:ged)?[- ]in|members? only|hide|hidden|privat|privata|inloggade?)\b/i;

const PREPOSITIONS =
  "to|for|on|of|in|at|from|with|about|into|onto|under|by|till|för|på|av|i|med|om|hos|åt";

/** Whether the request takes something from the role: it keeps the role out, or names only others. */
function askedAway(auth: AuthIR, request: string): (role: string) => boolean {
  const { excluded, only } = rolesExcluded(auth, request);
  return (role) => excluded.includes(role) || (only.length > 0 && !only.includes(role));
}

/** The question a loss is put as, when the model keeps proposing it. */
export function lossQuestion(lines: string[]): { question: string; options: string[] } {
  return {
    question: `To do this as planned, ${lines.join(", and ")}. Is that what you want?`,
    options: [LOSS_YES, LOSS_NO],
  };
}

/** What the model is told when its proposal takes something away (a repair round). */
export function lossProblem(lines: string[]): string {
  return `It takes away what the request did not ask to take away: ${lines.join("; ")}. Keep that access as it is; if the request cannot be done without taking it away, answer with a question that asks the person.`;
}
