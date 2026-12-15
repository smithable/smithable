import {
  type ComponentProps,
  createContext,
  useCallback,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { Input } from "../ui";

/** Local edits are independent of the last saved project and of the focused control. */
export const PendingEdits = createContext<(id: string, pending: boolean) => void>(() => {});

export function usePendingEdit(pending: boolean) {
  const report = useContext(PendingEdits);
  const id = useId();
  useLayoutEffect(() => {
    report(id, pending);
    return () => report(id, false);
  }, [id, pending, report]);
}

export function usePendingEdits() {
  const edits = useRef(new Set<string>());
  const [version, change] = useState(0);
  const report = useCallback((id: string, pending: boolean) => {
    if (edits.current.has(id) === pending) return;
    if (pending) edits.current.add(id);
    else edits.current.delete(id);
    change((n) => n + 1);
  }, []);
  const pending = useCallback(() => edits.current.size > 0, []);
  return { report, pending, version };
}

/** A box's text beside the saved value it last saw, and its own write until that value is here. */
export interface BoxText {
  seen: string;
  text: string;
  write?: BoxWrite;
}
/** The text written, the value saved when it began, and whether it was accepted. */
export interface BoxWrite {
  text: string;
  was: string;
  saved?: boolean;
}

/** Whether the person typed something that is neither saved nor being written. */
export const typed = ({ seen, text, write }: BoxText) => text !== (write ? write.text : seen);

/** The saved value is now `shown`: a box the person has not touched follows it. */
export function follow(box: BoxText, shown: string): BoxText {
  const { seen, text, write } = box;
  if (shown === seen) return box;
  // Until its own write is answered the box keeps its text; the answer settles it.
  if (write && !write.saved) return { ...box, seen: shown };
  // Text saved without the spaces around it is that value, not an edit of it.
  const same = !write && text.trim() === shown.trim();
  return { seen: shown, text: typed(box) && !same ? text : shown };
}

/** The write was answered: the box shows the value saved now, unless more was typed meanwhile. */
export function settle(box: BoxText, write: BoxWrite, ok: boolean): BoxText {
  if (box.write !== write) return box; // a later write of this box is on its way
  // Accepted before the saved value is here: the next value is the one to take in.
  if (ok && box.seen === write.was) return { ...box, write: { ...write, saved: true } };
  return { seen: box.seen, text: typed(box) ? box.text : box.seen };
}

/** A box's text, following the saved value while the person has typed nothing. */
export function useBoxText(shown: string) {
  const [kept, setBox] = useState<BoxText>({ seen: shown, text: shown });
  const box = follow(kept, shown);
  if (box !== kept) setBox(box);
  return [box, setBox] as const;
}

/** A blur-saved input still has a local draft if its operation refuses the value. */
export function PendingInput({
  defaultValue = "",
  onChange,
  ...props
}: Omit<ComponentProps<typeof Input>, "value">) {
  const shown = String(defaultValue);
  const [{ text }, setBox] = useBoxText(shown);
  usePendingEdit(text.trim() !== shown.trim());
  return (
    <Input
      {...props}
      value={text}
      onChange={(event) => {
        const next = event.target.value;
        setBox((box) => ({ ...box, text: next }));
        onChange?.(event);
      }}
    />
  );
}
