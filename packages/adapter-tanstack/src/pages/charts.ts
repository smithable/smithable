// Part of the TanStack adapter's generator (generate.ts), split out by concern (C7).
import type { DashboardItem, SpecIR } from "@smithable/core";
import { wantedCode } from "../data/helpers.js";
import { attr, type importList, literal, modelNamed, names, type Texts } from "../shared.js";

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
 * numbers worked out on the server by the kit's aggregate over `rows`, the rows the viewer may
 * read (already kept to the chart's `where`), and the component that draws them from `data`.
 * `route` takes the server's imports, `view` the page's.
 */
export function chartParts(
  item: DashboardItem,
  rows: string,
  ir: SpecIR,
  t: Texts,
  route: Imports,
  view: Imports,
  shown: {
    label: string;
    kind: string;
    /** A period's charts count the rows inside it: the expression saying one is chosen. */
    inside?: string;
    /** A chart section's: where its texts are kept ("pages.<page>.<section>"). */
    texts?: string;
  },
): { value: string; code: (data: string) => string } {
  const { label, kind } = shown;
  // One calculation for every chart (T2895): the kit's aggregate, its measure and grouping
  // said once; an average leaves a missing number out, as the single-number tile does.
  route.add("#/kit/aggregate", "aggregate");
  const measure = `${JSON.stringify(item.measure)}, ${item.measure === "count" ? "() => 1" : `(row) => row.${item.field}`}`;
  // A series (groupedBar, stackedBar) splits each bucket by a choice of the model itself, its
  // values in the choice's order; the chart names them by their labels.
  const own = modelNamed(ir, item.model);
  const seriesField = item.series ? own.fields.find((f) => f.name === item.series) : undefined;
  const series =
    seriesField?.type.kind === "choice"
      ? `, { of: (row) => row.${seriesField.name}, values: ${literal(seriesField.type.values)} }`
      : "";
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
      ? `<Chart view="${item.view}" label=${attr(label)} kind="${kind}" app={app} buckets={${data}.buckets}${split(data)}${more}${texts} />`
      : `<BarChart label=${attr(label)} kind="${kind}" app={app} bars={${data}.buckets}${more}${texts} />`;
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
    if (choice.reference) {
      // The referred records as the viewer may read them; a chart grouped by a field they may
      // not read is not shown.
      route.add(`${tn.module}.server`, tn.data).add("#/kit/access", "AccessDenied");
      const map = `${item.name}Of`;
      value = `await ${tn.data}.list(viewer).then((referred) => { const ${map} = new Map(referred.map((r) => [r.id, r.${choice.field}])); return aggregate(${rows}, ${measure}, { by: "choice", choice: (row) => ${map}.get(row.${choice.reference}Id as number), values: ${literal(options)} }${series}); }, (error) => { if (error instanceof AccessDenied) return null; throw error; })`;
    } else
      value = `aggregate(${rows}, ${measure}, { by: "choice", choice: (row) => row.${choice.field}, values: ${literal(options)} }${series})`;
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
  return {
    value: `aggregate(${rows}, ${measure}, { by: "period", date: (row) => row.${item.by}, period: ${JSON.stringify(span)}, timeZone: ${JSON.stringify(ir.app.timezone ?? "UTC")}${shown.inside ? `, inside: ${shown.inside}` : ""} }${series})`,
    code: (data) => drawn(data, ` period="${span}"`),
  };
}

/** A choice field's values and their labels, in its order, from the model's UI description. */
const choiceLabels = (ui: string, field: string) =>
  `Object.fromEntries((${ui}.fields.find((f) => f.name === ${JSON.stringify(field)})?.choices ?? []).map((c) => [c.value, c.label]))`;
