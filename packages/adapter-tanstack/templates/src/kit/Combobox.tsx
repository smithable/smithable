// Smithable app kit: a searchable choice of a related record (the WAI-ARIA combobox pattern).
// Type to filter, arrow keys to move, Enter to choose, Escape to close. Until one of the first two,
// no option is marked and Enter is the form's, so passing through never changes the choice. With `search`, the choices
// are found on the server as the person types (too many records to list, A 208).
import { ChevronDown, X } from "lucide-react";
import { useEffect, useId, useRef, useState, useSyncExternalStore } from "react";
import { fieldClassName } from "#/components/ui/input";
import { cn } from "#/lib/utils";
import { w } from "./words";

interface ComboboxProps {
  id: string;
  /** The chosen record's id as text, or "" for none. */
  value: string;
  /** A choice's detail is a line under its name, and is searched too (record-names.md §3). */
  options: { value: string | number; label: string; detail?: string }[];
  /** Whether a choice made can only be changed, not cleared. */
  required: boolean;
  /** Whether screen readers are told that a choice is asked for. */
  "aria-required"?: boolean;
  invalid: boolean;
  describedBy?: string;
  onChange: (value: string) => void;
  resolve?: (id: string) => Promise<string>;
  /** Finds choices by name when the field only loads the chosen one. */
  search?: (text: string) => Promise<{ value: string | number; label: string }[]>;
}

const never = () => () => {};

export function Combobox({
  id,
  value,
  options,
  required,
  "aria-required": asked,
  invalid,
  describedBy,
  onChange,
  search,
  resolve,
}: ComboboxProps) {
  const list = useId();
  // What is typed is no choice until one is made, which takes a page that is ready.
  const ready = useSyncExternalStore(
    never,
    () => true,
    () => false,
  );
  const [found, setFound] = useState<{
    query: string | null;
    rows: ComboboxProps["options"];
    failed: boolean;
  } | null>(null);
  // The chosen name must survive the next page of results. An inline row or a previous
  // onboarding step may also start with an id the page did not load.
  const [chosen, setChosen] = useState<{ value: string; label: string }>();
  const label =
    options.find((o) => String(o.value) === value)?.label ??
    (chosen?.value === value ? chosen.label : undefined);
  const lookup = useRef(resolve);
  lookup.current = resolve;
  const missing = resolve && value && label === undefined ? value : "";
  useEffect(() => {
    if (!missing) return;
    let current = true;
    lookup.current?.(missing).then(
      (name) => {
        if (current) setChosen({ value: missing, label: name });
      },
      () => {
        if (current) setChosen({ value: missing, label: w.setNotShown });
      },
    );
    return () => {
      current = false;
    };
  }, [missing]);
  const [edit, setText] = useState<string | null>(null);
  const text = edit ?? label ?? "";
  const [clearOnBlur, setClearOnBlur] = useState(false);
  // A choice made from outside (a time picker choosing who) shows as if it were typed here.
  const [seen, setSeen] = useState(value);
  if (value !== seen) {
    setSeen(value);
    setText(null);
    setClearOnBlur(false);
  }
  const [open, setOpen] = useState(false);
  // The option Enter chooses. The first arrow can arrive before the rows do.
  const [active, setActive] = useState<number | "up" | "down" | null>(null);
  const typed = text !== (label ?? "");
  const query = typed ? text.trim() : "";
  // Asked once typing pauses; an answer to an older text is dropped. The page may hand a new
  // function on every render, so the latest is kept aside rather than asked again for it.
  const searching = useRef(search);
  searching.current = search;
  const searches = !!search;
  useEffect(() => {
    if (!searches || !open) return;
    let current = true;
    const refresh = async () => {
      try {
        const rows = await searching.current?.(query);
        if (current && rows) {
          setFound({ query, rows, failed: false });
          setActive((i) => (typeof i === "number" ? 0 : i));
        }
      } catch {
        if (current) setFound({ query, rows: [], failed: true });
      }
    };
    // Opening the list should wait only for the server. Debounce edits to a search term.
    const timer = query ? setTimeout(refresh, 250) : undefined;
    if (!query) void refresh();
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [searches, open, query]);
  const answer = found?.query === query ? found : null;
  const failed = searches && answer?.failed;
  const shown = search
    ? answer && !answer.failed
      ? answer.rows
      : []
    : typed
      ? options.filter((o) =>
          `${o.label} ${o.detail ?? ""}`.toLowerCase().includes(text.trim().toLowerCase()),
        )
      : options;
  let activeIndex = typeof active === "number" ? active : null;
  if ((active === "up" || active === "down") && shown.length) {
    const selected = shown.findIndex((option) => String(option.value) === value);
    activeIndex = selected >= 0 ? selected : active === "down" ? 0 : shown.length - 1;
  }
  const marked = activeIndex === null ? undefined : shown[activeIndex];

  const rows = useRef<HTMLDivElement>(null);
  const markedValue = marked?.value;
  useEffect(() => {
    if (!open || activeIndex === null || markedValue === undefined) return;
    rows.current?.children[activeIndex]?.scrollIntoView({ block: "nearest" });
  }, [open, activeIndex, markedValue]);

  const show = () => {
    if (open) return;
    setFound((previous) => previous && { ...previous, query: null });
    setOpen(true);
  };
  const choose = (v: string) => {
    const selected = shown.find((o) => String(o.value) === v);
    setChosen(selected && { value: v, label: selected.label });
    onChange(v);
    setText(null);
    setClearOnBlur(false);
    setActive(null);
    setOpen(false);
  };
  const close = (commitClear: boolean) => {
    // An empty label or a failed search does not mean the user cleared the choice.
    if (commitClear && clearOnBlur && value && !required) {
      choose("");
      return;
    }
    setActive(null);
    setOpen(false);
    setText(null);
    setClearOnBlur(false);
  };
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      show();
      const step = event.key === "ArrowDown" ? 1 : -1;
      if (active === null) {
        if (shown.length || (searches && (!open || !answer))) {
          setActive(step > 0 ? "down" : "up");
        }
      } else if (activeIndex !== null && shown.length) {
        const last = shown.length - 1;
        const next = activeIndex + step;
        setActive(next < 0 ? last : next > last ? 0 : next);
      }
    } else if (event.key === "Enter" && open && active !== null) {
      // Also when the typed text has no match, or none yet: saving then would keep the old choice
      // without a word.
      event.preventDefault();
      if (marked) choose(String(marked.value));
    } else if (event.key === "Escape" && open) {
      event.preventDefault();
      close(false);
    }
  };

  return (
    <div className="relative">
      <input
        id={id}
        role="combobox"
        aria-expanded={open}
        aria-controls={list}
        aria-autocomplete="list"
        aria-activedescendant={open && marked ? `${list}-${activeIndex}` : undefined}
        aria-invalid={invalid || undefined}
        aria-required={asked}
        aria-describedby={describedBy}
        autoComplete="off"
        readOnly={!ready}
        placeholder={w.search}
        className={cn(fieldClassName, "h-control pr-18")}
        value={text}
        onChange={(e) => {
          setText(e.target.value);
          setClearOnBlur(e.target.value.trim() === "");
          // Back at the chosen one's name, nothing is typed: the list is whole again.
          setActive(e.target.value === (label ?? "") ? null : 0);
          show();
        }}
        onClick={show}
        onBlur={() => close(true)}
        onKeyDown={onKeyDown}
      />
      <div className="pointer-events-none absolute inset-y-0 right-1 flex items-center">
        {value && !required && (
          <button
            type="button"
            aria-label={w.clear}
            className="pointer-events-auto flex size-9 cursor-pointer items-center justify-center rounded-md text-muted-foreground hover:text-foreground"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose("")}
          >
            <X aria-hidden className="size-4" />
          </button>
        )}
        <ChevronDown aria-hidden className="mr-2 size-4 text-muted-foreground" />
      </div>
      {open && (
        <div className="absolute z-20 mt-1 max-h-64 w-full overflow-y-auto rounded-md border bg-card py-1 shadow-lg">
          <div ref={rows} id={list} role="listbox" aria-label={w.options}>
            {shown.map((option, i) => (
              <div
                key={option.value}
                id={`${list}-${i}`}
                role="option"
                tabIndex={-1}
                aria-selected={String(option.value) === value}
                className={cn(
                  "cursor-pointer px-3 py-2 text-sm aria-selected:font-semibold",
                  i === activeIndex && "border-ring border-s-4 bg-hover ps-2",
                )}
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(String(option.value));
                }}
              >
                {option.label}
                {option.detail && (
                  <span className="block text-xs font-normal text-muted-foreground">
                    {option.detail}
                  </span>
                )}
              </div>
            ))}
          </div>
          {shown.length === 0 && (
            <p role="status" className="px-3 py-2 text-sm text-muted-foreground">
              {failed
                ? w.optionSearchFailed
                : search && !answer
                  ? w.loading
                  : options.length || (search && query)
                    ? w.nothingMatchesText(text.trim())
                    : w.nothingToChooseYet}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
