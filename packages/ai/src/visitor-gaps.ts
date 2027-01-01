// A plan that opens a page to visitors and leaves its records closed to them (T4654): "Visitors may
// see projects" once opened the page alone, and Smith said they could see every project. Found by
// the validator's own rule, never by reading the request, and put to the person as one question:
// opening records to the internet is theirs to say, and the yes names the records it opens. Where a
// form was asked for, nothing is to be read: a page that would list what visitors send is a wrong
// plan, never a question (T7222).
import {
  type ClosedRecords,
  closedRecords,
  type Effect,
  formForVisitors,
  humanize,
  listed,
  type OperationArgs,
  type ProjectFiles,
  validateAuth,
  validateSpec,
  visitorWarnings,
} from "@smithable/core";
import { formOpen, isMessage, offersForm, reaches, wantsForm } from "./visitor-form.js";

const parsed = (files: ProjectFiles) => {
  const ir = validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  ).ir;
  if (!ir || files.auth === undefined) return undefined;
  const { auth, diagnostics } = validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir);
  return auth && { ir, auth, warnings: visitorWarnings(ir, auth, diagnostics) };
};

type Parsed = NonNullable<ReturnType<typeof parsed>>;

/** A name before the plan as it is after it. */
const renamed =
  (effects: readonly Effect[]) => (kind: "rename-page" | "rename-model", name: string) =>
    effects.reduce((n, e) => (e.kind === kind && e.from === n ? e.to : n), name);

/** The pages the plan leaves showing visitors nothing that did not before it, renames followed. */
function opened(
  before: Parsed | undefined,
  after: Parsed,
  effects: readonly Effect[],
): ClosedRecords[] {
  const now = renamed(effects);
  const had = new Set(
    (before ? closedRecords(before.ir, before.auth) : []).flatMap(({ page, models }) =>
      models.map((m) => `${now("rename-page", page)} ${now("rename-model", m)}`),
    ),
  );
  return closedRecords(after.ir, after.auth).flatMap(({ page, models }) => {
    const fresh = models.filter((m) => !had.has(`${page} ${m}`));
    return fresh.length ? [{ page, models: fresh }] : [];
  });
}

/** The answers, naming the records: a yes counts only for those, as a loss's does (T3269). */
export const gapYes = (models: string[]) => `Yes, let visitors read every ${listed(models)} record`;
export const gapNo = (models: string[]) => `No, keep ${listed(models)} records closed to visitors`;

const ANSWER = String.raw`(?:Yes, let visitors read every ([\w, ()]+?) record|No, keep ([\w, ()]+?) records closed to visitors)`;
const ANSWERS = new RegExp(String.raw`\s*\(${ANSWER}\)`, "g");

/** The request without these answers: what the rules that read its words are given. */
export const withoutGapAnswer = (request: string) => request.replace(ANSWERS, "").trim();

/** The answer to a loss (access-loss.ts), which names a renamed model in brackets too. */
const LOSS_ANSWER = /^\((?:No, keep it|Yes, take it away: (?:[^()]|\([^()]*\))*)\)$/;

/**
 * The person's last answer, by the records it names; undefined when none was given. It counts at
 * the request's end, as Studio sends an option, "… (answer)", or alone. Said in other words, or
 * with any after it but the answer to a loss, it may be taken back, so then it names none.
 */
function answered(request: string): { yes: string[]; no: string[] } | undefined {
  const said = request.trim();
  const last = [...said.matchAll(new RegExp(ANSWER, "g"))].at(-1);
  if (!last) return undefined;
  const before = said.slice(0, last.index);
  const after = said.slice(last.index + last[0].length);
  const rest = after.slice(1).trim();
  const whole =
    (before === "" && after === "") ||
    (before.endsWith("(") && after.startsWith(")") && (rest === "" || LOSS_ANSWER.test(rest)));
  const names = (text?: string) => (text && whole ? text.split(/, | and /) : []);
  return { yes: names(last[1]), no: names(last[2]) };
}

export type VisitorGap =
  /** Not settled: the person is asked. */
  | { question: string; options: string[] }
  /** The person said yes: the step that opens these records, added to the plan. */
  | { add: { op: string; args: OperationArgs } }
  /** The plan opens records the person's answer did not: for the model to put right. */
  | { problem: string }
  | undefined;

/**
 * What to do about records the plan leaves closed on a page it opens; undefined when there are
 * none, or the person said to keep them closed. `apply` tries the step that opens them, so the
 * question can say what else that would show.
 */
export function visitorGap(
  before: ProjectFiles,
  after: ProjectFiles,
  effects: readonly Effect[],
  request: string,
  apply: (step: { op: string; args: OperationArgs }) => ProjectFiles | undefined,
): VisitorGap {
  const was = parsed(before);
  const is = parsed(after);
  if (!is) return undefined;
  // A renamed model is named with what it was, so a yes stays with those very records.
  const original = (name: string) =>
    effects.reduceRight((n, e) => (e.kind === "rename-model" && e.to === n ? e.from : n), name);
  const named = (name: string) => {
    const first = original(name);
    return first === name ? name : `${name} (was ${first})`;
  };
  // What the person answered holds for what the model plans as well.
  const said = answered(request);
  if (said) {
    const now = renamed(effects);
    const had = was?.auth.public.read.map((m) => now("rename-model", m)) ?? [];
    const extra = is.auth.public.read
      .filter((m) => !had.includes(m))
      .map(named)
      .filter((m) => !said.yes.includes(m));
    if (extra.length)
      return {
        problem: `It lets visitors read ${listed(extra)} records, which the person did not agree to. Leave them out of "read".`,
      };
  }
  const bare = withoutGapAnswer(request);
  const asked = wantsForm(bare);
  if (asked) {
    const had = was?.auth.public.read ?? [];
    const sent = is.auth.public.read.filter((m) => !had.includes(original(m)) && takesIn(is, m));
    // Smith's own offer of a form opens what visitors send to nobody, whatever the plan says.
    if (sent.length && offersForm(bare))
      return {
        problem: `It lets visitors read ${listed(sent)} records, and they only asked for a form to send one. Leave them out of "read".`,
      };
    // In the person's own words both may be meant, so what says how to reach its sender is asked about.
    const names = sent.filter((m) => is.ir.models.some((x) => x.name === m && reaches(x)));
    if (names.length && !said) {
      const all = names.map(named);
      return {
        question: `A form lets visitors send ${listed(all)} records. This would also let every visitor read them, with how to reach whoever sent each. Should visitors be able to read every ${listed(all)} record?`,
        options: [gapNo(all), gapYes(all)],
      };
    }
  }
  let gaps = opened(was, is, effects);
  if (gaps.length && asked) {
    // Where visitors had a form for these already, a page that lists them is no form that was missed.
    const sends = (m: string) => formOpen(before, original(m)) !== undefined;
    // Opened for adding alone, such a page is the form itself and shows no list.
    gaps = gaps.filter(({ page, models }) => {
      const at = is.ir.pages.find((p) => p.id === page);
      return !at || models.some(sends) || !formForVisitors(at, is.auth);
    });
    // Where the plan gives them their form, another page that lists people is a question as ever.
    const placed = formOpen(after) !== undefined;
    const wrong = (m: string) =>
      !sends(m) && (is.auth.public.create.includes(m) || (!placed && takesIn(is, m)));
    const lists = gaps.find(({ models }) => models.some(wrong));
    const model = lists?.models.find(wrong);
    if (lists && model)
      return {
        problem: `It opens the ${humanize(lists.page).toLowerCase()} page to visitors, which lists ${model} records, where a form to send one was asked for. Leave that page closed, and put the form on a page visitors open: addSection with section "contact" and form "${model}", and ${model} in "create" (setPublic), never in "read".`,
      };
  }
  if (!gaps.length) return undefined;
  const models = [...new Set(gaps.flatMap((g) => g.models))];
  const names = models.map(named);
  // Closed, as the person said: the plan's warnings say what visitors find.
  if (names.every((n) => said?.no.includes(n))) return undefined;
  const add = { op: "setPublic", args: { read: [...is.auth.public.read, ...models] } };
  if (names.every((n) => said?.yes.includes(n))) return { add };
  const open = apply(add);
  const known = new Set(is.warnings.map((w) => w.says));
  const shows = (open && parsed(open)?.warnings.filter((w) => !known.has(w.says))) || [];
  const pages = gaps.map((g) => humanize(g.page).toLowerCase());
  // What visitors send in with their own address or number is closed unless the owner insists.
  const personal = is.ir.models.some(
    (m) => models.includes(m.name) && is.auth.public.create.includes(m.name) && reaches(m),
  );
  const answers = [gapYes(names), gapNo(names)];
  return {
    question: [
      `Visitors could open the ${listed(pages)} ${pages.length > 1 ? "pages" : "page"}, but ${listed(names)} records are closed to them, so they would find none there. Should visitors be able to read every ${listed(names)} record?`,
      ...shows.map((w) => `If so: ${w.says}`),
    ].join(" "),
    options: personal ? answers.reverse() : answers,
  };
}

/** Whether a kind of record is what visitors send: they may add it, or it has a message's shape. */
const takesIn = ({ ir, auth }: Parsed, name: string) =>
  auth.public.create.includes(name) || ir.models.some((m) => m.name === name && isMessage(m));
