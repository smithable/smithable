// Smithable app kit: choosing a time someone has free (docs/design/appointments.md §1, §4). It is
// the start field's own control: a strip of days from today and the chosen day's free times, the
// first day with any chosen at first. Who (or anyone, when the form leaves it empty) and how long
// come from the form; a time chosen for anyone sets who in the form too. The server checks the
// time again where the record is written. To change it, copy this file into src/custom/components/.
import { useEffect, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import type { FieldControlProps } from "./model";
import { addDays } from "./slots";
import { clockText, dateText, shownZone, whenOf } from "./time-text";
import { w } from "./words";
import { instantOf, wallTime } from "./zoned";

interface Times {
  date: string;
  times: { at: string; resource: number }[];
}

type Load = (options: {
  data: {
    resource: number | null;
    length: number;
    date: string;
    first?: boolean;
    record?: number;
  };
}) => Promise<Times>;

/** The form's fields that say who and how long, or the minutes when the app fills them in. */
interface Keys {
  resource: string;
  length: string;
  minutes?: number;
}

/** The start field's control for a model whose records take someone's time. */
export function bindSlots(load: Load, keys: Keys) {
  return function SlotsInput(props: FieldControlProps) {
    return <Slots {...props} load={load} keys={keys} />;
  };
}

/**
 * What a time away's form asks before it is saved: whether to lay it over the bookings that lie in
 * it, which stay as they are. One saved with its time unchanged asks nothing.
 */
export function asksBooked(
  count: (options: { data: { resource: number; from: Date; until: Date } }) => Promise<number>,
  keys: { resource: string; from: string; until: string },
) {
  const time = (row: Record<string, unknown>) => [
    row[keys.resource],
    row[keys.from],
    row[keys.until],
  ];
  return async (values: Record<string, unknown>, before?: Record<string, unknown>) => {
    const [resource, from, until] = time(values);
    if (!resource || !(from instanceof Date) || !(until instanceof Date)) return undefined;
    if (before && JSON.stringify(time(before)) === JSON.stringify(time(values))) return undefined;
    const n = await count({ data: { resource: Number(resource), from, until } });
    return n ? w.bookedUnder(n) : undefined;
  };
}

const DAYS = 14;

function Slots({
  id,
  value,
  record,
  onChange,
  values = {},
  set,
  timeZone,
  load,
  keys,
  "aria-describedby": describedBy,
}: FieldControlProps & { load: Load; keys: Keys }) {
  // The form's text is in the person's zone (format.ts), the days and times here in the app's.
  const zone = shownZone(timeZone);
  const chosen = value ? wallTime(instantOf(value, zone), timeZone) : "";
  const today = wallTime(new Date(), timeZone).slice(0, 10);
  const resource = values[keys.resource] ? Number(values[keys.resource]) : null;
  const length = values[keys.length] ? Number(values[keys.length]) : (keys.minutes ?? null);
  // A booking being changed opens on its own day; a new one on the first day with a free time.
  const [day, setDay] = useState<string | undefined>(chosen.slice(0, 10) || undefined);
  const [times, setTimes] = useState<Times | null>();
  // The times that could not be read are said so, never as none; each look again counts one.
  const [failed, setFailed] = useState(false);
  const [look, setLook] = useState(0);
  // A new choice of what to book looks again from today, for the first day with a free time.
  const [lengthSeen, setLengthSeen] = useState(length);
  if (length !== lengthSeen) {
    setLengthSeen(length);
    setDay(undefined);
  }
  useEffect(() => {
    if (length === null) return setTimes(null);
    let current = true;
    setTimes(undefined);
    setFailed(false);
    load({ data: { resource, length, date: day ?? today, first: day === undefined, record } }).then(
      (found) => {
        if (!current) return;
        setTimes(found);
        if (day === undefined) setDay(found.date);
      },
      () => {
        if (!current) return;
        setTimes({ date: day ?? today, times: [] });
        setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [load, resource, length, day, today, look, record]);

  /** A time as the person's clock shows it ("2026-10-21T10:15"), beside the app's wall time. */
  const clock = (own: string, wall: string) => {
    const shown = whenOf(own);
    const time = clockText(shown.hour, shown.minute);
    // Past midnight where the person is: the day says so, under the app's day it belongs to.
    return own.slice(0, 10) === wall.slice(0, 10)
      ? time
      : `${w.weekdaysShort[shown.weekday]} ${time}`;
  };
  const dayName = (date: string) => dateText(whenOf(date), { weekday: "short" });
  // The field is the group of its buttons, named by the form's label; before there are any, the
  // line in their place takes the focus a refused save gives the field.
  const group = {
    id,
    role: "group",
    "aria-labelledby": `${id}-label`,
    "aria-describedby": describedBy,
  };
  if (length === null)
    return (
      <div {...group} tabIndex={-1} className="text-sm text-muted-foreground">
        {w.chooseLengthFirst}
      </div>
    );
  const shown = day ?? today;
  // The time chosen (a booking's own, which its own record takes) is always among those shown.
  const listed = (times?.times ?? []).map((t) => ({
    resource: t.resource,
    wall: wallTime(new Date(t.at), timeZone),
    own: wallTime(new Date(t.at), zone),
  }));
  if (value && chosen.slice(0, 10) === shown && !listed.some((t) => t.own === value))
    listed.push({ resource: resource ?? 0, wall: chosen, own: value });
  listed.sort((a, b) => a.wall.localeCompare(b.wall));
  return (
    <div {...group} data-kit="slots" className="min-w-0 space-y-3">
      <fieldset className="flex w-0 min-w-full gap-2 overflow-x-auto pb-1">
        <legend className="sr-only">{w.day}</legend>
        {Array.from({ length: DAYS }, (_, i) => addDays(today, i)).map((date) => (
          <button
            key={date}
            type="button"
            aria-pressed={date === shown}
            onClick={() => setDay(date)}
            className={cn(
              "min-h-control shrink-0 rounded-md border px-3 text-sm whitespace-nowrap",
              date === shown
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-background",
            )}
          >
            {dayName(date)}
          </button>
        ))}
      </fieldset>
      {failed && (
        <div className="flex flex-wrap items-center gap-3">
          <p role="alert" className="text-sm text-destructive">
            {w.timesNotRead}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={() => setLook(look + 1)}>
            {w.lookAgain}
          </Button>
        </div>
      )}
      {times === undefined ? (
        <p className="text-sm text-muted-foreground">{w.findingTimes}</p>
      ) : !listed.length ? (
        !failed && <p className="text-sm text-muted-foreground">{w.noFreeTimes}</p>
      ) : (
        <fieldset className="flex min-w-0 flex-wrap gap-2">
          <legend className="sr-only">{w.chooseTime}</legend>
          {listed.map(({ wall, own, resource: free }) => {
            return (
              <button
                key={wall}
                type="button"
                aria-pressed={value === own}
                data-part="time"
                onClick={() => {
                  onChange(own);
                  if (resource === null && free) set?.(keys.resource, String(free));
                }}
                className={cn(
                  "min-h-control min-w-20 rounded-md border px-3 text-sm tabular-nums",
                  value === own
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-background",
                )}
              >
                {clock(own, wall)}
              </button>
            );
          })}
        </fieldset>
      )}
    </div>
  );
}

/** Whether the viewer may cancel their own booking now, or it is too late to do it here. */
export interface Cancellable {
  can: boolean;
  late: boolean;
}

/**
 * The owner's Cancel on a booking that takes someone's time (appointments.md §1): offered until
 * the window before the start closes, then a line saying to contact the business. It asks first.
 */
export function CancelOwn({
  id,
  load,
  cancel,
}: {
  id: number;
  load: (options: { data: number }) => Promise<Cancellable | null>;
  cancel: (options: { data: number }) => Promise<unknown>;
}) {
  const [state, setState] = useState<Cancellable | null>();
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  // The button and its question replace each other, and the focus goes along: to the answer that
  // changes nothing, so Enter pressed twice cancels nothing, and back.
  const cancelButton = useRef<HTMLButtonElement>(null);
  const keepButton = useRef<HTMLButtonElement>(null);
  const ask = (on: boolean) => {
    setAsking(on);
    requestAnimationFrame(() => (on ? keepButton : cancelButton).current?.focus());
  };
  useEffect(() => {
    load({ data: id }).then(setState, () => setState(null));
  }, [id, load]);
  if (!state || (!state.can && !state.late)) return null;
  if (!state.can)
    return (
      <p data-kit="cancel-own" className="text-sm text-muted-foreground">
        {w.tooLateToCancel}
      </p>
    );
  const run = async () => {
    setBusy(true);
    setFailure(undefined);
    try {
      await cancel({ data: id });
      window.location.reload();
    } catch {
      setFailure(w.tryAgain);
      setState(await load({ data: id }).catch(() => null));
    } finally {
      setBusy(false);
      setAsking(false);
    }
  };
  return (
    <div data-kit="cancel-own" className="space-y-2">
      {asking ? (
        <div className="flex flex-wrap items-center gap-2">
          <span>{w.cancelYourBooking}</span>
          <Button type="button" variant="destructive" disabled={busy} onClick={run}>
            {w.yesCancelIt}
          </Button>
          <Button
            ref={keepButton}
            type="button"
            variant="outline"
            disabled={busy}
            onClick={() => ask(false)}
          >
            {w.keepIt}
          </Button>
        </div>
      ) : (
        <Button ref={cancelButton} type="button" variant="outline" onClick={() => ask(true)}>
          {w.cancelBooking}
        </Button>
      )}
      {failure && (
        <p role="alert" className="text-sm text-destructive">
          {failure}
        </p>
      )}
    </div>
  );
}
