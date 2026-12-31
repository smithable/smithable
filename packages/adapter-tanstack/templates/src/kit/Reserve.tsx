// Smithable app kit: the reservation block. On a record with places (a session), a signed-in
// person books one in a step, sees that they are booked, and cancels; visitors are asked to
// sign in. The places are checked again where the booking is written: two people cannot both
// take the last one. To change it, copy this file into src/custom/components/ and edit the copy.

import { useRouter } from "@tanstack/react-router";
import { CircleAlert, CircleCheck } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button, buttonVariants } from "#/components/ui/button";
import { AppLink } from "./AppLink";
import { announce } from "./announce";
import { focusIfLost, focusTarget, useAfterDraw } from "./focus";
import { textMarker } from "./model";
import { refusalText } from "./refusal";
import { clockText, dateText, whenAt } from "./time-text";
import { w } from "./words";

export interface Places {
  left: number;
  max: number;
  /** The viewer's own bookings, each with what tells it from the others (a guest's name). */
  own: { id: number; name: string }[];
  canBook: boolean;
  /** The booking's own form, where its page depends on who books; else the block is given it. */
  form?: string;
  signedIn: boolean;
  /** When booking closes and when cancelling does (ISO times), where the capacity says so. */
  closesAt?: string | null;
  cancelUntilAt?: string | null;
}

/** A deadline in the app's time zone: its time alone today, its day and time otherwise. */
function deadline(iso: string, appZone: string | undefined): string {
  const at = whenAt(iso, appZone);
  const today = whenAt(new Date(), appZone);
  return at.year === today.year && at.month === today.month && at.day === today.day
    ? clockText(at.hour, at.minute)
    : dateText(at, { weekday: "short", time: true });
}

/** On a booking's own page, once its place is closed to its owner: since when, and whom to ask. */
export function PlaceClosed({ at, timeZone }: { at: string; timeZone?: string }) {
  return (
    <p data-kit="place-closed" className="mt-10 max-w-3xl text-sm text-muted-foreground">
      {w.cancellingClosedAt(deadline(at, timeZone))}
    </p>
  );
}

export function Reserve({
  id,
  load,
  book,
  form,
  cancel,
  bookLabel = w.bookAPlace,
  cancelLabel = w.cancelBooking,
  fullLabel = w.full,
  bookedLabel = w.youAreBooked,
  texts,
  timeZone,
}: {
  /** The record whose places these are (the session). */
  id: number;
  load: (options: { data: number }) => Promise<Places | null>;
  /** Books in one step; left out where a booking needs more than its place. */
  book?: (options: { data: number }) => Promise<unknown>;
  /** The booking's own form, this record filled in, where one step is not enough. */
  form?: string;
  /** Deletes the viewer's booking. */
  cancel: (options: { data: { id: number } }) => Promise<unknown>;
  bookLabel?: string;
  cancelLabel?: string;
  fullLabel?: string;
  bookedLabel?: string;
  /** Where the labels are in the content file, for the preview's Select (models.<Model>.reserve). */
  texts?: string;
  /** The app's time zone, for the deadlines. */
  timeZone?: string;
}) {
  const [places, setPlaces] = useState<Places | null>();
  const [busy, setBusy] = useState(false);
  // The booking whose cancelling is asked about.
  const [asking, setAsking] = useState<number>();
  const [failure, setFailure] = useState<string>();
  // The button and its question replace each other, and the focus goes along: to the answer that
  // changes nothing, so Enter pressed twice cancels nothing, and back.
  const cancelButtons = useRef(new Map<number, HTMLButtonElement | null>());
  const keepButton = useRef<HTMLButtonElement>(null);
  const afterDraw = useAfterDraw();
  const ask = (booking: number, on: boolean) => {
    setAsking(on ? booking : undefined);
    afterDraw(() => focusTarget(on ? keepButton.current : cancelButtons.current.get(booking)));
  };
  const booked = useRef<HTMLParagraphElement>(null);
  const failed = useRef<HTMLParagraphElement>(null);
  const count = useRef<HTMLParagraphElement>(null);
  const bookId = useId();
  const router = useRouter();
  useEffect(() => {
    load({ data: id }).then(setPlaces, () => setPlaces(null));
  }, [id, load]);
  if (places === undefined)
    return <p className="text-sm text-muted-foreground">{w.checkingPlaces}</p>;
  if (places === null) return null;

  const run = async (action: () => Promise<unknown>, cancelled?: number) => {
    setBusy(true);
    setFailure(undefined);
    let done = false;
    try {
      await action();
      done = true;
    } catch (error) {
      setFailure(refusalText(error, w.tryAgain, { full: w.lastPlaceTaken, changes: true }));
    } finally {
      setAsking(undefined);
      const after = await load({ data: id }).catch(() => null);
      setPlaces(after);
      setBusy(false);
      // A refusal is an alert of its own.
      if (done && after)
        announce(after.own.length ? bookedLabel : w.placesLeft(after.left, after.max));
      // The pressed button is gone: to what says how it went, or to the next thing to do.
      const next = () => {
        if (cancelled === undefined) return booked.current ?? failed.current;
        if (!done) return failed.current ?? cancelButtons.current.get(cancelled);
        if (after?.own.length) return booked.current;
        return document.getElementById(bookId) ?? count.current;
      };
      afterDraw(() => focusIfLost(next));
      // What the page around the block shows of the bookings, too.
      void router.invalidate();
    }
  };
  // Back to this page after signing in.
  const here =
    typeof window === "undefined" ? "/" : window.location.pathname + window.location.search;
  const signIn = `/sign-in?redirect=${encodeURIComponent(here)}`;
  const full = places.left === 0;
  // More than one of the person's own: each is named, and cancelled by itself.
  const several = places.own.length > 1;
  // The capacity's deadlines (the booking starter: until the class starts): said before them,
  // and past them the button goes and the sentence says when it closed.
  const past = (iso?: string | null) => Boolean(iso && Date.parse(iso) <= Date.now());
  const bookingClosed = past(places.closesAt);
  const cancellingClosed = past(places.cancelUntilAt);
  const note = (text: string) => <p className="text-sm text-muted-foreground">{text}</p>;
  const mark = (key: string) => (texts ? textMarker(`${texts}.${key}`) : {});

  return (
    <div data-kit="reserve" className="space-y-3">
      <p ref={count} className="font-semibold tabular-nums">
        {full ? <span {...mark("full")}>{fullLabel}</span> : w.placesLeft(places.left, places.max)}
      </p>
      {places.own.length ? (
        <div className="space-y-3">
          <p ref={booked} className="flex items-center gap-2 text-success">
            <CircleCheck aria-hidden className="size-5 shrink-0" />
            <span {...mark("booked")}>{bookedLabel}</span>
          </p>
          {cancellingClosed && places.cancelUntilAt ? (
            note(w.cancellingClosedAt(deadline(places.cancelUntilAt, timeZone)))
          ) : (
            <>
              {places.own.map((booking) => (
                <div
                  key={booking.id}
                  data-part="booking"
                  className="flex flex-wrap items-center gap-2"
                >
                  {asking === booking.id ? (
                    <>
                      <span>{several ? w.cancelBookingOf(booking.name) : w.cancelYourBooking}</span>
                      <Button
                        type="button"
                        variant="destructive"
                        disabled={busy}
                        onClick={() => run(() => cancel({ data: { id: booking.id } }), booking.id)}
                      >
                        {w.yesCancelIt}
                      </Button>
                      <Button
                        ref={keepButton}
                        type="button"
                        variant="outline"
                        disabled={busy}
                        onClick={() => ask(booking.id, false)}
                      >
                        {w.keepIt}
                      </Button>
                    </>
                  ) : (
                    <>
                      {several && <span className="min-w-0 break-words">{booking.name}</span>}
                      <Button
                        ref={(button) => {
                          cancelButtons.current.set(booking.id, button);
                        }}
                        type="button"
                        variant="outline"
                        disabled={busy}
                        aria-label={several ? `${cancelLabel}: ${booking.name}` : undefined}
                        onClick={() => ask(booking.id, true)}
                      >
                        <span {...mark("cancel")}>{cancelLabel}</span>
                      </Button>
                    </>
                  )}
                </div>
              ))}
              {places.cancelUntilAt &&
                note(w.cancelUntil(deadline(places.cancelUntilAt, timeZone)))}
            </>
          )}
        </div>
      ) : bookingClosed && places.closesAt ? (
        note(w.bookingClosedAt(deadline(places.closesAt, timeZone)))
      ) : !places.signedIn && full ? (
        // Nothing to book; who has a place already finds it signed in.
        <p className="text-sm text-muted-foreground">
          {w.bookedAlready}{" "}
          <AppLink href={signIn} className="underline">
            {w.signIn}
          </AppLink>
        </p>
      ) : !places.signedIn ? (
        <AppLink href={signIn} className={buttonVariants({ variant: "default" })}>
          {w.signInToBook}
        </AppLink>
      ) : places.canBook && !full && (book || places.form || form) ? (
        <>
          {book ? (
            <Button
              id={bookId}
              type="button"
              disabled={busy}
              onClick={() =>
                run(async () => {
                  // A place paid for goes on to the provider's page (payments.md §4.1).
                  const made = (await book({ data: id })) as { pay?: string } | undefined;
                  if (made?.pay) window.location.assign(made.pay);
                })
              }
            >
              {busy ? w.booking : <span {...mark("book")}>{bookLabel}</span>}
            </Button>
          ) : (
            <AppLink
              id={bookId}
              href={places.form ?? form}
              className={buttonVariants({ variant: "default" })}
            >
              <span {...mark("book")}>{bookLabel}</span>
            </AppLink>
          )}
          {places.closesAt && note(w.bookUntil(deadline(places.closesAt, timeZone)))}
        </>
      ) : null}
      {failure && (
        <p ref={failed} role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          {failure}
        </p>
      )}
    </div>
  );
}
