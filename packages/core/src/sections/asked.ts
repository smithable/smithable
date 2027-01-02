// What a page or a section of your own can be asked (`input: { day: date }`): values in the page's
// address, as a list's search and filters are, checked before its `load` runs. One with
// `address: false` is never read there, so no link can choose it: only the component gives it.
import type { ParsedNode } from "yaml";
import { isMap, isScalar } from "yaml";
import { checkKeys, mapEntries, type ParseContext, readString } from "../context.js";
import type { AskedIR, PageIR } from "../ir.js";
import type { JsonSchema } from "../section.js";
import { parseFieldShorthand } from "./field-type.js";
import { FIELD_NAME_PATTERN } from "./names.js";

/** The kinds an address can hold: short, and read the same by everyone who gets the link. */
const ASKED = ["string", "int", "decimal", "date", "bool"];

export const ASKED_SCHEMA: JsonSchema = {
  type: "object",
  description:
    "What a page or section of your own can be asked, kept in the page's address, e.g. { day: date, search: string }. Each is optional: string, int, decimal, date, bool or a choice (open | closed).",
  propertyNames: { pattern: FIELD_NAME_PATTERN.source },
  additionalProperties: {
    anyOf: [
      { type: "string", description: 'Field shorthand, e.g. "date".' },
      {
        type: "object",
        required: ["type", "address"],
        additionalProperties: false,
        description:
          "A choice kept in the person's browser, which no link may make: only the component gives it, with refresh({ … }).",
        properties: {
          type: { type: "string", description: 'Field shorthand, e.g. "bool".' },
          address: { enum: [false], description: "Never read from the page's address." },
        },
      },
    ],
  },
};

/** Where each input is written, for what is checked once the whole page is read. */
const nodes = new WeakMap<AskedIR, ParsedNode>();

export function readAsked(ctx: ParseContext, node: ParsedNode | null, where: string): AskedIR[] {
  const fields: AskedIR[] = [];
  const of = `the input of ${where}`;
  for (const { key, keyNode, value } of mapEntries(ctx, node, of) ?? []) {
    const wrong = (message: string, hint?: string) =>
      ctx.error(value ?? keyNode, "invalid-field", `"${key}" in ${of}: ${message}`, hint);
    if (!FIELD_NAME_PATTERN.test(key)) {
      ctx.error(
        keyNode,
        "invalid-name",
        `"${key}" in ${of} must start with a lowercase letter and use only letters and digits.`,
      );
      continue;
    }
    // The long form says that the address never gives it.
    const long = isMap(value)
      ? checkKeys(ctx, mapEntries(ctx, value, of) ?? [], `"${key}" in ${of}`, {
          allowed: ["type", "address"],
        })
      : undefined;
    const address = long?.find((e) => e.key === "address");
    if (long && !(isScalar(address?.value) && address.value.value === false)) {
      wrong('"address" is false or left out.', `Write it as ${key}: date, with its own kind.`);
      continue;
    }
    const kind = long ? (long.find((e) => e.key === "type")?.value ?? null) : value;
    const text =
      isScalar(kind) && typeof kind.value === "string"
        ? kind.value
        : readString(ctx, kind, `"${key}" in ${of}`);
    if (text === undefined) continue;
    const parsed = parseFieldShorthand(text);
    if (!parsed.ok) {
      ctx.error(value, parsed.code, `"${key}" in ${of}: ${parsed.message}`, parsed.hint);
      continue;
    }
    const { type, required, unique, defaultText } = parsed.value;
    if (type.kind === "relation" || (type.kind === "scalar" && !ASKED.includes(type.name)))
      wrong(`an address holds ${ASKED.join(", ")} or a choice, not ${text}.`);
    // A choice is read as one that must be made, whatever is written; here it is optional too.
    else if (required && type.kind !== "choice")
      wrong("a page opens without it too, so it is always optional.", 'Leave out the "!".');
    else if (unique || defaultText !== undefined)
      wrong('"unique" and defaults do not apply here.', "Choose the default in load.");
    else {
      const field: AskedIR = {
        name: key,
        type,
        required: false,
        unique: false,
        ...(long ? { address: false } : {}),
      };
      nodes.set(field, keyNode);
      fields.push(field);
    }
  }
  return fields;
}

/** The names a page's own kind uses in its address (a list's search, a calendar's week). */
function ownNames(page: PageIR): string[] {
  switch (page.pattern.kind) {
    case "crud":
      return ["q", "sort", "view", "page", "unread", ...(page.filters ?? [])];
    case "calendar":
      return ["day", "week", "month", "from", "time", "open", ...(page.filters ?? [])];
    case "dashboard":
      return ["period"];
    case "order":
      return ["from", "step"];
    case "articles":
      return ["page"];
    case "data":
      return ["q", "page"];
    default:
      return [];
  }
}

/**
 * The names the page's first calendar section uses there: it has them as they are, where the page is
 * no kind of its own beside it (the adapter's sectionCalendar); every other one's carry its name.
 */
function calendarNames(page: PageIR): string[] {
  const drawn = page.sections.some((s) => s.model && s.view === "calendar" && s.starts);
  return drawn && !page.sections.some((s) => s.own) ? ["day", "week", "month", "from", "open"] : [];
}

/** All a page can be asked: its own input and its sections', one value for a name they share. */
export function askedOf(page: PageIR): AskedIR[] {
  const all = new Map<string, AskedIR>();
  for (const field of [...(page.input ?? []), ...page.sections.flatMap((s) => s.input ?? [])])
    if (!all.has(field.name)) all.set(field.name, field);
  return [...all.values()];
}

/** Refuses a name the page uses in its address already, and one name for two kinds of value. */
export function checkAsked(ctx: ParseContext, page: PageIR): void {
  const taken = new Map([
    ...calendarNames(page).map((name) => [name, "calendar"] as const),
    ...ownNames(page).map((name) => [name, page.pattern.kind] as const),
  ]);
  const first = new Map(askedOf(page).map((f) => [f.name, f]));
  for (const field of [...(page.input ?? []), ...page.sections.flatMap((s) => s.input ?? [])]) {
    const at = nodes.get(field);
    if (taken.has(field.name) && field.address !== false)
      ctx.error(
        at,
        "invalid-name",
        `"${field.name}" cannot be an input on page "${page.id}": its ${taken.get(field.name)} uses ${field.name} in the address already.`,
        "Give the input another name.",
      );
    else if (JSON.stringify(first.get(field.name)?.type) !== JSON.stringify(field.type))
      ctx.error(
        at,
        "invalid-field",
        `"${field.name}" is an input twice on page "${page.id}", as two kinds of value; the page's address has one "${field.name}".`,
        "Give both the same kind, or one of them another name.",
      );
    else if (first.get(field.name)?.address !== field.address)
      ctx.error(
        at,
        "invalid-field",
        `"${field.name}" is an input twice on page "${page.id}", in the address and never in it.`,
        "Say address: false of both, or give one of them another name.",
      );
  }
}
