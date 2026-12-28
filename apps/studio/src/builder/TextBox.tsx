import { useContext, useId, useRef } from "react";
import { cx } from "../ui";
import {
  type BoxText,
  begin,
  ProjectRead,
  type Same,
  settle,
  typed,
  useBoxText,
} from "./pending-edit";

export const box = "block h-7 w-full rounded-md border border-line bg-panel px-2 text-sm text-fg";

const shownOf = (value: unknown) =>
  value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);

/** The value a typed text is saved as: without the spaces around it, empty as nothing. */
const savedAs = (text: string, numeric: boolean) => {
  const trimmed = text.trim();
  if (trimmed === "") return undefined;
  return numeric && !Number.isNaN(Number(trimmed)) ? Number(trimmed) : trimmed;
};

/** The saved value typed another way (spaces around it, 05 for 5) is the same value. */
export const sameValue =
  (numeric: boolean): Same =>
  (text, shown) =>
    text === shown || shownOf(savedAs(text, numeric)) === shown;

/** A text or number, written when the box is left or Enter is pressed; empty takes it away. */
export function TextBox({
  label,
  value,
  numeric,
  lines,
  rows = 2,
  className,
  placeholder,
  suggestions,
  onCommit,
}: {
  label: string;
  value: unknown;
  numeric: boolean;
  /** Several lines: Enter makes a new one, and leaving the box (or Ctrl+Enter) writes. */
  lines?: boolean;
  /** The fewest lines shown of a text of several. */
  rows?: number;
  className?: string;
  /** Values offered as it is typed in (the browser filters them). */
  suggestions?: string[];
  /** An example from the schema, else "Not set". */
  placeholder?: string;
  onCommit: (value: unknown, onRead?: (read: number) => void) => Promise<boolean>;
}) {
  const shown = shownOf(value);
  const same = sameValue(numeric);
  const projectRead = useContext(ProjectRead);
  const [state, setState] = useBoxText(shown, same, projectRead);
  const submitted = useRef<BoxText>(undefined);
  const commit = () => {
    if (submitted.current === state) return;
    if (!typed(state, same)) {
      if (!state.write && state.text !== state.seen)
        setState((now) => ({ ...now, text: state.seen }));
      return;
    }
    submitted.current = state;
    const next = savedAs(state.text, numeric);
    const write = { text: shownOf(next), was: state.seen };
    setState((now) => begin(now, write));
    const answered = (ok: boolean, after?: number) =>
      setState((now) => settle(now, write, ok, same, after));
    const onRead = projectRead === undefined ? undefined : (after: number) => answered(true, after);
    void onCommit(next, onRead).then(
      (ok) => answered(ok),
      (error) => {
        answered(false);
        throw error;
      },
    );
  };
  const listId = useId();
  // A text that already has lines keeps them, marked or not.
  if (lines || state.seen.includes("\n") || state.text.includes("\n"))
    return (
      <textarea
        aria-label={label}
        className={cx(box, "h-auto py-1", className)}
        rows={Math.max(rows, state.text.split("\n").length)}
        value={state.text}
        placeholder={placeholder ?? "Not set"}
        onChange={(e) => {
          const text = e.target.value;
          setState((now) => ({ ...now, text }));
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) commit();
        }}
      />
    );
  return (
    <>
      <input
        aria-label={label}
        className={cx(box, className)}
        value={state.text}
        placeholder={placeholder ?? "Not set"}
        inputMode={numeric ? "numeric" : undefined}
        list={suggestions ? listId : undefined}
        onChange={(e) => {
          const text = e.target.value;
          setState((now) => ({ ...now, text }));
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === "Enter") commit();
        }}
      />
      {suggestions && (
        <datalist id={listId}>
          {suggestions.map((s) => (
            <option key={s} value={s} />
          ))}
        </datalist>
      )}
    </>
  );
}
