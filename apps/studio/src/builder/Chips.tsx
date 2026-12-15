import { useId, useState } from "react";
import { usePendingEdit } from "./pending-edit";
import { distinctWords } from "./spec-form";

/**
 * A list of plain values as chips: × takes one away, the box adds one (offering `choices`). A
 * name from `choices` (a kind of record, a page) shows in words, and is taken typed either way.
 */
export function Chips({
  label,
  items,
  choices,
  onChange,
}: {
  label: string;
  items: unknown[];
  choices: string[];
  onChange: (items: unknown[]) => Promise<boolean>;
}) {
  const [adding, setAdding] = useState("");
  usePendingEdit(Boolean(adding));
  const listId = useId();
  const offered = choices.filter((c) => !items.includes(c));
  const said = distinctWords(choices);
  const words = (item: unknown) =>
    typeof item !== "string" ? JSON.stringify(item) : (said[choices.indexOf(item)] ?? item);
  const typed = adding.trim();
  // Whatever its capitals, but only where that names one of them.
  const alike = offered.filter((c) => words(c).toLowerCase() === typed.toLowerCase());
  const named =
    offered.find((c) => c === typed) ??
    offered.find((c) => words(c) === typed) ??
    (alike.length === 1 ? alike[0] : undefined) ??
    typed;
  return (
    <div className="flex flex-wrap items-center gap-1">
      {items.map((item, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a list may hold one value twice
          key={`${i}:${String(item)}`}
          className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-xs"
        >
          {words(item)}
          <button
            type="button"
            aria-label={`Remove ${words(item)}`}
            className="text-quiet hover:text-red-700"
            onClick={() => void onChange(items.filter((_, j) => j !== i))}
          >
            ×
          </button>
        </span>
      ))}
      <input
        aria-label={`Add to ${label}`}
        className="h-6 w-28 rounded-md border border-line bg-panel px-1.5 text-xs"
        placeholder="Add…"
        list={offered.length ? listId : undefined}
        value={adding}
        onChange={(e) => setAdding(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !typed) return;
          void onChange([...items, named]).then((ok) => ok && setAdding(""));
        }}
      />
      {offered.length > 0 && (
        <datalist id={listId}>
          {offered.map((c) => (
            <option key={c} value={words(c)} />
          ))}
        </datalist>
      )}
    </div>
  );
}
