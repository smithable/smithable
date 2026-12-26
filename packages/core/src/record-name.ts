// A record's name as the built app writes it (docs/design/record-names.md §1), from the values its
// columns hold: what an export says of a reference, so a file is read by the same names on the
// command line and in samples/ as in the app. The app writes it with its kit's words and formats;
// the few words here are tested against the kit's (adapter-tanstack's record-name.test.ts).
import type { ContentIR } from "./content.js";
import { finder, type Named } from "./csv.js";
import { formatsOf } from "./formats.js";
import { type FieldIR, type ModelIR, type SpecIR, titleField, USER_MODEL } from "./ir.js";
import { humanize } from "./naming.js";

/** A record as its columns hold it, by the fields' names: money in hundredths, a time in milliseconds. */
export type StoredRow = Record<string, unknown>;

const MONTHS: Record<string, string> = {
  en: "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec",
  sv: "jan feb mars apr maj juni juli aug sep okt nov dec",
};
const DAYS: Record<string, string> = {
  en: "Mon Tue Wed Thu Fri Sat Sun",
  sv: "mån tis ons tors fre lör sön",
};
const HALVES: Record<string, string> = { en: "AM PM", sv: "fm em" };
const word = (list: Record<string, string>, language: string, at: number) =>
  (list[language] ?? list.en ?? "").split(" ")[at] ?? "";

/** A text's first line, at most sixty characters. */
function firstLine(value: unknown): string {
  const line =
    String(value ?? "")
      .split("\n")
      .map((l) => l.replace(/^[#>*\-\s]+/, "").trim())
      .find(Boolean) ?? "";
  return line.length > 60 ? `${line.slice(0, 59).trimEnd()}…` : line;
}

/** Whether a model's name is made of parts, not one stored text field. */
function composed(model: ModelIR): boolean {
  const [part, ...more] = model.nameParts ?? [];
  if (!part) return false;
  if (more.length || part.through) return true;
  const type = model.fields.find((f) => f.name === part.field)?.type;
  return !(type?.kind === "scalar" && ["string", "text", "markdown"].includes(type.name));
}

/**
 * Names a model's records, and finds one by its name. `rows` gives a model's records by id, those in
 * the trash left out; `idOf` the record a reference's stored value is (the value itself, unless said).
 */
export function recordNames(
  ir: SpecIR,
  content: ContentIR | undefined,
  rows: (model: string) => ReadonlyMap<string | number, StoredRow>,
  idOf: (model: ModelIR, value: unknown) => unknown = (_model, value) => value,
) {
  const language = content?.language ?? "en";
  const formats = formatsOf(ir.app, language);
  const comma = formats.numbers.value === "comma";

  const number = (n: number, min: number, max: number) => {
    const shifted = Number(`${Math.round(Number(`${Math.abs(n)}e${max}`))}e-${max}`);
    const [whole = "0", decimals = ""] = shifted.toFixed(max).split(".");
    const fraction = decimals.replace(/0+$/, "").padEnd(min, "0");
    const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, comma ? "\u00a0" : ",");
    const minus = n < 0 && shifted > 0 ? "\u2212" : "";
    return `${minus}${grouped}${fraction ? `${comma ? "," : "."}${fraction}` : ""}`;
  };
  const amount = (cents: number) => {
    const currency = ir.app.currency ?? "EUR";
    const format = new Intl.NumberFormat(language, { style: "currency", currency });
    const symbol = format.formatToParts(0).find((p) => p.type === "currency")?.value ?? currency;
    const digits = format.resolvedOptions().maximumFractionDigits ?? 2;
    const text = number(Math.abs(cents) / 100, digits, digits);
    const minus = cents < 0 && /[1-9]/.test(text) ? "\u2212" : "";
    if (comma) return `${minus}${text}\u00a0${symbol}`;
    return `${minus}${symbol}${/\p{L}$/u.test(symbol) ? "\u00a0" : ""}${text}`;
  };
  /** A wall time ("2026-10-19T08:00") or a day, short: "Mon 19 Oct, 08:00". */
  const when = (wall: string, dateOnly: boolean) => {
    const day = new Date(`${wall.slice(0, 10)}T00:00:00Z`);
    if (Number.isNaN(day.getTime())) return "";
    const weekday = word(DAYS, language, (day.getUTCDay() + 6) % 7);
    const month = word(MONTHS, language, day.getUTCMonth());
    const date =
      formats.date.value === "month-day"
        ? `${weekday}, ${month} ${day.getUTCDate()}`
        : `${weekday} ${day.getUTCDate()} ${month}`;
    if (dateOnly) return date;
    const [hour = 0, minute = 0] = wall.slice(11, 16).split(":").map(Number);
    const mm = String(minute).padStart(2, "0");
    return `${date}, ${
      formats.clock.value === "24h"
        ? `${String(hour).padStart(2, "0")}:${mm}`
        : `${hour % 12 || 12}:${mm}\u00a0${word(HALVES, language, hour < 12 ? 0 : 1)}`
    }`;
  };
  /** An instant in the app's zone, as a wall time. */
  const wallOf = (instant: number) =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: ir.app.timezone ?? "UTC",
      dateStyle: "short",
      timeStyle: "short",
    })
      .format(instant)
      .replace(" ", "T");

  const modelOf = (name: string) => ir.models.find((m) => m.name === name);
  const labelled = (model: ModelIR, id: unknown) =>
    `${content?.models?.[model.name]?.label ?? humanize(model.name)} #${id}`;

  /** What a reference's stored value names: its model (none for a person) and its record. */
  const referred = (field: FieldIR, value: unknown) => {
    const name = field.type.kind === "relation" ? field.type.model : "";
    const model = name === USER_MODEL ? undefined : modelOf(name);
    const id = model ? idOf(model, value) : value;
    const row = rows(name).get(id as string | number);
    return row ? { model, id, row } : undefined;
  };

  const words = (model: ModelIR, field: FieldIR | undefined, value: unknown): string => {
    if (!field || value === null || value === undefined || value === "") return "";
    if (field.type.kind === "choice") {
      const own = content?.models?.[model.name]?.fields?.[field.name]?.values;
      return own?.[String(value)] ?? humanize(String(value));
    }
    if (field.type.kind === "relation") {
      const at = referred(field, value);
      if (!at) return "";
      if (!at.model) return String(at.row.name ?? "");
      if (composed(at.model)) return nameOf(at.model, at.id, at.row);
      const title = titleField(at.model);
      return title === "id" ? `#${at.id}` : firstLine(at.row[title]);
    }
    switch (field.type.name) {
      case "int":
      case "decimal":
        return number(Number(value), 0, 3);
      case "money":
        return amount(Number(value));
      case "date":
        return when(String(value), true);
      case "datetime":
        return when(typeof value === "number" ? wallOf(value) : String(value), false);
      default:
        return firstLine(value);
    }
  };

  /** A record's whole name: its title, or its parts with " · " between them, the empty ones left out. */
  function nameOf(model: ModelIR, id: unknown, row: StoredRow): string {
    if (!composed(model)) {
      const title = titleField(model);
      return title === "id" ? labelled(model, id) : String(row[title] || labelled(model, id));
    }
    const parts = (model.nameParts ?? []).map((part) => {
      const field = model.fields.find((f) => f.name === (part.through ?? part.field));
      if (!part.through || !field) return words(model, field, row[part.field]);
      const at = referred(field, row[part.through]);
      if (!at) return "";
      return at.model
        ? words(
            at.model,
            at.model.fields.find((f) => f.name === part.field),
            at.row[part.field],
          )
        : firstLine(at.row[part.field]);
    });
    return parts.filter(Boolean).join(" · ") || labelled(model, id);
  }

  /** A model's records as a file may name them, those `there` takes. */
  const named = (model: ModelIR, there: (row: StoredRow) => boolean = () => true): Named[] => {
    const title = titleField(model);
    return [...rows(model.name)]
      .filter(([, row]) => there(row))
      .map(([id, row]) => ({
        id: Number(id),
        name: nameOf(model, id, row),
        title: String((title === "id" ? id : row[title]) ?? ""),
      }));
  };
  return {
    named,
    /** The records of `model` a text names (finder in csv.ts). */
    find: (model: ModelIR, there?: (row: StoredRow) => boolean) => finder(named(model, there)),
  };
}
