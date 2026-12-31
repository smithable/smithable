// Smithable app kit: a person's settings, in a window behind a gear. The gear is in the menu, and in
// a public page's footer, where the window holds the appearance alone.
import { Settings, X } from "lucide-react";
import { type ReactNode, useId, useRef, useState } from "react";
import { cn } from "#/lib/utils";
import { AppearancePicker } from "./AppearancePicker";
import { w } from "./words";

const iconButton =
  "inline-flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-hover focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-current lg:size-8";

export function SettingsButton({
  className,
  children,
}: {
  className?: string;
  /** A signed-in person's own settings, under the appearance. */
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  // What is inside is read as the window opens, so it is drawn then and not with every page.
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        // With the appearance alone it goes where there is none to choose (a theme of one mode).
        data-part={children ? "settings" : "appearance"}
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
      <dialog
        ref={dialog}
        aria-labelledby={titleId}
        data-kit="settings"
        onClose={() => setOpen(false)}
        className="m-auto w-[calc(100%-2.5rem)] max-w-sm rounded-xl border bg-card p-card text-left text-sm text-card-foreground backdrop:bg-black/50"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <h2 id={titleId} className="text-lg">
            {w.settings}
          </h2>
          <button
            type="button"
            aria-label={w.close}
            onClick={() => dialog.current?.close()}
            className={cn(iconButton, "-mr-2")}
          >
            <X aria-hidden className="size-5" />
          </button>
        </div>
        {open && (
          <div className="space-y-5">
            <AppearancePicker />
            {children}
          </div>
        )}
      </dialog>
    </>
  );
}
