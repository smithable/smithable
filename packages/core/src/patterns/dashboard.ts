// Dashboard pages: tiles of numbers, charts and latest records, and their reader.

import type { ParsedNode } from "yaml";
import { followRenamed, lostValues, readCondition } from "../condition.js";
import { checkKeys, mapEntries, type ParseContext, readNumber, readString } from "../context.js";
import type { YamlEditor } from "../edit.js";
import type { ChartPeriod, ChartView, DashboardItem, FieldIR, SpecIR } from "../ir.js";
import { capitalize } from "../naming.js";
import type { Effect, Refusal } from "../operation.js";
import type { PagePattern } from "../patterns.js";
import { missingIn } from "../plain.js";
import type { JsonSchema } from "../section.js";
import { FIELD_NAME_PATTERN } from "../sections/names.js";
import { dashboardOperations } from "../sections/page-operations.js";
import { DATES, fieldEffect } from "./shared.js";

const NUMBER_TYPES = ["int", "decimal", "money"];

/** A dashboard tile's schema (`trend: { count: Order, by: placedOn }`); a chart section takes CHART_SCHEMA. */
export const TILE_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: {
    count: { type: "string", description: "Count a model's records, e.g. Invoice." },
    sum: { type: "string", description: "Sum a number field, e.g. Invoice.total." },
    average: { type: "string", description: "Average a number field." },
    list: { type: "string", description: "Show a model's latest records." },
    query: { type: "string", description: "Show a custom query's records." },
    activity: {
      type: "string",
      enum: ["changes"],
      description:
        "The app's latest changes, for those who may open Activity (changes is the only value).",
    },
    when: {
      type: "string",
      description:
        "A list of what is due: the date field, e.g. dueOn; the overdue records come first, marked.",
    },
    within: {
      type: "string",
      pattern: "^[1-9][0-9]* (day|days|week|weeks)$",
      description: "How far ahead what is due reaches, e.g. 7 days or 2 weeks; 7 days unsaid.",
    },
    where: {
      type: "object",
      description: "Only records with these choice values or yes/no values.",
    },
    by: {
      type: "string",
      description:
        "A date field (one bar per period), a choice field, or a reference's choice field like customer.segment (one bar per value).",
    },
    period: {
      type: "string",
      enum: ["week", "month", "quarter", "year"],
      description: "For a date by: the span of each bar; month unless said.",
    },
    view: {
      type: "string",
      enum: ["bar", "line", "pie", "donut", "groupedBar", "stackedBar"],
      description:
        "How a chart is drawn: bar unless said, line over a date, pie or donut over a choice (count or sum), groupedBar or stackedBar split by series.",
    },
    series: {
      type: "string",
      description:
        "groupedBar and stackedBar: a choice field of the model, of five values at most, that splits each bar.",
    },
    limit: { type: "integer", minimum: 1, description: "A list: how many records it shows." },
  },
};

/** A chart section's: one count, sum or average, by a field, as readSections asks. */
export const CHART_SCHEMA: JsonSchema = {
  type: "object",
  additionalProperties: false,
  properties: Object.fromEntries(
    ["count", "sum", "average", "by", "period", "where", "view", "series"].map((k) => [
      k,
      (TILE_SCHEMA.properties as Record<string, JsonSchema>)[k],
    ]),
  ),
  required: ["by"],
  oneOf: [{ required: ["count"] }, { required: ["sum"] }, { required: ["average"] }],
};

export const dashboard: PagePattern<"dashboard"> = {
  kind: "dashboard",
  schema: {
    type: "object",
    description: "Tiles of a dashboard, in order: numbers, charts by month, latest records.",
    propertyNames: { pattern: FIELD_NAME_PATTERN.source },
    additionalProperties: TILE_SCHEMA,
  },
  example: "dashboard",
  parse: (ctx, value, where, parsed) => ({
    kind: "dashboard",
    items: readDashboard(ctx, value, where, parsed),
  }),
  models: (p) => p.items.flatMap((i) => (i.model ? [i.model] : [])),
  icon: "chart",
  inMenu: true,
  parts: (p) => Object.fromEntries(p.items.map((i) => [i.name, "tile"])),
  queries: (p) => p.items.flatMap((i) => (i.query ? [i.query] : [])),
  operations: dashboardOperations,
  follow(spec, page, effect) {
    const path = ["pages", page.id, "period"];
    if (effect.kind === "rename-model" && spec.has([...path, effect.from]))
      spec.renameKey([...path, effect.from], effect.to);
    const f = fieldEffect(effect);
    // The clock: a field per model follows; one written for all becomes one per model when only
    // this model's changed.
    if (f && page.period?.[f.model] === f.from) {
      if (!f.to)
        return {
          refusal: `The ${page.id} page's period uses ${f.model}.${f.from}; change or remove it first.`,
        };
      if (spec.has([...path, f.model])) spec.set([...path, f.model], f.to);
      else if (Object.keys(page.period).length === 1) spec.set(path, f.to);
      else spec.set(path, { ...page.period, [f.model]: f.to });
    }
    for (const item of page.pattern.items) {
      const at = ["pages", page.id, "dashboard", item.name];
      const refused = followTile(
        spec,
        item,
        at,
        effect,
        `the "${item.name}" tile of the ${page.id} page`,
        "tile",
      );
      if (refused) return refused;
    }
    return undefined;
  },
};

/**
 * A dashboard tile or a chart section (`at` its place in the spec, `what` how a refusal names it)
 * following a change elsewhere: a renamed field in its measure, "by", "series", "when" and
 * "where", and a renamed value its "where" names. A removal is refused while it counts on the
 * field, and so is a retyped field that loses such a value.
 */
export function followTile(
  spec: YamlEditor,
  item: DashboardItem,
  at: string[],
  effect: Effect,
  what: string,
  kind: "tile" | "section",
): Refusal | undefined {
  if (effect.kind === "change-field") {
    const named = item.model === effect.model ? item.where?.[effect.field] : undefined;
    const wanted =
      named === undefined
        ? undefined
        : followRenamed(spec, [...at, "where", effect.field], named, effect.renamed);
    const lost = wanted === undefined ? [] : lostValues(wanted, effect.choices);
    return lost.length
      ? {
          refusal: `${capitalize(what)} counts ${effect.model} records where ${effect.field} is ${lost.join(" or ")}; change its "where" first.`,
        }
      : undefined;
  }
  const f = fieldEffect(effect);
  if (!f) return undefined;
  // "by" may reach one reference away (customer.segment): the reference is this model's field,
  // the choice the other model's.
  const [byFirst, bySecond] = (item.by ?? "").split(".");
  const own = item.model === f.model;
  const away =
    item.choice?.reference !== undefined &&
    item.choice.model === f.model &&
    item.choice.field === f.from;
  const uses =
    (own &&
      (item.field === f.from ||
        byFirst === f.from ||
        item.series === f.from ||
        item.when === f.from ||
        (item.where && Object.hasOwn(item.where, f.from)))) ||
    away;
  if (!uses) return undefined;
  if (!f.to)
    return {
      refusal: `${capitalize(what)} uses ${f.model}.${f.from}; change or remove the ${kind} first.`,
    };
  if (own && item.field === f.from && item.measure)
    spec.set([...at, item.measure], `${f.model}.${f.to}`);
  if (own && byFirst === f.from)
    spec.set([...at, "by"], bySecond === undefined ? f.to : `${f.to}.${bySecond}`);
  if (away) spec.set([...at, "by"], `${byFirst}.${f.to}`);
  if (own && item.series === f.from) spec.set([...at, "series"], f.to);
  if (own && item.when === f.from) spec.set([...at, "when"], f.to);
  if (own && item.where && Object.hasOwn(item.where, f.from))
    spec.renameKey([...at, "where", f.from], f.to);
  return undefined;
}

/** Dashboard tiles; every model, field and value they name is checked against the models. */
function readDashboard(
  ctx: ParseContext,
  node: ParsedNode | null,
  where: string,
  parsed: Partial<SpecIR>,
): DashboardItem[] {
  const items: DashboardItem[] = [];
  for (const { key: name, keyNode, value } of mapEntries(ctx, node, `the dashboard of ${where}`) ??
    []) {
    const itemWhere = `"${name}" in the dashboard of ${where}`;
    // A tile's name is a name in the generated code too: camelCase, like a field's.
    if (!FIELD_NAME_PATTERN.test(name)) {
      ctx.error(
        keyNode,
        "invalid-name",
        `A tile's name starts with a lowercase letter and uses only letters and digits, like "totalFuelCost": "${name}".`,
      );
      continue;
    }
    const item = readTile(ctx, value, keyNode, name, itemWhere, parsed);
    if (item) items.push(item);
  }
  return items;
}

/**
 * One tile of a dashboard, or a chart section's chart (`chart` is "section": only a measure with
 * "by"): every model, field and value it names is checked against the models.
 */
export function readTile(
  ctx: ParseContext,
  value: ParsedNode | null,
  keyNode: ParsedNode | null,
  name: string,
  itemWhere: string,
  parsed: Partial<SpecIR>,
): DashboardItem | undefined {
  const options = checkKeys(ctx, mapEntries(ctx, value, itemWhere) ?? [], itemWhere, {
    allowed: [
      "count",
      "sum",
      "average",
      "list",
      "query",
      "activity",
      "where",
      "by",
      "period",
      "limit",
      "when",
      "within",
      "view",
      "series",
    ],
    content: ["label", "title"],
  });
  const measures = options.filter((o) =>
    ["count", "sum", "average", "list", "query", "activity"].includes(o.key),
  );
  const measure = measures[0];
  if (measures.length !== 1 || !measure) {
    ctx.error(
      keyNode,
      "invalid-dashboard",
      `${capitalize(itemWhere)} needs one of count, sum, average, list, query or activity.`,
    );
    return undefined;
  }
  // A due list's keys belong to a list of a model's records (look-gap §4).
  const dueKeys = options.filter((o) => o.key === "when" || o.key === "within");
  if (measure.key !== "list")
    for (const o of dueKeys)
      ctx.error(
        o.keyNode,
        "invalid-key",
        `"${o.key}" makes a list of what is due: it goes with "list", as in { list: FollowUp, when: dueOn }.`,
      );
  if (measure.key === "activity") {
    // The app's latest changes, as the Activity page has them: the kind of tile is its key.
    if (readString(ctx, measure.value, `"activity" in ${itemWhere}`) !== "changes") {
      ctx.error(measure.value, "invalid-value", `"activity" is changes: the app's latest changes.`);
      return undefined;
    }
    const item: DashboardItem = { name, kind: "activity", model: "" };
    for (const o of options)
      if (["where", "by", "period", "view", "series"].includes(o.key))
        ctx.error(o.keyNode, "invalid-key", `"${o.key}" does not apply to the latest changes.`);
    const limit = options.find((o) => o.key === "limit");
    const n = limit ? readNumber(ctx, limit.value, `"limit" in ${itemWhere}`) : undefined;
    if (n !== undefined && (!Number.isInteger(n) || n < 1))
      ctx.error(limit?.value ?? null, "invalid-value", `"limit" must be a whole number above 0.`);
    else if (n !== undefined) item.limit = n;
    return item;
  }
  const target = readString(ctx, measure.value, `"${measure.key}" in ${itemWhere}`);
  if (target === undefined) return undefined;
  if (measure.key === "query") {
    // The records of a custom query, e.g. the customers most likely to churn.
    ctx.reference("query", target, measure.value);
    const query = parsed.queries?.find((q) => q.name === target);
    const item: DashboardItem = {
      name,
      kind: "list",
      model: query?.returns ?? "",
      query: target,
    };
    const limit = options.find((o) => o.key === "limit");
    const n = limit ? readNumber(ctx, limit.value, `"limit" in ${itemWhere}`) : undefined;
    if (n !== undefined && (!Number.isInteger(n) || n < 1))
      ctx.error(limit?.value ?? null, "invalid-value", `"limit" must be a whole number above 0.`);
    else if (n !== undefined) item.limit = n;
    for (const o of options.filter((o) => ["where", "by", "view", "series"].includes(o.key)))
      ctx.error(
        o.keyNode,
        "invalid-key",
        `"${o.key}" does not apply to a query: its code chooses the records.`,
      );
    return query ? item : undefined;
  }
  const [modelName = "", fieldName] = target.split(".");
  const model = parsed.models?.find((m) => m.name === modelName);
  ctx.reference("model", modelName, measure.value);
  const item: DashboardItem = {
    name,
    kind: measure.key === "list" ? "list" : "stat",
    model: modelName,
    ...(measure.key === "list" ? {} : { measure: measure.key as "count" | "sum" | "average" }),
  };
  const fieldOf = (field: string, at: ParsedNode | null) => {
    const found = model?.fields.find((f) => f.name === field);
    if (model && !found)
      ctx.error(
        at,
        "unknown-field",
        `${modelName} has no field named "${field}".`,
        ...missingIn(
          modelName,
          "field",
          field,
          model.fields.map((f) => f.name),
        ),
      );
    return found;
  };
  if (measure.key === "sum" || measure.key === "average") {
    const field = fieldName === undefined ? undefined : fieldOf(fieldName, measure.value);
    if (fieldName === undefined)
      ctx.error(
        measure.value,
        "invalid-dashboard",
        `Name the field to ${measure.key}, as in Invoice.total.`,
      );
    else if (field && !(field.type.kind === "scalar" && NUMBER_TYPES.includes(field.type.name)))
      ctx.error(
        measure.value,
        "invalid-dashboard",
        `${target} is not a number, so it cannot be added up.`,
      );
    else item.field = fieldName;
  } else if (fieldName !== undefined) {
    ctx.error(measure.value, "invalid-dashboard", `"${measure.key}" takes a model, as in Invoice.`);
  }
  for (const { key, value: option, keyNode: optionKey } of options) {
    if (key === "where") {
      const condition = readCondition(ctx, option, `"where" in ${itemWhere}`, model);
      if (condition) item.where = condition;
    } else if (key === "by") {
      const by = readString(ctx, option, `"by" in ${itemWhere}`);
      if (item.kind === "list")
        ctx.error(optionKey, "invalid-key", `"by" makes a chart; a list has no bars.`);
      else if (by !== undefined) {
        // A date (a bar per period), a choice (a bar per value), or a reference's choice one hop
        // away (customer.segment); a reference itself has unbounded values.
        const [first = "", second, third] = by.split(".");
        const field = fieldOf(first, option);
        const through =
          field?.type.kind === "relation" && !field.type.many
            ? parsed.models?.find((m) => m.name === (field.type as { model: string }).model)
            : undefined;
        const far =
          second !== undefined ? through?.fields.find((f) => f.name === second) : undefined;
        const isDate = (f: FieldIR) => f.type.kind === "scalar" && DATES.includes(f.type.name);
        if (!field) {
          // fieldOf said so, or the model is unknown (said at the measure).
        } else if (third !== undefined) {
          ctx.error(
            option,
            "invalid-dashboard",
            `"by" goes one reference away at most, as in customer.segment.`,
          );
        } else if (second !== undefined && !through) {
          ctx.error(
            option,
            "invalid-dashboard",
            field.type.kind !== "relation"
              ? `"by" reaches a choice through a reference, as in customer.segment: ${first} is not a reference.`
              : field.type.many
                ? `"by" goes through a reference to one record, as in customer.segment: ${first} is a list.`
                : `"by" cannot group by a user's field: ${first} refers to a user.`,
          );
        } else if (second !== undefined && through && !far) {
          ctx.error(
            option,
            "unknown-field",
            `${through.name} has no field named "${second}".`,
            ...missingIn(
              through.name,
              "field",
              second,
              through.fields.filter((f) => f.type.kind === "choice").map((f) => f.name),
            ),
          );
        } else if (far && far.type.kind !== "choice") {
          ctx.error(
            option,
            "invalid-dashboard",
            `"by" a reference's field needs a choice, as in customer.segment: ${by} is not one.`,
          );
        } else if (second === undefined && field.type.kind === "relation") {
          ctx.error(
            option,
            "invalid-dashboard",
            `"by" needs a date or a choice: ${first} is a reference, whose values are unbounded; one of its choice fields works (${first}.<field>).`,
          );
        } else if (second === undefined && !isDate(field) && field.type.kind !== "choice") {
          ctx.error(
            option,
            "invalid-dashboard",
            `"by" needs a date field (a bar per period) or a choice (a bar per value): ${first} is neither.`,
          );
        } else if (field.formula || far?.formula) {
          ctx.error(
            option,
            "invalid-dashboard",
            `"by" needs a stored field: ${by} is computed per record.`,
          );
        } else {
          item.by = by;
          item.kind = "chart";
          if (far || field.type.kind === "choice")
            item.choice = {
              model: through?.name ?? modelName,
              field: second ?? first,
              ...(second !== undefined ? { reference: first } : {}),
            };
        }
      }
    } else if (key === "limit") {
      const limit = readNumber(ctx, option, `"limit" in ${itemWhere}`);
      if (item.kind !== "list") ctx.error(optionKey, "invalid-key", `"limit" belongs to a list.`);
      else if (limit !== undefined && (!Number.isInteger(limit) || limit < 1))
        ctx.error(option, "invalid-value", `"limit" must be a whole number above 0.`);
      else if (limit !== undefined) item.limit = limit;
    }
  }
  // What is due: a date field of the listed model, and how far ahead (7 days unsaid).
  const when = options.find((o) => o.key === "when");
  const within = options.find((o) => o.key === "within");
  if (measure.key === "list" && when) {
    const name = readString(ctx, when.value, `"when" in ${itemWhere}`);
    const field = name === undefined ? undefined : fieldOf(name, when.value);
    if (field && !(field.type.kind === "scalar" && DATES.includes(field.type.name)))
      ctx.error(when.value, "invalid-dashboard", `"when" needs a date field: ${name} is not one.`);
    else if (field) item.when = field.name;
  }
  if (measure.key === "list" && within) {
    const text = readString(ctx, within.value, `"within" in ${itemWhere}`);
    const said = /^(\d+) (day|days|week|weeks)$/.exec(text ?? "");
    if (!when)
      ctx.error(
        within.keyNode,
        "invalid-key",
        `"within" goes with "when": how far ahead what is due reaches.`,
      );
    else if (!said || Number(said[1]) < 1)
      ctx.error(
        within.value,
        "invalid-value",
        `"within" is a number of days or weeks, as in 7 days or 2 weeks.`,
      );
    else if (item.when)
      item.within = {
        amount: Number(said[1]),
        unit: said[2]?.startsWith("week") ? "week" : "day",
      };
  }
  // The span of a date chart's bars, read once "by" is known.
  const periodOption = options.find((o) => o.key === "period");
  if (periodOption) {
    const period = readString(ctx, periodOption.value, `"period" in ${itemWhere}`);
    if (period !== undefined && !(PERIODS as readonly string[]).includes(period))
      ctx.error(periodOption.value, "invalid-value", `"period" is week, month, quarter or year.`);
    else if (item.choice || (!item.by && !options.some((o) => o.key === "by")))
      ctx.error(
        periodOption.keyNode,
        "invalid-key",
        `"period" goes with "by" a date field: it is the span of each bar.`,
      );
    else if (!item.by) {
      // "by" was given and refused above: one error is enough.
    } else if (period !== undefined) item.period = period as ChartPeriod;
  }
  // How a chart shows its numbers (docs/design/dashboard-and-section-charts.md): bars unless said,
  // a line over dates, a pie or donut sharing a whole among a choice's values.
  const viewOption = options.find((o) => o.key === "view");
  const view = viewOption && readString(ctx, viewOption.value, `"view" in ${itemWhere}`);
  if (viewOption) {
    if (view !== undefined && !(CHART_VIEWS as readonly string[]).includes(view))
      ctx.error(
        viewOption.value,
        "invalid-value",
        `"view" is bar, line, pie, donut, groupedBar or stackedBar.`,
      );
    else if (!options.some((o) => o.key === "by"))
      ctx.error(
        viewOption.keyNode,
        "invalid-key",
        `"view" goes with "by": a single number or a list is not drawn.`,
      );
    else if (item.kind !== "chart") {
      // "by" was refused above: one error is enough.
    } else if (view === "line" && item.choice)
      ctx.error(
        viewOption.value,
        "invalid-dashboard",
        `A line follows a date: "by" ${item.by} is a choice, whose values have no order in time; bar, pie or donut show it.`,
      );
    else if ((view === "pie" || view === "donut") && !item.choice)
      ctx.error(
        viewOption.value,
        "invalid-dashboard",
        `A ${view} shares a whole among a choice's values: "by" ${item.by} is a date; bar or line show it.`,
      );
    else if ((view === "pie" || view === "donut") && item.measure === "average")
      ctx.error(
        viewOption.value,
        "invalid-dashboard",
        `A ${view}'s slices add up to a whole, and averages do not: count or sum, or bar.`,
      );
    else if (view === "stackedBar" && item.measure === "average")
      ctx.error(
        viewOption.value,
        "invalid-dashboard",
        `Stacked bars add up, and averages do not: count or sum, or groupedBar to set averages side by side.`,
      );
    else if (SPLIT.includes(view as ChartView) && !options.some((o) => o.key === "series"))
      ctx.error(
        viewOption.value,
        "invalid-dashboard",
        `A ${view} splits each bar by a second choice: name it in "series", as in series: <a choice field of ${modelName}>.`,
      );
    else if (view !== undefined && view !== "bar") item.view = view as Exclude<ChartView, "bar">;
  }
  // The second group (dashboard-and-section-charts.md): a stored choice of the model itself, of
  // five values at most, that splits each bar; only grouped or stacked bars show it.
  const seriesOption = options.find((o) => o.key === "series");
  if (seriesOption) {
    const series = readString(ctx, seriesOption.value, `"series" in ${itemWhere}`);
    const field = series === undefined ? undefined : model?.fields.find((f) => f.name === series);
    const split = item.view !== undefined && SPLIT.includes(item.view);
    // A view refused above (or a refused "by") is said there: one error is enough.
    const refused = view !== undefined && view !== "bar" && item.view === undefined;
    if (series === undefined || refused) {
      // readString said so, or the view's error did.
    } else if (!split)
      ctx.error(
        seriesOption.keyNode,
        "invalid-key",
        item.view
          ? `"series" splits each bar by a second choice: a ${item.view} draws one; view groupedBar or stackedBar.`
          : `"series" splits each bar by a second choice: it goes with "by" and view groupedBar or stackedBar.`,
      );
    else if (series.includes("."))
      ctx.error(
        seriesOption.value,
        "invalid-dashboard",
        `"series" is a choice field of ${modelName} itself, not one reached through a reference: ${series}.`,
      );
    else if (!field) fieldOf(series, seriesOption.value);
    else if (field.type.kind !== "choice")
      ctx.error(
        seriesOption.value,
        "invalid-dashboard",
        `"series" needs a choice field: ${series} is not one.`,
      );
    else if (field.formula)
      ctx.error(
        seriesOption.value,
        "invalid-dashboard",
        `"series" needs a stored field: ${series} is computed per record.`,
      );
    else if (item.choice && item.choice.field === series && !item.choice.reference)
      ctx.error(
        seriesOption.value,
        "invalid-dashboard",
        `"series" splits each bar by another choice than "by": both are ${series}.`,
      );
    else if (field.type.values.length > MAX_SERIES)
      ctx.error(
        seriesOption.value,
        "invalid-dashboard",
        `"series" splits each bar ${MAX_SERIES} ways at most: ${series} has ${field.type.values.length} values.`,
      );
    else item.series = series;
    // A split view whose series was refused draws nothing: one error is enough.
    if (split && item.series === undefined) delete item.view;
  }
  return item;
}

const PERIODS: ChartPeriod[] = ["week", "month", "quarter", "year"];
const CHART_VIEWS: ChartView[] = ["bar", "line", "pie", "donut", "groupedBar", "stackedBar"];
/** The views that split each bar by `series`. */
const SPLIT: ChartView[] = ["groupedBar", "stackedBar"];
/** How many values a series may have: one bar each, told apart by the five chart colors. */
const MAX_SERIES = 5;
