import { useId } from "react";
import { settle, typed, useBoxText, usePendingEdit } from "./pending-edit";

export const box = "block h-7 w-full rounded-md border border-line bg-panel px-2 text-sm text-fg";

/** A text or number, written when the box is left or Enter is pressed; empty takes it away. */
export function TextBox({
  label,
  value,
  numeric,
  placeholder,
  suggestions,
  onCommit,
}: {
  label: string;
  value: unknown;
  numeric: boolean;
  /** Values offered as it is typed in (the browser filters them). */
  suggestions?: string[];
  /** An example from the schema, else "Not set". */
  placeholder?: string;
  onCommit: (value: unknown) => Promise<boolean>;
}) {
  const shown =
    value === undefined ? "" : typeof value === "string" ? value : JSON.stringify(value);
  const [state, setState] = useBoxText(shown);
  const trimmed = state.text.trim();
  const next =
    trimmed === ""
      ? undefined
      : numeric && !Number.isNaN(Number(trimmed))
        ? Number(trimmed)
        : trimmed;
  const changed = state.text !== shown && JSON.stringify(next) !== JSON.stringify(value);
  const edited = typed(state);
  usePendingEdit(changed || (state.write !== undefined && edited));
  const commit = () => {
    if (!edited) return;
    // The saved value typed another way (spaces around it, 05 for 5) is nothing to write.
    if (!changed && !state.write) return setState({ seen: shown, text: shown });
    const write = { text: state.text, was: shown };
    setState((now) => ({ ...now, write }));
    const answered = (ok: boolean) => setState((now) => settle(now, write, ok));
    void onCommit(next).then(answered, (error) => {
      answered(false);
      throw error;
    });
  };
  const listId = useId();
  return (
    <>
      <input
        aria-label={label}
        className={box}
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
