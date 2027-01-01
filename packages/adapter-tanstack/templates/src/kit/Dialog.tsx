import { X } from "lucide-react";
import { type ComponentProps, type ReactNode, useId, useLayoutEffect, useRef } from "react";
import { Button } from "#/components/ui/button";
import { cn } from "#/lib/utils";
import { focusAfter } from "./focus";
import { w } from "./words";

export function DialogClose({
  name,
  labelledBy,
  className,
  disabled,
  onClick,
}: {
  name?: string;
  labelledBy?: string;
  className?: string;
  disabled?: boolean;
  onClick: ComponentProps<"button">["onClick"];
}) {
  const id = useId();
  return (
    <button
      type="button"
      data-part="dialog-close"
      aria-label={name ? w.closeNamed(name) : w.close}
      aria-labelledby={labelledBy ? `${id} ${labelledBy}` : undefined}
      className={cn(
        "inline-grid size-11 shrink-0 cursor-pointer place-items-center rounded-md hover:bg-hover focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-current disabled:cursor-default disabled:opacity-50",
        className,
      )}
      disabled={disabled}
      onClick={onClick}
    >
      {labelledBy && (
        <span id={id} className="sr-only">
          {w.close}
        </span>
      )}
      <X aria-hidden className="size-5" />
    </button>
  );
}

/** Native dialogs give the top layer Escape and restore focus to the control that opened it. */
export function Dialog({
  children,
  heading,
  closeBarClassName,
  onDismiss = (dialog) => dialog.close(),
  pending,
  onClose,
  ...props
}: Omit<ComponentProps<"dialog">, "onCancel"> & {
  heading?: ReactNode;
  closeBarClassName?: string;
  onDismiss?: (dialog: HTMLDialogElement) => void;
  pending?: boolean;
}) {
  return (
    <dialog
      {...props}
      className={cn("rounded-xl", props.className)}
      onCancel={(event) => {
        if (event.target !== event.currentTarget) return;
        event.preventDefault();
        event.stopPropagation();
        if (!pending) onDismiss(event.currentTarget);
      }}
      onClose={(event) => {
        if (event.target !== event.currentTarget) return;
        event.stopPropagation();
        const dialog = event.currentTarget;
        if (dialog.open) return;
        const parent = dialog.parentElement?.closest("dialog[open]");
        const menu = dialog.parentElement?.closest("details[open]");
        onClose?.(event);
        focusAfter(() => {
          if (dialog.open) return;
          return (
            parent?.querySelector<HTMLElement>('[data-part="dialog-close"]') ??
            menu?.querySelector("summary") ??
            document.querySelector("main")
          );
        });
      }}
    >
      <div
        className={cn(
          "sticky top-0 z-20 flex items-start justify-end gap-2 rounded-t-[inherit] bg-card text-card-foreground",
          heading && "items-center py-1 ps-card pe-1",
          closeBarClassName,
        )}
      >
        {heading && <div className="me-auto min-w-0 wrap-break-word">{heading}</div>}
        {pending && (
          <span role="status" className="rounded-md bg-card px-2 text-sm text-card-foreground">
            {w.finishingChanges}
          </span>
        )}
        <DialogClose
          name={props["aria-label"]}
          labelledBy={props["aria-labelledby"]}
          className="bg-card text-card-foreground"
          disabled={pending}
          onClick={(event) => {
            event.stopPropagation();
            const dialog = event.currentTarget.closest("dialog");
            if (dialog) onDismiss(dialog);
          }}
        />
      </div>
      {heading ? <div className="p-card pt-0">{children}</div> : children}
    </dialog>
  );
}

/** Esc and the close button keep the editor and its draft open. */
export function DiscardDialog({
  onStay,
  onDiscard,
}: {
  onStay: () => void;
  onDiscard: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const title = useId();
  useLayoutEffect(() => {
    ref.current?.showModal();
  }, []);
  function answer(leave: boolean) {
    ref.current?.close();
    if (leave) onDiscard();
    else onStay();
  }
  return (
    <Dialog
      ref={ref}
      aria-labelledby={title}
      onDismiss={() => answer(false)}
      heading={
        <h2 id={title} className="text-lg">
          {w.leaveWithoutSaving}
        </h2>
      }
      className="m-auto w-[calc(100%-2.5rem)] max-w-md border bg-card p-0 text-card-foreground backdrop:bg-black/50"
    >
      <p className="text-muted-foreground">{w.editsWillBeLost}</p>
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button type="button" variant="outline" onClick={() => answer(false)}>
          {w.keepEditing}
        </Button>
        <Button type="button" variant="destructive" onClick={() => answer(true)}>
          {w.discardChanges}
        </Button>
      </div>
    </Dialog>
  );
}
