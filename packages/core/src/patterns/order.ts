// Order pages: visitors compose an order from a model's records, and the order's reader.

import { isMap, isSeq, type ParsedNode } from "yaml";
import {
  type At,
  checkKeys,
  mapEntries,
  type ParseContext,
  readNameList,
  readNumber,
  readString,
} from "../context.js";
import { readHours } from "../hours.js";
import type { FieldIR, ModelIR, PatternOf, SpecIR } from "../ir.js";
import { capitalize } from "../naming.js";
import type { PagePattern } from "../patterns.js";
import { missingIn } from "../plain.js";
import { orderOperations } from "../sections/page-operations.js";
import { fieldEffect } from "./shared.js";

/** The order page's keys besides from and into (docs/design/orders.md §2). */
const ORDER_KEYS = [
  "from",
  "into",
  "ask",
  "hours",
  "opening",
  "lead",
  "wanted",
  "group",
  "price",
  "quantity",
  "available",
];

/** A page where visitors compose an order from a model's records (docs/design/orders.md §3). */
export const order: PagePattern<"order"> = {
  kind: "order",
  schema: {
    type: "object",
    description:
      "A page where visitors choose records of one model and send them as one order of another, with its lines, in one write; the prices are read on the server.",
    required: ["from", "into"],
    additionalProperties: false,
    properties: {
      from: {
        type: "string",
        description:
          "The model people choose from (dishes): its one money field is the price, its one yes/no field says what is available.",
      },
      price: {
        type: "string",
        description: 'The money field of "from" that is the price, when it has several.',
      },
      quantity: {
        type: "string",
        description:
          "The whole-number field of the lines' model that holds how many, when it has several; none for no quantity.",
      },
      available: {
        type: "string",
        description:
          'The yes/no field of "from" that says a record can be ordered, when it has several; none for always.',
      },
      into: {
        type: "string",
        description:
          "The model an order is (one record per order, numbered with sequence: true), whose one list holds the lines.",
      },
      ask: {
        type: "array",
        items: { type: "string" },
        description:
          "The order's fields the customer fills, in this order (name, phone, wanted, note).",
      },
      opening: {
        type: "string",
        description:
          "The staff model for opening, closing and customer messages. It has an optional open | closed choice, required start and optional end date-times and optional text.",
      },
      hours: {
        type: "object",
        description: `When orders are taken, in the app's time zone: a day or a range of days to a span or a list of spans, e.g. { mon-thu: "11:00-20:00", sat: ["10:00-14:00", "17:00-22:00"] }. Without hours, always.`,
        additionalProperties: {
          oneOf: [{ type: "string" }, { type: "array", items: { type: "string" } }],
        },
      },
      lead: {
        type: "integer",
        minimum: 0,
        description: "Minutes from now to the earliest time a customer may want the order.",
      },
      wanted: {
        type: "string",
        description:
          'The date-and-time field in "ask" that is when the order is wanted, when there are several: it is held to "lead" and "hours"; none for no such field.',
      },
      group: {
        type: "string",
        description:
          'The choice field of "from" the page shows its records under, when it has several (else its first); none for one list.',
      },
    },
  },
  example: "order: { from: <Model>, into: <Model> }",
  parse: (ctx, value, where, parsed) => readOrder(ctx, value, where, parsed),
  models: (p) => [p.from, p.into, p.line, ...(p.opening ? [p.opening.model] : [])],
  // Visitors read what they choose; the order and its lines they only write.
  reads: (p) => [p.from],
  inMenu: false,
  forms: (p) => [p.into],
  operations: orderOperations,
  follow(spec, page, effect) {
    // A renamed field the customer is asked for follows; a field the page relies on is refused.
    // A change of such a field's type is not refused here: the next validation says what is wrong.
    const f = fieldEffect(effect);
    if (!f) return undefined;
    const p = page.pattern;
    // The parts it names itself; one it finds by its kind has nothing written to follow.
    for (const [key, model] of [
      ["price", p.from],
      ["available", p.from],
      ["group", p.from],
      ["quantity", p.line],
      ["wanted", p.into],
    ] as const) {
      const at = ["pages", page.id, "order", key];
      if (f.to && model === f.model && p[key] === f.from && spec.has(at)) spec.set(at, f.to);
    }
    const relied: [string, string][] = [
      [p.from, p.price],
      [p.into, p.lines],
      [p.into, p.number],
      [p.line, p.item],
      [p.line, p.unitPrice],
    ];
    if (
      p.opening?.model === f.model ||
      relied.some(([m, name]) => m === f.model && name === f.from)
    )
      return f.to
        ? undefined
        : {
            refusal: `The ${page.id} order page uses ${f.model}.${f.from}; change or remove the page first.`,
          };
    if (f.model !== p.into || !p.ask.includes(f.from)) return undefined;
    const path = ["pages", page.id, "order", "ask"];
    spec.set(
      path,
      f.to
        ? p.ask.map((a) => (a === f.from ? (f.to as string) : a))
        : p.ask.filter((a) => a !== f.from),
    );
    return undefined;
  },
};

/** The fields of a model that hold a stored amount of money. */
const moneyFields = (fields: FieldIR[]) =>
  fields.filter((f) => !f.formula && f.type.kind === "scalar" && f.type.name === "money");

/**
 * An order page (docs/design/orders.md §3): `from` and `into` named, and the fields the page
 * relies on found in them: the price, the one list of lines with its reference to `from` and
 * its unit price, the number counting up; what the customer is asked, and the hours.
 */
function readOrder(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  parsed: Partial<SpecIR>,
): PatternOf<"order"> | undefined {
  const orderWhere = `the order page of ${where}`;
  if (!isMap(node)) {
    ctx.error(
      node,
      "expected-map",
      `${capitalize(orderWhere)} names what is chosen and what an order is.`,
      'Write "order: { from: Dish, into: Order }".',
    );
    return undefined;
  }
  const entries = checkKeys(ctx, mapEntries(ctx, node, orderWhere) ?? [], orderWhere, {
    allowed: ORDER_KEYS,
  });
  const byKey = new Map(entries.map((e) => [e.key, e]));
  const named = (key: "from" | "into" | "opening") => {
    const entry = byKey.get(key);
    if (!entry) {
      ctx.error(node, "missing-key", `${capitalize(orderWhere)} needs "${key}".`);
      return undefined;
    }
    const name = readString(ctx, entry.value, `"${key}" in ${orderWhere}`);
    if (name !== undefined) ctx.reference("model", name, entry.value);
    return name === undefined ? undefined : { name, at: entry.value as At };
  };
  const from = named("from");
  const into = named("into");
  if (!from || !into) return undefined;
  const models = parsed.models ?? [];
  const fromModel = models.find((m) => m.name === from.name);
  const intoModel = models.find((m) => m.name === into.name);
  if (!fromModel || !intoModel) return undefined;
  const refuse = (at: At, message: string, hint?: string) => {
    ctx.error(at, "invalid-value", message, hint);
    return undefined;
  };
  const names = (fields: FieldIR[]) => fields.map((f) => f.name).join(", ");
  // A part the page names (price, quantity, available) must be of its kind; unnamed, it is the
  // one field of the kind, and two are an error naming the key (docs/design/inference.md: by the
  // fields' types, never their names).
  const part = (
    key: "price" | "quantity" | "available",
    model: ModelIR,
    at: At,
    fits: (f: FieldIR) => boolean,
    words: string,
    required: boolean,
  ): FieldIR | undefined => {
    const entry = byKey.get(key);
    if (entry) {
      const name = readString(ctx, entry.value, `"${key}" in ${orderWhere}`);
      if (name === undefined || (name === "none" && !required)) return undefined;
      const f = model.fields.find((x) => x.name === name);
      if (!f)
        ctx.error(
          entry.value,
          "unknown-field",
          `${model.name} has no field named "${name}".`,
          ...missingIn(
            model.name,
            "field",
            name,
            model.fields.map((x) => x.name),
          ),
        );
      else if (!fits(f))
        ctx.error(
          entry.value,
          "invalid-value",
          `"${name}" is the ${key} of ${orderWhere}: it must be a ${words} field of ${model.name}.`,
        );
      return f && fits(f) ? f : undefined;
    }
    const found = model.fields.filter(fits);
    if (found.length > 1)
      ctx.error(
        at,
        "missing-key",
        `${model.name} has several ${words} fields (${names(found)}): name the ${key} of ${orderWhere}${required ? "" : `, or "${key}: none"`}.`,
        `Write "${key}: ${found[0]?.name}" under the order page.`,
      );
    else if (!found.length && required)
      ctx.error(
        at,
        "invalid-value",
        `${model.name} has no ${words} field: the order page needs its ${key}.`,
      );
    return found.length === 1 ? found[0] : undefined;
  };
  const money = moneyFields(fromModel.fields);
  const price = part("price", fromModel, from.at, (f) => money.includes(f), "money", true);
  if (!price) return undefined;
  const lists = intoModel.fields.filter((f) => f.type.kind === "relation" && f.type.many);
  const lines = lists[0];
  if (lists.length !== 1 || !lines || lines.type.kind !== "relation")
    return refuse(
      into.at,
      lists.length
        ? `${into.name} has several lists (${names(lists)}): the order page fills one list of lines.`
        : `${into.name} has no list of lines for the order page to fill.`,
      lists.length ? undefined : `Give it one, e.g. "lines: ${into.name}Line[]".`,
    );
  const lineName = lines.type.model;
  const lineModel = models.find((m) => m.name === lineName);
  if (!lineModel) return undefined;
  const items = lineModel.fields.filter(
    (f) => f.type.kind === "relation" && !f.type.many && f.type.model === from.name,
  );
  if (items.length !== 1)
    return refuse(
      into.at,
      `${lineName} needs one reference to ${from.name} for the order page (it has ${items.length}).`,
    );
  const unitPrices = moneyFields(lineModel.fields);
  if (unitPrices.length !== 1)
    return refuse(
      into.at,
      `${lineName} needs one money field for the price when ordered (it has ${unitPrices.length ? names(unitPrices) : "none"}).`,
      'For example "unitPrice: money!", and the amount as a formula: "{ type: money, formula: quantity * unitPrice }".',
    );
  const number = intoModel.fields.find((f) => f.sequence);
  if (!number)
    return refuse(
      into.at,
      `${into.name} needs a number counting up for the order page, the one customers say.`,
      'For example "number: { type: int!, sequence: true }".',
    );
  const quantity = part(
    "quantity",
    lineModel,
    into.at,
    (f) => !f.formula && f.type.kind === "scalar" && f.type.name === "int",
    "whole number",
    false,
  );

  // What the customer is asked: the order's own values, never what the app or the page fills.
  const askable = (f: FieldIR) => !f.formula && !f.byApp && f.type.kind === "scalar";
  const ask: string[] = [];
  const askEntry = byKey.get("ask");
  if (askEntry)
    for (const { name, at } of readNameList(ctx, askEntry.value, `"ask" in ${orderWhere}`)) {
      const f = intoModel.fields.find((x) => x.name === name);
      if (!f)
        ctx.error(
          at,
          "unknown-field",
          `${into.name} has no field named "${name}".`,
          ...missingIn(
            into.name,
            "field",
            name,
            intoModel.fields.map((x) => x.name),
          ),
        );
      else if (!askable(f))
        ctx.error(
          at,
          "invalid-value",
          `The customer cannot be asked for "${name}": the app, a formula or the page fills it, or it is not a value of the order's own.`,
        );
      else ask.push(name);
    }
  else ask.push(...intoModel.fields.filter((f) => askable(f) && f.required).map((f) => f.name));
  const unasked = intoModel.fields.filter(
    (f) =>
      askable(f) &&
      f.required &&
      f.default === undefined &&
      !f.defaultFormula &&
      !ask.includes(f.name),
  );
  if (unasked.length)
    ctx.error(
      askEntry?.value ?? node,
      "missing-value",
      `An order needs ${names(unasked)}, but the order page does not ask for ${unasked.length > 1 ? "them" : "it"}.`,
      `Add ${unasked.length > 1 ? "them" : "it"} to "ask".`,
    );

  let opening: PatternOf<"order">["opening"];
  const source = byKey.has("opening") && named("opening");
  if (source) {
    const model = models.find((m) => m.name === source.name);
    if (!model) return undefined;
    const fields = model.fields.filter((f) => !f.formula && !f.byApp && !f.locked);
    const state = fields.find(
      (f) =>
        !f.required &&
        f.default === undefined &&
        f.type.kind === "choice" &&
        f.type.values.length === 2 &&
        f.type.values.includes("open") &&
        f.type.values.includes("closed"),
    );
    const times = fields.filter((f) => f.type.kind === "scalar" && f.type.name === "datetime");
    const start = times.find((f) => f.required);
    const end = times.find((f) => !f.required);
    const note = fields.find(
      (f) => !f.required && f.type.kind === "scalar" && f.type.name === "text",
    );
    if (model.fields.length !== 4 || !state || !start || !end || !note)
      return refuse(
        source.at,
        `${model.name} for opening orders needs exactly four editable fields: an optional open | closed choice, a required start and optional end (date-times), and optional text shown to customers.`,
      );
    opening = {
      model: model.name,
      state: state.name,
      from: start.name,
      until: end.name,
      note: note.name,
    };
  }

  let hours: PatternOf<"order">["hours"];
  const hoursEntry = byKey.get("hours");
  if (hoursEntry) {
    const what = `"hours" in ${orderWhere}`;
    const pairs: [string, string | string[]][] = [];
    const keyAt = new Map<string, At>();
    for (const { key, keyNode, value } of mapEntries(ctx, hoursEntry.value, what) ?? []) {
      keyAt.set(key, keyNode);
      if (isSeq(value))
        pairs.push([key, readNameList(ctx, value, `"${key}" in ${what}`).map((n) => n.name)]);
      else {
        const span = readString(ctx, value, `"${key}" in ${what}`);
        if (span !== undefined) pairs.push([key, span]);
      }
    }
    const read = readHours(pairs);
    for (const problem of read.problems)
      ctx.error(keyAt.get(problem.key) ?? hoursEntry.value, "invalid-value", problem.message);
    hours = read.hours;
    // Hours are the business's clock: without the app's time zone the server's would decide.
    if (!parsed.app?.timezone)
      ctx.warning(
        hoursEntry.keyNode,
        "hours-without-timezone",
        `The hours of ${orderWhere} are read in the server's time zone, since the app names none.`,
        'Give the app one, e.g. "timezone: Europe/Mariehamn" under "app".',
      );
  }
  const leadEntry = byKey.get("lead");
  const lead = leadEntry ? readNumber(ctx, leadEntry.value, `"lead" in ${orderWhere}`) : undefined;
  if (lead !== undefined && (!Number.isInteger(lead) || lead < 0))
    ctx.error(leadEntry?.value ?? node, "invalid-value", `"lead" is a whole number of minutes.`);

  const available = part(
    "available",
    fromModel,
    from.at,
    (f) => f.type.kind === "scalar" && f.type.name === "bool",
    "yes/no",
    false,
  );
  // When the order is wanted: named, else the one time the customer is asked for on a page that says
  // when orders are taken or how long they need. Without either, a time asked for is any time.
  const times = intoModel.fields.filter(
    (f) => ask.includes(f.name) && f.type.kind === "scalar" && f.type.name === "datetime",
  );
  let wanted: string | undefined;
  const wantedEntry = byKey.get("wanted");
  if (wantedEntry) {
    const name = readString(ctx, wantedEntry.value, `"wanted" in ${orderWhere}`);
    if (times.some((f) => f.name === name)) wanted = name;
    else if (name !== undefined && name !== "none")
      ctx.error(
        wantedEntry.value,
        intoModel.fields.some((f) => f.name === name) ? "invalid-value" : "unknown-field",
        `"wanted" of ${orderWhere} is a date-and-time field the customer is asked for; "${name}" is not one.`,
        times.length ? `It can be ${names(times)}.` : 'Add one to "ask".',
      );
  } else if (hours || opening || lead !== undefined) {
    if (times.length === 1) wanted = times[0]?.name;
    else if (times.length)
      ctx.warning(
        node,
        "order-wanted-unclear",
        `The customer is asked for several times (${names(times)}), so none of them is held to the ${hours || opening ? "hours" : "lead"} of ${orderWhere}.`,
        `Write "wanted: ${times[0]?.name}" under the order page, or "wanted: none".`,
      );
  }
  if (lead && !wanted && !wantedEntry && !times.length)
    ctx.warning(
      leadEntry?.keyNode ?? node,
      "order-lead-unused",
      `"lead" of ${orderWhere} does nothing: the customer is not asked when the order is wanted.`,
      `Add a date-and-time field of ${into.name} to "ask", or take "lead" away.`,
    );

  // The choice field the records stand under: named, else the first.
  const choices = fromModel.fields.filter((f) => !f.formula && f.type.kind === "choice");
  let group = choices[0]?.name;
  const groupEntry = byKey.get("group");
  if (groupEntry) {
    const name = readString(ctx, groupEntry.value, `"group" in ${orderWhere}`);
    group = choices.find((f) => f.name === name)?.name;
    if (!group && name !== undefined && name !== "none")
      ctx.error(
        groupEntry.value,
        fromModel.fields.some((f) => f.name === name) ? "invalid-value" : "unknown-field",
        `"group" of ${orderWhere} is a choice field of ${from.name}; "${name}" is not one.`,
        choices.length ? `It can be ${names(choices)}, or none.` : undefined,
      );
  }
  return {
    kind: "order",
    from: from.name,
    into: into.name,
    ask,
    ...(opening ? { opening } : {}),
    ...(hours ? { hours } : {}),
    ...(lead !== undefined ? { lead } : {}),
    ...(wanted ? { wanted } : {}),
    ...(group ? { group } : {}),
    price: price.name,
    ...(available ? { available: available.name } : {}),
    lines: lines.name,
    line: lineName,
    item: (items[0] as FieldIR).name,
    unitPrice: (unitPrices[0] as FieldIR).name,
    ...(quantity ? { quantity: quantity.name } : {}),
    number: number.name,
  };
}
