// Smithable app kit: the reservation block. On a record with places (a session), a signed-in
// person books one in a step, sees that they are booked, and cancels; visitors are asked to
// sign in. The places are checked again where the booking is written: two people cannot both
// take the last one. To change it, copy this file into src/custom/components/ and edit the copy.
import { CircleAlert, CircleCheck } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Button, buttonVariants } from "#/components/ui/button";
import { AppLink } from "./AppLink";
import { textMarker } from "./model";
import { clockText, dateText, whenAt } from "./time-text";
import { w } from "./words";

export interface Places {
  left: number;
  max: number;
  /** The viewer's own booking, if they have one. */
  mine?: number;
  canBook: boolean;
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
  const [asking, setAsking] = useState(false);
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
    load({ data: id }).then(setPlaces, () => setPlaces(null));
  }, [id, load]);
  if (places === undefined)
    return <p className="text-sm text-muted-foreground">{w.checkingPlaces}</p>;
  if (places === null) return null;

  const run = async (action: () => Promise<unknown>) => {
    setBusy(true);
    setFailure(undefined);
    try {
      await action();
    } catch (error) {
      const message = error instanceof Error ? error.message : "";
      setFailure(
        message === "full"
          ? w.lastPlaceTaken
          : message === "closed"
            ? w.bookingClosed
            : message === "cancel-closed"
              ? w.cancellingClosed
              : message.startsWith(w.tooMany("\0").split("\0")[0] ?? "")
                ? message
                : w.tryAgain,
      );
    } finally {
      setAsking(false);
      setPlaces(await load({ data: id }).catch(() => null));
      setBusy(false);
    }
  };
  // Back to this page after signing in.
  const here =
    typeof window === "undefined" ? "/" : window.location.pathname + window.location.search;
  const signIn = `/sign-in?redirect=${encodeURIComponent(here)}`;
  const full = places.left === 0;
  // The capacity's deadlines (the booking starter: until the class starts): said before them,
  // and past them the button goes and the sentence says when it closed.
  const past = (iso?: string | null) => Boolean(iso && Date.parse(iso) <= Date.now());
  const bookingClosed = past(places.closesAt);
  const cancellingClosed = past(places.cancelUntilAt);
  const note = (text: string) => <p className="text-sm text-muted-foreground">{text}</p>;
  const mark = (key: string) => (texts ? textMarker(`${texts}.${key}`) : {});

  return (
    <div data-kit="reserve" className="space-y-3">
      <p className="font-semibold tabular-nums">
        {full ? <span {...mark("full")}>{fullLabel}</span> : w.placesLeft(places.left, places.max)}
      </p>
      {places.mine !== undefined ? (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-success">
            <CircleCheck aria-hidden className="size-5 shrink-0" />
            <span {...mark("booked")}>{bookedLabel}</span>
          </p>
          {cancellingClosed && places.cancelUntilAt ? (
            note(w.cancellingClosedAt(deadline(places.cancelUntilAt, timeZone)))
          ) : asking ? (
            <div className="flex flex-wrap items-center gap-2">
              <span>{w.cancelYourBooking}</span>
              <Button
                type="button"
                variant="destructive"
                disabled={busy}
                onClick={() => run(() => cancel({ data: { id: places.mine as number } }))}
              >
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
            <>
              <Button ref={cancelButton} type="button" variant="outline" onClick={() => ask(true)}>
                <span {...mark("cancel")}>{cancelLabel}</span>
              </Button>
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
      ) : places.canBook && !full && (book || form) ? (
        <>
          {book ? (
            <Button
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
            <AppLink href={form as string} className={buttonVariants({ variant: "default" })}>
              <span {...mark("book")}>{bookLabel}</span>
            </AppLink>
          )}
          {places.closesAt && note(w.bookUntil(deadline(places.closesAt, timeZone)))}
        </>
      ) : null}
      {failure && (
        <p role="alert" className="flex items-center gap-2 text-sm text-destructive">
          <CircleAlert aria-hidden className="size-4 shrink-0" />
          {failure}
        </p>
      )}
    </div>
  );
}
