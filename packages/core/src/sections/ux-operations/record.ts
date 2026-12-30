// The ux file's record operations (../ux-operations.ts): a record page's name lines, lists,
// pictures, summary, emphasis and what comes first.

import type { YamlValue } from "../../edit.js";
import { isSound, type SpecIR } from "../../ir.js";
import { type Operation, OperationError, refTo } from "../../operation.js";
import { pageModel } from "../../patterns.js";
import { called, noSuch } from "../../plain.js";
import { SUMMARY_PARTS } from "../../record-emphasis.js";
import {
  LIST_READ_KEYS,
  READ_KEYS,
  READ_OPENS,
  READ_SECONDS,
  READ_TURNS,
  type ReadKey,
} from "../../ux/read.js";
import { UX_CAPABILITIES } from "../../ux-capabilities.js";
import { partText, readNamePart } from "../name-parts.js";

/** No detail parts: none given, or the one word "none". */
const noDetail = (detail?: string[]) =>
  !detail?.length || (detail.length === 1 && detail[0] === "none");

export const setRecordLines: Operation<{ page: string; subtitle?: string; detail?: string[] }> = {
  name: "setRecordLines",
  summary:
    'What a page shows under a record\'s name on cards and in pickers (docs/design/record-names.md §3): a subtitle and detail parts, each a field, a reference or a field one reference away; "none" takes the subtitle away, an empty detail list the details.',
  sets: ["smithable.ux.yml:pages.*.record.subtitle", "smithable.ux.yml:pages.*.record.detail"],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      subtitle: {
        type: "string",
        description: 'The line under the name, e.g. instructor.name; "none" removes it.',
      },
      detail: {
        type: "array",
        items: { type: "string" },
        description:
          "Smaller parts after it, e.g. classType.level capacity; none (or no parts) removes them.",
      },
    },
  },
  positional: ["page", "subtitle"],
  describe: ({ page, subtitle, detail }) =>
    subtitle === "none" && noDetail(detail)
      ? `Show only the name on the ${page} page's records`
      : `Under a record's name on the ${page} page, show ${[subtitle && subtitle !== "none" ? subtitle : "", ...(noDetail(detail) ? [] : (detail ?? []))].filter(Boolean).join(", ")}`,
  destructive: () => false,
  apply(editors, { page, subtitle, detail }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    if (!found) throw noSuch("page", page, ir);
    const model = ir.models.find((m) => m.name === pageModel(found));
    if (!model) throw new OperationError(`The ${page} page shows no records to name.`);
    if (subtitle === undefined && detail === undefined)
      throw new OperationError("Say what to show: a subtitle, detail parts, or none.");
    const check = (text: string) => {
      const read = readNamePart(text, model, ir.models);
      if ("problem" in read)
        throw new OperationError(`${read.problem}${read.hint ? ` ${read.hint}` : ""}`, {
          plain: read.plain,
        });
      return partText(read.part);
    };
    if (subtitle !== undefined)
      editors.ux.put(
        ["pages", page, "record", "subtitle"],
        subtitle === "none" ? undefined : check(subtitle),
        { prune: 0 },
      );
    if (detail !== undefined) {
      const parts = noDetail(detail) ? undefined : detail.map(check);
      const line =
        subtitle === undefined ? editors.ux.get(["pages", page, "record", "subtitle"]) : subtitle;
      const twice = parts?.find((p, i) => parts.indexOf(p) !== i || p === line);
      if (twice) throw new OperationError(`The ${page} page would show ${twice} twice.`);
      editors.ux.put(["pages", page, "record", "detail"], parts, { prune: 0 });
    }
    return [];
  },
};

export const setRecordList: Operation<{
  page: string;
  field: string;
  look: "thread" | "table" | "inline";
}> = {
  name: "setRecordList",
  summary:
    "Show a list of related records on a page's record as a table (the default), a thread (a conversation with a reply box) or inline (rows edited in place, each saved on its own). The last thread shown as a table or inline takes record.first with it.",
  sets: ["smithable.ux.yml:pages.*.record.lists", "smithable.ux.yml:pages.*.record.lists.*"],
  schema: {
    type: "object",
    required: ["page", "field", "look"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      field: refTo({ ref: "field", page: "page", label: "List" }),
      look: { enum: UX_CAPABILITIES.recordList.values, description: "table, thread or inline." },
    },
  },
  positional: ["page", "field", "look"],
  describe: ({ page, field, look }) =>
    look === "thread"
      ? `Show ${field} on the ${page} page's records as a conversation`
      : look === "inline"
        ? `Edit ${field} in place on the ${page} page's records`
        : `Show ${field} on the ${page} page's records as a table`,
  destructive: () => false,
  apply(editors, { page, field, look }, ir) {
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    // A table is the default: setting it takes the key away, and an empty record block with it.
    editors.ux.put(["pages", page, "record", "lists", field], look === "table" ? undefined : look, {
      prune: 0,
    });
    // A page that led with its thread leads with its form once no thread is left (A 215 (10)):
    // `first: thread` goes, since the file would not be valid with it. An explicit `first: form`
    // stays; it may mask a theme's default.
    const lists = ["pages", page, "record", "lists"];
    const first = ["pages", page, "record", "first"];
    if (
      editors.ux.has(first) &&
      editors.ux.get(first) === "thread" &&
      !Object.values(editors.ux.has(lists) ? (editors.ux.get(lists) as object) : {}).includes(
        "thread",
      )
    )
      editors.ux.put(first, undefined, { prune: 0 });
    return [];
  },
};

export const setRecordPictures: Operation<{
  page: string;
  look: "aside" | "top" | "none" | "inherit";
}> = {
  name: "setRecordPictures",
  sets: ["smithable.ux.yml:pages.*.record.pictures"],
  summary:
    "Show a record's pictures large on its view: aside (beside the fields), top (across the top, with a strip to switch them) or none (among the fields, the default). none keeps an explicit choice; inherit leaves it to the theme.",
  schema: {
    type: "object",
    required: ["page", "look"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      look: {
        enum: [...UX_CAPABILITIES.recordPictures.values, "inherit"],
        description: "aside, top, none, or inherit.",
      },
    },
  },
  positional: ["page", "look"],
  describe: ({ page, look }) =>
    look === "inherit"
      ? `Inherit the record picture presentation of ${page} from its theme`
      : look === "none"
        ? `Show the ${page} page's pictures among the fields`
        : `Show the ${page} page's pictures ${look === "aside" ? "beside the fields" : "across the top"}`,
  destructive: () => false,
  apply(editors, { page, look }, ir) {
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    editors.ux.put(["pages", page, "record", "pictures"], look === "inherit" ? undefined : look, {
      prune: 0,
    });
    return [];
  },
};

export const setRecordSummary: Operation<{
  page: string;
  place: "header" | "aside";
  look: "summary" | "none" | "inherit";
}> = {
  name: "setRecordSummary",
  summary:
    "Show a record's summary (its status, its amount, its key dates) in the title row (header) or in a panel beside the form (aside); none takes it away as an explicit choice, inherit leaves it to the theme.",
  sets: ["smithable.ux.yml:pages.*.record.header", "smithable.ux.yml:pages.*.form.aside"],
  schema: {
    type: "object",
    required: ["page", "place", "look"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      place: { enum: ["header", "aside"], description: "header or aside." },
      look: {
        enum: [...UX_CAPABILITIES.recordHeader.values, "inherit"],
        description: "summary, none, or inherit.",
      },
    },
  },
  positional: ["page", "place", "look"],
  describe: ({ page, place, look }) =>
    look === "inherit"
      ? `Inherit the record summary of ${page} from its theme`
      : look === "none"
        ? `No summary ${place === "header" ? "in the title row" : "beside the form"} of the ${page} page's records`
        : `A summary ${place === "header" ? "in the title row" : "beside the form"} of the ${page} page's records`,
  destructive: () => false,
  apply(editors, { page, place, look }, ir) {
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    // Keep an explicit none distinct from inheriting a theme default.
    editors.ux.put(
      ["pages", page, place === "header" ? "record" : "form", place],
      look === "inherit" ? undefined : look,
      { prune: 0 },
    );
    return [];
  },
};

export const setRecordEmphasis: Operation<{
  page: string;
  part: "status" | "amount" | "dates";
  fields?: string[];
}> = {
  name: "setRecordEmphasis",
  summary:
    "Select summary fields: one status or money amount, up to two dates; an empty list shows none, omitted fields restore automatic selection.",
  sets: [
    "smithable.ux.yml:pages.*.record.summary.status",
    "smithable.ux.yml:pages.*.record.summary.amount",
    "smithable.ux.yml:pages.*.record.summary.dates",
  ],
  schema: {
    type: "object",
    required: ["page", "part"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      part: { enum: SUMMARY_PARTS },
      fields: refTo({ ref: "field", page: "page", label: "Summary fields" }, { maxItems: 2 }, true),
    },
  },
  positional: ["page", "part", "...fields"],
  describe: ({ page, part, fields }) =>
    fields === undefined
      ? `Use automatic summary ${part} on ${page}`
      : fields.length
        ? `Summarize ${fields.join(", ")} as ${part} on ${page}`
        : `Show no summary ${part} on ${page}`,
  destructive: () => false,
  apply({ ux }, { page, part, fields }, ir) {
    const found = ir.pages.find((p) => p.id === page);
    const message = `A summary needs a record page; ${page} has no model.`;
    if (!found) throw noSuch("page", page, ir, message);
    if (!pageModel(found))
      throw new OperationError(message, {
        plain: `${called(page)} shows no records to sum up. Choose a page that does.`,
      });
    const path = ["pages", page, "record", "summary", part];
    ux.put(path, fields, { prune: 0 });
    return [];
  },
};

export const setRecordFirst: Operation<{ page: string; first: "form" | "thread" | "inherit" }> = {
  name: "setRecordFirst",
  sets: ["smithable.ux.yml:pages.*.record.first"],
  summary:
    "What a record page shows first: its form (the default), or its conversation (a list shown as a thread) before the form. form keeps an explicit choice; inherit leaves it to the theme.",
  schema: {
    type: "object",
    required: ["page", "first"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      first: {
        enum: [...UX_CAPABILITIES.recordFirst.values, "inherit"],
        description: "form, thread, or inherit.",
      },
    },
  },
  positional: ["page", "first"],
  describe: ({ page, first }) =>
    first === "inherit"
      ? `Inherit the record opening of ${page} from its theme`
      : first === "thread"
        ? `The ${page} page's records lead with their conversation`
        : `The ${page} page's records lead with their form`,
  destructive: () => false,
  apply(editors, { page, first }, ir) {
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    // Keep an explicit form opening distinct from inheritance.
    editors.ux.put(["pages", page, "record", "first"], first === "inherit" ? undefined : first, {
      prune: 0,
    });
    return [];
  },
};

/** A yes/no option that an empty value sets back to its default. */
const yesNo = (description: string) => ({
  type: ["boolean", "string"],
  enum: [true, false, "true", "false", ""],
  description,
});

/** What setRecordRead and setListRead take alike. */
type ReadArgs = {
  page: string;
  text?: string;
  noText?: boolean;
  picture?: string;
  noPicture?: boolean;
  sound?: string;
  noSound?: boolean;
  turn?: string;
  seconds?: number | string;
  opens?: string;
  fade?: boolean | string;
  awake?: boolean | string;
  off?: boolean;
};
type RecordReadArgs = ReadArgs & { parts?: string; order?: string };
type SaidRead = Partial<Record<ReadKey, YamlValue>>;

/** The options both take, for one screen named `one`: a part, or a record. */
const turningOptions = (one: string, stays: string) => ({
  turn: {
    enum: [...READ_TURNS, ""],
    description: `hand (the default); timed: the view offers Play too; or sound: a ${one} turns when its sound has ended.`,
  },
  seconds: {
    type: ["integer", "string"],
    description: `How long a ${one} stays with turn timed: ${READ_SECONDS.min} to ${READ_SECONDS.max}, ${READ_SECONDS.unsaid} unsaid.`,
  },
  opens: {
    enum: [...READ_OPENS, ""],
    description: `button (the default), or page: the page opens in the view for whoever may not ${stays}.`,
  },
  fade: yesNo("Whether the view offers to go dark when nobody touches it; false unsaid."),
  awake: yesNo("Whether the screen is kept on while someone reads; true unsaid."),
  off: { type: "boolean", description: "Take the reading view away." },
});

/** Whether the view goes (`--off`, alone), and a field named beside its own "none" refused. */
function readOff(args: ReadArgs): boolean {
  const options = Object.entries(args).filter(
    ([key, value]) => key !== "page" && key !== "off" && value !== undefined && value !== false,
  );
  if (args.off && options.length)
    throw new OperationError("--off takes the whole view away: give no other option with it.");
  for (const [named, none] of [
    ["text", "noText"],
    ["picture", "noPicture"],
    ["sound", "noSound"],
  ] as const)
    if (args[named] !== undefined && args[none])
      throw new OperationError(`Give a ${named} field or no ${named}, not both.`);
  return args.off === true;
}

/** Puts one key: left out it stays, and an empty one goes back to its default. */
function say(next: SaidRead, key: ReadKey, value: YamlValue | undefined): void {
  if (value === undefined) return;
  if (value === "") delete next[key];
  else next[key] = value;
}

/** Puts the options both take into what the file says. */
function sayRead(next: SaidRead, args: ReadArgs): void {
  say(next, "text", args.noText ? false : args.text);
  say(next, "picture", args.noPicture ? false : args.picture);
  say(next, "sound", args.noSound ? false : args.sound);
  say(next, "turn", args.turn);
  const seconds = args.seconds;
  if (typeof seconds === "string" && seconds !== "" && !/^\d+$/.test(seconds))
    throw new OperationError(`"seconds" is a whole number, e.g. ${READ_SECONDS.unsaid}.`);
  say(next, "seconds", typeof seconds === "string" && seconds !== "" ? Number(seconds) : seconds);
  // The pace goes with the turning it is for.
  if (next.turn !== "timed" && seconds === undefined) delete next.seconds;
  // So does turning by a sound that is taken away.
  if (next.sound === false && next.turn === "sound" && args.turn === undefined) delete next.turn;
  say(next, "opens", args.opens);
  for (const key of ["fade", "awake"] as const) {
    const value = args[key];
    say(next, key, value === "true" ? true : value === "false" ? false : value);
  }
}

/** Whether a page's record has parts with a sound of their own. */
function soundIn(ir: SpecIR, page: string, parts: YamlValue | undefined): boolean {
  const found = ir.pages.find((p) => p.id === page);
  const type = ir.models
    .find((m) => found && m.name === pageModel(found))
    ?.fields.find((f) => f.name === parts)?.type;
  const target = type?.kind === "relation" && ir.models.find((m) => m.name === type.model);
  return Boolean(target && target.fields.some(isSound));
}

export const setRecordRead: Operation<RecordReadArgs> = {
  name: "setRecordRead",
  summary:
    "Let a record's parts be read one at a time, each filling the window: a recipe's steps, a tour's stops, a record's pictures. An option left out stays as it is, an empty one goes back to its default; --off takes the view away.",
  sets: [
    "smithable.ux.yml:pages.*.record.read",
    ...READ_KEYS.map((key) => `smithable.ux.yml:pages.*.record.read.${key}`),
  ],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      parts: refTo({ ref: "field", page: "page", label: "Parts" }),
      order: {
        type: "string",
        description:
          "The parts' number, date or date-time field that orders them, e.g. place, or -place for the largest first; unsaid, the order they were added in.",
      },
      text: {
        type: "string",
        description: "The parts' text field; unsaid, their one text or markdown field.",
      },
      noText: { type: "boolean", description: "Parts without a text." },
      picture: {
        type: "string",
        description: "The parts' picture field; unsaid, their one picture field.",
      },
      noPicture: { type: "boolean", description: "Parts without a picture." },
      sound: {
        type: "string",
        description: "The parts' sound field; unsaid, their one sound field.",
      },
      noSound: { type: "boolean", description: "Parts without a sound." },
      ...turningOptions("part", "change the record"),
    },
  },
  positional: ["page", "parts"],
  describe: ({ page, parts, off }) =>
    off
      ? `Take the reading view off the ${page} page's records`
      : parts
        ? `Let the ${page} page's records be read one of their ${parts} at a time`
        : `Change how the ${page} page's records are read`,
  destructive: () => false,
  apply(editors, args, ir) {
    const { page, parts } = args;
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    const at = ["pages", page, "record", "read"];
    if (readOff(args)) {
      editors.ux.put(at, undefined, { prune: 0 });
      return [];
    }
    const now = editors.ux.has(at) ? editors.ux.get(at) : undefined;
    const before: SaidRead =
      typeof now === "string" ? { parts: now } : ((now as object | undefined) ?? {});
    if (!parts && before.parts === undefined)
      throw new OperationError(
        `The records of ${page} have no reading view yet: name the list whose records are the parts.`,
      );
    const next = { ...before };
    // Other parts have other fields: what named the earlier ones' goes with them.
    if (parts && before.parts !== undefined && parts !== before.parts)
      for (const key of ["order", "text", "picture", "sound"] as const) delete next[key];
    // And a turn by the sound, where the new ones have none.
    if (next.turn === "sound" && !soundIn(ir, page, parts ?? next.parts)) delete next.turn;
    say(next, "parts", parts);
    say(next, "order", args.order);
    sayRead(next, args);
    const keys = READ_KEYS.filter((key) => next[key] !== undefined);
    if (now === undefined || typeof now === "string") {
      // `read: steps` says it all when nothing else is said.
      const value =
        keys.length === 1
          ? (next.parts as string)
          : Object.fromEntries(keys.map((key) => [key, next[key] as YamlValue]));
      editors.ux.put(at, value, { prune: 0 });
    } else
      for (const key of READ_KEYS)
        if (next[key] !== before[key]) editors.ux.put([...at, key], next[key], { prune: 0 });
    return [];
  },
};

export const setListRead: Operation<ReadArgs> = {
  name: "setListRead",
  summary:
    "Let a list's records be read one after another, each filling the window, in the list's own order and filters: a picture a day, a deck of exercises. An option left out stays as it is, an empty one goes back to its default, and --off takes the view away.",
  sets: [
    "smithable.ux.yml:pages.*.table.read",
    ...LIST_READ_KEYS.map((key) => `smithable.ux.yml:pages.*.table.read.${key}`),
  ],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Page" }),
      text: refTo({ ref: "field", page: "page", label: "Text" }),
      noText: { type: "boolean", description: "Records without a text." },
      picture: refTo({ ref: "field", page: "page", label: "Picture" }),
      noPicture: { type: "boolean", description: "Records without a picture." },
      sound: refTo({ ref: "field", page: "page", label: "Sound" }),
      noSound: { type: "boolean", description: "Records without a sound." },
      ...turningOptions("record", "add to the list"),
    },
  },
  positional: ["page"],
  describe: ({ page, off }) =>
    off
      ? `Take the reading view off the ${page} list`
      : `Let the ${page} list be read one record at a time`,
  destructive: () => false,
  apply(editors, args, ir) {
    const { page } = args;
    if (!ir.pages.some((p) => p.id === page)) throw noSuch("page", page, ir);
    const at = ["pages", page, "table", "read"];
    if (readOff(args)) {
      editors.ux.put(at, undefined, { prune: 0 });
      return [];
    }
    const now = editors.ux.has(at) ? editors.ux.get(at) : undefined;
    const before: SaidRead = typeof now === "object" && now !== null ? (now as SaidRead) : {};
    const next = { ...before };
    sayRead(next, args);
    const keys = LIST_READ_KEYS.filter((key) => next[key] !== undefined);
    if (!keys.length) editors.ux.put(at, true, { prune: 0 });
    else if (before === now)
      for (const key of LIST_READ_KEYS) {
        if (next[key] !== before[key]) editors.ux.put([...at, key], next[key], { prune: 0 });
      }
    else
      editors.ux.put(at, Object.fromEntries(keys.map((key) => [key, next[key] as YamlValue])), {
        prune: 0,
      });
    return [];
  },
};
