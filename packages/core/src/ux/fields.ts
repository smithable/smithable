// The fields a look shows and how they are entered (../ux.ts): an inline list's row, a record's
// picture and a card's cover and line, a week's date, the controls a field takes, a filter's pick.
import {
  type FieldIR,
  isLongText,
  isUpload,
  type ModelIR,
  type SpecIR,
  storesPictures,
  titleField,
} from "../ir.js";
import type { PageUx, UxIR } from "../ux.js";

/**
 * The fields a row of an inline list shows (`record.lists: { lines: inline }`, A 215): its values,
 * the entered ones as inputs and the computed ones as text, and its references as pickers. Not the
 * reference back to the parent (the row is on it, the first one as addable takes it), nor lists,
 * files, pictures, the record's owner or what the app fills.
 */
export function inlineFields(target: ModelIR, parent: string): FieldIR[] {
  const back = target.fields.find(
    (f) => f.type.kind === "relation" && !f.type.many && f.type.model === parent,
  );
  return target.fields.filter(
    (f) =>
      f !== back &&
      !f.byApp &&
      f.name !== target.ownedBy &&
      !(f.type.kind === "relation" && f.type.many) &&
      !isUpload(f),
  );
}

/** The field a record's pictures come from (record.pictures, A 215): its first picture field, by type. */
export function recordPicture(model: ModelIR): FieldIR | undefined {
  return model.fields.find((f) => !f.formula && storesPictures(f));
}

/**
 * The picture field on top of a list's cards: the one `cover` names, else the model's first
 * picture field in the spec's order, never one picked by its name.
 */
export function cardCover(
  model: ModelIR,
  look: Pick<PageUx, "cover"> | undefined,
): { field: FieldIR; byRule: boolean } | undefined {
  const named = look?.cover && model.fields.find((f) => f.name === look.cover);
  if (named) return { field: named, byRule: false };
  const first = recordPicture(model);
  return first && { field: first, byRule: true };
}

/** A model's long texts but the one it is titled by: a card would say the same thing twice. */
export const cardTexts = (model: ModelIR): FieldIR[] => {
  const title = model.nameParts ? undefined : titleField(model);
  return model.fields.filter((f) => isLongText(f) && f.name !== title);
};

/**
 * The long text a list's cards say under the title: the one `text` names, none for `false`, else
 * the model's first required one in the spec's order: never one picked by its name, nor an optional
 * note.
 */
export function cardText(
  model: ModelIR,
  look: Pick<PageUx, "cardText"> | undefined,
): { field?: FieldIR; byRule: boolean } {
  const texts = cardTexts(model);
  if (look?.cardText !== undefined) {
    const field = texts.find((f) => f.name === look.cardText);
    return { ...(field ? { field } : {}), byRule: false };
  }
  const field = texts.find((f) => f.required);
  return { ...(field ? { field } : {}), byRule: true };
}

/**
 * The text of a model's cards where no list page of its own shows them (a record's related
 * records): as its first list page that says one has it, else by the rule.
 */
export function modelCardText(
  ir: SpecIR,
  ux: UxIR | undefined,
  model: ModelIR,
): FieldIR | undefined {
  const page = ir.pages.find(
    ({ id, pattern }) =>
      pattern.kind === "crud" &&
      pattern.model === model.name &&
      ux?.pages[id]?.cardText !== undefined,
  );
  return cardText(model, page && ux?.pages[page.id]).field;
}

/**
 * A whole number that only sets a list's order (`sort: order`), which its cards leave out: optional,
 * with no bounds, default or formula, smallest first. By its shape, never its name; the page's
 * `columns` naming it shows it.
 */
export function orderOnly(
  model: ModelIR,
  look: Pick<PageUx, "sort" | "columns"> | undefined,
): FieldIR | undefined {
  const field = model.fields.find((f) => f.name === look?.sort);
  return field?.type.kind === "scalar" &&
    field.type.name === "int" &&
    !field.required &&
    !field.formula &&
    [field.min, field.max, field.default].every((v) => v === undefined) &&
    !look?.columns?.includes(field.name)
    ? field
    : undefined;
}

/** How a record page shows a list of related records (`record.lists`). */
export const RECORD_LISTS = ["table", "thread", "inline"] as const;
export type RecordList = (typeof RECORD_LISTS)[number];

/** The ways a field can be entered, chosen by name in the ux file. */
export const CONTROLS = [
  "input",
  "slider",
  "stepper",
  "radio",
  "select",
  "combobox",
  "textarea",
  "switch",
] as const;
export type Control = (typeof CONTROLS)[number];

/** Why a control does not fit a field, or undefined when it does. */
export function controlUnfit(field: FieldIR, control: Control): string | undefined {
  const scalar = field.type.kind === "scalar" ? field.type.name : undefined;
  const number = scalar === "int" || scalar === "decimal" || scalar === "money";
  switch (control) {
    case "input":
      return undefined;
    case "slider":
      return number && field.min !== undefined && field.max !== undefined
        ? undefined
        : "a slider needs a number field with both min and max";
    case "stepper":
      return scalar === "int" ? undefined : "a stepper needs a whole-number field";
    case "radio":
      return (field.type.kind === "choice" && field.type.values.length <= 5) || scalar === "bool"
        ? undefined
        : "radio buttons need a choice of at most five values, or a yes/no";
    case "select":
      return field.type.kind === "choice" || (field.type.kind === "relation" && !field.type.many)
        ? undefined
        : "a select needs a choice or a reference";
    case "combobox":
      return field.type.kind === "relation" && !field.type.many
        ? undefined
        : "a combobox needs a reference";
    case "textarea":
      return scalar === "string" || scalar === "text" || scalar === "markdown"
        ? undefined
        : "a textarea needs a text field";
    case "switch":
      return scalar === "bool" ? undefined : "a switch needs a yes/no field";
  }
}

/** A field's type by name: a scalar's own, else its kind (choice, relation). */
const typeName = (f: FieldIR) => (f.type.kind === "scalar" ? f.type.name : f.type.kind);

/** What reads as one short value on a card's line. */
const SHORT = [
  "choice",
  "string",
  "int",
  "decimal",
  "money",
  "email",
  "phone",
  "url",
  "date",
  "datetime",
];

/**
 * The fields a records card shows as its second line (`line`): a stored field read as words, a
 * choice, a number, an amount or a date, never a picture, a file or a list; or, as a list, two or
 * three short ones, each once, side by side. Two dates (or two date-times) are a start and an end
 * (`cardSpan`).
 */
export function cardLine(model: ModelIR, line?: string | string[]): FieldIR[] | undefined {
  // One field is written by its name alone, as the JSON Schema has it.
  if (Array.isArray(line) && (line.length < 2 || line.length > 3)) return undefined;
  const names = typeof line === "string" ? [line] : (line ?? []);
  const fields = names.flatMap((name) => model.fields.find((f) => f.name === name) ?? []);
  if (!fields.length || new Set(fields).size !== names.length) return undefined;
  const fits = Array.isArray(line) ? SHORT : [...SHORT, "text"];
  return fields.every((f) => fits.includes(typeName(f))) ? fields : undefined;
}

/** A line's start and end, when that is what its fields are: two dates, or two date-times. */
export function cardSpan(fields: FieldIR[] | undefined): [FieldIR, FieldIR] | undefined {
  const [first, second] = fields ?? [];
  return first &&
    second &&
    fields?.length === 2 &&
    typeName(first) === typeName(second) &&
    ["date", "datetime"].includes(typeName(first))
    ? [first, second]
    : undefined;
}

/**
 * The field a records section laid out as a week places each record by (A 215): the one its
 * `by` names, else the model's first date or date-time field, by type.
 */
export function weekBy(model: ModelIR, by?: string): FieldIR | undefined {
  const dated = (f: FieldIR) =>
    f.type.kind === "scalar" && (f.type.name === "date" || f.type.name === "datetime");
  return by === undefined
    ? model.fields.find(dated)
    : model.fields.find((f) => f.name === by && dated(f));
}

/**
 * What a records section laid out as dates goes by: the date each record is shown at and ordered
 * by (`by`, else the model's first, by type; a computed one is no column to ask the database by),
 * and its end where `line` names the two, so a record under way stays until it is over.
 */
export function datesBy(
  model: ModelIR,
  look: { by?: string; line?: string | string[] },
): { starts: FieldIR; ends?: FieldIR } | undefined {
  const stored = { ...model, fields: model.fields.filter((f) => !f.formula) };
  const starts = weekBy(stored, look.by);
  if (!starts) return undefined;
  const [first, ends] = cardSpan(cardLine(stored, look.line)) ?? [];
  return first === starts && ends ? { starts, ends } : { starts };
}

/**
 * Why a page's filter cannot be picked by `filters.pick` (A 208), in the words the ux file's check
 * and setFilterPick both give; undefined for a filter on a reference to a record.
 */
export function notPickable(name: string, field: FieldIR | undefined): string | undefined {
  if (field?.type.kind === "relation" && field.type.model === "User")
    return `${name} refers to a person; its filter is Mine, Unassigned and the people by name, never a search.`;
  if (field?.type.kind === "relation" && !field.type.many) return undefined;
  const kind =
    field?.type.kind === "choice"
      ? "a choice"
      : field
        ? `a ${field.type.kind === "scalar" ? field.type.name : "list"}`
        : "not a field";
  return `${name} is ${kind}; only a filter on a reference can be a search.`;
}
