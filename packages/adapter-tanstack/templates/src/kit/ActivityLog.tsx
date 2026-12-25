// Smithable app kit: the audit log as administrators read it (docs/design/logging.md §3.3):
// who did what to which record and when, newest first, filtered by person, record, what was done
// and time. A deleted record or a removed user can be forgotten in the log from its line.
import { useState } from "react";
import { Button } from "#/components/ui/button";
import type { Forgotten } from "./audit.server";
import { formatValue } from "./format";
import type { AppUi } from "./model";
import { refusalText } from "./refusal";
import { w } from "./words";

export interface ActivityLine {
  id: number;
  at: Date;
  /** Who, by name: a user's, "visitor", "the app", or "a removed user (#7)". */
  who: string;
  action: string;
  /** The record, by its title now, or "a deleted customer (#42)". */
  record?: string;
  fields?: string[] | null;
  /** What touches security, with its values (never a secret). */
  details?: Record<string, string> | null;
  /** When the line is about a deleted record or a removed user: what Forget blanks. */
  forget?: Forgotten;
  /** A mail or a call that was given up, for "Send again". */
  resend?: { mail: number } | { call: number };
  /** An import of the viewer's own, less than a day old: "Undo the import" (A 238). */
  undo?: { model: string; id: number };
}

/** An action's name as its button reads it: markSent → mark sent. */
const words = (action: string) => action.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();

export interface ActivityFilters {
  who?: string;
  model?: string;
  action?: string;
  from?: string;
  to?: string;
  /** An outgoing call's target: the lines of its deliveries. */
  target?: string;
}

export function ActivityLog({
  lines,
  filters,
  people,
  models,
  actions,
  targets,
  waiting,
  app,
  onFilter,
  onForget,
  onResend,
  onUndoImport,
}: {
  lines: ActivityLine[];
  app: AppUi;
  /** Without filters (a record's own history), only the lines. */
  filters?: ActivityFilters;
  people?: { id: string; name: string }[];
  models?: { name: string; label: string }[];
  actions?: string[];
  /** The targets the app's outgoing calls go to: a filter for each one's deliveries. */
  targets?: string[];
  /** How many calls wait for the filtered target's address. */
  waiting?: number;
  onFilter?: (next: ActivityFilters) => void;
  onForget?: (target: Forgotten) => Promise<unknown>;
  onResend?: (again: { mail: number } | { call: number }) => Promise<unknown>;
  /** Takes an import back; says what was undone (or why not). */
  onUndoImport?: (line: { model: string; id: number }) => Promise<string>;
}) {
  // What came of a line's button, on that line: an import undone, or why nothing was done.
  const [said, setSaid] = useState<{ id: number; text: string; refused?: true }>();
  const act = async (id: number, run: () => Promise<unknown>) => {
    setSaid(undefined);
    try {
      const text = await run();
      if (typeof text === "string") setSaid({ id, text });
    } catch (error) {
      setSaid({ id, text: refusalText(error, w.somethingWentWrong), refused: true });
    }
  };
  const set = (key: keyof ActivityFilters, value: string) =>
    onFilter?.({ ...filters, [key]: value || undefined });
  const select = "h-control rounded-md border border-input bg-background px-2 text-sm";
  return (
    <div data-kit="activity-log" className="space-y-4">
      {filters && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="grid gap-1 text-sm">
            {w.person}
            <select
              className={select}
              value={filters.who ?? ""}
              onChange={(e) => set("who", e.target.value)}
            >
              <option value="">{w.everyone}</option>
              {people?.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            {w.records}
            <select
              className={select}
              value={filters.model ?? ""}
              onChange={(e) => set("model", e.target.value)}
            >
              <option value="">{w.all}</option>
              {models?.map((m) => (
                <option key={m.name} value={m.name}>
                  {m.label}
                </option>
              ))}
            </select>
          </label>
          <label className="grid gap-1 text-sm">
            {w.what}
            <select
              className={select}
              value={filters.action ?? ""}
              onChange={(e) => set("action", e.target.value)}
            >
              <option value="">{w.anything}</option>
              {actions?.map((a) => (
                <option key={a} value={a}>
                  {words(a)}
                </option>
              ))}
            </select>
          </label>
          {targets?.length ? (
            <label className="grid gap-1 text-sm">
              {w.sentTo}
              <select
                className={select}
                value={filters.target ?? ""}
                onChange={(e) => set("target", e.target.value)}
              >
                <option value="">{w.all}</option>
                {targets.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          ) : null}
          <label className="grid gap-1 text-sm">
            {w.from}
            <input
              type="date"
              className={select}
              value={filters.from ?? ""}
              onChange={(e) => set("from", e.target.value)}
            />
          </label>
          <label className="grid gap-1 text-sm">
            {w.to}
            <input
              type="date"
              className={select}
              value={filters.to ?? ""}
              onChange={(e) => set("to", e.target.value)}
            />
          </label>
        </div>
      )}
      {filters?.target ? (
        <TargetSummary target={filters.target} lines={lines} waiting={waiting} app={app} />
      ) : null}
      {lines.length === 0 ? (
        <p className="text-muted-foreground">{w.nothingMatches}</p>
      ) : (
        <ol className="divide-y divide-border rounded-lg border border-border bg-card">
          {lines.map((line) => (
            <li
              key={line.id}
              data-part="line"
              className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 py-3 text-sm"
            >
              <time className="text-muted-foreground tabular-nums">
                {formatValue(
                  { name: "at", kind: "datetime", label: "", required: false },
                  line.at,
                  app,
                )}
              </time>
              <span className="font-medium">
                {line.who === "visitor" ? w.visitor : line.who === "the app" ? w.theApp : line.who}
              </span>
              <span>
                {/* What the preview leaves undone, said as what a published app would do. */}
                {line.action === "kept in the preview"
                  ? w.keptInPreview
                  : line.action === "skipped in the preview"
                    ? w.skippedInPreview
                    : line.action === "calls waiting"
                      ? w.callsWaitForAddress
                      : line.action === "mail to nobody"
                        ? w.mailToNobody
                        : words(line.action)}
              </span>
              {line.record && <span className="font-medium">{line.record}</span>}
              {line.fields?.length ? (
                <span className="text-muted-foreground">({line.fields.join(", ")})</span>
              ) : null}
              {line.details && Object.keys(line.details).length ? (
                <span className="text-muted-foreground">
                  {Object.entries(line.details)
                    .map(([k, v]) => `${k}: ${v}`)
                    .join(", ")}
                </span>
              ) : null}
              {line.resend && onResend && (
                <Button
                  type="button"
                  variant="outline"
                  className="ml-auto h-7"
                  onClick={() => act(line.id, async () => line.resend && onResend(line.resend))}
                >
                  {w.sendAgain}
                </Button>
              )}
              {line.undo && onUndoImport && (
                <Button
                  type="button"
                  variant="outline"
                  className="ml-auto h-7"
                  onClick={() => act(line.id, async () => line.undo && onUndoImport(line.undo))}
                >
                  {w.importUndo}
                </Button>
              )}
              {line.forget && onForget && (
                <Button
                  type="button"
                  variant="outline"
                  className="ml-auto h-7"
                  onClick={() => act(line.id, async () => line.forget && onForget(line.forget))}
                >
                  {w.forgetInLog}
                </Button>
              )}
              {said?.id === line.id && (
                <span
                  role={said.refused ? "alert" : "status"}
                  className={`w-full ${said.refused ? "text-destructive" : "text-muted-foreground"}`}
                >
                  {said.text}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

/** Above a target's deliveries: whether they work, at a glance (its last call: when, and the answer). */
function TargetSummary({
  target,
  lines,
  waiting = 0,
  app,
}: {
  target: string;
  lines: ActivityLine[];
  waiting?: number;
  app: AppUi;
}) {
  const last = lines.find((l) => l.action === "called" || l.action === "call not made");
  return (
    <p data-part="target-summary" className="text-sm">
      <span className="font-semibold">{w.callsTo(target)}</span>{" "}
      {last
        ? w.lastCall(
            formatValue({ name: "at", kind: "datetime", label: "", required: false }, last.at, app),
            last.action === "called"
              ? w.answered(String(last.details?.status ?? ""))
              : w.callNotMade,
          )
        : w.noCallsYet}
      {waiting ? ` ${w.callsWaiting(waiting)}` : null}
    </p>
  );
}
