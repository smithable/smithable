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

/** A part that takes something away or leaves it off, as setOrder says it. */
const isOff = (value: unknown) => value === "none" || value === 0;

/** The refused pages that came after all: each as itself, or as one other page, its new name. */
function renamed(refused: LeftOut[], steps: Step[]): Map<unknown, unknown> {
  const names = new Set(refused.map((l) => l.refusal.step.args.page));
  const became = new Map<unknown, unknown>();
  const adds = (from: Step[]) => from.filter((s) => s.op === "addOrderPage");
  for (const one of refused) {
    const { page, from, into } = one.refusal.step.args;
    if (adds(after(one, steps)).some((s) => s.args.page === page)) became.set(page, page);
    if (became.has(page)) continue;
    // In a later answer: two pages of one answer are two pages.
    const made = adds(steps.slice(one.at)).find(
      ({ args }) =>
        args.from === from &&
        args.into === into &&
        !names.has(args.page) &&
        ![...became.values()].includes(args.page),
    );
    if (made) became.set(page, made.args.page);
  }
  return became;
}

/** What is said of the order pages: a page that never came, or the parts one is without. */
function orderTexts(left: LeftOut[], steps: Step[], closedTold: boolean): string[] {
  const of = (op: string) => left.filter((l) => l.refusal.step.op === op);
  const became = renamed(of("addOrderPage"), steps);
  const pages = new Map<unknown, string>();
  for (const { refusal } of of("addOrderPage")) {
    const { page } = refusal.step.args;
    if (!became.has(page))
      pages.set(
        page,
        `The order page ${page}, so customers cannot order there yet: ${reason(refusal)} Ask Smith to add it, with what it needs.`,
      );
  }
  /** The last that was asked of each part of a page, and refused. */
  const wishes = new Map<unknown, Map<string, LeftOut>>();
  for (const one of of("setOrder")) {
    const { page: asked, ...sets } = one.refusal.step.args;
    // Said with the page itself.
    if (pages.has(asked)) continue;
    const page = became.get(asked) ?? asked;
    const parts = wishes.get(page) ?? new Map<string, LeftOut>();
    for (const part of Object.keys(sets)) parts.set(part, one);
    wishes.set(page, parts);
  }
  return [
    ...pages.values(),
    ...[...wishes].flatMap(([page, parts]) => {
      const sets = (from: Step[], part: string) =>
        from.filter((s) => s.op === "setOrder" && s.args.page === page && part in s.args);
      const added = (from: Step[]) =>
        from.some((s) => s.op === "addOrderPage" && s.args.page === page);
      const lacking = [...parts].filter(([part, one]) => {
        const value = one.refusal.step.args[part];
        if (closedTold && part === "opening" && !isOff(value)) return false;
        const now = sets(steps, part).at(-1)?.args[part];
        // Set since to something else is mended, but not where one is there and the other is gone.
        if (sets(after(one, steps), part).length && isOff(now) === isOff(value)) return false;
        if (now !== undefined) return JSON.stringify(now) !== JSON.stringify(value);
        // Never set: hours, closed days and a lead are not there, the rest is found by itself.
        const absent = ["hours", "opening", "lead"].includes(part) || !added(steps);
        return value !== "" && !(isOff(value) && absent);
      });
      const said = (off: boolean) => {
        const these = lacking.filter(([part, one]) => isOff(one.refusal.step.args[part]) === off);
        const last = these.at(-1)?.[1];
        if (!last) return [];
        const names = these.map(([part]) => PARTS[part] ?? part).join(", ");
        // Refused with its page, which came since: that reason is no longer true.
        const why = added(after(last, steps)) ? "." : `: ${reason(last.refusal)}`;
        return off
          ? `The order page ${page} still has this, which was to go: ${names}${why.replace(/^: /, ". ")} Ask Smith to change this.`
          : `The ${names} of the order page ${page}${why} Ask Smith to set this.`;
      };
      return [said(false), said(true)].flat();
    }),
  ];
}

/**
 * The refused steps that the applied ones of the kept draft did not make good, each said once.
 * `closedTold`: the draft says of itself that closed days stop no orders (finishOpenings).
 */
export function leftOut(all: LeftOut[], steps: Step[], closedTold: boolean): string[] {
  // A round after the kept draft is not in it.
  const left = all.filter(({ refusal, at }) => at <= steps.length && !isNotice(refusal.step));
  const others = left.filter(({ refusal }) => !ORDER.has(refusal.step.op));
  return [
    ...orderTexts(left, steps, closedTold),
    ...others
      .filter((one, i) => {
        const again = others.slice(i + 1).map((l) => l.refusal.step);
        return ![...after(one, steps), ...again].some((s) => makesGood(s, one.refusal.step));
      })
      .map((l) => textOf(l.refusal)),
  ];
}
