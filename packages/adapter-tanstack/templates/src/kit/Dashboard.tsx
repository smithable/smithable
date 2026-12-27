// Smithable app kit: dashboard tiles. A number, and a bar chart with one bar per month.
// To change one, copy this file into src/custom/components/ and edit the copy.
import { Card } from "#/components/ui/card";
import { AppLink } from "./AppLink";
import type { Bucket } from "./aggregate";
import { compactText, dayText, instantText, moneyText, numberText } from "./format";
import { type AppUi, textMarker } from "./model";
import { now } from "./now";
import { dateText, whenOf } from "./time-text";
import { w } from "./words";
import { wallTime } from "./zoned";

type Kind = "money" | "int" | "decimal";

/** A number as the app shows it: money in the app's currency (stored in cents). */
export function formatNumber(
  kind: Kind,
  value: number | null,
  app: AppUi,
  compact = false,
): string {
  if (value === null) return "—";
  if (kind === "money") return moneyText(value, app.currency, compact);
  if (compact && Math.abs(value) >= 1e4) return compactText(value);
  return numberText(value, { max: kind === "int" ? 0 : 2 });
}

export function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <Card data-kit="tile" className="space-y-2 p-card">
      <h2 className="text-sm font-semibold text-muted-foreground">{label}</h2>
      <p className="text-3xl font-bold tabular-nums">{value}</p>
    </Card>
  );
}

/**
 * A bucket's name: its week's Monday, its month, its quarter or year, or the choice's value. A week
 * or a month of another year than this one has that year too: in `name`, the whole name, and apart
 * from `short` as `year`, for a line of its own under a mark, where the room is narrow.
 */
export function bucketName(
  key: string,
  period: "week" | "month" | "quarter" | "year" | undefined,
  labels: Record<string, string> | undefined,
  timeZone: string | undefined,
): { name: string; short: string; year?: string } {
  if (period === "week" || period === "month") {
    const text = (year: boolean) =>
      period === "week"
        ? dateText(whenOf(key), { year })
        : `${w.monthsShort[Number(key.slice(5, 7)) - 1]}${year ? ` ${key.slice(0, 4)}` : ""}`;
    const other = key.slice(0, 4) !== wallTime(now(), timeZone).slice(0, 4);
    return { name: text(other), short: text(false), ...(other ? { year: key.slice(0, 4) } : {}) };
  }
  const name =
    period === "quarter"
      ? w.quarterOf(Number(key.slice(6)), key.slice(0, 4))
      : period === "year"
        ? key
        : (labels?.[key] ?? key);
  return { name, short: name };
}

/** A chart section's title, marked as its text (the preview picks the section by it). */
export const chartTitle = (texts: string | undefined) =>
  texts ? textMarker(`${texts}.title`) : {};

export function ChartValues({
  rows,
  shown,
  open,
}: {
  rows: { key: string; name: string; value: number | null }[];
  shown: (value: number | null) => string;
  open?: boolean;
}) {
  return (
    <details open={open} className="mt-4 text-sm">
      <summary className="cursor-pointer text-muted-foreground">{w.showValues}</summary>
      <table className="mt-2 w-full">
        <tbody>
          {rows.map((row) => (
            <tr key={row.key}>
              <th scope="row" className="py-1 text-left font-normal">
                {row.name}
              </th>
              <td className="py-1 text-right tabular-nums">{shown(row.value)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** Bars around a shared zero line, with their values written on them. */
export function BarChart({
  label,
  kind,
  app,
  bars,
  period,
  labels,
  texts,
}: {
  label: string;
  kind: Kind;
  app: AppUi;
  /** The buckets of the kit's aggregate: one per period or per value of a choice; an average's
   * bucket with no number is null, written as a dash, with no bar. */
  bars: Bucket[];
  /** A date's bars: their span; none for a choice's. */
  period?: "week" | "month" | "quarter" | "year";
  /** A choice's bars: each value's label. */
  labels?: Record<string, string>;
  /** A chart section's: where its texts are kept, so its title is marked as one. */
  texts?: string;
}) {
  const values = bars.map((bar) => bar.value ?? 0);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values);
  const span = high - low || 1;
  const percent = (value: number) => `${(value / span) * 100}%`;
  const shown = (value: number | null) => formatNumber(kind, value, app);
  const named = bars.map((bar) => ({
    ...bar,
    ...bucketName(bar.key, period, labels, app.timeZone),
  }));
  const dated = named.some((bar) => bar.year);
  return (
    <Card data-kit="tile" className="p-card">
      <h2 className="font-semibold" {...chartTitle(texts)}>
        {label}
      </h2>
      {bars.length === 0 ? (
        <p className="mt-4 text-muted-foreground">{w.noActivityInPeriod}</p>
      ) : (
        <>
          <ol className="mt-6 flex h-56 items-end gap-2 sm:gap-4">
            {named.map((bar) => {
              const value = bar.value ?? 0;
              const negative = value < 0;
              return (
                <li key={bar.key} className="flex h-full min-w-0 flex-1 flex-col pt-5">
                  <span className={`relative flex-1 ${low < 0 ? "mb-5" : ""}`}>
                    {low < 0 && (
                      <span
                        aria-hidden
                        className="absolute inset-x-0 border-t border-border"
                        style={{ bottom: percent(-low) }}
                      />
                    )}
                    <span
                      className="absolute inset-x-0"
                      style={{
                        height: percent(Math.abs(value)),
                        bottom: percent(Math.min(value, 0) - low),
                      }}
                    >
                      <span
                        aria-hidden
                        className={`mx-auto block h-full w-full max-w-16 bg-chart-1 ${negative ? "rounded-b-md" : "rounded-t-md"}`}
                      />
                      <span
                        className={`absolute inset-x-0 truncate text-center text-xs font-semibold tabular-nums ${negative ? "top-full pt-1" : "bottom-full pb-1"}`}
                      >
                        {shown(bar.value)}
                      </span>
                    </span>
                  </span>
                  <span className="mt-1 text-center text-xs text-muted-foreground" title={bar.name}>
                    <span className="block truncate">{bar.short}</span>
                    {/* Every bar has the line when one does, so the baselines stay aligned. */}
                    {dated && <span className="block">{bar.year ?? "\u00a0"}</span>}
                  </span>
                </li>
              );
            })}
          </ol>
          <ChartValues rows={named} shown={shown} />
        </>
      )}
    </Card>
  );
}

/**
 * What is due (look-gap §4): the records in their date's order, the overdue first and marked, each
 * leading to its page; with nothing due, a line that says so.
 */
export function DueList({
  label,
  rows,
  href,
}: {
  label: string;
  rows: { id: number; title: string; day: string; overdue: boolean }[];
  /** The record's page, with ${id} for its id. */
  href?: string;
}) {
  return (
    <Card data-kit="tile" data-part="due" className="space-y-3 p-card">
      <h2 className="text-sm font-semibold text-muted-foreground">{label}</h2>
      {rows.length ? (
        <ul className="divide-y">
          {rows.map((row) => (
            <li
              key={row.id}
              // On a phone the title takes its own line and wraps; its badge and day go under it (T975).
              className="relative flex items-center justify-between gap-x-3 gap-y-1 py-2 pointer-coarse:min-h-11 max-sm:flex-wrap"
            >
              {href ? (
                <AppLink
                  href={href.replace("${id}", String(row.id))}
                  className="min-w-0 font-medium after:absolute after:inset-0 hover:underline max-sm:basis-full max-sm:[overflow-wrap:anywhere] sm:truncate"
                >
                  {row.title}
                </AppLink>
              ) : (
                <span className="min-w-0 font-medium max-sm:basis-full max-sm:[overflow-wrap:anywhere] sm:truncate">
                  {row.title}
                </span>
              )}
              <span className="flex shrink-0 items-center gap-2 text-sm text-muted-foreground tabular-nums">
                {row.overdue && (
                  <span
                    data-part="overdue"
                    className="rounded-full bg-destructive px-2 text-xs font-semibold text-destructive-foreground"
                  >
                    {w.overdue}
                  </span>
                )}
                {dayText(row.day)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{w.nothingDue}</p>
      )}
    </Card>
  );
}

/** The app's latest changes, for administrators: who did what, and the way to all of it. */
export function RecentChanges({
  label,
  lines,
  all,
}: {
  label: string;
  lines: { id: number; at: Date; who: string; action: string; record?: string }[];
  /** The Activity page. */
  all: string;
}) {
  return (
    <Card data-kit="tile" data-part="recent" className="space-y-3 p-card">
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-sm font-semibold text-muted-foreground">{label}</h2>
        <AppLink
          href={all}
          className="text-sm font-medium text-primary-text hover:underline pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center"
        >
          {w.activity}
        </AppLink>
      </div>
      {lines.length ? (
        <ul className="divide-y text-sm">
          {lines.map((line) => (
            <li key={line.id} className="flex items-baseline justify-between gap-3 py-2">
              <span className="min-w-0">
                <span className="font-medium">{line.who}</span> {line.action}
                {line.record ? <> {line.record}</> : null}
              </span>
              <time
                dateTime={new Date(line.at).toISOString()}
                className="shrink-0 text-muted-foreground tabular-nums"
              >
                {instantText(line.at, undefined, { time: true })}
              </time>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted-foreground">{w.nothingYet}</p>
      )}
    </Card>
  );
}

/** A dashboard over no records yet: one sentence and the way to the first list, not zeros. */
export function QuietDashboard({ href, label }: { href: string; label: string }) {
  return (
    <div data-kit="dashboard" data-part="quiet" className="max-w-prose space-y-3 py-6">
      <p className="text-muted-foreground">{w.nothingHereYet}</p>
      <AppLink href={href} className="font-medium text-primary-text hover:underline">
        {label}
      </AppLink>
    </div>
  );
}
