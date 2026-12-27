// What a person who does not read the spec is told when a name is not there or is taken, for the
// operations' refusals and the validator's errors alike: one wording for each, with what to do.
import type { Diagnostic } from "./diagnostics.js";
import type { SpecIR } from "./ir.js";
import { article, humanize } from "./naming.js";
import { OperationError } from "./operation.js";
import { closest, didYouMean, nearOrNames } from "./suggest.js";

/** What Builder calls each thing a name can be of. */
const CALLED = {
  model: "kind of record",
  page: "page",
  action: "action",
  query: "query",
  role: "role",
  menu: "menu",
  timer: "timer",
  outgoing: "outgoing message",
  incoming: "incoming call",
  payment: "payment",
  theme: "theme",
  value: "choice",
  shortcut: "shortcut",
} as const;
export type Named = keyof typeof CALLED;

/** A name as a person reads it: "orderLine" → “Order line”, "session.startsAt" → “Session › Starts at”. */
export const called = (name: string) => `“${name.split(".").map(humanize).join(" › ")}”`;

const otherwise = (name: string, names: Iterable<string>) => {
  const near = closest(name, names);
  return near === undefined || humanize(near) === humanize(name)
    ? "It may have been renamed or removed: choose one that is there."
    : `Did you mean ${called(near)}?`;
};

export const plainMissing = (kind: Named, name: string, names: Iterable<string> = []) =>
  `There is no ${CALLED[kind]} called ${called(name)}. ${otherwise(name, names)}`;

/** The same for what belongs to something: a field of a kind of record, a section of a page. */
export const plainMissingIn = (
  owner: string,
  what: "field" | "section" | "chart" | "filter" | "list" | "date field" | "choice" | "text",
  name: string,
  names: Iterable<string> = [],
) => `${called(owner)} has no ${what} called ${called(name)}. ${otherwise(name, names)}`;

/** A value a choice field does not have. */
export const plainNoChoice = (value: string, choices: readonly string[]) =>
  `${called(value)} is not one of the choices: ${choices.map(called).join(", ")}. Choose one of them.`;

/** A diagnostic's plain words, where no part of the file is worth opening. */
export const plainly = (message: string): Diagnostic["plain"] => ({ message, path: [] });

/** What a list of the names of a kind is a list of, in the spec's words. */
const MANY: Record<Named, string> = {
  model: "models",
  page: "pages",
  action: "actions",
  query: "queries",
  role: "roles",
  menu: "menus",
  timer: "timers",
  outgoing: "outgoing messages",
  incoming: "incoming calls",
  payment: "payments",
  theme: "themes",
  value: "choices",
  shortcut: "shortcuts",
};

/** What an error about a missing name says beside its message, for `ctx.error`'s last two places. */
type Words = [hint: string | undefined, plain: Diagnostic["plain"]];

export const missingName = (kind: Named, name: string, names: Iterable<string>): Words => [
  nearOrNames(name, names, MANY[kind]),
  plainly(plainMissing(kind, name, names)),
];

export const missingIn = (
  owner: string,
  what: Parameters<typeof plainMissingIn>[1],
  name: string,
  names: Iterable<string>,
): Words => [
  nearOrNames(name, names, `${what}s of ${owner}`),
  plainly(plainMissingIn(owner, what, name, names)),
];

/** The lists of the app that hold the names: a caller may have a part of it only. */
type Lists = { pages?: readonly { id: string }[] } & {
  [K in "models" | "actions" | "queries" | "timers" | "outgoing" | "incoming" | "payments"]?:
    | readonly { name: string }[]
    | undefined;
};

const LISTS = {
  model: "models",
  page: "pages",
  action: "actions",
  query: "queries",
  timer: "timers",
  outgoing: "outgoing",
  incoming: "incoming",
  payment: "payments",
} as const;

const namesOf = (kind: keyof typeof LISTS, ir: Lists): string[] =>
  (ir[LISTS[kind]] ?? []).map((x) => ("id" in x ? x.id : x.name));

/** An operation's refusal of a name nothing has. */
export function noSuch(
  kind: keyof typeof LISTS,
  name: string,
  ir: Lists,
  message = `There is no ${kind} named "${name}".`,
): OperationError {
  const there = namesOf(kind, ir);
  return new OperationError(message, {
    hint: nearOrNames(name, there, MANY[kind]),
    plain: plainMissing(kind, name, there),
  });
}

/** An operation's refusal of a field its kind of record (or calculator page) does not have. */
export function noField(
  model: string,
  name: string,
  ir: SpecIR,
  message = `${model} has no field named "${name}".`,
): OperationError {
  const page = ir.pages.find((p) => p.id === model)?.pattern;
  const fields =
    ir.models.find((m) => m.name === model)?.fields ??
    (page?.kind === "calculator" ? page.calculator.fields : []);
  const there = fields.map((f) => f.name);
  return new OperationError(message, {
    hint: nearOrNames(name, there, `fields of ${model}`),
    plain: plainMissingIn(model, "field", name, there),
  });
}

/** An operation's refusal of a section its page does not have, or of a page that is not there. */
export function noSection(
  page: string,
  name: string,
  ir: SpecIR,
  message = `The ${page} page has no section named "${name}".`,
): OperationError {
  const found = ir.pages.find((p) => p.id === page);
  const there = [
    ...(found?.sections ?? []),
    ...(found?.pattern.kind === "landing" ? found.pattern.sections : []),
  ].map((s) => s.name);
  return new OperationError(message, {
    hint: found
      ? nearOrNames(name, there, `sections of ${page}`)
      : nearOrNames(page, namesOf("page", ir), "pages"),
    plain: found
      ? plainMissingIn(page, "section", name, there)
      : plainMissing("page", page, namesOf("page", ir)),
  });
}

/** An operation's refusal of pages a menu names and the app does not have. */
export const unknownPages = (unknown: string[], ir: Lists) =>
  new OperationError(`Unknown page${unknown.length > 1 ? "s" : ""}: ${unknown.join(", ")}.`, {
    hint: nearOrNames(unknown[0] ?? "", namesOf("page", ir), "pages"),
    plain: unknown.map((name) => plainMissing("page", name, namesOf("page", ir))).join("\n"),
  });

/** A theme of its own is a landing page's: refused for any other page, and for one not there. */
export const noLandingPage = (page: string, ir: Lists) =>
  new OperationError(
    `Only a landing page has a theme of its own; there is no landing page "${page}".`,
    {
      plain: ir.pages?.some((p) => p.id === page)
        ? `${called(page)} has no theme of its own: only a landing page has. Change the app's theme instead.`
        : plainMissing("page", page, namesOf("page", ir)),
    },
  );

/** An operation's refusal of a new name that something has already. */
export function taken(
  kind: Named,
  name: string,
  message = `${humanize(kind)} "${name}" already exists.`,
): OperationError {
  return new OperationError(message, {
    hint: "Choose another name.",
    plain: `There is already ${article(CALLED[kind])} called ${called(name)}. Choose another name.`,
  });
}

/** The same for a field, a section or a tile, which only its owner has to tell apart. */
export function takenIn(
  owner: string,
  what: "field" | "section" | "tile",
  name: string,
  message = `${owner} already has a ${what} named "${name}".`,
): OperationError {
  return new OperationError(message, {
    hint: "Choose another name.",
    plain: `${called(owner)} already has a ${what} called ${called(name)}. Choose another name.`,
  });
}

/** Every operation on sign-in and access needs the auth file, which no operation makes. */
export const noAuthFile = () =>
  new OperationError("This project has no smithable.auth.yml.", {
    hint: 'It says who may sign in and what they may do. Put it back from the project\'s history, or write it; the least it holds is "smithableAuth: 0.1" and "signIn: none".',
    plain:
      "The app's settings for sign-in and access are missing, so this cannot be set. Put them back from an earlier copy of the app, or ask whoever looks after its files to do it.",
  });
