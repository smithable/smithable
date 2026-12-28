import { type RefObject, useLayoutEffect, useRef } from "react";
import { Button, DialogHeader } from "../ui";

export type DraftClose = {
  request: (after?: () => void) => boolean;
  hasDraft?: () => boolean;
};

/** Leave the editor in place while a save runs or the person decides what to do with a draft. */
export function useDraftClose(
  studio: RefObject<DraftClose | undefined>,
  close: () => void,
  dirty: boolean,
  saving: RefObject<boolean>,
  question = "Discard selection draft?",
) {
  const discard = useRef<HTMLDialogElement>(null);
  const afterDiscard = useRef<() => void>(undefined);
  const guard = {
    request(after = close) {
      if (saving.current || discard.current?.open) return false;
      if (!dirty) {
        after();
        return true;
      }
      afterDiscard.current = after;
      discard.current?.showModal();
      return false;
    },
    hasDraft: () => dirty || saving.current,
  };
  useLayoutEffect(() => {
    studio.current = guard;
    return () => {
      if (studio.current === guard) studio.current = undefined;
    };
  });
  const confirmation = (
    <dialog
      ref={discard}
      aria-label={question}
      onCancel={(event) => event.stopPropagation()}
      onClose={(event) => event.stopPropagation()}
      onKeyDown={(event) => {
        if (event.key === "Escape") event.stopPropagation();
      }}
      className="m-auto w-[min(24rem,92vw)] rounded-lg bg-panel p-0 text-fg shadow-xl backdrop:bg-black/40"
    >
      <DialogHeader
        title={question}
        closeLabel="Close discard confirmation"
        onClose={() => discard.current?.close()}
      />
      <div className="flex flex-wrap justify-end gap-2 p-4">
        <Button autoFocus variant="ghost" onClick={() => discard.current?.close()}>
          Keep editing
        </Button>
        <Button
          onClick={() => {
            discard.current?.close();
            afterDiscard.current?.();
          }}
        >
          Discard changes
        </Button>
      </div>
    </dialog>
  );
  return { requestClose: guard.request, confirmation };
}
