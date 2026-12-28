// Smithable app kit: the switch to see what is not on show, in a person's settings
// (docs/design/show-window.md §5). Off at first and kept per person; on, the reading pages
// also show them the records they may change that are waiting or ended, each with one badge.
// It adds nothing the rule does not already give them: the server reads it from their own row.
import { useRouter } from "@tanstack/react-router";
import { useEffect, useState, useSyncExternalStore } from "react";
import { refusalText } from "./refusal";
import { LOOK_RANGE, lookAtTime, lookable, lookText, lookTime, onLookChange } from "./show-window";
import { shownZone } from "./time-text";
import { w } from "./words";
import { instantOf, wallTime } from "./zoned";

export interface SeesAllApi {
  get: () => Promise<boolean>;
  set: (on: boolean) => Promise<void>;
}

export function SeesAllChoice({ api }: { api: SeesAllApi }) {
  const router = useRouter();
  const [on, setOn] = useState<boolean>();
  const [problem, setProblem] = useState<string>();
  useEffect(() => {
    api.get().then(setOn, (error) => setProblem(refusalText(error, w.tryAgain)));
  }, [api]);
  const change = async (next: boolean) => {
    setProblem(undefined);
    try {
      await api.set(next);
      setOn(next);
      // The page under the dialog reads again, with or without what is not on show.
      await router.invalidate();
    } catch (error) {
      setProblem(refusalText(error, w.tryAgain));
    }
  };
  return (
    <div data-kit="sees-all" className="space-y-1.5">
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={on ?? false}
          disabled={on === undefined}
          onChange={(event) => void change(event.target.checked)}
        />
        {w.showHidden}
      </label>
      <p className="text-xs text-muted-foreground">{w.showHiddenHint}</p>
      {problem && (
        <p role="alert" className="text-xs text-destructive">
          {problem}
        </p>
      )}
    </div>
  );
}

/** This tab's chosen time, kept in step with the choice and the bar (show-window.md §6). */
function useLookTime(): number | undefined {
  return useSyncExternalStore(onLookChange, lookTime, () => undefined);
}

/**
 * See another time: a date and a time in the shown zone, with tomorrow and the weekend a tap
 * away. Kept for this tab only; the pages read again at it.
 */
export function LookAtChoice({ zone, done }: { zone?: string; done?: () => void }) {
  const router = useRouter();
  const tz = shownZone(zone);
  const chosen = useLookTime();
  const [wall, setWall] = useState(() => wallTime(new Date(chosen ?? Date.now()), tz).slice(0, 16));
  // The input follows the time chosen, by a shortcut or Back to now too.
  useEffect(() => setWall(wallTime(new Date(chosen ?? Date.now()), tz).slice(0, 16)), [chosen, tz]);
  // Only times the server takes: a day inside its range either way.
  const edge = (sign: number) =>
    wallTime(new Date(Date.now() + sign * (LOOK_RANGE - 86_400_000)), tz).slice(0, 16);
  const day = (add: number, hour: number) => {
    const today = new Date(`${wallTime(new Date(), tz).slice(0, 10)}T00:00:00Z`);
    today.setUTCDate(today.getUTCDate() + add);
    return `${today.toISOString().slice(0, 10)}T${String(hour).padStart(2, "0")}:00`;
  };
  // Saturday next, or today when it is the weekend already.
  const weekday =
    (new Date(`${wallTime(new Date(), tz).slice(0, 10)}T00:00:00Z`).getUTCDay() + 6) % 7;
  const weekend = day(weekday >= 5 ? 0 : 5 - weekday, 10);
  const look = async (text: string) => {
    lookAtTime(instantOf(text, tz).getTime());
    done?.();
    await router.invalidate();
  };
  return (
    <fieldset className="space-y-2" data-part="look-at">
      <legend className="text-sm font-medium">{w.seeAnotherTime}</legend>
      <p className="text-xs text-muted-foreground">{w.seeAnotherTimeHint}</p>
      <div className="flex flex-wrap items-center gap-2">
        <input
          type="datetime-local"
          aria-label={w.seeAnotherTime}
          className="rounded-md border border-input bg-background px-2 py-1 text-sm"
          value={wall}
          min={edge(-1)}
          max={edge(1)}
          onChange={(event) => setWall(event.target.value)}
        />
        <button
          type="button"
          className="rounded-md border border-input px-2 py-1 text-sm"
          // The input's own bounds: the same text form, so a typed time outside them is refused too.
          disabled={
            !wall || wall < edge(-1) || wall > edge(1) || !lookable(instantOf(wall, tz).getTime())
          }
          onClick={() => look(wall)}
        >
          {w.lookShow}
        </button>
        <button
          type="button"
          className="rounded-md px-2 py-1 text-sm underline-offset-4 hover:underline"
          onClick={() => look(day(1, 9))}
        >
          {w.lookTomorrow}
        </button>
        <button
          type="button"
          className="rounded-md px-2 py-1 text-sm underline-offset-4 hover:underline"
          onClick={() => look(weekend)}
        >
          {w.lookWeekend}
        </button>
      </div>
    </fieldset>
  );
}

/** The bar across the top while a tab looks at another time: what, Change and Back to now. */
export function LookBar({ zone }: { zone?: string }) {
  const router = useRouter();
  const at = useLookTime();
  const [changing, setChanging] = useState(false);
  // A page loaded fresh (a reload, a link) was drawn on the server at now, which has no tab:
  // read again once with the tab's time, so the rows and the bar say the same time.
  useEffect(() => {
    if (lookTime() !== undefined) router.invalidate();
  }, []);
  if (at === undefined) return null;
  return (
    <div
      role="status"
      data-part="look-bar"
      className="mb-4 space-y-2 rounded-md border border-border bg-accent px-3 py-2 text-sm text-accent-foreground"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">{w.lookingAt(lookText(at, zone))}</span>
        <span>{w.lookOnlyShow}</span>
        <button
          type="button"
          className="underline underline-offset-4"
          onClick={() => setChanging(!changing)}
        >
          {w.lookChange}
        </button>
        <button
          type="button"
          className="underline underline-offset-4"
          onClick={async () => {
            lookAtTime(undefined);
            await router.invalidate();
          }}
        >
          {w.lookBack}
        </button>
      </div>
      {changing && <LookAtChoice zone={zone} done={() => setChanging(false)} />}
    </div>
  );
}
