import type { FieldIR } from "@smithable/core";

/** How a field's values are stored: what decides whether one of another type can be kept. */
type Stored =
  | "text"
  | "choice"
  | "int"
  | "decimal"
  | "money"
  | "bool"
  | "date"
  | "datetime"
  | "one file"
  | "files";

function storedAs(field: FieldIR): Stored | undefined {
  if (field.type.kind === "relation") return undefined;
  if (field.type.kind === "choice") return "choice";
  switch (field.type.name) {
    case "int":
    case "decimal":
    case "money":
    case "bool":
    case "date":
    case "datetime":
      return field.type.name;
    case "picture":
    case "file":
    case "sound":
      return "one file";
    case "pictures":
    case "files":
      return "files";
    default:
      return "text";
  }
}

const quoted = (value: string) => `'${value.replaceAll("'", "''")}'`;
const when = (fits: string, value: string) => `CASE WHEN ${fits} THEN ${value} END`;

/** A text that is a number, with at most `decimals` after the point, as SQL conditions. */
function number(text: string, decimals: number): string {
  // Without its minus: digits, and at most one point with a digit on each side. Fifteen digits are
  // what both SQLite and the app hold exactly.
  const digits = `CASE WHEN ${text} GLOB '-*' THEN substr(${text}, 2) ELSE ${text} END`;
  const shape = decimals
    ? `(${digits}) NOT GLOB '*[^0-9.]*' AND (${digits}) GLOB '[0-9]*' AND (${digits}) GLOB '*[0-9]' AND (${digits}) NOT GLOB '*.*.*'${decimals === 2 ? ` AND (${digits}) NOT GLOB '*.[0-9][0-9][0-9]*'` : ""}`
    : `(${digits}) <> '' AND (${digits}) NOT GLOB '*[^0-9]*'`;
  // SQLite reads a text as far as a character 0.
  return `${shape} AND length(${digits}) <= 15 AND instr(${text}, char(0)) = 0`;
}

/**
 * An amount a number with decimals holds to the cent: fifteen digits in all. Of more, a cent is not told from
 * the next, and SQLite makes what it cannot hold into its largest number.
 */
const holds = (amount: string) => `abs(${amount}) < 10000000000000`;

/** A text that is a day of the calendar, written 2026-12-25: SQLite moves 30 February on. */
const day = (text: string) =>
  `${text} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]' AND date(${text}) IS ${text}`;
const ms = (text: string) => `CAST(strftime('%s', ${text}) AS INTEGER) * 1000`;
/** A day has no time: noon keeps it the same day in nearly every time zone. */
const noon = (text: string) => ms(`${text} || 'T12:00:00Z'`);

/**
 * What a field's stored value becomes when the field changes from one type to another (T5411), as SQL
 * on `column`: the value as the new type stores it where it plainly is one, else NULL. Undefined where
 * every value stays as it is stored. The migration writes with it and the question counts with it, so
 * what is said is what happens. SQLite itself keeps a text in a number's column.
 */
export function convertedValue(from: FieldIR, to: FieldIR, column: string): string | undefined {
  const [was, is] = [storedAs(from), storedAs(to)];
  // A reference has a column of its own: nothing of the old one is carried over.
  if (!was || !is) return "NULL";
  const isNumber = `typeof(${column}) IN ('integer', 'real')`;
  const text = `trim(${column})`;
  if (is === "choice") {
    if (to.type.kind !== "choice" || was === "choice") return undefined;
    const value = was === "text" ? column : (convertedValue(from, asText(to), column) ?? column);
    return when(`${value} IN (${to.type.values.map(quoted).join(", ")})`, value);
  }
  if (was === is || (was === "choice" && is === "text")) return undefined;
  if (is === "text")
    switch (was) {
      case "money":
        return `CASE WHEN ${isNumber} THEN printf('%.2f', ${column} / 100.0) ELSE ${column} END`;
      case "bool":
        return `CASE ${column} WHEN 1 THEN 'true' WHEN 0 THEN 'false' ELSE ${column} END`;
      case "datetime":
        return `CASE WHEN ${isNumber} THEN strftime('%Y-%m-%dT%H:%M:%SZ', ${column} / 1000, 'unixepoch') ELSE ${column} END`;
      case "int":
      case "decimal":
        // A whole decimal reads 8, not 8.0.
        return `CASE WHEN ${isNumber} AND ${column} = CAST(${column} AS INTEGER) THEN CAST(CAST(${column} AS INTEGER) AS TEXT) ELSE CAST(${column} AS TEXT) END`;
      default:
        return undefined;
    }
  if (was === "text" || was === "choice")
    switch (is) {
      case "int":
        return when(number(text, 0), `CAST(${text} AS INTEGER)`);
      case "decimal":
        return when(number(text, 15), `CAST(${text} AS REAL)`);
      case "money":
        return when(
          `${number(text, 2)} AND ${holds(`CAST(${text} AS REAL)`)}`,
          `CAST(round(CAST(${text} AS REAL) * 100) AS INTEGER)`,
        );
      case "bool":
        return `CASE WHEN lower(${text}) IN ('true', 'yes', '1') THEN 1 WHEN lower(${text}) IN ('false', 'no', '0') THEN 0 END`;
      case "date":
        return when(day(text), text);
      case "datetime":
        return `CASE WHEN ${day(text)} THEN ${noon(text)} WHEN ${text} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9][T ][0-9][0-9]:[0-9][0-9]*' AND ${day(`substr(${text}, 1, 10)`)} AND instr(${text}, char(0)) = 0 THEN ${ms(text)} END`;
      default:
        return "NULL";
    }
  // One picture is a list of one; of several the first, the cover, is kept.
  if (was === "one file" && is === "files")
    return when(`${column} IS NOT NULL`, `json_array(json(${column}))`);
  if (was === "files" && is === "one file") return `json_extract(${column}, '$[0]')`;
  if (was === "date" && is === "datetime") return when(day(column), noon(column));
  if (was === "datetime" && is === "date")
    return when(isNumber, `strftime('%Y-%m-%d', ${column} / 1000, 'unixepoch')`);
  const amount = `${isNumber} AND `;
  const whole = (value: string) => `${value} = CAST(${value} AS INTEGER)`;
  if (is === "bool" && (was === "int" || was === "decimal"))
    return when(`${amount}${column} IN (0, 1)`, `CAST(${column} AS INTEGER)`);
  if (was === "bool" && (is === "int" || is === "decimal")) return undefined;
  if (was === "int" && is === "decimal") return when(isNumber, `CAST(${column} AS REAL)`);
  if (was === "decimal" && is === "int")
    return when(`${amount}${whole(column)}`, `CAST(${column} AS INTEGER)`);
  if (was === "int" && is === "money")
    return when(`${amount}abs(${column}) <= 90071992547409`, `${column} * 100`);
  if (was === "money" && is === "int")
    return when(`${amount}${column} % 100 = 0`, `${column} / 100`);
  if (was === "money" && is === "decimal") return when(isNumber, `${column} / 100.0`);
  if (was === "decimal" && is === "money")
    return when(
      `${amount}${holds(column)} AND abs(${column} * 100 - round(${column} * 100)) < 0.000001`,
      `CAST(round(${column} * 100) AS INTEGER)`,
    );
  // A number is no day, and a day no number.
  return "NULL";
}

/** What a conversion does to one record, as SQL conditions on "was" and "now", its value before and after. */
export interface ValueCheck {
  /** Something was there, and what stands now is not that value in the new type, or only a part of it. */
  lost: string;
  /**
   * A required field is left without a value of its type; not asked where it has one to put there. One
   * that had none before is asked for in its form, as after any field that becomes required.
   */
  without?: string;
}

/**
 * How a published app tells which records a change of type took a value from, by the rule that
 * converts them (convertedValue): cleared, given the default in its place, given to another record
 * where no two may share it, or cut (a time, all files but the first, the zeros a code begins with).
 * Nothing and an empty text or list are no value; 0 and false are. Undefined where values stay as
 * they are stored.
 */
export function valueCheck(from: FieldIR, to: FieldIR): ValueCheck | undefined {
  const value = convertedValue(from, to, '"was"');
  if (value === undefined) return undefined;
  const [was, is] = [storedAs(from), storedAs(to)];
  const some = `"was" IS NOT NULL AND trim("was") <> ''${was === "files" ? ` AND "was" <> '[]'` : ""}`;
  const cut = cutValue(was, is);
  return {
    lost: `${some} AND ("now" IS NULL OR "now" IS NOT (${value})${cut ? ` OR ${cut}` : ""})`,
    ...(to.required ? { without: `${some} AND ("now" IS NULL OR (${value}) IS NULL)` } : {}),
  };
}

/** Where a value that fits is not all of what was there. */
function cutValue(was?: Stored, is?: Stored): string | undefined {
  const text = `ltrim(trim("was"), '-')`;
  const wrote = was === "text" || was === "choice";
  if (wrote && (is === "int" || is === "decimal" || is === "money"))
    return `${text} GLOB '0[0-9]*'`;
  // A text's part of a second, unless it is nothing but zeros.
  if (wrote && is === "datetime")
    return `(${text} GLOB '*:[0-9][0-9].[0-9]*' AND CAST('0' || substr(${text}, instr(${text}, '.')) AS REAL) > 0)`;
  // SQLite can compare the original integer exactly with the rounded floating-point value.
  if (was === "int" && is === "decimal") return `"was" IS NOT CAST("was" AS REAL)`;
  if (was === "datetime" && is === "text") return `"was" % 1000 <> 0`;
  // More than fifteen digits: the last cents are not kept.
  if (was === "money" && (is === "decimal" || is === "text")) return `abs("was") > 999999999999999`;
  // What is finer than a cent.
  if (was === "decimal" && is === "money") return `round("was", 2) <> "was"`;
  // Noon is what a day without a time was given, and is given again when this is undone.
  if (was === "datetime" && is === "date")
    return `("was" % 86400000 + 86400000) % 86400000 <> 43200000`;
  if (was === "files" && is === "one file") return `json_array_length("was") > 1`;
  return undefined;
}

const asText = (field: FieldIR): FieldIR => ({
  ...field,
  type: { kind: "scalar", name: "string" },
});
