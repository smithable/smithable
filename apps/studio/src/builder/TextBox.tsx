import { useId, useState } from "react";
import { usePendingEdit } from "./pending-edit";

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
  const [text, setText] = useState(shown);
  usePendingEdit(
    text !== shown &&
      JSON.stringify(
        text.trim() === ""
          ? undefined
          : numeric && !Number.isNaN(Number(text.trim()))
            ? Number(text.trim())
            : text.trim(),
      ) !== JSON.stringify(value),
  );
  const commit = () => {
    if (text === shown) return;
    const trimmed = text.trim();
    const next =
      trimmed === ""
        ? undefined
        : numeric && !Number.isNaN(Number(trimmed))
          ? Number(trimmed)
          : trimmed;
    void onCommit(next).then((ok) => {
      if (!ok) setText(shown);
    });
  };
  const listId = useId();
  return (
    <>
      <input
        aria-label={label}
        className={box}
        value={text}
        placeholder={placeholder ?? "Not set"}
        inputMode={numeric ? "numeric" : undefined}
        list={suggestions ? listId : undefined}
        onChange={(e) => setText(e.target.value)}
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
