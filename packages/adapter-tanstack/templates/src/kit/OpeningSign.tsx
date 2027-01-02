// Smithable app kit: staff see above orders if customers can order, and open or close there. It says
// until when and by what, and its two sides are pressed (docs/design/order-opening.md).
import { CircleCheck, CircleMinus } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import { focusAfter } from "./focus";
import type { Hours } from "./hours";
import type { AppUi } from "./model";
import { CustomizeDialog, PressDialog } from "./OpeningDialogs";
import { useOpeningRefresh } from "./opening-refresh";
import type { Press } from "./opening-staff";
import { type Opened, signText } from "./opening-text";
import { w } from "./words";

export function OpeningSign({
  opened,
  hours,
  app,
  read,
  press,
}: {
  opened: Opened;
  hours?: Hours;
  app: AppUi;
  read: () => Promise<Opened | null>;
  press: (asked: Press[]) => Promise<Opened | null>;
}) {
  const [now, setNow] = useState(opened);
  useEffect(() => setNow(opened), [opened]);
  // A dialog keeps what it was opened on: nothing is read under it.
  const [dialog, setDialog] = useState<"press" | "customize">();
  useOpeningRefresh(dialog ? undefined : now.until, async () => {
    // A colleague's press shows at the next look; without an answer the sign stays as it is.
    const next = await read().catch(() => null);
    if (next) setNow(next);
  });
  const id = useId();
  const pressing = async (asked: Press[]) => {
    const next = await press(asked);
    if (next) setNow(next);
    return next;
  };
  const customize = useRef<HTMLButtonElement>(null);
  const onClose = () => {
    setDialog(undefined);
    focusAfter(() => customize.current);
  };
  const shared = { now, hours, app, press: pressing, onClose };
  const words = w.opening;
  const [status, ...rest] = signText(now, Boolean(hours), app.timeZone);
  const side = (open: boolean) => {
    const on = now.open === open;
    const shown = cn(
      "flex h-12 items-center justify-center gap-2 px-4 font-bold [&_svg]:size-5",
      !on && "text-muted-foreground",
      on && (open ? "bg-success text-success-foreground" : "bg-foreground text-background"),
    );
    const words = (
      <>
        {open ? <CircleCheck aria-hidden /> : <CircleMinus aria-hidden />}
        {open ? w.opening.open : w.opening.closed}
      </>
    );
    if (!now.may) return on && <span className={shown}>{words}</span>;
    return (
      <button
        type="button"
        aria-pressed={on}
        aria-describedby={`${id}status`}
        onClick={() => !on && setDialog("press")}
        className={cn(
          shown,
          "focus-visible:outline-2 focus-visible:-outline-offset-4 focus-visible:outline-current",
          !on && "cursor-pointer hover:bg-hover hover:text-foreground",
        )}
      >
        {words}
      </button>
    );
  };
  return (
    <section
      data-kit="opening-sign"
      data-open={now.open}
      aria-label={words.sign}
      className="mb-6 grid items-center gap-x-4 gap-y-3 sm:mb-8 sm:grid-cols-[auto_minmax(0,1fr)_auto]"
    >
      <div
        className={cn(
          "grid overflow-hidden rounded-lg border-2 border-foreground bg-card",
          now.may ? "grid-cols-2 sm:min-w-60" : "sm:min-w-30",
        )}
      >
        {side(true)}
        {side(false)}
      </div>
      <div className="min-w-0 text-[0.9375rem] leading-snug">
        <p role="status" id={`${id}status`}>
          <span className="sr-only">{now.open ? words.open : words.closed}. </span>
          {status}
        </p>
        {rest.map((line) => (
          <p key={line} className="mt-1 wrap-break-word whitespace-pre-line text-muted-foreground">
            {line}
          </p>
        ))}
      </div>
      {now.may && (
        <Button
          ref={customize}
          type="button"
          variant="outline"
          onClick={() => setDialog("customize")}
        >
          {words.customize}
        </Button>
      )}
      {dialog === "press" && <PressDialog {...shared} />}
      {dialog === "customize" && <CustomizeDialog {...shared} />}
    </section>
  );
}
