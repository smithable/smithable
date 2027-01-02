// What a draft's model tried that is not in the app, for the line that tells the person (T7364):
// every refused step of a round that was accepted without it, and, whatever round it was in, each
// grant and each part of an order page that no later step made good. Notices have rules of their
// own (draft-notices.ts).
import type { Step } from "./draft-access.js";
import { isNotice, type Refusal } from "./draft-notices.js";

/** A refused step, and how many steps were applied when its round was over. */
export interface LeftOut {
  refusal: Refusal;
  at: number;
}

const ORDER = new Set(["addOrderPage", "setOrder"]);

/** Steps followed from the round they are refused in, though they go back to the model. */
export const isFollowed = ({ step }: Refusal) => step.op === "grant" || ORDER.has(step.op);

/** The arguments that say what a step is about, not what it makes of it. */
const TARGET = (
  "page model field section action outgoing timer payment query rule role language path from " +
  "name concept of slot key column filter id"
).split(" ");

/** Whether a later grant sets what an earlier one did: the same part of the role, or all of it. */
export const regrants = (later: Step, earlier: Step) =>
  later.op === "grant" &&
  later.args.role === earlier.args.role &&
  [earlier.args.what, "all", "none"].includes(later.args.what as string);

/** What a step sets beside its target: its other arguments, and each text of several. */
const setsOf = ({ args }: Step) =>
  Object.entries(args).flatMap(([key, value]) =>
    TARGET.includes(key) ? [] : key === "texts" ? Object.keys(value ?? {}) : [key],
  );

/** Whether a later step does what an earlier one was to do: the same things set on the same target. */
function makesGood(later: Step, earlier: Step): boolean {
  if (later.op !== earlier.op) return false;
  if (later.op === "grant") return regrants(later, earlier);
  const has = setsOf(later);
  return (
    TARGET.every((key) => JSON.stringify(later.args[key]) === JSON.stringify(earlier.args[key])) &&
    setsOf(earlier).every((key) => has.includes(key))
  );
}

/** The parts of an order page, as a person calls them. */
const PARTS: Record<string, string> = {
  hours: "opening hours",
  opening: "closed days",
  lead: "earliest time",
  wanted: "wanted time",
  group: "groups",
};

const reason = ({ why, message }: Refusal) => (why ?? message).replace(/([^.!?])$/, "$1.");

/** The steps applied after one was refused, in the same answer too. */
const after = ({ refusal, at }: LeftOut, steps: Step[]) =>
  // An undone round's steps are gone, and its place is where it began.
  steps.slice(Math.min(refusal.at ?? at, at));

function textOf({ step, message }: Refusal): string {
  const { action, model, field, page, role, path } = step.args;
  const what =
    step.op === "grant"
      ? `${role} ${step.args.what}`
      : (action ??
        page ??
        (model
          ? field
            ? `${model}.${field}`
            : model
          : Array.isArray(path)
            ? path.join(".")
            : ""));
  return `${[step.op, String(what)].filter(Boolean).join(" ")}: ${message}`;
}

/** What is said of the order pages: a page that never came, or the parts one is without. */
function orderTexts(left: LeftOut[], steps: Step[]): string[] {
  const of = (op: string) => left.filter((l) => l.refusal.step.op === op);
  const refused = new Set(of("addOrderPage").map((l) => l.refusal.step.args.page));
  const pages = new Map<unknown, string>();
  /** The page that a refused one became: itself, or one of the same records under a new name. */
  const became = new Map<unknown, unknown>();
  for (const one of of("addOrderPage")) {
    const { page, from } = one.refusal.step.args;
    const later = after(one, steps).filter((s) => s.op === "addOrderPage");
    const made =
      later.find((s) => s.args.page === page) ??
      later.find((s) => s.args.from === from && !refused.has(s.args.page));
    if (made) became.set(page, made.args.page);
    else
      pages.set(
        page,
        `The order page ${page}, so customers cannot order there yet: ${reason(one.refusal)} Ask Smith to add it, with what it needs.`,
      );
  }
  const parts = new Map<unknown, { missing: Set<string>; why: string }>();
  for (const one of of("setOrder")) {
    const { page: asked, ...sets } = one.refusal.step.args;
    // Said with the page itself.
    if (pages.has(asked)) continue;
    const page = became.get(asked) ?? asked;
    const since = after(one, steps);
    const later = since.filter((s) => s.op === "setOrder" && s.args.page === page);
    const missing = Object.keys(sets).filter(
      (part) => sets[part] !== "none" && !later.some((s) => part in s.args),
    );
    if (missing.length)
      parts.set(page, {
        missing: new Set([...(parts.get(page)?.missing ?? []), ...missing]),
        // Refused with its page, which came since: that reason is no longer true.
        why: since.some((s) => s.op === "addOrderPage" && s.args.page === page)
          ? ""
          : `: ${reason(one.refusal)}`,
      });
  }
  return [
    ...pages.values(),
    ...[...parts].map(
      ([page, { missing, why }]) =>
        `The ${[...missing].map((part) => PARTS[part] ?? part).join(", ")} of the order page ${page}${why || "."} Ask Smith to set this.`,
    ),
  ];
}

/** The refused steps that the applied ones of the kept draft did not make good, each said once. */
export function leftOut(all: LeftOut[], steps: Step[]): string[] {
  // A round after the kept draft is not in it.
  const left = all.filter(({ refusal, at }) => at <= steps.length && !isNotice(refusal.step));
  const others = left.filter(({ refusal }) => !ORDER.has(refusal.step.op));
  return [
    ...orderTexts(left, steps),
    ...others
      .filter((one, i) => {
        const again = others.slice(i + 1).map((l) => l.refusal.step);
        return ![...after(one, steps), ...again].some((s) => makesGood(s, one.refusal.step));
      })
      .map((l) => textOf(l.refusal)),
  ];
}
