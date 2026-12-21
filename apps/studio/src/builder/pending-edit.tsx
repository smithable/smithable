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
/** The last text save acknowledged when the displayed project read started. */
export const ProjectRead = createContext<number | undefined>(undefined);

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
  /** The earlier write to return to if the current one is refused. */
  previous?: BoxText;
  /** A read that settled this box, so a read started before it cannot bring its write back. */
  read?: number;
  /** Whether the value of the write on its way has been the saved value already. */
  here?: boolean;
  /** An accepted write's text, not seen as the saved value yet, that the person typed on from. */
  late?: string;
}
/** The text written, the value saved when it began, and whether it was accepted. */
export interface BoxWrite {
  text: string;
  was: string;
  saved?: boolean;
  after?: number;
}
/** Whether a text typed in this box is that saved value: one rule for following and writing. */
export type Same = (text: string, shown: string) => boolean;

/** Whether the person typed something that is neither saved nor being written. */
export const typed = ({ seen, text, write }: BoxText, same: Same) =>
  !same(text, write ? write.text : seen);

/** Whether the box holds something not saved yet, typed or on its way. */
export const unsaved = (box: BoxText, same: Same) =>
  typed(box, same) ||
  (box.write !== undefined &&
    !box.write.saved &&
    (!same(box.write.text, box.seen) ||
      box.previous?.write !== undefined ||
      box.previous?.late !== undefined));

/** The box's text is being written. */
export function begin(box: BoxText, write: BoxWrite): BoxText {
  const { seen, text, read } = box;
  return {
    seen,
    text,
    read,
    write,
    previous: box.write || box.late !== undefined ? box : undefined,
  };
}

/** The saved value is now `shown`: a box the person has not touched follows it. */
export function follow(box: BoxText, shown: string, same: Same, read = 0): BoxText {
  const { seen, text, write, here, late } = box;
  if (read < (box.read ?? 0)) return box;
  const previous = box.previous && follow(box.previous, shown, same, read);
  const lastRead = previous?.read ?? box.read;
  const observed = write?.after !== undefined && read >= write.after;
  if (shown === seen && !observed)
    return previous === box.previous ? box : { ...box, previous, read: lastRead };
  // Until its own write is answered the box keeps its text; the answer settles it.
  if (write && !write.saved)
    return { ...box, previous, read: lastRead, seen: shown, here: here || same(write.text, shown) };
  const own = write ? write.text : late;
  const lands = own !== undefined && same(own, shown);
  if (write?.after !== undefined && !observed && !lands) return { ...box, seen: shown };
  // Text typed after a write stays an edit when that write lands, also when another change had
  // made the same text the saved value in between.
  const edited = typed(box, same) || (lands && late !== undefined);
  return {
    seen: shown,
    text: edited && !same(text, shown) ? text : shown,
    late: edited && !lands && !observed ? own : undefined,
    read: observed ? read : lastRead,
  };
}

/** The write was answered: the box shows the value saved now, unless more was typed meanwhile. */
export function settle(
  box: BoxText,
  write: BoxWrite,
  ok: boolean,
  same: Same,
  after?: number,
): BoxText {
  if (box.write !== write) {
    const previous = box.previous && settle(box.previous, write, ok, same, after);
    return previous === box.previous ? box : { ...box, previous };
  }
  const { seen, text, here } = box;
  // Accepted before the saved value is here: the next value is the one to take in.
  if (ok && !here && (seen === write.was || after !== undefined))
    return { seen, text, read: box.read, write: { ...write, saved: true, after } };
  const edited = typed(box, same);
  const previous = box.previous;
  if (!ok && previous && (previous.write || (edited && previous.late !== undefined)))
    return { ...previous, text: edited ? text : (previous.write?.text ?? seen) };
  return {
    seen,
    text: edited && !same(text, seen) ? text : seen,
    late: ok && edited && !here ? write.text : undefined,
    read: box.read,
  };
}

/** A box's text, following the saved value while the person has typed nothing. */
export function useBoxText(shown: string, same: Same, read?: number) {
  const [kept, setBox] = useState<BoxText>({ seen: shown, text: shown });
  const box = follow(kept, shown, same, read);
  if (box !== kept) setBox(box);
  usePendingEdit(unsaved(box, same));
  return [box, setBox] as const;
}

/** These boxes are saved without the spaces around their text. */
export const sameTrimmed: Same = (text, shown) => text.trim() === shown.trim();

/** A blur-saved input still has a local draft if its operation refuses the value. */
export function PendingInput({
  defaultValue = "",
  onChange,
  ...props
}: Omit<ComponentProps<typeof Input>, "value">) {
  const [{ text }, setBox] = useBoxText(String(defaultValue), sameTrimmed);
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
