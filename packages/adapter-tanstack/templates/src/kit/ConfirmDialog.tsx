// Smithable app kit: the question before something is deleted or removed. Initial focus is on a
// dismissal control, so Enter pressed twice deletes nothing.
import { type ReactNode, type RefObject, useId } from "react";
import { Button } from "#/components/ui/button";
import { Dialog } from "./Dialog";
import { w } from "./words";

export function ConfirmDialog({
  dialog,
  title,
  children,
  action,
  disabled,
  waits,
  onConfirm,
}: {
  /** Opened with `showModal()` and closed by the page; Cancel and Escape close it too. */
  dialog: RefObject<HTMLDialogElement | null>;
  /** The question. */
  title: ReactNode;
  /** What follows from it, under the question. */
  children?: ReactNode;
  /** The deleting button's text. */
  action: string;
  disabled?: boolean;
  /** Why the deleting button waits, if it does: said above it. */
  waits?: string;
  onConfirm: () => unknown;
}) {
  const id = useId();
  return (
    <Dialog
      ref={dialog}
      aria-labelledby={`${id}title`}
      heading={
        <h2 id={`${id}title`} className="text-lg">
          {title}
        </h2>
      }
      className="m-auto w-[calc(100%-2.5rem)] max-w-md border bg-card p-0 text-card-foreground backdrop:bg-black/50"
    >
      {children}
      {waits && (
        <p id={`${id}waits`} className="mt-4 text-sm text-muted-foreground">
          {waits}
        </p>
      )}
      <div className="mt-6 flex flex-wrap justify-end gap-3">
        <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>
          {w.cancel}
        </Button>
        <Button
          type="button"
          variant="destructive"
          disabled={disabled || Boolean(waits)}
          aria-describedby={waits ? `${id}waits` : undefined}
          onClick={() => onConfirm()}
        >
          {action}
        </Button>
      </div>
    </Dialog>
  );
}
