// Smithable app kit: choosing a time someone has free (docs/design/appointments.md §1, §4). It is
// the start field's own control: a strip of two weeks of days, with Previous and Next, and the
// chosen day's free times, the first day with any chosen at first. Who (or anyone, when the form
// leaves it empty) and how long come from the form; a time chosen for anyone sets who in the form
// too. The server checks the time again where the record is written. To change it, copy this file
// into src/custom/components/.
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import { announce } from "./announce";
import { focusTarget } from "./focus";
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

/** The days the strip shows at a time. */
const DAYS = 14;

/** Scrolls the strip, never the page, to its chosen day when a narrow screen hides it. */
function reveal(day: HTMLElement | null) {
  const strip = day?.parentElement;
  if (!day || !strip) return;
  let left = 0;
  const show = () => {
    const at = day.getBoundingClientRect();
    const seen = strip.getBoundingClientRect();
    if (at.left < seen.left || at.right > seen.right)
      strip.scrollLeft += at.left - seen.left - (seen.width - at.width) / 2;
    left = strip.scrollLeft;
  };
  show();
  if (typeof ResizeObserver === "undefined") return;
  // Again when the strip narrows (a phone turned upright) or a web font that has come makes its
  // labels wider, but never once the person has scrolled it: away from where it was put, or from
  // its end if the browser has since moved it there, which is then where it was put.
  let scrolled = false;
  const moved = () => {
    const end = strip.scrollWidth - strip.clientWidth;
    left = Math.sign(left) * Math.min(Math.abs(left), end);
    scrolled ||= Math.abs(strip.scrollLeft - left) > 1;
    return scrolled;
  };
  const again = () => void (moved() || show());
  const watch = new ResizeObserver(again);
  watch.observe(strip);
  const gone = new AbortController();
  strip.addEventListener("scroll", moved, { signal: gone.signal });
  document.fonts.addEventListener("loadingdone", again, { signal: gone.signal });
  return () => {
    watch.disconnect();
    gone.abort();
  };
}

function Slots({
  id,
  value,
  record,
  onChange,
  values = {},
  set,
  timeZone,
  refused,
  sent,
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
  // The first look of all ends by choosing its day, which looks once more: that one goes on from it.
  const goesOn = useRef(false);
  // A new choice of what to book keeps the day of the time chosen; with none it looks again from
  // today, for the first day with a free time.
  const [lengthSeen, setLengthSeen] = useState(length);
  if (length !== lengthSeen) {
    setLengthSeen(length);
    setDay(chosen.slice(0, 10) || undefined);
  }
  // A refused save looks again (below), and a time refused as not free is not shown as one.
  const [refusedSeen, setRefusedSeen] = useState(refused);
  const [gone, setGone] = useState<string | boolean>();
  if (refused !== refusedSeen) {
    setRefusedSeen(refused);
    if (refused instanceof Error && /^(not-free:|time-passed$)/.test(refused.message))
      // The time that was sent: another may have been chosen while the save ran.
      setGone(sent ?? value);
  }
  useEffect(() => {
    const told = goesOn.current;
    goesOn.current = false;
    if (length === null) return setTimes(null);
    let current = true;
    setTimes(undefined);
    setFailed(false);
    if (!told) announce(w.findingTimes);
    load({ data: { resource, length, date: day ?? today, first: day === undefined, record } }).then(
      (found) => {
        if (!current) return;
        setTimes(found);
        if (day === undefined) {
          goesOn.current = true;
          setDay(found.date);
        } else announce(found.times.length ? w.timesFound(found.times.length) : w.noFreeTimes);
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
  }, [load, resource, length, day, today, look, refused, record]);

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
  // The strip's two weeks, counted from today's: those that hold the day shown.
  const page = (date: string) =>
    Math.floor((Date.parse(date) - Date.parse(today)) / 86_400_000 / DAYS);
  const days = Array.from({ length: DAYS }, (_, i) => addDays(today, page(shown) * DAYS + i));
  // Back to today's, or to a past booking's own.
  const earliest = Math.min(0, page(chosen.slice(0, 10) || today));
  // The time chosen (a booking's own, which its own record takes) is among those shown, until a
  // save says it is not free.
  const listed = (times?.times ?? []).map((t) => ({
    resource: t.resource,
    wall: wallTime(new Date(t.at), timeZone),
    own: wallTime(new Date(t.at), zone),
  }));
  if (
    value &&
    value !== gone &&
    chosen.slice(0, 10) === shown &&
    !listed.some((t) => t.own === value)
  )
    listed.push({ resource: resource ?? 0, wall: chosen, own: value });
  listed.sort((a, b) => a.wall.localeCompare(b.wall));
  return (
    <div {...group} data-kit="slots" className="min-w-0 space-y-3">
      <fieldset className="flex w-0 min-w-full gap-2 overflow-x-auto pb-1">
        <legend className="sr-only">{w.day}</legend>
        {days.map((date) => (
          <button
            key={date}
            ref={date === shown ? reveal : undefined}
            type="button"
            aria-pressed={date === shown}
            onClick={() => setDay(date)}
            className={cn(
              "min-h-control shrink-0 rounded-md border border-input px-3 text-sm whitespace-nowrap",
              date === shown
                ? "border-primary bg-primary text-primary-foreground"
                : "bg-background",
            )}
          >
            {dayName(date)}
          </button>
        ))}
      </fieldset>
      {/* Two weeks on or back, to the same weekday: the day whose times are shown is in the strip. */}
      <div className="flex justify-between gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={page(shown) <= earliest}
          onClick={() => setDay(addDays(shown, -DAYS))}
        >
          <ChevronLeft aria-hidden />
          {w.previous}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          onClick={() => setDay(addDays(shown, DAYS))}
        >
          {w.next}
          <ChevronRight aria-hidden />
        </Button>
      </div>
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
                  "min-h-control min-w-20 rounded-md border border-input px-3 text-sm tabular-nums",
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
    requestAnimationFrame(() => focusTarget((on ? keepButton : cancelButton).current));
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
