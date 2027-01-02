// The operations of the pages whose parts the spec names (../page-operations.ts): calendar,
// articles and order pages, added and their parts set.

import { rightsText, signUpRights } from "../../access.js";
import { validateAuth } from "../../auth.js";
import type { YamlEditor, YamlValue } from "../../edit.js";
import type { PageIR } from "../../ir.js";
import { humanize, plural } from "../../naming.js";
import { OPENING_FIELDS, openingModel } from "../../opening-model.js";
import {
  type AnyOperation,
  type Note,
  type Operation,
  OperationError,
  refTo,
} from "../../operation.js";
import { noSuch, taken } from "../../plain.js";
import { withLong } from "../model-operations/field-rules.js";
import { fieldPath } from "../model-operations/shared.js";
import { MODEL_NAME_PATTERN, NAME_PATTERN, nameRule } from "../names.js";
import { hoursArg } from "../schedule-operations.js";
import { addToMainMenu } from "./shared.js";

const addCalendarPage: Operation<{ page: string; model: string; starts?: string }> = {
  name: "addCalendarPage",
  summary:
    "Add a page showing a model's records in a week or month calendar, placed by a date or date-time field; it goes in the main menu.",
  sets: [
    "smithable.yml:pages.*",
    "smithable.yml:pages.*.calendar",
    "smithable.yml:pages.*.calendar.model",
    "smithable.yml:pages.*.calendar.starts",
  ],
  schema: {
    type: "object",
    required: ["page", "model"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. schedule." },
      model: refTo({ ref: "model", label: "Kind of record" }),
      starts: refTo(
        { ref: "field", model: "model", label: "Placed by" },
        { description: "Needed when the model has more than one date field." },
      ),
    },
  },
  positional: ["page", "model", "starts"],
  describe: ({ page, model }) => `Add calendar page ${page} for ${model}`,
  destructive: () => false,
  apply({ spec }, { page, model, starts }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page)) throw taken("page", page);
    if (!ir.models.some((m) => m.name === model)) throw noSuch("model", model, ir);
    spec.add(["pages"], page, { calendar: starts ? { model, starts } : model });
    addToMainMenu(spec, page);
    return [];
  },
};

const addOrderPage: Operation<{
  page: string;
  from: string;
  into: string;
  ask?: string[];
  route?: string;
}> = {
  name: "addOrderPage",
  summary:
    "Add a page where visitors choose records of one model (dishes) and send them as one order of another (with its lines and a number counting up); it is not in the menu.",
  sets: [
    "smithable.yml:pages.*",
    "smithable.yml:pages.*.route",
    "smithable.yml:pages.*.order",
    "smithable.yml:pages.*.order.from",
    "smithable.yml:pages.*.order.into",
    "smithable.yml:pages.*.order.ask",
  ],
  schema: {
    type: "object",
    required: ["page", "from", "into"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. menu." },
      from: refTo({ ref: "model", label: "Chosen from" }),
      into: refTo({ ref: "model", label: "An order is" }),
      ask: {
        type: "array",
        items: { type: "string" },
        description:
          "The order's fields the customer fills, in order, e.g. [name, phone, wanted, note].",
      },
      route: { type: "string", description: "Its address, e.g. / for the home page." },
    },
  },
  positional: ["page", "from", "into"],
  describe: ({ page, from, into }) => `Add order page ${page}: ${from} into ${into}`,
  destructive: () => false,
  apply({ spec }, { page, from, into, ask, route }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page)) throw taken("page", page);
    for (const model of [from, into])
      if (!ir.models.some((m) => m.name === model)) throw noSuch("model", model, ir);
    // What the models lack (a price, a list of lines, a number) validation says in words.
    spec.add(["pages"], page, {
      ...(route ? { route } : {}),
      order: { from, into, ...(ask?.length ? { ask } : {}) },
    });
    return [];
  },
};

const addArticlesPage: Operation<{ page: string; model: string }> = {
  name: "addArticlesPage",
  summary:
    "Add a page showing a model's records as articles (a blog or news): a list, and a page per article; it goes in the main menu.",
  sets: ["smithable.yml:pages.*", "smithable.yml:pages.*.articles"],
  schema: {
    type: "object",
    required: ["page", "model"],
    additionalProperties: false,
    properties: {
      page: { type: "string", description: "Page name, e.g. blog." },
      model: refTo({ ref: "model", label: "Kind of record" }),
    },
  },
  positional: ["page", "model"],
  describe: ({ page, model }) => `Add articles page ${page} for ${model}`,
  destructive: () => false,
  apply({ spec }, { page, model }, ir) {
    if (!NAME_PATTERN.test(page)) throw new OperationError(nameRule("page", page));
    if (ir.pages.some((p) => p.id === page)) throw taken("page", page);
    if (!ir.models.some((m) => m.name === model)) throw noSuch("model", model, ir);
    // The long form names nothing the reader cannot infer: validation says what is missing.
    spec.add(["pages"], page, { articles: model });
    addToMainMenu(spec, page);
    return [];
  },
};

/**
 * Changes the parts of a page kind written as a model alone or in its long form (calendar,
 * articles, order): each part given is written, an undefined one removed; a long form left with
 * its model alone goes back to the short one when `short` says it has one.
 */
function setParts(
  spec: YamlEditor,
  page: PageIR,
  key: string,
  parts: Record<string, YamlValue | undefined>,
  short: boolean,
): void {
  const path = ["pages", page.id, key];
  const written = spec.get(path);
  const long: Record<string, YamlValue> =
    typeof written === "string"
      ? { model: written }
      : { ...((written ?? {}) as Record<string, YamlValue>) };
  for (const [part, value] of Object.entries(parts)) {
    if (value === undefined) delete long[part];
    else long[part] = value;
  }
  const keys = Object.keys(long);
  if (short && keys.length === 1 && keys[0] === "model") spec.set(path, long.model as YamlValue);
  else if (typeof written === "string" || written == null) spec.set(path, long);
  else for (const [part, value] of Object.entries(parts)) spec.put([...path, part], value);
}

/** The page of this kind, or a refusal naming the kind. */
function pageOfKind(ir: { pages: PageIR[] }, page: string, kind: string, what: string): PageIR {
  const found = ir.pages.find((p) => p.id === page);
  if (!found) throw noSuch("page", page, ir);
  if (found.pattern.kind !== kind)
    throw new OperationError(`${page} is a ${found.pattern.kind} page, not ${what}.`);
  return found;
}

/** "" or "none" given for a part that may be removed: undefined (removed), else the value. */
const orRemoved = (value: string | undefined, removes: string[]) =>
  value === undefined ? null : removes.includes(value) ? undefined : value;

/** The parts given (null is "not given"), without those not given. */
function given(parts: Record<string, YamlValue | undefined | null>) {
  return Object.fromEntries(Object.entries(parts).filter(([, v]) => v !== null)) as Record<
    string,
    YamlValue | undefined
  >;
}

const setCalendar: Operation<{
  page: string;
  starts?: string;
  ends?: string;
  duration?: string;
  title?: string;
}> = {
  name: "setCalendar",
  summary:
    "Change what a calendar page reads from its records: the field that places them (starts), the one that ends them (ends) or their length in minutes (duration), and what a block says (title). none removes one, so it is inferred again.",
  sets: [
    "smithable.yml:pages.*.calendar",
    "smithable.yml:pages.*.calendar.model",
    "smithable.yml:pages.*.calendar.starts",
    "smithable.yml:pages.*.calendar.ends",
    "smithable.yml:pages.*.calendar.duration",
    "smithable.yml:pages.*.calendar.title",
  ],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Calendar page" }),
      starts: { type: "string", description: "The date or date-time field that places a record." },
      ends: {
        type: "string",
        description: "A field of the same kind where a record ends; not with duration.",
      },
      duration: {
        type: "string",
        description:
          "A whole-number field of minutes, or one reference away, e.g. classType.durationMinutes; not with ends.",
      },
      title: {
        type: "string",
        description: "What a block says: a field, or a reference (its record's title).",
      },
    },
  },
  positional: ["page"],
  describe: ({ page }) => `Change what the ${page} calendar reads`,
  destructive: () => false,
  apply({ spec }, { page, starts, ends, duration, title }, ir) {
    const found = pageOfKind(ir, page, "calendar", "a calendar");
    const parts = given({
      starts: orRemoved(starts, ["none", ""]),
      ends: orRemoved(ends, ["none", ""]),
      duration: orRemoved(duration, ["none", ""]),
      title: orRemoved(title, ["none", ""]),
    });
    if (!Object.keys(parts).length)
      throw new OperationError("Say what to change: --starts, --ends, --duration or --title.");
    if (parts.ends && parts.duration)
      throw new OperationError("A record's length is its end or its duration: one of them.");
    // The other way of giving a length goes when one is given.
    if (parts.ends) parts.duration = undefined;
    if (parts.duration) parts.ends = undefined;
    setParts(spec, found, "calendar", parts, true);
    return [];
  },
};

const ARTICLE_PARTS = ["title", "body", "picture", "date", "address", "summary", "author"] as const;

const setArticles: Operation<
  { page: string } & Partial<Record<(typeof ARTICLE_PARTS)[number], string>>
> = {
  name: "setArticles",
  summary:
    "Name the fields an articles page reads, when the inferred ones are not the right ones: title, body, picture, date, address, summary, author. none leaves an optional part out (picture, date, address, summary, author), inference off; an empty value removes the name, so the part is inferred again.",
  sets: [
    "smithable.yml:pages.*.articles",
    "smithable.yml:pages.*.articles.model",
    ...ARTICLE_PARTS.map((p) => `smithable.yml:pages.*.articles.${p}`),
  ],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Articles page" }),
      title: { type: "string", description: "A string field, the article's heading." },
      body: { type: "string", description: "A markdown field, the article itself." },
      picture: { type: "string", description: "A picture field." },
      date: { type: "string", description: "A date or date-time field: newest first." },
      address: {
        type: "string",
        description: "A unique string field, the article's address (/blog/<address>).",
      },
      summary: { type: "string", description: "A text or string field, shown in the list." },
      author: { type: "string", description: "A field that refers to a User." },
    },
  },
  positional: ["page"],
  describe: ({ page }) => `Change what the ${page} articles read`,
  destructive: () => false,
  apply({ spec }, args, ir) {
    const found = pageOfKind(ir, args.page, "articles", "an articles page");
    const parts = given(
      // none is written for an optional part, so its inference stays off (T2721); title and body
      // are required, so there none, like an empty value, infers them again.
      Object.fromEntries(
        ARTICLE_PARTS.map((p) => [
          p,
          orRemoved(args[p], p === "title" || p === "body" ? ["none", ""] : [""]),
        ]),
      ),
    );
    if (!Object.keys(parts).length)
      throw new OperationError(
        `Say what to change: ${ARTICLE_PARTS.map((p) => `--${p}`).join(", ")}.`,
      );
    setParts(spec, found, "articles", parts, true);
    return [];
  },
};

const setOrder: Operation<{
  page: string;
  price?: string;
  available?: string;
  quantity?: string;
  opening?: string;
  hours?: string | Record<string, string | string[]>;
  lead?: number;
  wanted?: string;
  group?: string;
}> = {
  name: "setOrder",
  summary:
    "Change an order page: which field of what is chosen is its price and which says it can be ordered (available), which field of a line is how many (quantity), when orders are taken (hours), the days or hours staff close or open it beside those and what customers then read (opening: until it names a model, no record of a closed day stops an order), the minutes from now to the earliest wanted time (lead) and which field that time is (wanted), and the choice field the records are shown under (group).",
  sets: [
    "smithable.yml:pages.*.order.price",
    "smithable.yml:pages.*.order.available",
    "smithable.yml:pages.*.order.quantity",
    "smithable.yml:pages.*.order.opening",
    "smithable.yml:models.*",
    "smithable.yml:models.*.fields.*.default",
    "smithable.auth.yml:public.read",
    "smithable.yml:pages.*.order.hours",
    "smithable.yml:pages.*.order.hours.*",
    "smithable.yml:pages.*.order.hours.*.*",
    "smithable.yml:pages.*.order.lead",
    "smithable.yml:pages.*.order.wanted",
    "smithable.yml:pages.*.order.group",
  ],
  schema: {
    type: "object",
    required: ["page"],
    additionalProperties: false,
    properties: {
      page: refTo({ ref: "page", label: "Order page" }),
      price: {
        type: "string",
        description: 'The money field of what is chosen that is its price; "" infers it again.',
      },
      available: {
        type: "string",
        description:
          'The yes/no field of what is chosen that says it can be ordered; none for always, "" infers it again.',
      },
      quantity: {
        type: "string",
        description:
          'The whole-number field of a line that is how many; none for one of each, "" infers it again.',
      },
      opening: {
        type: "string",
        description:
          "Model for staff decisions and messages shown to customers, e.g. Opening. Created if missing, with the fields it needs. One that is there is fitted: its open | closed choice may be empty, and visitors no longer read its records. Use none to detach it and keep its records.",
      },
      hours: {
        type: ["string", "object"],
        additionalProperties: { type: ["string", "array"], items: { type: "string" } },
        description:
          'When orders are taken, in the app\'s time zone, e.g. "mon-thu 11:00-20:00, fri-sat 11:00-22:00"; a day with a gap has two spans, "fri 11:00-14:00 17:00-22:00"; a day not named is closed; none takes orders always.',
      },
      lead: {
        type: "integer",
        minimum: 0,
        maximum: 1440,
        description: "Minutes from now to the earliest wanted time; 0 removes it.",
      },
      wanted: {
        type: "string",
        description:
          'The date-and-time field the customer is asked for that is when the order is wanted, held to the hours and the lead; none for no such field, "" infers it again.',
      },
      group: {
        type: "string",
        description:
          'The choice field of what is chosen that its records are shown under; none for one list, "" infers it again.',
      },
    },
  },
  positional: ["page"],
  describe: ({ page }) => `Change the ${page} order page`,
  destructive: () => false,
  apply(
    { spec, auth },
    { page, price, available, quantity, opening, hours, lead, wanted, group },
    ir,
  ) {
    const found = pageOfKind(ir, page, "order", "an order page");
    const notes: Note[] = [];
    const source = ir.models.find((m) => m.name === opening);
    const connects = found.pattern.kind === "order" && found.pattern.opening?.model !== opening;
    if (source) {
      const read = openingModel(source);
      // A choice that always holds a value cannot carry a message alone.
      if (read?.state)
        withLong(
          spec,
          fieldPath(source.name, read.parts.state, ir),
          (long) => {
            long.type = String(long.type).replace(/\s*[=!].*$/, "");
            long.default = "none";
          },
          true,
        );
      // Only the decision that holds and its message reach the customer, never the records.
      const records = humanize(plural(source.name)).toLowerCase();
      // What a visitor wrote would open and close the shop at once, and be read by everyone.
      if (read && auth && inPublic(auth, "create", source.name))
        throw new OperationError(
          `Visitors may add ${records}, and those already there would open and close the shop. Take ${source.name} out of public.create, look through its records, then connect it.`,
        );
      if (connects)
        notes.push(
          { note: `${records} already there hold for the order page from now on` },
          { note: "customers read the text of the one that holds" },
        );
      if (read && auth && closeToReaders(auth, source.name))
        notes.push({
          note: `visitors can no longer read ${records}: the order page tells them what holds`,
        });
    } else if (opening !== undefined && opening !== "none") {
      if (!MODEL_NAME_PATTERN.test(opening)) throw new OperationError(nameRule("model", opening));
      spec.add(["models"], opening, { fields: OPENING_FIELDS });
    }
    // Whoever connects it reads who then opens and closes the shop.
    const access = auth && validateAuth({ path: "smithable.auth.yml", text: auth.text }).auth;
    const rights =
      access && opening && opening !== "none" && connects ? signUpRights(opening, access) : [];
    if (rights.length)
      notes.push({
        note: `anyone who signs up may ${rightsText(rights)} ${humanize(plural(opening as string)).toLowerCase()}, and so open and close the shop`,
      });
    const parts = given({
      price: orRemoved(price, [""]),
      available: orRemoved(available, [""]),
      quantity: orRemoved(quantity, [""]),
      opening: orRemoved(opening, ["none"]),
      hours: hours === undefined ? null : hours === "none" ? undefined : hoursArg(hours),
      lead: lead === undefined ? null : lead || undefined,
      wanted: orRemoved(wanted, [""]),
      group: orRemoved(group, [""]),
    });
    if (!Object.keys(parts).length)
      throw new OperationError(
        "Say what to change: --price, --available, --quantity, --opening, --hours, --lead, --wanted or --group.",
      );
    setParts(spec, found, "order", parts, false);
    return notes;
  },
};

const names = (model: string) => (item: unknown) =>
  item === model || (!!item && typeof item === "object" && model in item);

/** Whether a list of the public section names a model. */
function inPublic(auth: YamlEditor, key: "read" | "create", model: string): boolean {
  const list = auth.get(["public", key]);
  return Array.isArray(list) && list.some(names(model));
}

/** Takes a model out of what visitors read, and says whether they could. */
function closeToReaders(auth: YamlEditor, model: string): boolean {
  if (!inPublic(auth, "read", model)) return false;
  const path = ["public", "read"];
  const left = (auth.get(path) as YamlValue[]).filter((item) => !names(model)(item));
  auth.put(path, left.length ? left : undefined, { prune: 0 });
  return true;
}

/** Operations of the calendar pattern. */
export const calendarOperations: AnyOperation[] = [addCalendarPage, setCalendar];
export const articlesOperations: AnyOperation[] = [addArticlesPage, setArticles];
/** Operations of the order pattern (docs/design/orders.md §3). */
export const orderOperations: AnyOperation[] = [addOrderPage, setOrder];
