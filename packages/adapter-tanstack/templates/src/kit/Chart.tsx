// Smithable app kit: a chart drawn as a line, a pie or a donut (docs/design/dashboard-and-section-charts.md),
// with shadcn/ui's chart and Recharts. Bars are the dashboard's own (Dashboard.tsx).
// To change one, copy this file into src/custom/components/ and edit the copy.

import { CartesianGrid, Cell, Line, LineChart, Pie, PieChart, XAxis, YAxis } from "recharts";
import { Card } from "#/components/ui/card";
import {
  type ChartConfig,
  ChartContainer,
  ChartTooltip,
  ChartTooltipContent,
} from "#/components/ui/chart";
import type { Bucket } from "./aggregate";
import { bucketName, formatNumber } from "./Dashboard";
import type { AppUi } from "./model";
import { w } from "./words";

type Kind = "money" | "int" | "decimal";
const COLORS = ["--chart-1", "--chart-2", "--chart-3", "--chart-4", "--chart-5"];

/**
 * A line over periods, or the shares of a choice's values as a pie or a donut. The exact numbers
 * are always in a table under it, so the chart reads without a pointer or color.
 */
export function Chart({
  view,
  label,
  kind,
  app,
  buckets,
  period,
  labels,
}: {
  view: "line" | "pie" | "donut";
  label: string;
  kind: Kind;
  app: AppUi;
  /** The buckets of the kit's aggregate; an average's bucket with no number is null. */
  buckets: Bucket[];
  /** A line's span; none for a pie's or a donut's. */
  period?: "week" | "month" | "quarter" | "year";
  /** A choice's values: each one's label. */
  labels?: Record<string, string>;
}) {
  const rows = buckets.map((b, i) => ({
    key: b.key,
    name: bucketName(b.key, period, labels),
    value: b.value,
    fill: `var(${COLORS[i % COLORS.length]})`,
  }));
  const shown = (value: unknown) =>
    formatNumber(kind, typeof value === "number" ? value : null, app);
  const config: ChartConfig = {
    value: { label, color: "var(--chart-1)" },
    ...Object.fromEntries(rows.map((r) => [r.key, { label: r.name, color: r.fill }])),
  };
  // A pie leaves out what has nothing to share; a line keeps a gap where a number is missing.
  const slices = rows.filter((r) => (r.value ?? 0) > 0);
  return (
    <Card data-kit="tile" data-chart={view} className="p-card">
      <h2 className="font-semibold">{label}</h2>
      {buckets.length === 0 || (view !== "line" && slices.length === 0) ? (
        <p className="mt-4 text-muted-foreground">{w.noActivityInPeriod}</p>
      ) : (
        <>
          <ChartContainer config={config} className="mt-6 h-56 w-full">
            {view === "line" ? (
              <LineChart data={rows} accessibilityLayer>
                <CartesianGrid vertical={false} />
                <XAxis dataKey="name" tickLine={false} axisLine={false} />
                <YAxis
                  width="auto"
                  tickLine={false}
                  axisLine={false}
                  tickFormatter={(v: number) => formatNumber(kind, v, app, true)}
                />
                <ChartTooltip
                  content={<ChartTooltipContent formatter={(value) => shown(value)} />}
                />
                <Line
                  dataKey="value"
                  stroke="var(--color-value)"
                  strokeWidth={2}
                  dot={{ r: 3 }}
                  connectNulls={false}
                  isAnimationActive={false}
                />
              </LineChart>
            ) : (
              <PieChart>
                <ChartTooltip
                  content={
                    <ChartTooltipContent nameKey="key" formatter={(value) => shown(value)} />
                  }
                />
                <Pie
                  data={slices}
                  dataKey="value"
                  nameKey="key"
                  innerRadius={view === "donut" ? "55%" : 0}
                  isAnimationActive={false}
                >
                  {slices.map((s) => (
                    <Cell key={s.key} fill={s.fill} />
                  ))}
                </Pie>
              </PieChart>
            )}
          </ChartContainer>
          <details className="mt-4 text-sm">
            <summary className="cursor-pointer text-muted-foreground">{w.showValues}</summary>
            <table className="mt-2 w-full">
              <tbody>
                {rows.map((r) => (
                  <tr key={r.key}>
                    <th scope="row" className="py-1 text-left font-normal">
                      {r.name}
                    </th>
                    <td className="py-1 text-right tabular-nums">{shown(r.value)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </details>
        </>
      )}
    </Card>
  );
}
