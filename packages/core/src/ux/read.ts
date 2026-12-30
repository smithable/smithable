// The reading view (docs/design/reading-view.md §3), one screen at a time: a record's parts
// (`record.read`), or a list's records (`table.read`). What a screen shows, and how they turn.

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
import { type FieldIR, isSound, type ModelIR, type ScalarType, type SpecIR } from "../ir.js";
import { article } from "../naming.js";
import { missingIn, plainly, plainMissingIn } from "../plain.js";
import { didYouMean } from "../suggest.js";

export const READ_KEYS = [
  "parts",
  "order",
  "text",
  "picture",
  "sound",
  "turn",
  "seconds",
  "opens",
  "fade",
  "awake",
] as const;
export type ReadKey = (typeof READ_KEYS)[number];
/** The keys of `table.read`: the records are the list's, in the list's own order. */
export const LIST_READ_KEYS = READ_KEYS.filter(
  (key): key is Exclude<ReadKey, "parts" | "order"> => key !== "parts" && key !== "order",
);
export const READ_TURNS = ["hand", "timed", "sound"] as const;
export const READ_OPENS = ["button", "page"] as const;
/** How long a part may stay, in seconds, and how long it does when nothing is said. */
export const READ_SECONDS = { min: 5, max: 120, unsaid: 20 } as const;

/** A list's reading view, each key settled: what the file says, else its default. */
export interface ListReadIR {
  text?: string;
  picture?: string;
  /** The field whose sound is heard with a screen (docs/design/sound.md §6). */
  sound?: string;
  turn: (typeof READ_TURNS)[number];
  seconds: number;
  opens: (typeof READ_OPENS)[number];
  fade: boolean;
  awake: boolean;
  /** The keys the file says, for `--explain`. */
  said: ReadKey[];
}
/** A record's reading view: its parts, and the same keys. */
export interface ReadIR extends ListReadIR {
  /** The field that holds the parts: a list of related records, or the record's own pictures. */
  parts: string;
  /** The parts' model; none when the parts are the record's own pictures. */
  model?: string;
  /** The parts' field that puts them in order; unsaid, the order they were added in. */
  order?: { field: string; descending?: true };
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

/**
 * The fields of a model that a screen's `text`, `picture` and `sound` may name, and the ones taken
 * when they are unsaid (only a single one is); and the fields that may order parts.
 */
export function screenFields(model: ModelIR) {
  const of = (types: ScalarType[]) => model.fields.filter((f) => scalar(f, ...types));
  const pictures = of(["picture"]);
  const sounds = model.fields.filter(isSound);
  return {
    text: { may: of(TEXTS), unsaid: of(["text", "markdown"]) },
    picture: { may: pictures, unsaid: pictures },
    sound: { may: sounds, unsaid: sounds },
    order: of(ORDERS).filter((f) => !f.formula),
  };
}

/** What both keys say alike, read from the entries under one of them. */
interface Said {
  ctx: ParseContext;
  /** The key and its page, as a message names them. */
  what: string;
  /** One screen, as a message names it: a part, or a record. */
  one: string;
  has(key: ReadKey): boolean;
  at(key: ReadKey): ParsedNode | undefined;
}
const saying = (
  ctx: ParseContext,
  entries: ReturnType<typeof checkKeys>,
  what: string,
  one: string,
): Said => ({
  ctx,
  what,
  one,
  has: (key) => entries.some((e) => e.key === key),
  at: (key) => entries.find((e) => e.key === key)?.value ?? undefined,
});

/** How the screens turn, how the view opens, and what it does with the device's screen. */
function readTurning({ ctx, what, one, has, at }: Said) {
  const read = {
    turn: "hand" as (typeof READ_TURNS)[number],
    seconds: READ_SECONDS.unsaid as number,
    opens: "button" as (typeof READ_OPENS)[number],
    fade: false,
    awake: true,
  };
  const word = <T extends string>(key: ReadKey, values: readonly T[]): T | undefined => {
    if (!has(key)) return undefined;
    const value = readString(ctx, at(key) ?? null, `"${key}" of ${what}`);
    if (value === undefined || (values as readonly string[]).includes(value)) return value as T;
    ctx.error(
      at(key),
      "invalid-value",
      `"${key}" of ${what} is ${values.length > 2 ? `${values.slice(0, -1).join(", ")} or ${values.at(-1)}` : values.join(" or ")}.`,
    );
    return undefined;
  };
  read.turn = word("turn", READ_TURNS) ?? read.turn;
  read.opens = word("opens", READ_OPENS) ?? read.opens;
  for (const key of ["fade", "awake"] as const)
    if (has(key)) read[key] = readBoolean(ctx, at(key) ?? null, `"${key}" of ${what}`) ?? read[key];
  if (has("seconds")) {
    const seconds = readNumber(ctx, at("seconds") ?? null, `"seconds" of ${what}`);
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
        `"seconds" of ${what} is how long a ${one} stays when the ${one}s turn by themselves: write "turn: timed" too.`,
      );
  }
  return read;
}

/** What one screen shows and plays of a model's record: the field named, none for false, else the one of the kind. */
function readShown(
  { ctx, what, one, has, at }: Said,
  target: ModelIR,
  whole: ParsedNode | null,
): Pick<ListReadIR, "text" | "picture" | "sound"> {
  const fields = screenFields(target);
  const shown = (key: "text" | "picture" | "sound", types: string) => {
    const node = at(key);
    if (has(key)) {
      if (isScalar(node) && node.value === false) return undefined;
      const name = isScalar(node) && typeof node.value === "string" ? node.value : undefined;
      const found = fields[key].may.find((f) => f.name === name);
      const there = target.fields.some((f) => f.name === name);
      const may = fields[key].may.map((f) => f.name);
      if (!found)
        ctx.error(
          node,
          name !== undefined && !there ? "unknown-field" : "invalid-value",
          `"${key}" of ${what} is a ${types} field of ${target.name}, or false for no ${key}.`,
          name === undefined ? undefined : didYouMean(name, may),
          name === undefined || there
            ? undefined
            : plainly(plainMissingIn(target.name, "field", name, may)),
        );
      return found?.name;
    }
    const found = fields[key].unsaid;
    if (found.length > 1)
      ctx.error(
        whole,
        "invalid-value",
        `${target.name} has ${found.length} fields that could be the ${key} of a ${one} (${found.map((f) => f.name).join(", ")}): say which with "${key}" in ${what}, or "${key}: false" for none.`,
      );
    return found[0]?.name;
  };
  const errors = ctx.diagnostics.length;
  const text = shown("text", "string, text or markdown");
  const picture = shown("picture", "picture");
  if (!text && !picture && ctx.diagnostics.length === errors)
    ctx.error(
      whole,
      "invalid-value",
      `A ${one} of ${what} would have nothing to show: ${target.name} needs a text or a picture field, named with "text" or "picture".`,
    );
  const before = ctx.diagnostics.length;
  const sound = shown("sound", "sound");
  const turn = at("turn");
  if (!sound && ctx.diagnostics.length === before && isScalar(turn) && turn.value === "sound")
    ctx.error(
      turn,
      "invalid-value",
      has("sound")
        ? `"turn: sound" of ${what} turns a ${one} when its sound has ended, and "sound: false" says there is none.`
        : `"turn: sound" of ${what} turns a ${one} when its sound has ended: ${target.name} has no sound field.`,
    );
  return {
    ...(text ? { text } : {}),
    ...(picture ? { picture } : {}),
    ...(sound ? { sound } : {}),
  };
}

/** `table.read`: the list's records, in the list's own order, filters and search. */
export function readListReading(
  ctx: ParseContext,
  node: ParsedNode | null,
  model: ModelIR | undefined,
  where: string,
): ListReadIR | undefined {
  const what = `"read" of the table of ${where}`;
  if (!model) {
    ctx.error(node, "invalid-value", `${what} is for a page that lists a model's records.`);
    return undefined;
  }
  // `read: true` leaves every key unsaid.
  const short = isScalar(node) && node.value === true;
  if (isScalar(node) && !short) {
    ctx.error(node, "invalid-value", `${what} is true, or what a record shows: { text: … }.`);
    return undefined;
  }
  const entries = short
    ? []
    : checkKeys(ctx, mapEntries(ctx, node, what) ?? [], what, { allowed: [...LIST_READ_KEYS] });
  const said = saying(ctx, entries, what, "record");
  return {
    ...readShown(said, model, node),
    ...readTurning(said),
    said: LIST_READ_KEYS.filter(said.has),
  };
}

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
  const said = saying(ctx, entries, what, "part");
  const { at, has } = said;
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
      ...missingIn(
        model?.name ?? "The page",
        "list",
        parts,
        lists.map((f) => f.name),
      ),
    );
    return undefined;
  }

  const read: ReadIR = {
    parts,
    ...readTurning(said),
    said: short ? ["parts"] : READ_KEYS.filter(has),
  };
  if (field.type.kind !== "relation") {
    for (const key of ["order", "text", "picture", "sound"] as const)
      if (has(key))
        ctx.error(
          at(key),
          "invalid-value",
          `"${key}" of ${what} is for a list of records: "${parts}" holds pictures, which have an order of their own and no text or sound.`,
        );
    if (read.turn === "sound")
      ctx.error(
        at("turn"),
        "invalid-value",
        `"turn: sound" of ${what} is for a list of records: "${parts}" holds pictures, which have no sound.`,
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
    const orders = screenFields(target).order;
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
  Object.assign(read, readShown(said, target, partsAt));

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
      `Visitors may read only some ${model.name} records, but every ${target.name}: the parts of ${article(model.name)} they may not read can be read by other ways into the app.`,
      `Give ${target.name} a "where" of its own under "public: read" in smithable.auth.yml.`,
    );
  return read;
}
