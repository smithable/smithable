// A plan that opens a page to visitors and leaves its records closed to them (T4654): "Visitors may
// see projects" once opened the page alone, and Smith said they could see every project. Found by
// the validator's own rule, never by reading the request, and put to the person as one question:
// opening records to the internet is theirs to say, and the yes names the records it opens.
import {
  type AuthIR,
  type ClosedRecords,
  closedRecords,
  type Effect,
  humanize,
  namesOf,
  type OperationArgs,
  type ProjectFiles,
  type SpecIR,
  validateAuth,
  validateSpec,
  visitorWarnings,
} from "@smithable/core";

const parsed = (files: ProjectFiles) => {
  const ir = validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  ).ir;
  if (!ir || files.auth === undefined) return undefined;
  const { auth, diagnostics } = validateAuth({ path: "smithable.auth.yml", text: files.auth }, ir);
  return auth && { ir, auth, warnings: visitorWarnings(ir, auth, diagnostics) };
};

/** The pages the plan leaves showing visitors nothing that did not before it, renames followed. */
function opened(
  before: { ir: SpecIR; auth: AuthIR },
  after: { ir: SpecIR; auth: AuthIR },
  effects: readonly Effect[],
): ClosedRecords[] {
  const now = (kind: "rename-page" | "rename-model", name: string) =>
    effects.reduce((n, e) => (e.kind === kind && e.from === n ? e.to : n), name);
  const had = new Set(
    closedRecords(before.ir, before.auth).flatMap(({ page, models }) =>
      models.map((m) => `${now("rename-page", page)} ${now("rename-model", m)}`),
    ),
  );
  return closedRecords(after.ir, after.auth).flatMap(({ page, models }) => {
    const fresh = models.filter((m) => !had.has(`${page} ${m}`));
    return fresh.length ? [{ page, models: fresh }] : [];
  });
}

/** The answers, naming the records: a yes counts only for those, as a loss's does (T3269). */
export const gapYes = (models: string[]) =>
  `Yes, let visitors read every ${namesOf(models)} record`;
export const gapNo = (models: string[]) => `No, keep ${namesOf(models)} records closed to visitors`;

/**
 * Whether the request ends with this answer as Studio sends an option, "… (answer)"; another
 * question's answer may follow it.
 */
function answered(request: string, answer: string): boolean {
  const said = request.trim();
  const at = said.lastIndexOf(`(${answer})`);
  const rest = at < 0 ? "" : said.slice(at + answer.length + 2).trim();
  return said === answer || (at >= 0 && (rest === "" || /^\(.*\)$/s.test(rest)));
}

/** The request without that answer: what the rules that read its words are given. */
export const withoutGapAnswer = (request: string) =>
  request
    .replace(
      /\s*\((?:Yes, let visitors read every [\w, ]+ record|No, keep [\w, ]+ records closed to visitors)\)(?=\s*(?:\(.*\))?\s*$)/s,
      "",
    )
    .trim();

export type VisitorGap =
  /** Not settled: the person is asked. */
  | { question: string; options: string[] }
  /** The person said yes: the step that opens these records, added to the plan. */
  | { add: { op: string; args: OperationArgs } }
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
  if (!was || !is) return undefined;
  const gaps = opened(was, is, effects);
  if (!gaps.length) return undefined;
  const models = [...new Set(gaps.flatMap((g) => g.models))];
  if (answered(request, gapNo(models))) return undefined;
  const add = { op: "setPublic", args: { read: [...is.auth.public.read, ...models] } };
  if (answered(request, gapYes(models))) return { add };
  const open = apply(add);
  const known = new Set(is.warnings.map((w) => w.says));
  const shows = (open && parsed(open)?.warnings.filter((w) => !known.has(w.says))) || [];
  const pages = gaps.map((g) => humanize(g.page).toLowerCase());
  return {
    question: [
      `Visitors could open the ${namesOf(pages)} ${pages.length > 1 ? "pages" : "page"}, but ${namesOf(models)} records are closed to them, so they would find none there. Should visitors be able to read every ${namesOf(models)} record?`,
      ...shows.map((w) => `If so: ${w.says}`),
    ].join(" "),
    options: [gapYes(models), gapNo(models)],
  };
}
