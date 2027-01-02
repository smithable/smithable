// Smithable app kit: a search box that reports its text shortly after typing stops. On a phone it is
// a round button until it is pressed; then the field opens with the cursor in it.
import { Search } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Input } from "#/components/ui/input";
import { cn } from "#/lib/utils";

export function SearchBox({
  value,
  placeholder,
  onSearch,
}: {
  value: string;
  placeholder: string;
  onSearch: (text: string) => void;
}) {
  const [text, setText] = useState(value);
  const [opened, setOpened] = useState(false);
  const field = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  // A text in force keeps the field in view: what the list is searched by is never hidden.
  const open = opened || text !== "";
  useEffect(() => {
    if (text === value) return;
    const timer = setTimeout(() => onSearch(text.trim()), 250);
    return () => clearTimeout(timer);
  }, [text, value, onSearch]);
  return (
    <div
      data-kit="search-box"
      data-open={open || undefined}
      className={cn("mb-6 md:w-80", open ? "min-w-0 max-md:flex-1" : "max-md:ml-auto max-md:w-11")}
    >
      {!open && (
        <button
          ref={button}
          type="button"
          aria-label={placeholder}
          aria-expanded={false}
          title={placeholder}
          // The focus moves inside the press itself: a phone opens its keyboard only then.
          onClick={() => {
            flushSync(() => setOpened(true));
            field.current?.focus();
          }}
          className="inline-flex size-11 cursor-pointer items-center justify-center rounded-full border border-input bg-card focus-visible:outline-hidden hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring md:hidden"
        >
          <Search aria-hidden className="size-5" />
        </button>
      )}
      <div className={cn("relative", !open && "max-md:hidden")}>
        <Search
          aria-hidden
          className="pointer-events-none absolute top-1/2 left-3 size-5 -translate-y-1/2 text-muted-foreground"
        />
        <Input
          ref={field}
          type="search"
          aria-label={placeholder}
          placeholder={placeholder}
          value={text}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => setOpened(false)}
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !open) return;
            e.preventDefault();
            e.stopPropagation();
            flushSync(() => {
              setText("");
              setOpened(false);
            });
            button.current?.focus();
          }}
          className="h-11 pl-10 md:h-[min(var(--control-height),2.5rem)] pointer-coarse:h-11"
        />
      </div>
    </div>
  );
}
