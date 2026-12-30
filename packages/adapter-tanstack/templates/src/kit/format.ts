// Smithable app kit: converts stored values to display text and to form input text, and back.

import { FORMATS, MINUS, numberText } from "./formats";
import type { AppUi, FieldUi, RecordFieldUi } from "./model";
import { fieldNumberText } from "./number-display";
import { clockText, dateText, shownZone, whenAt, whenOf } from "./time-text";
import { language, w } from "./words";
import { instantOf, wallTime } from "./zoned";

/** The value to show for a field of a record: for a reference, the related record's title. */
export function displayValue<R>(field: RecordFieldUi<R>, row: R): unknown {
  return field.get(row);
}

/**
 * A record's title as shown: its first line, at most sixty characters. A short name is shown as
 * it is; a model titled by a long text (a message's words) shows their start. The API keeps the
 * whole value.
 */
export function titleOf(value: unknown): string {
  const line =
    String(value ?? "")
      .split("\n")
      .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
      .find(Boolean) ?? "";
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

/**
 * What a line of the activity log says was done: an action by its button's label where it has one,
 * the app's own events in the app's language, else the action's name in words (markSent → mark sent).
 */
export function didText(action: string, labels: Record<string, string> = {}): string {
  const label = own(labels, action);
  if (label) return small(label);
  return own(w.did as Record<string, string>, action) ?? inWords(action);
}

/**
 * Who did what a line of the activity log says: a person or a key by name, the timer, the app
 * itself (a payment's own changes too), or someone removed since. A key's line once keys are gone
 * from the app still says it was a key.
 */
export function whoText(who: string, named: ReadonlyMap<string, string>): string {
  if (who === "visitor") return w.visitor;
  if (who === "the app" || who === "payments") return w.theApp;
  if (named.has(who)) return named.get(who) as string;
  if (who.startsWith("key:")) return w.aKey(who.slice(4));
  return who.startsWith("timer:") ? w.byTimer(who.slice(6)) : w.aRemovedUser(who);
}

/** An action may be called what every object has (toString, valueOf): only the list's own count. */
const own = (list: Record<string, string>, name: string) =>
  Object.hasOwn(list, name) ? list[name] : undefined;

/** A label inside a sentence starts small, unless its first word is written in capitals. */
const small = (label: string) => label.replace(/^\p{Lu}(?!\p{Lu})/u, (c) => c.toLowerCase());

/** A name from the spec in words: markSent → mark sent. */
const inWords = (name: string) => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

/** The fields a line of the log says were changed, by their labels; one since gone, by its name in words. */
export const fieldTexts = (
  names: string[] | null,
  fields: readonly { name: string; label: string }[] = [],
): string[] | null =>
  names?.map((name) => {
    const label = fields.find((f) => f.name === name)?.label;
    return label ? small(label) : inWords(name);
  }) ?? null;

/** Notes are also used to decide refunds. Translate only on display, leaving provider text alone. */
export function paymentNote(note: string, notes = w.paymentNotes): string {
  if (Object.hasOwn(notes, note)) {
    const text = notes[note as keyof typeof notes];
    if (typeof text === "string") return text;
  }
  const amount = /^an amount of (\S+) cannot be paid in (\S+)$/.exec(note);
  if (amount) return notes["an amount of … cannot be paid in …"](amount[1], amount[2]);
  const status = /^the provider answered (\d{3})$/.exec(note);
  return status ? notes["the provider answered …"](status[1]) : note;
}

export function deliveryReason(error: string, reasons = w.deliveryReasons): string {
  const plain = (value: string) => {
    const text = reasons[value as keyof typeof reasons];
    return typeof text === "string" ? text : value;
  };
  const one = (value: string) => {
    let match = /^Not sent: (.+)\.$/.exec(value);
    if (match) return reasons["Not sent: …."](plain(match[1]));
    match = /^The address of (.+) is refused: (.+)\.$/.exec(value);
    if (match) return reasons["The address of … is refused: …."](match[1], plain(match[2]));
    match = /^a browser's push address was refused: (.+)$/.exec(value);
    if (match) return reasons["a browser's push address was refused: …"](plain(match[1]));
    match = /^the push service answered (\d{3})$/.exec(value);
    if (match) return reasons["the push service answered …"](match[1]);
    match = /^the egress proxy refused it \((\d{3})\)$/.exec(value);
    if (match) return reasons["the egress proxy refused it (…)"](match[1]);
    match = /^Proxy response \((\d{3})\)$/.exec(value);
    if (match) return reasons["Proxy response (…)"](match[1]);
    match = /^(.+) answered (\d{3})\.$/.exec(value);
    if (match) return reasons["… answered …."](match[1], match[2]);
    match = /^(\S+) is on a private or local network \((\S+)\)$/.exec(value);
    if (match) return reasons["… is on a private or local network (…)"](match[1], match[2]);
    match =
      /^The hosted service does not let the app call (.+): connect its address on the project's Connections page\.$/.exec(
        value,
      );
    if (match)
      return reasons[
        "The hosted service does not let the app call …: connect its address on the project's Connections page."
      ](match[1]);
    return plain(value);
  };
  const result = /^The result was not recorded: ([\s\S]+)$/.exec(error);
  if (result) return reasons["The result was not recorded: …"](result[1]);
  // A push records a separate failure for each browser.
  if (Object.hasOwn(reasons, error)) return plain(error);
  return error.split("; ").map(one).join("; ");
}

/** What a line keeps for an undo or a restore (ids, values as they were) is not for reading. */
const FOR_UNDO = new Set(["ids", "trashedAt", "with"]);
const forUndo = (value: unknown): boolean =>
  value == null ||
  (Array.isArray(value) ? !value.length || value.some(forUndo) : typeof value === "object");

/** The lines on which the payments write a note: another line's note is shown as written. */
const PAYMENT_LINES = new Set(["paid", "payment failed"]);
/** The lines on which a mail, text, call or push writes why it failed. */
const DELIVERY_LINES = new Set([
  "mail not sent",
  "text not sent",
  "text unknown",
  "call not made",
  "push not sent",
]);

/**
 * What a line of the log says besides, each value as text: an action by what `did` calls it, the
 * app's own sentences in its language. The names get their words where the line is drawn.
 */
export function detailTexts(
  details: Record<string, unknown> | null,
  did: (action: string) => string,
  action: string,
): Record<string, string> | null {
  if (!details) return null;
  const said = w.detailSaid as Record<string, Record<string, string>>;
  return Object.fromEntries(
    Object.entries(details)
      .filter(([name, value]) => !FOR_UNDO.has(name) && !forUndo(value))
      .map(([name, value]) => {
        const text = String(value);
        if (name === "by" || name === "action") return [name, did(text)];
        if (typeof value === "boolean") return [name, small(value ? w.yes : w.no)];
        if (name === "note" && PAYMENT_LINES.has(action)) return [name, paymentNote(text)];
        const known = said[name]?.[text];
        if (typeof known === "string") return [name, known];
        const delivery = name === "error" && DELIVERY_LINES.has(action);
        return [name, delivery ? deliveryReason(text) : text];
      }),
  );
}

/**
 * A date or date-time as a record's name says it (docs/design/record-names.md §1), short:
 * "Mon 19 Oct, 08:00", a date alone "Mon 19 Oct". Nothing for no value.
 */
export function shortWhen(value: unknown, dateOnly: boolean, timeZone?: string): string {
  if (value === null || value === undefined || value === "") return "";
  return dateOnly
    ? dateText(whenOf(String(value)), { weekday: "short" })
    : dateText(whenAt(value instanceof Date ? value : String(value), timeZone), {
        weekday: "short",
        time: true,
      });
}

/** A record's name from its parts' words, " · " between them, the empty ones left out. */
export function nameOf(parts: string[], fallback: string): string {
  const shown = parts.filter(Boolean);
  return shown.length ? shown.join(" · ") : fallback;
}

/** Text for showing a stored value in tables and headings. */
export function formatValue(field: FieldUi, value: unknown, app: AppUi, locale?: string): string {
  if (isEmpty(value)) return "—";
  switch (field.kind) {
    case "money":
      return moneyText(Number(value), app.currency);
    case "int":
    case "decimal":
      return fieldNumberText(Number(value), field.numberFormat, locale);
    case "bool":
      return value ? w.yes : w.no;
    case "picture":
      return typeof value === "object" && value && "alt" in value ? String(value.alt) : w.picture;
    case "pictures": {
      // The cover's description; no pictures reads as nothing.
      const cover = Array.isArray(value) ? value[0] : undefined;
      return cover ? String(cover.alt || w.picture) : "—";
    }
    case "file":
      return typeof value === "object" && value && "name" in value ? String(value.name) : "—";
    case "files": {
      const names = Array.isArray(value) ? value.map((f) => String(f?.name ?? "")) : [];
      return names.length ? names.join(", ") : "—";
    }
    case "date":
      return dayText(String(value));
    case "datetime":
      return instantText(value instanceof Date ? value : String(value), app.timeZone);
    case "choice":
      return field.choices?.find((c) => c.value === value)?.label ?? String(value);
    case "relation":
    case "user":
      return titleOf(value);
    default:
      return String(value);
  }
}

/** Whether there is nothing to show: an empty value, or a number that is none (Infinity, NaN). */
export const isEmpty = (value: unknown): boolean =>
  (value ?? "") === "" || (typeof value === "number" && !Number.isFinite(value));

/** The form input's text for a stored value, date-times in `timeZone`. Booleans stay booleans. */
export function toInput(field: FieldUi, value: unknown, timeZone?: string): string | boolean {
  if (field.kind === "bool") return Boolean(value);
  if (isEmpty(value)) return "";
  if (field.kind === "money") return inputNumber(Number(value) / 100, 2);
  if (field.kind === "decimal") return inputNumber(Number(value));
  if (field.kind === "datetime")
    return wallTime(value instanceof Date ? value : new Date(String(value)), shownZone(timeZone));
  if (
    field.kind === "picture" ||
    field.kind === "pictures" ||
    field.kind === "file" ||
    field.kind === "files"
  )
    return typeof value === "object" ? JSON.stringify(value) : "";
  return String(value);
}

/** The stored value for a form input's text, date-times read in `timeZone`. Empty text becomes null. */
export function fromInput(field: FieldUi, input: string | boolean, timeZone?: string): unknown {
  if (typeof input === "boolean") return input;
  const text = input.trim();
  if (text === "") return null;
  switch (field.kind) {
    case "int":
    case "decimal":
      return readNumber(text);
    case "money":
      return Math.round(readNumber(text) * 100);
    case "datetime":
      return instantOf(text, shownZone(timeZone));
    case "relation":
      return Number(text);
    case "picture":
    case "pictures":
    case "file":
    case "files":
      return JSON.parse(text);
    default:
      return text;
  }
}

/** A document's size as people read it: 820 kB, 2.4 MB. */
export function fileSize(bytes: number): string {
  const mb = bytes >= 1_000_000;
  const size = numberText(mb ? bytes / 1_000_000 : Math.max(1, bytes / 1000), { max: mb ? 1 : 0 });
  return `${size}\u00a0${mb ? "MB" : "kB"}`;
}

export { numberText };

/** A share in hundredths as the app writes it: "12.5%", or "12,5 %" with a comma. */
export function percentText(n: number, maxDigits = 1): string {
  return `${numberText(n, { max: maxDigits })}${FORMATS.numbers === "comma" ? "\u00a0%" : "%"}`;
}

/** A large number short, for a chart's bar: "1.2K", "1,2 tn". */
export function compactText(n: number): string {
  // The scale by the number as rounded, so 999,950 is "1M", not "1,000K".
  const shown = (scale: number) => Math.round((Math.abs(n) / scale) * 10) / 10;
  const [scale, word] =
    shown(1e6) >= 1000
      ? [1e9, w.billionShort]
      : shown(1e3) >= 1000
        ? [1e6, w.millionShort]
        : Math.abs(n) >= 1e3
          ? [1e3, w.thousandShort]
          : [1, ""];
  return `${numberText(n / scale, { max: scale === 1 ? 2 : 1 })}${word}`;
}

/** A currency's word in the page's language and its minor units, asked once each. */
const currencies = new Map<string, { symbol: string; digits: number }>();
function currencyOf(currency: string) {
  const key = `${language()}:${currency}`;
  let known = currencies.get(key);
  if (!known) {
    const format = new Intl.NumberFormat(language(), { style: "currency", currency });
    known = {
      symbol: format.formatToParts(0).find((p) => p.type === "currency")?.value ?? currency,
      digits: format.resolvedOptions().maximumFractionDigits ?? 2,
    };
    currencies.set(key, known);
  }
  return known;
}

/**
 * An amount stored in hundredths, in the app's currency: before the number with a point
 * ("€9.90", "SEK 9.90"), after it with a comma ("9,90 €", "100,00 kr"); the currency's word in
 * the page's language, its minor units its own. `compact` shortens a large one for a chart.
 */
export function moneyText(cents: number, currency = "EUR", compact = false): string {
  const { symbol, digits } = currencyOf(currency);
  const amount = Math.abs(cents) / 100;
  const number =
    compact && amount >= 1e4
      ? compactText(amount)
      : numberText(amount, { min: digits, max: digits });
  const minus = cents < 0 && number.replace(/[^1-9]/g, "") !== "" ? MINUS : "";
  if (FORMATS.numbers === "comma") return `${minus}${number}\u00a0${symbol}`;
  return `${minus}${symbol}${/\p{L}$/u.test(symbol) ? "\u00a0" : ""}${number}`;
}

/** A date field's day ("2026-11-05") as the app writes it: "5 Nov 2026". */
export function dayText(
  day: string,
  shown: Parameters<typeof dateText>[1] = { year: true },
): string {
  return dateText(whenOf(day), shown);
}

/** An instant in the shown zone, with its time: "5 Nov 2026, 14:30". */
export function instantText(
  instant: Date | string | number,
  appZone?: string,
  shown: Parameters<typeof dateText>[1] = { year: true, time: true },
): string {
  return dateText(whenAt(instant, appZone), shown);
}

/**
 * A start and an end: "12 Oct 2026, 22:00–23:00", both dates when it ends on another day ("12 Oct
 * 2026 – 14 Oct 2026" for dates alone), "From …" or "Until …" with only one, nothing with neither.
 */
export function spanText(
  from: Date | string | null | undefined,
  to: Date | string | null | undefined,
  dateOnly: boolean,
  timeZone?: string,
): string | undefined {
  const when = (value: Date | string) =>
    dateOnly ? whenOf(String(value)) : whenAt(value, timeZone);
  const shown = { year: true, time: !dateOnly };
  const start = from ? dateText(when(from), shown) : "";
  const end = to ? dateText(when(to), shown) : "";
  if (!from || !to) return start ? w.fromDate(start) : end ? w.untilDate(end) : undefined;
  if (start === end) return start;
  const [a, b] = [when(from), when(to)];
  return !dateOnly && a.year === b.year && a.month === b.month && a.day === b.day
    ? `${start}–${clockText(b.hour, b.minute)}`
    : `${start} – ${end}`;
}

/**
 * A number typed into a form, read by the app's convention: its grouping ignored, its decimal
 * mark read; the other mark only where it cannot be grouping ("1,5" with a point is 1.5, "1,234"
 * is 1234). NaN for text that is no number.
 */
export function readNumber(text: string): number {
  const comma = FORMATS.numbers === "comma";
  const [mark, other] = comma ? [",", "."] : [".", ","];
  let t = text
    .trim()
    .replace(/[\s\u00a0\u202f']/g, "")
    .replace(/^[\u2212\u2013]/, "-");
  // Grouping is the other mark before each group of three; any other left is no number.
  t = comma ? t.replace(/\.(?=\d{3}(\D|$))/g, "") : t.replace(/,(?=\d{3}(\D|$))/g, "");
  if (!t.includes(mark) && t.split(other).length === 2) t = t.replace(other, mark);
  return /^-?(\d+([.,]\d*)?|[.,]\d+)$/.test(t) && !t.includes(other)
    ? Number(t.replace(mark, "."))
    : Number.NaN;
}

/** A number as a form shows it, in the app's convention with no grouping: "1234,5". */
export function inputNumber(n: number, digits?: number): string {
  // Never in exponent form ("1e-7"), which a person cannot type back.
  const text =
    digits === undefined ? n.toFixed(10).replace(/\.?0+$/, "") || "0" : n.toFixed(digits);
  return FORMATS.numbers === "comma" ? text.replace(".", ",") : text;
}
