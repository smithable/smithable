import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { app } from "#/generated/app";
import type { CustomSectionProps } from "#/generated/custom";
import { AppLink } from "#/kit/AppLink";
import { Section } from "#/kit/Landing";
import { now } from "#/kit/now";
import { clockText, dateText, whenOf } from "#/kit/time-text";
import { wallTime } from "#/kit/zoned";
import type { load } from "./UpcomingStops.load.server";

type Stops = NonNullable<Awaited<ReturnType<typeof load>>>["stops"];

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
  data: schedule,
}: CustomSectionProps & { data: Awaited<ReturnType<typeof load>> }) {
  const router = useRouter();
  const refreshAt = schedule?.refreshAt;
  useEffect(() => {
    if (refreshAt == null) return;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      const remaining = refreshAt - now().getTime();
      if (remaining <= 0) void router.invalidate();
      else timer = setTimeout(refresh, Math.min(remaining, 2_147_483_647));
    };
    refresh();
    return () => clearTimeout(timer);
  }, [router, refreshAt]);
  const stops = schedule?.stops;

  return (
    <Section id={name} texts={texts} title={title} text={text}>
      <div aria-live="polite">
        {stops?.length ? (
          <ol className="divide-y divide-border border-y border-border">
            {stops.map((stop) => (
              <StopCard key={stop.id} stop={stop} />
            ))}
          </ol>
        ) : (
          <div className="flex items-center gap-3">
            <p className="text-muted-foreground">
              {schedule ? "No stop planned." : "The stops could not be loaded."}
            </p>
            {!schedule && (
              <button
                type="button"
                className="inline-flex min-h-11 shrink-0 items-center rounded-md border border-input px-4 font-semibold hover:bg-muted"
                onClick={() => void router.invalidate()}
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
