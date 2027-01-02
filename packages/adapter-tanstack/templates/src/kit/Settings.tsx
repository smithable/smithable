// Smithable app kit: a person's settings, in a window behind a gear. The gear is in the menu, and in
// a public page's footer, where the window holds the appearance alone.
import { Settings } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { cn } from "#/lib/utils";
import { AppearancePicker } from "./AppearancePicker";
import { Dialog, DiscardDialog } from "./Dialog";
import { closeDialog } from "./dialog-requests";
import { PersonTime } from "./PersonTime";
import type { Person } from "./time-text";
import { w } from "./words";

const iconButton =
  "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-current lg:size-8";

export function SettingsButton({
  className,
  onTime,
  children,
}: {
  className?: string;
  onTime?: (time: Person) => Promise<void>;
  /** A signed-in person's own settings, under the appearance. */
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // What is inside is read as the window opens, so it is drawn then and not with every page.
  const [open, setOpen] = useState(false);
  const [{ dirty, busy }, setStatus] = useState({ dirty: false, busy: false });
  const [discard, setDiscard] = useState(false);
  const close = () => closeDialog(dialog.current);
  const dismiss = () => {
    if (busy) return;
    if (dirty) setDiscard(true);
    else close();
  };
  return (
    <>
      <button
        type="button"
        // With the appearance alone it goes where there is none to choose (a theme of one mode).
        data-part={children || onTime ? "settings" : "appearance"}
        aria-label={w.settings}
        aria-haspopup="dialog"
        title={w.settings}
        onClick={() => {
          setOpen(true);
          dialog.current?.showModal();
        }}
        className={cn(iconButton, className)}
      >
        <Settings aria-hidden className="size-5 lg:size-4" />
      </button>
      <Dialog
        ref={dialog}
        aria-labelledby={titleId}
        data-kit="settings"
        pending={busy}
        protectedDraft={dirty}
        onDismiss={dismiss}
        onClose={() => {
          setOpen(false);
          setDiscard(false);
          setStatus({ dirty: false, busy: false });
        }}
        heading={
          <h2 id={titleId} className="text-lg">
            {w.settings}
          </h2>
        }
        className="m-auto w-[calc(100%-2.5rem)] max-w-sm border bg-card p-0 text-left text-sm text-card-foreground backdrop:bg-black/50"
      >
        {open && (
          <div className="space-y-5">
            <AppearancePicker />
            {onTime && <PersonTime onTime={onTime} onStatus={setStatus} />}
            {children}
          </div>
        )}
        {discard && <DiscardDialog onStay={() => setDiscard(false)} onDiscard={close} />}
      </Dialog>
    </>
  );
}
