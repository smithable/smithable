// A record's parts read one at a time (`record.read`, docs/design/reading-view.md §3.1): the list or
// the pictures that are the parts, what each shows, and how they turn.
import { isScalar, type ParsedNode } from "yaml";
import type { AuthIR } from "../auth.js";
import {
  checkKeys,
  mapEntries,
  type ParseContext,
  readBoolean,
  readNumber,
  readString,
} from "../context.js";
import type { FieldIR, ModelIR, ScalarType, SpecIR } from "../ir.js";
import { didYouMean } from "../suggest.js";

export const READ_KEYS = [
  "parts",
  "order",
  "text",
  "picture",
  "turn",
  "seconds",
  "opens",
  "fade",
  "awake",
] as const;
export type ReadKey = (typeof READ_KEYS)[number];
export const READ_TURNS = ["hand", "timed"] as const;
export const READ_OPENS = ["button", "page"] as const;
/** How long a part may stay, in seconds, and how long it does when nothing is said. */
export const READ_SECONDS = { min: 5, max: 120, unsaid: 20 } as const;

/** A page's reading view, each key settled: what the file says, else its default. */
export interface ReadIR {
  /** The field that holds the parts: a list of related records, or the record's own pictures. */
  parts: string;
  /** The parts' model; none when the parts are the record's own pictures. */
  model?: string;
  /** The parts' field that puts them in order; unsaid, the order they were added in. */
  order?: { field: string; descending?: true };
  text?: string;
  picture?: string;
  turn: (typeof READ_TURNS)[number];
  seconds: number;
  opens: (typeof READ_OPENS)[number];
  fade: boolean;
  awake: boolean;
  /** The keys the file says, for `--explain`. */
  said: ReadKey[];
}

const scalar = (f: FieldIR, ...types: ScalarType[]) =>
  f.type.kind === "scalar" && types.includes(f.type.name);
const TEXTS: ScalarType[] = ["string", "text", "markdown"];
const ORDERS: ScalarType[] = ["int", "decimal", "money", "date", "datetime"];

/** The fields a page's model has that can be parts: its lists of records and its `pictures`. */
export const readableParts = (model: ModelIR | undefined): FieldIR[] =>
  (model?.fields ?? []).filter(
    (f) => (f.type.kind === "relation" && f.type.many) || scalar(f, "pictures"),
  );

export function readReading(
  ctx: ParseContext,
  node: ParsedNode | null,
  ir: SpecIR,
  model: ModelIR | undefined,
  where: string,
  auth?: AuthIR,
): ReadIR | undefined {
  const what = `"read" of the record of ${where}`;
  // `read: steps` is `read: { parts: steps }`.
  const short = isScalar(node) && typeof node.value === "string";
  const entries = short
    ? []
    : checkKeys(ctx, mapEntries(ctx, node, what) ?? [], what, { allowed: [...READ_KEYS] });
  const at = (key: ReadKey) => entries.find((e) => e.key === key)?.value ?? undefined;
  const has = (key: ReadKey) => entries.some((e) => e.key === key);
  if (!short && !has("parts")) {
    // Without entries the node itself was refused above.
    if (entries.length)
      ctx.error(node, "missing-key", `${what} needs "parts": the list whose records are read.`);
    return undefined;
  }
  const partsAt = short ? node : (at("parts") as ParsedNode);
  const parts = readString(ctx, partsAt, `"parts" of ${what}`);
  if (parts === undefined) return undefined;
  const lists = readableParts(model);
  const field = lists.find((f) => f.name === parts);
  if (!field) {
    ctx.error(
      partsAt,
      "unknown-field",
      `${model?.name ?? where} has no list or pictures field named "${parts}" to read one at a time.`,
      didYouMean(
        parts,
        lists.map((f) => f.name),
      ),
    );
    return undefined;
  }

  const read: ReadIR = {
    parts,
    turn: "hand",
    seconds: READ_SECONDS.unsaid,
    opens: "button",
    fade: false,
    awake: true,
    said: short ? ["parts"] : READ_KEYS.filter(has),
  };
  const word = <T extends string>(key: ReadKey, values: readonly T[]): T | undefined => {
    if (!has(key)) return undefined;
    const value = readString(ctx, at(key), `"${key}" of ${what}`);
    if (value === undefined || (values as readonly string[]).includes(value)) return value as T;
    ctx.error(at(key), "invalid-value", `"${key}" of ${what} is ${values.join(" or ")}.`);
    return undefined;
  };
  read.turn = word("turn", READ_TURNS) ?? read.turn;
  read.opens = word("opens", READ_OPENS) ?? read.opens;
  for (const key of ["fade", "awake"] as const)
    if (has(key)) read[key] = readBoolean(ctx, at(key), `"${key}" of ${what}`) ?? read[key];
  if (has("seconds")) {
    const seconds = readNumber(ctx, at("seconds"), `"seconds" of ${what}`);
    if (seconds !== undefined) {
      if (!Number.isInteger(seconds) || seconds < READ_SECONDS.min || seconds > READ_SECONDS.max)
        ctx.error(
          at("seconds"),
          "invalid-value",
          `"seconds" of ${what} is a whole number from ${READ_SECONDS.min} to ${READ_SECONDS.max}.`,
        );
      else read.seconds = seconds;
    }
    if (read.turn !== "timed")
      ctx.error(
        at("seconds"),
        "invalid-value",
        `"seconds" of ${what} is how long a part stays when the parts turn by themselves: write "turn: timed" too.`,
      );
  }

  if (field.type.kind !== "relation") {
    for (const key of ["order", "text", "picture"] as const)
      if (has(key))
        ctx.error(
          at(key),
          "invalid-value",
          `"${key}" of ${what} is for a list of records: "${parts}" holds pictures, which have an order of their own and no text.`,
        );
    return read;
  }

  const listed = field.type.model;
  const target = ir.models.find((m) => m.name === listed);
  if (!target) return undefined;
  read.model = target.name;
  if (has("order")) {
    const said = readString(ctx, at("order"), `"order" of ${what}`);
    const name = said?.replace(/^-/, "");
    const orders = target.fields.filter((f) => !f.formula && scalar(f, ...ORDERS));
    if (name !== undefined && !orders.some((f) => f.name === name))
      ctx.error(
        at("order"),
        target.fields.some((f) => f.name === name) ? "invalid-value" : "unknown-field",
        `"order" of ${what} is a number, date or date-time field ${target.name} stores; "${name}" is not one.`,
        didYouMean(
          name,
          orders.map((f) => f.name),
        ),
      );
    else if (name !== undefined)
      read.order = { field: name, ...(said?.startsWith("-") ? { descending: true as const } : {}) };
  }
  // What a part shows: the field named, none for false, else the one field of the kind.
  const shown = (key: "text" | "picture", named: ScalarType[], unsaid: ScalarType[]) => {
    const node = at(key);
    if (has(key)) {
      if (isScalar(node) && node.value === false) return undefined;
      const name = isScalar(node) && typeof node.value === "string" ? node.value : undefined;
      const found = target.fields.find((f) => f.name === name && scalar(f, ...named));
      if (!found)
        ctx.error(
          node,
          name !== undefined && !target.fields.some((f) => f.name === name)
            ? "unknown-field"
            : "invalid-value",
          `"${key}" of ${what} is a ${named.join(", ").replace(/, ([^,]*)$/, " or $1")} field of ${target.name}, or false for no ${key}.`,
          name === undefined
            ? undefined
            : didYouMean(
                name,
                target.fields.filter((f) => scalar(f, ...named)).map((f) => f.name),
              ),
        );
      return found?.name;
    }
    const found = target.fields.filter((f) => scalar(f, ...unsaid));
    if (found.length > 1)
      ctx.error(
        partsAt,
        "invalid-value",
        `${target.name} has ${found.length} fields that could be the ${key} of a part (${found.map((f) => f.name).join(", ")}): say which with "${key}" in ${what}, or "${key}: false" for none.`,
      );
    return found[0]?.name;
  };
  const errors = ctx.diagnostics.length;
  const text = shown("text", TEXTS, ["text", "markdown"]);
  const picture = shown("picture", ["picture"], ["picture"]);
  if (text) read.text = text;
  if (picture) read.picture = picture;
  if (!text && !picture && ctx.diagnostics.length === errors)
    ctx.error(
      partsAt,
      "invalid-value",
      `A part of ${what} would have nothing to show: ${target.name} needs a text or a picture field, named with "text" or "picture".`,
    );

  // A part follows its own model's rule, not its record's (docs/design/reading-view.md §5).
  if (
    model &&
    auth?.public.readWhere[model.name] &&
    auth.public.read.includes(target.name) &&
    !auth.public.readWhere[target.name]
  )
    ctx.warning(
      partsAt,
      "parts-without-rule",
      `Visitors may read only some ${model.name} records, but every ${target.name}: the parts of a ${model.name} they may not read can be read by other ways into the app.`,
      `Give ${target.name} a "where" of its own under "public: read" in smithable.auth.yml.`,
    );
  return read;
}
