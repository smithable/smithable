// The honest plan (docs/design/honest-plan.md §3): what a model says that its answer leaves out of
// the request, kept from one model to the next so that a part once named is never dropped in
// silence, and put to the person as a plan. What the rules here cannot tell is whether a model
// named every part it left out: that is measured.
import type { OperationArgs, ProjectFiles } from "@smithable/core";
import type { ProposedOperation } from "./propose.js";

/** A part of the request that a model checked against the operations and says they cannot do. */
export interface Gap {
  wants: string;
  why: string;
}

/** The places an app has for custom code today. */
export const PLACES = ["query", "action", "page", "hooks"] as const;

/** Custom code that would do a part Smithable has nothing for. */
export interface Work {
  does: string;
  place: (typeof PLACES)[number];
  /** Where its code goes, asked for only when a coder can write it: "action:planRoute", "hooks". */
  at?: string;
  /** The operations that add that place and show it, when the app has none: PLACE_STEPS only. */
  steps?: { op: string; args: OperationArgs }[];
  /** The parts it is for, by their place from 1: in the answer's `leaves`, once kept in `gaps`. */
  for?: number[];
}

/** The operations that make a place for custom code: none changes what is stored or who may do what. */
export const PLACE_STEPS = ["addQuery", "addAction", "addCustomPage", "addTile"] as const;

/** What an answer may say of the parts it leaves out; as the model wrote it, so nothing is sure. */
export interface PlanAnswer {
  leaves?: unknown;
  settled?: unknown;
  work?: unknown;
  risks?: unknown;
  /** Set for a left-out action (unwritten-actions.ts): work without numbers may not do every part. */
  unsure?: unknown;
}

/** What is known of the request's gaps after the answers so far. */
export interface Named {
  gaps: Gap[];
  work: Work[];
  risks: string[];
  /** A step that a part needs was left out with it: no custom work is offered to build. */
  short?: true;
  /** Some part may have no work of its own: none is offered to build. */
  unsure?: true;
}

export const NOTHING_NAMED: Named = { gaps: [], work: [], risks: [] };

const list = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
const text = (value: unknown) => (typeof value === "string" ? value.trim() : "");
const fields = (value: unknown) =>
  (value && typeof value === "object" ? value : {}) as Record<string, unknown>;

/** What "settles" a part that the app does as it is. */
export const ALREADY = "already";
/** Said for a gap whose model gave no reason: a part is not dropped for that. */
const NO_REASON = "Smithable has nothing that does it.";
/** Said when a model names custom work and no risk: a plan never says there is none. */
const UNKNOWN_RISK = "I can't say beforehand what may not work.";

/** Words that only point, as written: a model puts what they stand for in their place. */
const POINTING = new Set(["them", "those", "these", "dem", "dom"]);
const NOT = /^(?:no|not|non|none|never|without|except|inte|ej|aldrig|utan|ei|eikä|ilman)$|n['’]t$/i;

/** A wording's words as written, but for the first letter's case and the marks around them. */
const wordsOf = (wording: string) =>
  wording
    .trim()
    .replace(/^\p{L}(?=\p{Ll}|\s)/u, (first) => first.toLowerCase())
    .split(/\s+/)
    .map((word) => word.replace(/^["'“(]+|[.,;:!?"'”)]+$/g, ""))
    .filter(Boolean);

/**
 * Whether a new wording is the earlier one but for what a pointing word stands for ("mark them
 * paid", "mark invoices paid"). Only then does it take its place. In doubt both stand: the same
 * part said twice is better than one lost.
 */
const sameWording = (said: string, earlier: string) => {
  const now = wordsOf(said);
  // Every place in the new wording that the earlier one can have been read up to.
  let places = new Set([0]);
  for (const wanted of wordsOf(earlier)) {
    const next = new Set<number>();
    for (const at of places) {
      if (now[at] === wanted) next.add(at + 1);
      if (POINTING.has(wanted))
        for (let n = 1; n <= 3 && at + n <= now.length && !NOT.test(now[at + n - 1] ?? ""); n++)
          next.add(at + n);
    }
    places = next;
  }
  return now.length > 0 && places.has(now.length);
};

export const sameWords = (one: string, other: string) =>
  wordsOf(one).join(" ") === wordsOf(other).join(" ");

/** The parts a piece of work says it is for; undefined when it does not say. */
const partsOf = (value: unknown): number[] | undefined =>
  value === undefined || value === null
    ? undefined
    : [value]
        .flat()
        .filter((n): n is number => typeof n === "number" && Number.isInteger(n) && n > 0);

/** The work an answer names. A line that says nothing, or no place code can go, is none. */
export const workOf = (answer: PlanAnswer): Work[] =>
  list(answer.work).flatMap((item) => {
    const { does, place, at, steps, for: said } = fields(item);
    const known = PLACES.find((p) => p === place);
    if (!known || !text(does)) return [];
    const makes = list(steps).map(fields);
    const parts = partsOf(said);
    return [
      {
        does: text(does),
        place: known,
        ...(text(at) ? { at: text(at) } : {}),
        ...(makes.length
          ? { steps: makes.map(({ op, args }) => ({ op: text(op), args: fields(args) })) }
          : {}),
        ...(parts ? { for: parts } : {}),
      },
    ];
  });

/**
 * The gaps after one more answer: those it names, and each earlier one it does not account for.
 * An earlier part is done only when the answer says which of its own steps does it (`steps`, the
 * operations that change something), and one it both settles and leaves is left.
 */
export function namedAfter(before: Named, answer: PlanAnswer, steps: readonly string[]): Named {
  const left = list(answer.leaves).flatMap((item, i) => {
    const { wants, why, part } = fields(item);
    const said = text(wants) || text(item);
    const numbered = typeof part === "number" ? before.gaps[part - 1] : undefined;
    // Other words under an earlier part's number are one part more, and the earlier one stands.
    const old = numbered && (!said || sameWording(said, numbered.wants)) ? numbered : undefined;
    if (!said && !old) return [];
    const place = i + 1;
    return [
      { place, part: old && part, wants: said || (old?.wants ?? ""), why: text(why) || old?.why },
    ];
  });
  const settled = list(answer.settled).flatMap((item) => {
    const { part, by } = fields(item);
    const named = list(by).map(text).filter(Boolean);
    return named.length && named.every((step) => steps.includes(step)) ? [part] : [];
  });
  const silent = before.gaps.filter(
    (_, i) => !settled.includes(i + 1) && !left.some(({ part }) => part === i + 1),
  );
  // Which earlier part each one is, by its number or its very words, before any two are said as one.
  const origin = ({ part, wants }: (typeof left)[number]) =>
    part ? Number(part) - 1 : before.gaps.findIndex((gap) => sameWords(gap.wants, wants));
  const all = [
    ...left.map((item) => ({ ...item, from: origin(item) })),
    ...silent.map((gap) => ({ ...gap, place: 0, from: before.gaps.indexOf(gap) })),
  ];
  // Two earlier parts said in the same words now are still two: each is told in its own again.
  const merged = all.some((one) =>
    all.some(
      (two) =>
        one.from >= 0 && two.from >= 0 && one.from !== two.from && sameWords(one.wants, two.wants),
    ),
  );
  const gaps: Gap[] = [];
  /** Where each of `all` is told, from 1. */
  const told: number[] = [];
  for (const { wants: said, why, from } of all) {
    const wants = (merged && before.gaps[from]?.wants) || said;
    const known = gaps.findIndex((gap) => sameWords(gap.wants, wants));
    told.push(known < 0 ? gaps.push({ wants, why: why || NO_REASON }) : known + 1);
  }
  if (!gaps.length) return NOTHING_NAMED;
  const now = workOf(answer);
  const risks = list(answer.risks).map(text).filter(Boolean);
  // It stands while any part is left: which of them a later answer means is not sure from its words.
  const short =
    before.short || list(answer.leaves).some((item) => fields(item).short)
      ? { short: true as const }
      : {};
  const mine = now.map((item) => ({
    ...item,
    for: all.flatMap(({ place }, i) => (item.for?.includes(place) ? [told[i] as number] : [])),
  }));
  const has = (work: Work[], gap: number) => work.some((item) => item.for?.includes(gap));
  const covers = (work: Work[]) => gaps.every((_, i) => has(work, i + 1));
  if (
    now.length + before.work.length &&
    now.every((item) => item.for) &&
    (covers(mine) || before.work.every((item) => item.for))
  ) {
    // Each piece says which parts it is for. What this answer names for a part takes the place of
    // the earlier work for it; a part it names none for keeps its own, and one that is done takes
    // its own away. Where one part became two, the earlier work is sure for neither: it is told.
    const kept = before.work.flatMap((item) => {
      const parts = before.gaps.map((_, from) =>
        item.for?.includes(from + 1)
          ? [...new Set(told.filter((_, i) => all[i]?.from === from))]
          : [],
      );
      if (!parts.flat().some((gap) => !has(mine, gap))) return [];
      const sure = parts.flatMap((now) =>
        now.length === 1 && !has(mine, now[0] as number) ? now : [],
      );
      return [{ ...item, for: sure }];
    });
    const work = [...mine, ...kept].filter((item) => item.for.length);
    const whole = covers(work);
    return {
      gaps,
      // Work for no part that is left is told only where the plan is not sure to hold it all.
      work: whole ? work : [...mine, ...kept],
      risks: [...new Set([...risks, ...(kept.length ? before.risks : [])])],
      ...short,
      ...(whole ? {} : { unsure: true }),
    };
  }
  // Without the numbers no work says which part it is for, and every part left must be sure to have
  // its place. Work named now takes the place of the earlier work, so it is sure only for one part
  // that is left alone. Several keep the earlier work where this answer names none, but a part that
  // is new beside another has none there, and where one part became two, or two are told as one,
  // whose it is is not sure.
  const work = now.map(({ for: _, ...item }) => item);
  const mixed =
    merged ||
    all.some(
      (one) =>
        one.from < 0 ||
        all.some((two) => two.from === one.from && !sameWords(two.wants, one.wants)),
    );
  const unspoken = silent.some((gap) => !left.some((item) => before.gaps[origin(item)] === gap));
  const several = gaps.length > 1;
  const lost = work.length ? unspoken || several : several && mixed && before.work.length > 0;
  const unsure =
    before.unsure ||
    lost ||
    answer.unsure ||
    now.some((item, i) => item.for && !mine[i]?.for.length);
  const lacks = { ...short, ...(unsure ? { unsure: true as const } : {}) };
  if (work.length) return { gaps, work, risks, ...lacks };
  // A model that names none has not looked for any: what the one before it found stands, unless a
  // part is done now, since that may be the part the work was for.
  return before.gaps.some((_, i) => settled.includes(i + 1))
    ? { gaps, work: [], risks: [], ...lacks }
    : { gaps, work: before.work, risks: before.risks, ...lacks };
}

/** What is left, in lines beside an answer that is no plan: nothing of it is dropped in silence. */
export const leftLines = ({ gaps }: Named): string[] =>
  gaps.map(({ wants, why }) => `I can't do this part: ${wants}. ${why}`);

/** What the next model is told of them: claims to check, each to be accounted for by its number. */
export function gapClaim({ gaps }: Named): string {
  return `An earlier answer said that these parts of the request cannot be done:\n${gaps
    .map(({ wants, why }, i) => `${i + 1}. ${wants} (${why})`)
    .join(
      "\n",
    )}\nCheck each against the operations. For each number: when your operations do it, put {"part":<number>,"by":["<operation>"]} in "settled"; when the app does it as it is, "by":["${ALREADY}"]; when they cannot, put it in "leaves" with its "part" number. A style rule that does it is "by":["style"].`;
}

/** The proposal's plan: what Smithable can do of a request now, and what it cannot. */
export interface HonestPlan {
  kind: "plan";
  /** Checked like any change, and not applied. */
  can?: {
    operations: ProposedOperation[];
    files: ProjectFiles;
    note?: string;
    warnings?: string[];
  };
  /** Each part it cannot do. Never empty. */
  cannot: Gap[];
  /** Empty when none of the places custom code has fits. */
  work: Work[];
  /** Never empty when there is work. */
  risks: string[];
  /** The rest of the request was neither done nor found impossible: he did not manage it. */
  unsettled?: true;
  /** What else he said: the nearest thing that can be done, or what the AI policy kept back. */
  note?: string;
}

/** The plan for named gaps, in its words' order: what can be done, what cannot, what would. */
export function planOf(
  { gaps, work, risks, short, unsure }: Named,
  more: Pick<HonestPlan, "can" | "unsettled" | "note">,
): HonestPlan {
  return {
    kind: "plan",
    ...(more.can ? { can: more.can } : {}),
    cannot: gaps,
    // Without its places it is told and not offered to build.
    work: short || unsure ? work.map(({ does, place }) => ({ does, place })) : work,
    risks: work.length && !risks.length ? [UNKNOWN_RISK] : work.length ? risks : [],
    ...(more.unsettled ? { unsettled: true } : {}),
    ...(more.note?.trim() ? { note: more.note.trim() } : {}),
  };
}

/** The part of a plan that can be done, as the ordinary change it is: it says what it leaves. */
export function partOf(plan: HonestPlan) {
  if (!plan.can) return undefined;
  const { note, ...can } = plan.can;
  const left = plan.cannot.map(({ wants }) => `Not in it: ${wants}.`).join("\n");
  return { kind: "change" as const, ...can, note: [note, left].filter(Boolean).join("\n\n") };
}
