import { useEffect, useRef, useState } from "react";
import { onCutOff } from "./api";
import { Button, DialogHeader } from "./ui";

/** Asked before any change, wherever it was made: an interrupted one goes back first, with records. */
export function CutOffQuestion() {
  const dialog = useRef<HTMLDialogElement>(null);
  const answer = useRef<(yes: boolean) => void>(undefined);
  const [question, setQuestion] = useState("");
  useEffect(
    () =>
      onCutOff(
        (text) =>
          new Promise<boolean>((resolve) => {
            // Two changes at once: the later question takes the place of the earlier, which is a no.
            answer.current?.(false);
            answer.current = resolve;
            setQuestion(text);
            if (!dialog.current?.open) dialog.current?.showModal();
          }),
      ),
    [],
  );
  const say = (yes: boolean) => {
    answer.current?.(yes);
    answer.current = undefined;
    dialog.current?.close();
  };
  return (
    <dialog
      ref={dialog}
      aria-label="Go back first?"
      onCancel={(event) => event.stopPropagation()}
      onClose={(event) => {
        event.stopPropagation();
        answer.current?.(false);
        answer.current = undefined;
      }}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.stopPropagation();
      }}
      className="m-auto w-[min(28rem,92vw)] rounded-lg bg-panel p-0 text-fg shadow-xl backdrop:bg-black/40"
    >
      <DialogHeader title="Go back first?" closeLabel="Not now" onClose={() => say(false)} />
      <p className="px-4 pt-4 text-sm">{question}</p>
      <div className="flex flex-wrap justify-end gap-2 p-4">
        <Button autoFocus variant="ghost" onClick={() => say(false)}>
          Not now
        </Button>
        <Button variant="danger" onClick={() => say(true)}>
          Go back and continue
        </Button>
      </div>
    </dialog>
  );
}
