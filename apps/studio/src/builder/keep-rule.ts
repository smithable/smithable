// "Keep checking this" beside a deadline (docs/design/keep-checking.md §2, §6): what is asked, the
// sentence the answers make, and the one change that keeps the rule and records the owner's yes.
import {
  type AuthIR,
  article,
  humanize,
  KEPT_PATH,
  type KeptAnswer,
  type KeptExample,
  type KeptForecast,
  type KeptMoment,
  type KeptRule,
  keptDeadline,
  keptFingerprint,
  keptQuestions,
  momentPhrase,
  momentText,
  readMoment,
  type SpecIR,
  sameMoment,
  validateKept,
  writtenExample,
} from "@smithable/core";

export interface App {
  ir: SpecIR;
  auth: AuthIR;
}

/** A moment to answer. One that comes with an answer is the owner's own, or that turned (§6). */
export interface Question {
  moment: KeptMoment;
  answer?: KeptAnswer;
  turned?: true;
}

export const aboutOf = (model: string) => `${model}.capacity.cancelUntil`;
export const who = (role: string) => article(humanize(role).toLowerCase());
const upper = (text: string) => `${text.charAt(0).toUpperCase()}${text.slice(1)}`;

/** The rules the project keeps; none when the file is written wrong, which its own check says. */
export function keptRules(text: string | undefined): KeptRule[] {
  if (!text) return [];
  const { rules, diagnostics } = validateKept({ path: KEPT_PATH, text });
  return diagnostics.some((d) => d.severity === "error") ? [] : rules;
}

const blank = (model: string, as: string): KeptRule => ({
  name: "",
  says: "",
  about: aboutOf(model),
  as,
  examples: [],
});

/** What to ask for a rule that is new: three moments, none answered, whatever the app does now. */
export function firstQuestions(model: string, as: string, app: App): Question[] {
  const deadline = keptDeadline(blank(model, as), app);
  return deadline ? keptQuestions(deadline).map((moment) => ({ moment })) : [];
}

/** The moments a rule needs an answer for under the deadline as it is, and has none. */
function needed(rule: KeptRule, app: App, given: Question[]): Question[] {
  const deadline = keptDeadline(rule, app);
  if (!deadline) return [];
  const [before, at] = keptQuestions(deadline);
  const has = (moment: KeptMoment) => given.some((q) => sameMoment(q.moment, moment));
  const allowed = given.some((q) => q.answer === "allowed" && q.moment.minutes < deadline.minutes);
  return [...(allowed ? [] : [before]), at]
    .filter((moment) => !has(moment))
    .map((moment) => ({ moment }));
}

const inOrder = (questions: Question[]) =>
  questions.sort((a, b) => a.moment.minutes - b.moment.minutes);

/** The rule's answers that count from the deadline's own date, by their place in the rule. */
function comparable(rule: KeptRule, app: App): { index: number; moment: KeptMoment }[] {
  const deadline = keptDeadline(rule, app);
  return rule.examples.flatMap((e, index) => {
    const moment = readMoment(e.at);
    return moment && moment.ref === deadline?.ref && moment.field === deadline.field
      ? [{ index, moment }]
      : [];
  });
}

/** The answers that count from another date than the deadline's now: kept again, the rule loses them. */
export function leaving(rule: KeptRule, app: App): string[] {
  const stay = new Set(comparable(rule, app).map(({ index }) => index));
  return rule.examples.flatMap((e, index) => {
    const moment = readMoment(e.at);
    return moment && !stay.has(index)
      ? [`${questionText(moment, rule.as)} You said ${e.answer === "allowed" ? "yes" : "no"}.`]
      : [];
  });
}

/** The rule's own moments asked afresh, and those its deadline needs. */
export function againQuestions(rule: KeptRule, app: App): Question[] {
  const given = comparable(rule, app).map(({ moment }) => ({ moment }));
  return inOrder([...given, ...needed(rule, app, given)]);
}

/** To change the rule after its deadline moved: only the conflicting answers turned, each named. */
export function turnedQuestions(rule: KeptRule, forecast: KeptForecast, app: App): Question[] {
  const given = comparable(rule, app).map(({ index, moment }): Question => {
    const e = rule.examples[index] as KeptExample;
    return forecast.conflicts.some((c) => c.index === index)
      ? { moment, answer: e.answer === "allowed" ? "refused" : "allowed", turned: true }
      : { moment, answer: e.answer };
  });
  return inOrder([...given, ...needed(rule, app, given)]);
}

/** "10 minutes before the session starts, may a member cancel?" */
export const questionText = (moment: KeptMoment, as: string) =>
  `${upper(momentPhrase(moment))}, may ${who(as)} cancel?`;

/** The rule in one sentence, from the answers alone; "" where they make none, for the owner to write. */
export function sentenceOf(questions: Question[], as: string): string {
  if (questions.some((q) => !q.answer)) return "";
  const no = questions.findIndex((q) => q.answer === "refused");
  const person = upper(who(as));
  const last = questions.at(-1)?.moment;
  if (no < 0) return last ? `${person} can still cancel ${momentPhrase(last)}.` : "";
  // A yes after a no, or no yes at all, is nothing a deadline can say.
  if (no === 0 || questions.slice(no).some((q) => q.answer === "allowed")) return "";
  const until = (questions[no] as Question).moment;
  return `${person} can cancel until ${momentPhrase(until).replace(/^(as|at) /, "")}, and not after.`;
}

/** Why the answers cannot be kept, or undefined when they can. */
export function notKeepable(questions: Question[]): string | undefined {
  if (questions.some((q) => !q.answer)) return "Answer each question first.";
  if (!questions.some((q) => q.answer === "allowed"))
    return "By your answers nobody may cancel at any of these moments. Set the deadline you want first, then keep it.";
  const no = questions.findIndex((q) => q.answer === "refused");
  if (no >= 0 && questions.slice(no).some((q) => q.answer === "allowed"))
    return "You answered no for one moment and yes for a later one. A deadline for cancelling cannot say that.";
  return undefined;
}

/** A name for the rule about this model that no rule about something else has. */
export function ruleName(rules: KeptRule[], model: string): string {
  const same = rules.find((r) => r.about === aboutOf(model));
  if (same) return same.name;
  const base = `cancel${model}`;
  for (let n = 1; ; n++) {
    const name = n === 1 ? base : `${base}${n}`;
    if (!rules.some((r) => r.name === name)) return name;
  }
}

/** Keeping the rule and the owner's yes to exactly that, as one change. */
export function keepChange(
  { name, model, as, says }: { name: string; model: string; as: string; says: string },
  questions: Question[],
  old: KeptRule | undefined,
  today = new Date(),
): { operations: { op: string; args: Record<string, unknown> }[] } {
  const examples = questions.flatMap(({ moment, answer }) =>
    answer ? [{ at: momentText(moment), answer }] : [],
  );
  const rule = { says: says.trim(), about: aboutOf(model), as, examples };
  const of = keptFingerprint(rule);
  return {
    operations: [
      // Made anew, so that what is confirmed is what was on the screen, all of it and no more; and
      // only over the rule that was shown, not one another window has changed since.
      ...(old ? [{ op: "dropRule", args: { name: old.name, of: keptFingerprint(old) } }] : []),
      {
        op: "keepRule",
        args: { ...rule, name, examples: examples.map(writtenExample), fresh: true },
      },
      { op: "confirmRule", args: { name, of, on: today.toISOString().slice(0, 10) } },
    ],
  };
}
