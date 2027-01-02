// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).
import type { DashboardItem, SpecIR } from "@smithable/core";
import { fits, wantedCode } from "../data/helpers.js";
import { lacksValue } from "../formulas.js";
import {
  attr,
  dataKey,
  type importList,
  kindOfDate,
  literal,
  modelNamed,
  names,
  saidAttr,
  type Texts,
} from "../shared.js";

type Imports = ReturnType<typeof importList>;

/** A tile's rows kept to its `where`. */
export function whereRows(rows: string, where: DashboardItem["where"]): string {
  const conditions = Object.entries(where ?? {}).map(([key, value]) =>
    Array.isArray(value)
      ? `${JSON.stringify(value)}.includes(row.${key})`
      : wantedCode(`row.${key}`, value),
  );
  return conditions.length ? `${rows}.filter((row) => ${conditions.join(" && ")})` : rows;
}

/** What the queries in a route's code call of Drizzle, and the tables they name. */
export function queryImports(route: Imports, code: string): void {
  // Each as it is written in the query: a call, or sql`…` (whose own text may say desc).
  const drizzle = ["and(", "asc(", "eq(", "inArray(", "isNotNull(", "isNull(", "or(", "sql`"]
    .filter((f) => new RegExp(`(^|[^.\\w])${f.replace("(", "\\(")}`).test(code))
    .map((f) => f.slice(0, -1));
  if (drizzle.length) route.add("drizzle-orm", ...drizzle);
  if (code.includes("schema.")) route.add("#/db/schema", "* as schema");
}

/** Conditions of a query as one, none as undefined. */
export function allOf(conditions: (string | undefined)[]): string | undefined {
  const said = conditions.filter((c) => c !== undefined);
  return said.length > 1 ? `and(${said.join(", ")})` : said[0];
}

/** A tile's `where` in a query, beside `more` (a dashboard's period). */
export function tileWhere(item: DashboardItem, ir: SpecIR, t: Texts, more?: string) {
  const model = modelNamed(ir, item.model);
  const { table } = names(model, t);
  return allOf([more, ...Object.entries(item.where ?? {}).map((e) => fits(table, e, model))]);
}

/** Whether a tile adds up a computed field: no column, so its records are read and added up here. */
export const addsComputed = (item: DashboardItem, ir: SpecIR): boolean =>
  Boolean(
    item.field && modelNamed(ir, item.model).fields.find((f) => f.name === item.field)?.formula,
  );

/** A tile's number, read from a row: NaN where its formula has no value, which the sum then has not either. */
export function numberOf(item: DashboardItem, ir: SpecIR): string {
  const model = modelNamed(ir, item.model);
  const field = model.fields.find((f) => f.name === item.field);
  return `(row) => row.${item.field}${field && lacksValue(field, model, ir) ? " ?? Number.NaN" : ""}`;
}

/** A call of a model's `tally`: its records added up in the query by what is named. */
export function tallyCall(
  item: DashboardItem,
  ir: SpecIR,
  t: Texts,
  where: string | undefined,
  by: { key?: string; part?: string } = {},
): string {
  const model = modelNamed(ir, item.model);
  const { data, table } = names(model, t);
  const field = model.fields.find((f) => f.name === item.field);
  const how = [
    ...(by.key ? [`key: ${by.key}`] : []),
    ...(by.part ? [`part: ${by.part}`] : []),
    ...(field && item.measure !== "count" ? [`value: ${table}.${dataKey(field)}`] : []),
  ];
  const args = ["viewer", how.length ? `{ ${how.join(", ")} }` : "{}", ...(where ? [where] : [])];
  return `${data}.tally(${(how.length || where ? args : ["viewer"]).join(", ")})`;
}

/** How a tile's number is written: a count whole, an average of whole numbers with decimals. */
export function tileKind(item: DashboardItem, ir: SpecIR): string {
  const field = modelNamed(ir, item.model).fields.find((f) => f.name === item.field);
  return item.measure === "count" || !field || field.type.kind !== "scalar"
    ? "int"
    : item.measure === "average" && field.type.name === "int"
      ? "decimal"
      : field.type.name;
}

/**
 * A chart, on a dashboard or in a section (docs/design/dashboard-and-section-charts.md): its
 * numbers added up in the query over the records the viewer may read that fit `where`, and the
 * component that draws them from `data`. One that adds up a computed field, no column, is given
 * its records as `rows` instead. `route` takes the server's imports, `view` the page's.
 */
export function chartParts(
  item: DashboardItem,
  from: { where?: string; rows?: string },
  ir: SpecIR,
  t: Texts,
  route: Imports,
  view: Imports,
  shown: {
    label: string;
    kind: string;
    /** A period's charts count the rows inside it: the expression saying one is chosen. */
    inside?: string;
    /** What a chart is when its viewer may not read the model: the page's own handler of a refusal. */
    denied?: string;
    /** A chart section's: where its texts are kept ("pages.<page>.<section>"). */
    texts?: string;
  },
): { value: string; code: (data: string) => string } {
  const { label, kind } = shown;
  // One calculation for every chart (T2895): the kit's, its measure and grouping said once; an
  // average leaves a missing number out, as the single-number tile does.
  route.add("#/kit/aggregate", from.rows ? "aggregate" : "chart");
  const how = JSON.stringify(item.measure);
  const measure = `${how}, ${numberOf(item, ir)}`;
  const denied = shown.denied ? `.catch(${shown.denied})` : "";
  /** The chart's numbers from the query's groups, `key` what a bar stands for. */
  const added = (key: string, group: string) =>
    `await ${tallyCall(item, ir, t, from.where, { key, ...(seriesField ? { part: `${on.table}.${seriesField.name}` } : {}) })}.then((found) => chart(found, ${how}, ${group}${values}))${denied}`;
  // A series (groupedBar, stackedBar) splits each bucket by a choice of the model itself, its
  // values in the choice's order; the chart names them by their labels.
  const own = modelNamed(ir, item.model);
  const seriesField = item.series ? own.fields.find((f) => f.name === item.series) : undefined;
  const series =
    seriesField?.type.kind === "choice"
      ? `, { of: (row) => row.${seriesField.name}, values: ${literal(seriesField.type.values)} }`
      : "";
  const values = seriesField?.type.kind === "choice" ? `, ${literal(seriesField.type.values)}` : "";
  const on = names(own, t);
  if (series) view.add(on.module, on.ui);
  const split = (data: string) =>
    series
      ? ` series={${data}.series} seriesLabels={${choiceLabels(on.ui, seriesField?.name ?? "")}}`
      : "";
  // The new views (line, pie, donut, grouped or stacked bars) are drawn by the chart kit; bars by
  // the dashboard's own.
  const texts = shown.texts ? ` texts=${attr(shown.texts)}` : "";
  const drawn = (data: string, more: string) =>
    item.view
      ? `<Chart view="${item.view}" label=${saidAttr(t, label)} kind="${kind}" app={app} buckets={${data}.buckets}${split(data)}${more}${texts} />`
      : `<BarChart label=${saidAttr(t, label)} kind="${kind}" app={app} bars={${data}.buckets}${more}${texts} />`;
  view.add(item.view ? "#/kit/Chart" : "#/kit/Dashboard", item.view ? "Chart" : "BarChart");
  // By a choice (intents.md §5): a bar per value, on the model or one reference away.
  const choice = item.choice;
  if (choice) {
    const target = modelNamed(ir, choice.model);
    const field = target.fields.find((f) => f.name === choice.field);
    const options = field?.type.kind === "choice" ? field.type.values : [];
    const tn = names(target, t);
    view.add(tn.module, tn.ui);
    let value: string;
    const group = `{ by: "choice", values: ${literal(options)} }`;
    if (choice.reference) {
      // The referred records as the viewer may read them; a chart grouped by a field they may
      // not read is not shown.
      route.add(`${tn.module}.server`, tn.data).add("#/kit/access", "AccessDenied");
      const map = `${item.name}Of`;
      const referred = `${tn.data}.tally(viewer, { key: ${tn.table}.id, part: ${tn.table}.${choice.field} })`;
      const made = `const ${map} = new Map(referred.map((r) => [r.key, r.part]));`;
      const refused = "(error) => { if (error instanceof AccessDenied) return null; throw error; }";
      if (from.rows)
        value = `await ${referred}.then((referred) => { ${made} return aggregate(${from.rows}, ${measure}, { by: "choice", choice: (row) => ${map}.get(row.${choice.reference}Id), values: ${literal(options)} }${series}); }, ${refused})`;
      else {
        const found = tallyCall(item, ir, t, from.where, {
          key: `${on.table}.${choice.reference}Id`,
          ...(seriesField ? { part: `${on.table}.${seriesField.name}` } : {}),
        });
        value = `await Promise.all([${found}, ${referred}]).then(([found, referred]) => { ${made} return chart(found.map((g) => ({ ...g, key: ${map}.get(g.key) })), ${how}, ${group}${values}); }, ${refused})`;
      }
    } else
      value = from.rows
        ? `aggregate(${from.rows}, ${measure}, { by: "choice", choice: (row) => row.${choice.field}, values: ${literal(options)} }${series})`
        : added(`${tn.table}.${choice.field}`, group);
    return {
      value,
      code: (data) => `{${data} && (
          ${drawn(
            data,
            `
            labels={${choiceLabels(tn.ui, choice.field)}}`,
          ).replace(/ \/>$/, "\n          />")}
        )}`,
    };
  }
  // By a date: a bar (or a point) per period, in the app's time zone.
  const span = item.period ?? "month";
  const zone = `period: ${JSON.stringify(span)}, timeZone: ${JSON.stringify(ir.app.timezone ?? "UTC")}${shown.inside ? `, inside: ${shown.inside}` : ""}`;
  const date = `${on.table}.${item.by}`;
  // A date and time by its quarter of an hour, which no time zone splits between two days.
  const key =
    kindOfDate(own, item.by) === "date" ? date : `sql\`floor(\${${date}} / 900000.0) * 900000\``;
  return {
    value: from.rows
      ? `aggregate(${from.rows}, ${measure}, { by: "period", date: (row) => row.${item.by}, ${zone} }${series})`
      : added(key, `{ by: "period", ${zone} }`),
    code: (data) => drawn(data, ` period="${span}"`),
  };
}

/** A choice field's values and their labels, in its order, from the model's UI description. */
const choiceLabels = (ui: string, field: string) =>
  `Object.fromEntries((${ui}.fields.find((f) => f.name === ${JSON.stringify(field)})?.choices ?? []).map((c) => [c.value, c.label]))`;
