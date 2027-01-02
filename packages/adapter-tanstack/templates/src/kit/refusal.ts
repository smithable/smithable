// Smithable app kit: the refusals a program or an assistant can act on, in the app's words. The
// API answers them as 400 and 404, the tools as their error, the panel as a line under the answer.

import { AccessDenied } from "./access";
import { clockText, dateText, whenAt } from "./time-text";
import { w } from "./words";

/** A value or a request the app cannot take: what is wrong, and what there is. */
export class BadInput extends Error {}
/**
 * Refuses a required field that is given no value: on a new record, and on a change (with the record
 * `before` it) that takes away the value it has. The database may hold records without one from
 * before the field was required, and those can still be changed. An empty text is a value here.
 */
export function valueGiven(values: object, labels: Record<string, string>, before?: object): void {
  const given = values as Record<string, unknown>;
  const had = before as Record<string, unknown> | undefined;
  for (const [key, label] of Object.entries(labels))
    if (had ? given[key] === null && had[key] != null : given[key] == null)
      throw new BadInput(w.requiredValue(label));
}
/** A worked-out value for a required field: refused in the same words where its formula has none. */
export function filled<T>(value: T | null, label: string): T {
  if (value === null) throw new BadInput(w.requiredValue(label));
  return value;
}
/** A record that is not there, or not one the caller may read: never which of the two. */
export class NotFound extends Error {}

/** A record in the trash (docs/design/trash.md): since when, by whom, and where it is restored. */
export class Gone extends Error {
  constructor(
    message: string,
    readonly more: Record<string, unknown>,
  ) {
    super(message);
  }
}

/** What the server says when a delete is refused because other records point to the record. */
export interface InUse {
  id: number;
  title: string;
  /** The record's model, and its label. */
  model: string;
  label: string;
  /** What would go with it to the trash, by model; `count` is null for what belongs to those. */
  with: { model: string; label: string; plural: string; depth: number; count: number | null }[];
  /** What would show no record afterwards, by model. */
  loose: { model: string; label: string; plural: string; count: number }[];
  /** Whether they can all go to the trash together: the record's model and theirs have one. */
  together: boolean;
  /** The models without a trash, when they cannot; none when a trash would not help. */
  missing: string[];
}

/** What would show no such record (`label`) once others are gone, by model: said before a delete. */
export type Cleared = Pick<InUse, "model" | "label" | "loose">;

/** The counts without those of none. */
export const clearing = (all: Cleared[]): Cleared[] =>
  all
    .map((x) => ({ ...x, loose: x.loose.filter((e) => e.count > 0) }))
    .filter((x) => x.loose.length);

/** The facts behind a refused delete ("in-use:{…}" from the server); nothing for any other error. */
export function inUseFacts(error: unknown): InUse | undefined {
  const message = error instanceof Error ? error.message : "";
  if (!message.startsWith("in-use:{")) return undefined;
  try {
    return JSON.parse(message.slice("in-use:".length)) as InUse;
  } catch {
    return undefined;
  }
}

/** "3 orders and 12 order lines", and "what belongs to them" for the deeper records. */
function listed(items: string[]): string {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
}

/**
 * What a refused change says, as the form says it ("taken:email" → that address is taken): for a
 * program (the API, the tools) or the host's sample users, who read no form.
 */
export function conflict(code: string): string {
  const taken = /^taken:(\w+)$/.exec(code)?.[1];
  if (taken) return `That ${taken} is already taken.`;
  // A record others point to (docs/design/delete-together.md): what, and the way out.
  const facts = inUseFacts(new Error(code));
  if (facts) {
    const count = (e: { count: number | null; label: string; plural: string }) =>
      `${e.count} ${(e.count === 1 ? e.label : e.plural).toLowerCase()}`;
    const named = facts.with.filter((e) => e.count !== null).map(count);
    const list = listed(
      facts.with.some((e) => e.count === null) ? [...named, "what belongs to them"] : named,
    );
    const loose = facts.loose.length
      ? ` ${listed(facts.loose.map(count))} will show no ${facts.label.toLowerCase()}.`
      : "";
    return facts.together
      ? `"${facts.title}" is used by ${list}. Pass together=true to move them to the trash with it; they are restored together.${loose}`
      : `"${facts.title}" is used by ${list}, so it cannot be deleted.${facts.missing.length ? ` Turn the trash on for ${listed(facts.missing.map((m) => m.toLowerCase()))} to delete them together.` : ""}`;
  }
  const root = /^restore-root-first:([^:]+):(.*)$/.exec(code);
  if (root)
    return `Restore the ${root[1]?.toLowerCase()} "${root[2]}" first: this record went to the trash with it.`;
  const noRight = /^no-right:(.+)$/.exec(code)?.[1];
  if (noRight)
    return `Some ${noRight.toLowerCase()} records are not this key's to delete, so nothing was moved.`;
  if (code.startsWith("in-use"))
    return "It is still used by other records, so it cannot be deleted.";
  if (code === "full") return "No places left.";
  // A worked-out value a mail names, with no value (record-documents.md §3).
  const missing = /^no-value:(.+)$/.exec(code)?.[1];
  if (missing)
    return `${missing} has no value to send, so nothing was changed and nothing was sent.`;
  // A sent document's copy (record-documents.md §5).
  if (code === "document-read")
    return "You may not read all of the document the mail links to, so nothing was changed and nothing was sent.";
  if (code === "document-settings")
    return "The business details the document is from are not filled in, so nothing was changed and nothing was sent.";
  if (code === "closed") return "Booking has closed.";
  if (code === "cancel-closed") return "Cancelling has closed.";
  if (code === "time-passed") return "That time has passed.";
  if (code === "change-closed") return "It is too late for its owner to move or cancel this.";
  const booked = /^booked:(\d+)$/.exec(code)?.[1];
  if (booked) return `${booked} are already taken.`;
  return code;
}

/** The field whose value another record has, from a "taken:<column>" refusal. */
export function takenField<F extends { name: string }>(
  fields: readonly F[],
  error: unknown,
): F | undefined {
  const column = /^taken:(\w+)$/.exec(error instanceof Error ? error.message : `${error}`)?.[1];
  return fields.find((f) => f.name.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`) === column);
}

/** One thing a schema check found wrong with a value (Zod's issue, as it is sent). */
interface Problem {
  code?: string;
  path: PropertyKey[];
  message: string;
}

/** What is wrong with a field's value, for its form, instead of the check's technical text. */
export function problemText(
  problem: Problem,
  kind?: string,
  empty = /received (null|undefined)$/.test(problem.message),
): string {
  if (empty || problem.code === "invalid_value") return w.required;
  if (problem.code !== "invalid_type") return problem.message;
  switch (kind) {
    case "int":
      return w.enterWholeNumber;
    case "decimal":
    case "money":
      return w.enterNumber;
    case "date":
      return w.enterValidDate;
    case "datetime":
      return w.enterValidDateTime;
    default:
      return problem.message;
  }
}

/** A field as a refusal names it. */
type Named = { name: string; label: string; kind?: string };

/** A failed schema check from the server, whose message is the list of its problems: by field. */
function schemaProblems(fields: readonly Named[], error: unknown) {
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  if (!message.startsWith("[")) return [];
  let problems: Problem[];
  try {
    problems = JSON.parse(message) as Problem[];
  } catch {
    return [];
  }
  if (!problems.every((p) => Array.isArray(p?.path) && typeof p.message === "string")) return [];
  const found = new Map<string, { field?: Named; label: string; text: string }>();
  for (const p of problems) {
    // A change sends the record's id beside its values.
    const path = p.path[0] === "values" && p.path.length > 1 ? p.path.slice(1) : p.path;
    const name = String(path[0] ?? "");
    const field = fields.find((f) => f.name === name);
    // A field the surface does not show is named by its own name, in words.
    const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
    if (!found.has(name))
      found.set(name, {
        field,
        label: field?.label ?? words.charAt(0).toUpperCase() + words.slice(1),
        text: problemText(p, field?.kind),
      });
  }
  return [...found.values()];
}

/** An order's wanted time refused ("too-early:wanted:<the next time, ISO>", "outside-hours:wanted"): its field and why. */
function wrongTime(error: unknown, timeZone?: string) {
  const [, why, name, next] =
    /^(too-early|too-late|outside-hours):(\w+)(?::(.+))?$/.exec(
      error instanceof Error ? error.message : "",
    ) ?? [];
  if (!name) return undefined;
  if (!next) return { name, text: w.orderOutsideHours };
  const time = dateText(whenAt(next, timeZone), { weekday: "short", time: true });
  const said = {
    "too-early": w.orderTooSoon,
    "too-late": w.orderTooLate,
    "outside-hours": w.orderClosedThen,
  }[why as string];
  return { name, text: said?.(time) ?? w.orderOutsideHours };
}

/** The fields a refused change names, each with what is wrong with it, to mark only those. */
export function wrongFields(
  fields: readonly Named[],
  error: unknown,
  label: string,
  timeZone?: string,
): Record<string, string> {
  const time = wrongTime(error, timeZone);
  if (time && fields.some((f) => f.name === time.name)) return { [time.name]: time.text };
  const taken = takenField(fields, error);
  if (taken) return { [taken.name]: w.alreadyHas(label, taken.label) };
  return Object.fromEntries(
    schemaProblems(fields, error).flatMap((p) => (p.field ? [[p.field.name, p.text]] : [])),
  );
}

/**
 * A refused change in the person's words, on every surface that changes records (a form, a row
 * edited in place, an action, a selection, a merge, a message): the server's codes ("taken:email",
 * "in-use", "full", "no-value:Total", …) never reach the screen as they are. `label` is the
 * record's kind; `fields` names a taken column and a wrong value; `titleOf` a record still in use;
 * `full` is what a booking says of its last place. Anything else is said as it came, or `fallback`.
 */
export function refusalText(
  error: unknown,
  fallback: string,
  on: {
    label?: string;
    fields?: readonly Named[];
    titleOf?: (id: number) => string;
    full?: string;
    timeZone?: string;
    /** The call changes something: with no answer it may have been done, and the person must look. */
    changes?: boolean;
  } = {},
): string {
  const label = on.label ?? w.record;
  // The connection dropped: the browser's own words ("Failed to fetch") are no one's language.
  if (error instanceof TypeError) return on.changes ? w.answerLost : fallback;
  // A thrown string is a message too (a row's save, a selection's delete).
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const taken = /^taken:(\w+)$/.exec(message)?.[1];
  if (taken) {
    const field = takenField(on.fields ?? [], error);
    return w.alreadyHas(label, field?.label ?? taken.replace(/_/g, " "));
  }
  const problems = schemaProblems(on.fields ?? [], error);
  if (problems.length)
    return problems.map((p) => (p.label ? `${p.label}: ${p.text}` : p.text)).join("; ");
  // "in-use:12" names the record still in use, of several.
  const used = /^in-use:(\d+)$/.exec(message)?.[1];
  if (used && on.titleOf) return w.stillInUse(on.titleOf(Number(used)));
  if (used || message === "in-use" || inUseFacts(error)) return w.stillUsed(label);
  // It went to the trash with another that is still there (docs/design/delete-together.md).
  const root = /^restore-root-first:([^:]+):(.*)$/.exec(message);
  if (root) return w.restoreRootFirst(root[1] as string, root[2] as string);
  const noRight = /^no-right:(.+)$/.exec(message)?.[1];
  if (noRight) return w.noRightToDelete(noRight);
  if (message === "full") return on.full ?? w.noPlacesLeft;
  const sold = /^sold-out:(.*)$/.exec(message)?.[1];
  if (sold) return w.orderSoldOut(sold);
  if (message === "order-item") return w.orderGone;
  if (message === "order-closed") return w.orderClosed();
  const time = wrongTime(error, on.timeZone);
  if (time) return time.text;
  // A worked-out value a mail names, with no value (record-documents.md §3).
  const missing = /^no-value:(.+)$/.exec(message)?.[1];
  if (missing) return w.noValue(missing);
  // A sent document's copy that could not be read (record-documents.md §5).
  if (message === "document-read") return w.document.sendRefused;
  if (message === "document-settings") return w.document.sendSettings;
  if (message === "closed") return w.bookingClosed;
  // An action whose condition does not fit: the API knows this sentence too (api.server.ts).
  if (message === "This cannot be done now.") return w.cannotBeDoneNow;
  if (message === "cancel-closed") return w.tooLateToCancel;
  if (message === "change-closed") return w.changingClosed;
  if (message === "time-passed") return w.timePassed;
  const booked = /^booked:(\d+)$/.exec(message)?.[1];
  if (booked) return w.alreadyTaken(booked);
  // A time someone does not have free, with the next free times that day.
  const notFree = /^not-free:(.*)$/.exec(message)?.[1];
  if (notFree !== undefined)
    return w.notFree(
      notFree
        .split(",")
        .filter(Boolean)
        .map((at) => (({ hour, minute }) => clockText(hour, minute))(whenAt(at, on.timeZone)))
        .join(", "),
    );
  return message || fallback;
}

/**
 * Why a sign-in was refused, in the app's words: the library's refusals by their codes, never its
 * sentences. A refusal without a code is the app's own (lib/auth.ts), said in its words already.
 */
export function signInRefusal(
  error: { status: number; code?: string; message?: string },
  fallback: string,
): string {
  if (error.status === 429) return w.tooMany(w.signInCodes);
  if (error.status === 403 && !error.code && error.message) return error.message;
  const known: Record<string, string> = w.signInRefused;
  const { code = "" } = error;
  return Object.hasOwn(known, code) ? (known[code] as string) : fallback;
}

/**
 * Refuses a person the viewer may not choose, in the fields of `labels`: on a change any but the one
 * the record has (`before`), and on a new one any but its maker where the field is theirs (`mine`).
 */
export function personKept(
  values: object,
  labels: Record<string, string>,
  before?: object,
  mine: Record<string, string | null> = {},
): void {
  const given = values as Record<string, unknown>;
  const had = (before ?? mine) as Record<string, unknown>;
  for (const [key, label] of Object.entries(labels)) {
    const person = given[key];
    if (person === undefined || person === (had[key] ?? null) || (!before && person === null))
      continue;
    throw new AccessDenied(true, w.notYoursToChoose(label));
  }
}
