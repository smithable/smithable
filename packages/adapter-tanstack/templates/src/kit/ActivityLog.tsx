// Smithable app kit: the audit log as administrators read it (docs/design/logging.md §3.3):
// who did what to which record and when, newest first, filtered by person, record, what was done
// and time. A deleted record or a removed user can be forgotten in the log from its line.
import { useState } from "react";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import type { Forgotten } from "./audit.server";
import { formatValue } from "./format";
import type { AppUi } from "./model";
import { refusalText } from "./refusal";
import { w } from "./words";

type TimerStep = { id: number; name: string; started: string };

export interface ActivityLine {
  id: number;
  at: Date;
  /** Who, by name: a user's, "visitor", "the app", or "a removed user (#7)", in the app's words. */
  who: string;
  /** What was done, as `didText` says it. */
  action: string;
  /** The record, by its title now, or "a deleted customer (#42)". */
  record?: string;
  fields?: string[] | null;
  /** What touches security, with its values (never a secret). */
  details?: Record<string, string> | null;
  /** When the line is about a deleted record or a removed user: what Forget blanks. */
  forget?: Forgotten;
  /** A mail, call, text or push that was given up, for "Send again". */
  resend?: { mail: number } | { call: number } | { sms: number } | { push: number };
  resumeStep?: TimerStep;
  /** An import the viewer can undo, less than a day old (A 238). */
  undo?: { model: string; id: number };
}

export interface ActivityFilters {
  failures?: string;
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
  onSeen,
  onForget,
  onResend,
  onResumeStep,
  onUndoImport,
}: {
  lines: ActivityLine[];
  app: AppUi;
  /** Without filters (a record's own history), only the lines. */
  filters?: ActivityFilters;
  people?: { id: string; name: string }[];
  models?: { name: string; label: string }[];
  actions?: { name: string; label: string }[];
  /** The targets the app's outgoing calls go to: a filter for each one's deliveries. */
  targets?: string[];
  /** How many calls wait for the filtered target's address. */
  waiting?: number;
  onFilter?: (next: ActivityFilters) => void;
  onSeen?: (id: number) => Promise<unknown>;
  onForget?: (target: Forgotten) => Promise<unknown>;
  onResend?: (again: NonNullable<ActivityLine["resend"]>) => Promise<unknown>;
  onResumeStep?: (step: TimerStep) => Promise<unknown>;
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
      setSaid({ id, text: refusalText(error, w.tryAgain), refused: true });
    }
  };
  const set = (key: keyof ActivityFilters, value: string) =>
    onFilter?.({ ...filters, [key]: value || undefined });
  const select = "h-control rounded-md border border-input bg-background px-2 text-sm";
  return (
    <div data-kit="activity-log" className="space-y-4">
      {filters && (
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex h-control items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={filters.failures === "yes"}
              onChange={(e) => set("failures", e.target.checked ? "yes" : "")}
            />
            {w.unseenFailures}
          </label>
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
                <option key={a.name} value={a.name}>
                  {a.label}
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
        <Card>
          <ol className="divide-y divide-divider">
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
                <span className="font-medium">{line.who}</span>
                <span>{line.action}</span>
                {line.record && <span className="font-medium">{line.record}</span>}
                {line.fields?.length ? (
                  <span className="text-muted-foreground">({line.fields.join(", ")})</span>
                ) : null}
                {line.details && Object.keys(line.details).length ? (
                  <span className="text-muted-foreground">
                    {Object.entries(line.details)
                      .map(([k, v]) => `${(w.detail as Record<string, string>)[k] ?? k}: ${v}`)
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
                {filters?.failures === "yes" && onSeen && (
                  <Button
                    type="button"
                    variant="outline"
                    className="h-7"
                    onClick={() => act(line.id, () => onSeen(line.id))}
                  >
                    {w.markSeen}
                  </Button>
                )}
                {line.resumeStep && onResumeStep && (
                  <Button
                    type="button"
                    variant="outline"
                    className="ml-auto h-7"
                    onClick={() =>
                      act(line.id, async () => line.resumeStep && onResumeStep(line.resumeStep))
                    }
                  >
                    {w.resumeTimerStep}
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
        </Card>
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
  const last = lines.find((l) => /^call(ed| not made)/.test(l.action));
  return (
    <p data-part="target-summary" className="text-sm">
      <span className="font-semibold">{w.callsTo(target)}</span>{" "}
      {last
        ? w.lastCall(
            formatValue({ name: "at", kind: "datetime", label: "", required: false }, last.at, app),
            last.action === "called"
              ? w.answered(String(last.details?.status ?? ""))
              : last.action === "call not made"
                ? w.callNotMade
                : w.callNotMadeYet,
          )
        : w.noCallsYet}
      {waiting ? ` ${w.callsWaiting(waiting)}` : null}
    </p>
  );
}
