// The app's rules as Review says them: what requiredPaths answers for each field required in a
// status, in an owner's words. Nothing unsure is said to hold, and no name of the spec is shown
// where the app has words of its own for it.
import {
  type AuthIR,
  type ContentIR,
  humanize,
  type RequiredPath,
  requiredPaths,
  type SpecIR,
} from "@smithable/core";

export interface CheckedRule {
  key: string;
  verdict: RequiredPath["verdict"];
  text: string;
  /** For a blocked rule, the way to it: one step a line. */
  steps: string[];
}

/** The rules of the app; undefined when they could not be checked. */
export type CheckedRules = CheckedRule[] | undefined;

const ORDER = { blocked: 0, unknown: 1, holds: 2 } as const;

const either = (words: string[]) =>
  words.length < 2 ? (words[0] ?? "") : `${words.slice(0, -1).join(", ")} or ${words.at(-1)}`;

function words(content: ContentIR | undefined) {
  const model = (m: string) => content?.models?.[m]?.label ?? humanize(m);
  const field = (m: string, f: string) => content?.models?.[m]?.fields?.[f]?.label ?? humanize(f);
  const value = (m: string, f: string, v: unknown) =>
    content?.models?.[m]?.fields?.[f]?.values?.[String(v)] ?? humanize(String(v));
  const action = (a: string) => content?.actions?.[a]?.label ?? humanize(a);
  /** “Done”, “Done” or “Closed”, “Big” or not “Big”: how a record is while a field is required. */
  const state = (m: string, f: string, v: unknown): string => {
    if (Array.isArray(v)) return either(v.map((x) => state(m, f, x)));
    if (v === true) return `“${field(m, f)}”`;
    if (v === false) return `not “${field(m, f)}”`;
    return v === null ? "empty" : `“${value(m, f, v)}”`;
  };
  /** One condition with its field named: “Stage” is what a reader must know beside the status. */
  const condition = (m: string, f: string, v: unknown) =>
    `${field(m, f)} is ${typeof v === "boolean" ? (v ? "yes" : "no") : state(m, f, v)}`;
  /** The checker's reason, with its names of the spec said as the app says them. */
  const reason = (m: string, text: string) =>
    text
      .replace(
        /^Custom action (\w+) may write (\w+)\.$/,
        (_, a, n) => `“${action(a)}” has code of its own that may write ${model(n)}.`,
      )
      .replace(/made or combined by (\w+) are/, (_, a) => `made or combined by “${action(a)}” are`)
      .replace(/The result of (\w+) depends/, (_, a) => `The result of “${action(a)}” depends`)
      .replace(/may clear (\w+) in the form/, (_, f) => `may clear ${field(m, f)} in the form`)
      .replace(/The lock of (\w+) depends/, (_, f) => `The lock of ${field(m, f)} depends`);
  return { model, field, state, condition, action, reason };
}

export function checkedRules(ir: SpecIR, auth: AuthIR, content?: ContentIR): CheckedRules {
  try {
    const say = words(content);
    const paths = requiredPaths(ir, auth);
    return paths
      .map((path): CheckedRule => {
        const model = ir.models.find((m) => m.name === path.model);
        const required = model?.fields.find((f) => f.name === path.field)?.requiredWhen ?? {};
        const name = say.field(path.model, path.field);
        const record = say.model(path.model);
        const conditions = Object.entries(required);
        const when = conditions
          .filter(([field]) => conditions.length === 1 || field === path.status)
          .map(([field, wanted]) => say.state(path.model, field, wanted))
          .join();
        // With more than the status to meet, all of it is said after the sentence.
        const all =
          conditions.length > 1
            ? ` ${name} is required when ${conditions.map(([field, wanted]) => say.condition(path.model, field, wanted)).join(" and ")}.`
            : "";
        // Where the way ends: the status it cannot be made.
        const end = path.steps.at(-1)?.value;
        const reached = end === undefined ? when : say.state(path.model, path.status, end);
        const text =
          path.verdict === "holds"
            ? `${record}: a record can be made ${when}. ${name} can be filled in on the way.`
            : path.verdict === "unknown"
              ? `${record}: it cannot be told whether ${name} can always be filled in before ${when}. ${say.reason(path.model, path.reason)}`
              : `${record}: a record can get stuck on the way to ${reached}. ${name} must be filled in by then, and on this way nobody can fill it in.`;
        const steps =
          path.verdict === "blocked"
            ? path.steps.map((step, i) => {
                const page = content?.pages?.[step.page]?.title ?? humanize(step.page);
                const done =
                  i === 0
                    ? "a new record"
                    : step.clears
                      ? `clear ${name} in the form`
                      : say.action(step.action);
                return `as ${humanize(step.role)}, on ${page}: ${done}`;
              })
            : [];
        return {
          key: `${path.model}.${path.field}`,
          verdict: path.verdict,
          text: text + all,
          steps,
        };
      })
      .sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict]);
  } catch {
    return undefined;
  }
}

/** What Smith is asked about a blocked rule. It is put in his box; the person sends it. */
export const mendRequest = (rule: CheckedRule): string =>
  `${rule.text} The way there: ${rule.steps.join("; then ")}. Change the app so that this step works.`;
