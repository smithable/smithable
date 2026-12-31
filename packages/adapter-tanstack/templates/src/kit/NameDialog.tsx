// Smithable app kit: the window where a person's name in the app is written: their own, from the
// menu, or anyone's, by an administrator on the users page. Drawn only while it is open.
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { Input, Label } from "#/components/ui/input";
import { refusalText } from "./refusal";
import { w } from "./words";

export function NameDialog({
  label,
  name,
  own,
  onSave,
  onClose,
}: {
  /** Whose name it is, as the field's label. */
  label: string;
  /** The name now; "" for someone who has given none. */
  name: string;
  /** The viewer's own: the browser may offer the name it knows. */
  own?: boolean;
  onSave: (name: string) => Promise<unknown>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const inputId = useId();
  const [value, setValue] = useState(name);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<string>();
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);
  async function save(event: React.FormEvent) {
    event.preventDefault();
    if (!value.trim()) return;
    setBusy(true);
    setFailure(undefined);
    try {
      await onSave(value.trim());
      dialog.current?.close();
    } catch (error) {
      setFailure(refusalText(error, w.tryAgain));
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      data-part="name"
      aria-label={label}
      onClose={onClose}
      className="m-auto w-[calc(100%-2.5rem)] max-w-md bg-transparent p-0 text-foreground backdrop:bg-black/50"
    >
      <Card className="rounded-xl p-card">
        <form method="post" onSubmit={save} className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor={inputId}>
              {label}
              <span aria-hidden className="text-destructive">
                {" "}
                *
              </span>
            </Label>
            <Input
              id={inputId}
              required
              maxLength={100}
              value={value}
              autoComplete={own ? "name" : "off"}
              onChange={(e) => setValue(e.target.value)}
              disabled={busy}
            />
            <p className="text-sm text-muted-foreground">{w.yourNameHelp}</p>
          </div>
          {failure && (
            <p role="alert" className="text-sm text-destructive">
              {failure}
            </p>
          )}
          <div className="flex gap-2">
            <Button type="submit" disabled={busy}>
              {busy ? w.saving : w.saveChanges}
            </Button>
            <Button type="button" variant="outline" onClick={() => dialog.current?.close()}>
              {w.cancel}
            </Button>
          </div>
        </form>
      </Card>
    </dialog>
  );
}
