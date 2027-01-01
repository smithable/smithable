import { useEffect, useEffectEvent, useRef, useState } from "react";
import { app } from "#/generated/app";
import type { CustomSectionProps } from "#/generated/custom";
import { AppLink } from "#/kit/AppLink";
import { Section } from "#/kit/Landing";
import { clockText, dateText, whenOf } from "#/kit/time-text";
import { wallTime } from "#/kit/zoned";
import type { load } from "./UpcomingStops.load.server";

type Schedule = Awaited<ReturnType<typeof load>>;
type Stops = NonNullable<Schedule>["stops"];

function StopCard({ stop }: { stop: Stops[number] }) {
  const startLocal = wallTime(new Date(stop.startsAt), app.timeZone);
  const endLocal = wallTime(new Date(stop.endsAt), app.timeZone);
  const start = whenOf(startLocal);
  const end = whenOf(endLocal);
  const sameDay = startLocal.slice(0, 10) === endLocal.slice(0, 10);

  return (
    <li className="space-y-2 py-5">
      <h3 className="wrap-break-word font-heading text-xl font-semibold">{stop.place}</h3>
      {stop.address && <address className="wrap-break-word not-italic">{stop.address}</address>}
      {stop.photo && (
        <img
          src={stop.photo.src}
          alt={stop.photo.alt}
          width={stop.photo.width}
          height={stop.photo.height}
          loading="lazy"
          className="aspect-video w-full max-w-md rounded-lg object-cover"
        />
      )}
      <p className="text-muted-foreground">
        <time dateTime={stop.startsAt}>{dateText(start, { weekday: "long", time: true })}</time>
        {" – "}
        <time dateTime={stop.endsAt}>
          {sameDay
            ? clockText(end.hour, end.minute)
            : dateText(end, { weekday: "long", time: true })}
        </time>
      </p>
      {stop.directionsUrl && (
        <AppLink
          href={stop.directionsUrl}
          className="inline-flex min-h-11 items-center text-primary-text underline underline-offset-4"
        >
          Map and directions
        </AppLink>
      )}
      {stop.menuOverride?.trim() ? (
        <div>
          <h4 className="font-semibold">Menu for this stop</h4>
          <p className="wrap-break-word whitespace-pre-line">{stop.menuOverride}</p>
        </div>
      ) : (
        <AppLink
          href="/"
          className="inline-flex min-h-11 items-center text-primary-text underline underline-offset-4"
        >
          Regular menu
        </AppLink>
      )}
    </li>
  );
}

export function UpcomingStops({
  name,
  texts,
  title,
  text,
  data,
  refresh,
}: CustomSectionProps & { data: Schedule; refresh: () => Promise<Schedule> }) {
  const [schedule, setSchedule] = useState(data);
  const [offline, setOffline] = useState(false);
  const read = useEffectEvent(refresh);
  const retry = useRef<() => void>(() => {});
  useEffect(() => {
    let latest = 0;
    let timer: ReturnType<typeof setTimeout>;
    let last = data;
    let received = performance.now();

    const show = (next: Schedule) => {
      last = next;
      received = performance.now();
      setSchedule(next);
      setOffline(false);
      if (next?.refreshAfter != null)
        timer = setTimeout(update, Math.min(2_147_483_647, Math.max(5_000, next.refreshAfter)));
    };
    async function update() {
      const request = ++latest;
      clearTimeout(timer);
      const next = await read().catch(() => null);
      if (request !== latest) return;
      if (next) return show(next);
      if (!last) return;
      // The phone's clock may disagree with the server. Count from its last answer.
      const at = last.checkedAt + (performance.now() - received);
      setSchedule({ ...last, stops: last.stops.filter((stop) => Date.parse(stop.endsAt) > at) });
      setOffline(true);
      timer = setTimeout(update, 15_000);
    }
    retry.current = update;
    show(data);
    return () => {
      latest++;
      clearTimeout(timer);
    };
  }, [data]);
  const stops = schedule?.stops;

  return (
    <Section id={name} texts={texts} title={title} text={text}>
      <div aria-live="polite">
        {offline && <p>Could not refresh the stops. Trying again.</p>}
        {stops?.length ? (
          <ol className="divide-y divide-border border-y border-border">
            {stops.map((stop) => (
              <StopCard key={stop.id} stop={stop} />
            ))}
          </ol>
        ) : (
          <div className="flex items-center gap-3">
            <p className="text-muted-foreground">
              {schedule ? (offline ? null : "No stop planned.") : "The stops could not be loaded."}
            </p>
            {!schedule && (
              <button
                type="button"
                className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-input px-4 font-semibold hover:bg-muted"
                onClick={() => retry.current()}
              >
                Try again
              </button>
            )}
          </div>
        )}
      </div>
      <AppLink
        href="/catering"
        className="mt-4 inline-flex min-h-11 items-center rounded-md border border-input px-4 font-semibold hover:bg-muted"
      >
        Ask about catering
      </AppLink>
    </Section>
  );
}
