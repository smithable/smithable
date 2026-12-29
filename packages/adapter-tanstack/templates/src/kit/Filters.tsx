// Smithable app kit: the row above a list: its search box, its filters and its sort order.
// The state lives in the address (?segment=enterprise&creditLimit=1000..&sort=-creditLimit), so a
// filtered view can be linked and reloaded; the page passes it in and gets the next state back.
// On a computer each filter is a small button that opens its panel, and the ones the ux file does
// not name wait behind the filter icon. On a phone the row is three round buttons, search, filters
// and sort, and every filter is in a sheet from the bottom.
import { ArrowDownWideNarrow, Calendar, ChevronDown, SlidersHorizontal, X } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import { Input, Label } from "#/components/ui/input";
import { cn } from "#/lib/utils";
import { AiMarked, type PictureKind } from "./AiMark";
import { Combobox } from "./Combobox";
import { datesText, type Ends, endsOf, isRelative, openSide, settled } from "./date-range";
import { withDefaults } from "./params";
import { tx, w } from "./words";
import { RELATIVE, type Relative } from "./zoned";

/** A relative date in words. */
const relativeWord = (value: Relative) =>
  ({
    upcoming: w.upcoming,
    past: w.past,
    today: w.today,
    thisWeek: w.thisWeek,
    thisMonth: w.thisMonth,
    lastMonth: w.lastMonth,
    thisYear: w.thisYear,
  })[value];
export interface FilterUi {
  /** The field's name: its key in the address. */
  name: string;
  label: string;
  /**
   * chips (a choice or a reference), range (a number, amount or date), toggle (yes/no), mine
   * (the viewer's own records, for those signed in), person (a field that refers to a person:
   * Mine, Unassigned and the people by name), unread (the records with a message the viewer
   * has not read, for those signed in).
   */
  kind: "chips" | "range" | "toggle" | "mine" | "person" | "unread";
  /** A choice's value and name; a related record's picture, for its chip (chips). */
  options?: {
    value: string;
    label: string;
    picture?: string;
    generated?: boolean;
    kind?: PictureKind;
  }[];
  /** Every value as a chip however many there are, never a list to tick (filters.look: chips). */
  chips?: boolean;
  /**
   * A reference with too many records to list (A 208): found as the person types, one chosen;
   * `options` then holds only the chosen record, named.
   */
  search?: (text: string) => Promise<{ value: string; label: string }[]>;
  /** A range's inputs: numbers, amounts (in the currency's units) or dates. */
  input?: "number" | "date";
  /** A date range over moments, not days: "past" then ends now, so today counts to both. */
  moments?: boolean;
  /** A date range's periods, where not every relative value fits (a dashboard's period). */
  relative?: readonly Relative[];
  /** Behind the filter icon on a computer too (the ux file's shown names the ones in view). */
  folded?: boolean;
  /** Only for those who keep the records: a show window's filter (show-window.md §5). */
  keepers?: boolean;
  /** Not drawn for this viewer: what they may read has one value of it only. */
  hidden?: boolean;
}

export interface SortUi {
  value: string;
  label: string;
}

/** A field in "Sort by", both ways, in words that fit what it holds. */
export const bothWays = (
  key: string,
  label: string,
  kind: keyof typeof w.sortWays = "text",
): SortUi[] =>
  [key, `-${key}`].map((value, i) => ({
    value,
    label: `${tx(label)}, ${w.sortWays[kind][i]}`,
  }));

/** A filter's state in the address: chips as "a,b", a range as "from..to", a toggle as "true". */
export type FilterValues = Record<string, string | undefined>;

/** What a click changes, worked out from the values in force when it is applied. */
export type FilterChange = (now: Record<string, unknown>) => FilterValues & { sort?: string };

/** Chips' "a,b" as a set. */
const picks = (value: string | undefined) => new Set((value ?? "").split(",").filter(Boolean));

/** The row's height: a finger's on a phone, at most 40 px with a mouse. */
const HEIGHT = "h-11 md:h-[min(var(--control-height),2.5rem)] pointer-coarse:h-11";
const FOCUS =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-background";
const ROUND = cn(
  "group relative inline-flex aspect-square shrink-0 cursor-pointer items-center justify-center rounded-full border border-input bg-card hover:bg-hover",
  HEIGHT,
);
const IN_USE = "border-primary/40 bg-accent text-accent-foreground";

/** What every filter's control is given. */
interface FieldProps {
  filter: FilterUi;
  value: string | undefined;
  timeZone?: string;
  onChange: (value: string | undefined) => void;
  /** Options: a change to the chosen set. */
  onAlter: (change: (chosen: Set<string>) => Set<string>) => void;
}

export function Filters({
  filters: given,
  values,
  sorts = [],
  sort,
  periodSort,
  signedIn = false,
  keeping = false,
  defaults = {},
  count,
  noun,
  timeZone,
  inView = false,
  children,
  onChange,
}: {
  filters: FilterUi[];
  values: FilterValues;
  sorts?: SortUi[];
  sort?: string;
  /** The order a date filter gives until the viewer picks one (params.ts). */
  periodSort?: string;
  /** Whether the viewer is signed in: only then is there a "Mine". */
  signedIn?: boolean;
  /** Whether the viewer keeps some of the records: only then is there a show window's filter. */
  keeping?: boolean;
  /** The page's default filters: clearing one writes "all", so the default stays away. */
  defaults?: Record<string, string>;
  /** How many records the list has with these filters, and what one and several are called. */
  count?: number;
  noun?: [one: string, many: string];
  /** The app's time zone: the days of a period are read in the viewer's own, else in it. */
  timeZone?: string;
  /** The filters stay in view on a phone too: a dashboard's one period, which says what it shows. */
  inView?: boolean;
  /** The list's search box, first in the row. */
  children?: React.ReactNode;
  /**
   * `next` is every value as drawn, with the change; `change` works out the change alone from
   * the values in force. A page puts `change(now)` on the address's `now`, so a second click
   * before the redraw keeps the first, also on another chip of the same filter.
   */
  onChange: (next: FilterValues & { sort?: string }, change: FilterChange) => void;
}) {
  // The sort icon's tip stays away after an order is chosen (the select keeps the focus and the
  // pointer): until the focus leaves, or the pointer leaves and comes in again. A picker closing
  // lets the pointer in again at once, which is no new hover: a second goes by first.
  const [chosen, setChosen] = useState(false);
  const chosenAt = useRef(0);
  // A select taken away while it has the focus never blurs: the next one would start without its tip.
  const hasSorts = sorts.length > 0;
  useEffect(() => {
    if (!hasSorts) setChosen(false);
  }, [hasSorts]);
  // The labels in the language now (languages.md §4).
  const filters = given.map((f) => ({
    ...f,
    label: tx(f.label),
    ...(f.options ? { options: f.options.map((o) => ({ ...o, label: tx(o.label) })) } : {}),
  }));
  const id = useId();
  const all = filters.filter(
    (f) =>
      ((f.kind !== "mine" && f.kind !== "unread") || signedIn) &&
      (!f.keepers || keeping) &&
      !f.hidden,
  );
  // What is in force: the address, with the page's defaults where it says nothing. The address
  // is written back as it is, so a default stays implicit and a cleared one ("all") stays cleared.
  const effective = withDefaults(values, defaults);
  const inUse = (list: FilterUi[]) => list.filter((f) => effective[f.name]).length;
  const named = all.filter((f) => !f.folded);
  const folded = all.filter((f) => f.folded);
  // The only date filter needs no name: "Upcoming" says it all.
  const dates = all.filter((f) => f.input === "date").length;
  const send = (change: FilterChange) => onChange({ ...values, sort, ...change(values) }, change);
  const written = (name: string, value: string | undefined) => ({
    [name]: value || (defaults[name] !== undefined ? "all" : undefined),
  });
  const field = (filter: FilterUi): FieldProps => ({
    filter,
    value: effective[filter.name],
    timeZone,
    onChange: (value) => send(() => written(filter.name, value)),
    // Options add to what is chosen, so what is chosen is read from the values in force.
    onAlter: (change) =>
      send((now) => {
        const chosen = picks(withDefaults(now as FilterValues, defaults)[filter.name]);
        return written(filter.name, [...change(chosen)].join(",") || undefined);
      }),
  });
  const counted = count !== undefined && noun ? w.nOf(count, tx(noun[0]), tx(noun[1])) : undefined;
  const group = (list: FilterUi[]) => (
    <div className="divide-y divide-divider">
      {list.map((f) => (
        <div key={f.name} className="py-4 first:pt-0 last:pb-0">
          <Field {...field(f)} grouped />
        </div>
      ))}
    </div>
  );
  const reset = (list: FilterUi[]) => (
    <Button
      type="button"
      variant="ghost"
      className="disabled:bg-transparent"
      disabled={inUse(list) === 0}
      onClick={() =>
        send(
          () => Object.assign({}, ...list.map((f) => written(f.name, undefined))) as FilterValues,
        )
      }
    >
      {w.reset}
    </Button>
  );
  const sorted = sorts.find((s) => s.value === sort);
  // What the list is in while the viewer has picked no order.
  const unsorted = !periodSort
    ? w.newestFirst
    : periodSort.startsWith("-")
      ? w.latestFirst
      : w.soonestFirst;
  return (
    <div data-kit="filters" className="group/row mb-6 flex flex-wrap items-center gap-2.5">
      {counted && (
        <p
          role="status"
          className="text-sm text-muted-foreground group-has-data-open/row:max-md:sr-only md:order-last md:w-full"
        >
          {counted}
        </p>
      )}
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-end gap-2.5 md:justify-start *:mb-0">
        {children}
        {named.length > 0 && (
          <div
            className={inView ? "flex flex-wrap items-center gap-2.5" : "contents max-md:hidden"}
          >
            {named.map((f) => (
              <Own key={f.name} {...field(f)} alone={f.input === "date" && dates === 1} />
            ))}
          </div>
        )}
        {folded.length > 0 && !inView && (
          <Panel
            label={w.filters}
            title={w.filters}
            className={cn(ROUND, FOCUS, "max-md:hidden")}
            button={<FilterIcon inUse={inUse(folded)} />}
            footer={reset(folded)}
          >
            {group(folded)}
          </Panel>
        )}
        {all.length > 0 && !inView && (
          <Sheet
            inUse={inUse(all)}
            footer={reset(all)}
            done={counted ? w.showCounted(counted) : w.showResults}
          >
            {group(all)}
          </Sheet>
        )}
      </div>
      {sorts.length > 0 && (
        // The browser's own list, under an icon: a phone shows its picker, a keyboard its keys.
        <div
          className={cn(
            ROUND,
            "md:self-start has-focus-visible:ring-2 has-focus-visible:ring-ring",
            sorted && IN_USE,
          )}
          data-chosen={chosen || undefined}
          onPointerLeave={() => setChosen(false)}
          onPointerEnter={() => Date.now() - chosenAt.current > 1000 && setChosen(false)}
        >
          <ArrowDownWideNarrow aria-hidden className="size-5" />
          <label htmlFor={`${id}-sort`} className="sr-only">
            {w.sortBy}
          </label>
          <select
            id={`${id}-sort`}
            value={sort ?? ""}
            onChange={(e) => {
              const sort = e.target.value || undefined;
              chosenAt.current = Date.now();
              setChosen(true);
              send(() => ({ sort }));
            }}
            onBlur={() => setChosen(false)}
            className="absolute inset-0 size-full cursor-pointer appearance-none bg-card text-base text-foreground opacity-0"
          >
            <option value="">{unsorted}</option>
            {sorts.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <Tip end>
            {sorted || periodSort ? `${w.sortBy}: ${sorted?.label ?? unsorted}` : w.sortBy}
          </Tip>
        </div>
      )}
    </div>
  );
}

/** What an icon does, in words, under it: on hover and when the keyboard reaches it. */
function Tip({ children, end = false }: { children: React.ReactNode; end?: boolean }) {
  const tip = useRef<HTMLSpanElement>(null);
  // Escape closes the one that shows (its icon has the pointer or the keyboard), no other; leaving
  // the icon, with both the pointer and the keyboard, lets it show again.
  useEffect(() => {
    const icon = tip.current?.parentElement;
    if (!icon) return;
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape" && icon.matches(":hover, :focus-within"))
        tip.current?.setAttribute("data-closed", "");
    };
    const open = () => tip.current?.removeAttribute("data-closed");
    const left = () => {
      if (!icon.matches(":focus-visible, :has(:focus-visible)")) open();
    };
    const blurred = (event: Event) => {
      const next = (event as FocusEvent).relatedTarget as Node | null;
      if (!icon.contains(next) && !icon.matches(":hover")) open();
    };
    document.addEventListener("keydown", close);
    icon.addEventListener("pointerleave", left);
    icon.addEventListener("focusout", blurred);
    return () => {
      document.removeEventListener("keydown", close);
      icon.removeEventListener("pointerleave", left);
      icon.removeEventListener("focusout", blurred);
    };
  }, []);
  return (
    <span
      ref={tip}
      aria-hidden
      className={cn(
        // The pointer may move onto it: the strip before it bridges the gap under the icon.
        "data-closed:hidden! before:absolute before:inset-x-0 before:-top-1.5 before:h-1.5 absolute top-full z-30 mt-1.5 hidden whitespace-nowrap rounded-md bg-foreground px-2 py-1 text-xs font-medium text-background group-hover:block group-focus-visible:block group-has-focus-visible:block group-aria-expanded:hidden! group-data-chosen:hidden! pointer-coarse:hidden!",
        end && "right-0",
      )}
    >
      {children}
    </span>
  );
}

/** The filter icon with how many of its filters are in use. */
function FilterIcon({ inUse }: { inUse: number }) {
  return (
    <>
      <SlidersHorizontal aria-hidden className="size-5" />
      <span className="sr-only">
        {w.filters}
        {inUse > 0 && `: ${w.inUse(inUse)}`}
      </span>
      {inUse > 0 && (
        <span
          aria-hidden
          data-part="in-use"
          className="absolute -top-1 -right-1 inline-flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-foreground"
        >
          {inUse}
        </span>
      )}
      <Tip>{w.filters}</Tip>
    </>
  );
}

/**
 * A button and the panel it opens under itself. The browser's popover closes it on Escape and on a
 * click elsewhere, and gives the focus back to the button.
 */
function Panel({
  label,
  title,
  button,
  className,
  wide = false,
  footer,
  children,
}: {
  label: string;
  title: string;
  button: React.ReactNode;
  className: string;
  wide?: boolean;
  footer?: React.ReactNode;
  children: React.ReactNode;
}) {
  const id = useId();
  const [at, setAt] = useState<{ top: number; left: number }>();
  const invoker = useRef<HTMLButtonElement>(null);
  const width = wide ? 416 : 320;
  return (
    <>
      <button
        ref={invoker}
        type="button"
        popoverTarget={id}
        aria-haspopup="dialog"
        aria-expanded={Boolean(at)}
        className={className}
      >
        {button}
      </button>
      <div
        id={id}
        popover="auto"
        role="dialog"
        aria-label={label}
        data-part="filter-panel"
        onBeforeToggle={(e) => {
          const box = invoker.current?.getBoundingClientRect();
          if (e.newState !== "open" || !box) return;
          const most = document.documentElement.clientWidth - width - 16;
          setAt({
            top: box.bottom + window.scrollY + 8,
            left: Math.max(16, Math.min(box.left, most)) + window.scrollX,
          });
        }}
        // After it has closed: until then the browser needs what had the focus, to give it back.
        onToggle={(e) => e.newState === "closed" && setAt(undefined)}
        style={{ ...at, width: `min(${width}px, calc(100vw - 2rem))` }}
        className="absolute inset-auto m-0 max-h-[75vh] overflow-y-auto rounded-xl border bg-card p-5 text-card-foreground shadow-lg"
      >
        {at && (
          <>
            <div className="mb-4 flex items-center justify-between gap-3">
              <h2 className="text-lg">{title}</h2>
              <button
                type="button"
                aria-label={w.close}
                popoverTarget={id}
                popoverTargetAction="hide"
                className={cn(
                  "-mr-2 inline-flex size-9 cursor-pointer items-center justify-center rounded-md hover:bg-hover pointer-coarse:size-11",
                  FOCUS,
                )}
              >
                <X aria-hidden className="size-5" />
              </button>
            </div>
            {children}
            {footer && <div className="mt-4 border-t pt-3">{footer}</div>}
          </>
        )}
      </div>
    </>
  );
}

/** Closes the panel an element is in. */
const closePanel = (from: Element) => from.closest<HTMLElement>("[popover]")?.hidePopover();

/** A phone's filters: all of them in a sheet from the bottom, the list behind it following along. */
function Sheet({
  inUse,
  footer,
  done,
  children,
}: {
  inUse: number;
  footer: React.ReactNode;
  done: string;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const sheet = useRef<HTMLDialogElement>(null);
  const id = useId();
  return (
    <div className="contents md:hidden">
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => {
          setOpen(true);
          sheet.current?.showModal();
        }}
        className={cn(ROUND, FOCUS, "md:hidden")}
      >
        <FilterIcon inUse={inUse} />
      </button>
      {/* biome-ignore lint/a11y/useKeyWithClickEvents: a click beside the sheet; Escape closes a dialog itself */}
      <dialog
        ref={sheet}
        aria-labelledby={id}
        data-part="filter-sheet"
        onClose={() => setOpen(false)}
        onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
        className="m-0 mt-auto max-h-[85dvh] w-full max-w-none overflow-hidden rounded-t-2xl border-t bg-card p-0 text-card-foreground backdrop:bg-black/40 open:flex motion-safe:transition-transform motion-safe:duration-200 starting:translate-y-full"
      >
        {open && (
          <div className="flex min-h-0 w-full flex-col">
            <div className="flex items-center justify-between gap-3 border-b px-5 py-3">
              <h2 id={id} className="text-xl">
                {w.filters}
              </h2>
              <button
                type="button"
                aria-label={w.close}
                onClick={() => sheet.current?.close()}
                className={cn(
                  "-mr-3 inline-flex size-11 cursor-pointer items-center justify-center rounded-md hover:bg-hover",
                  FOCUS,
                )}
              >
                <X aria-hidden className="size-5" />
              </button>
            </div>
            <div className="min-h-0 overflow-y-auto overscroll-contain px-5 py-4">{children}</div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t px-5 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
              {footer}
              <Button type="button" className="ml-auto" onClick={() => sheet.current?.close()}>
                {done}
              </Button>
            </div>
          </div>
        )}
      </dialog>
    </div>
  );
}

/** A filter in view: a small button that says what is chosen, and opens its panel. */
function Own({ alone, ...field }: FieldProps & { alone: boolean }) {
  const { filter, value, timeZone, onChange } = field;
  const look = cn(
    "inline-flex max-w-72 cursor-pointer items-center gap-2 rounded-md border px-3.5 text-sm font-semibold",
    HEIGHT,
    FOCUS,
    value ? IN_USE : "border-input bg-card hover:bg-hover",
  );
  // The viewer's own records, or those with something unread: on or off, nothing to open.
  if (filter.kind === "mine" || filter.kind === "unread")
    return (
      <button
        type="button"
        aria-pressed={Boolean(value)}
        onClick={() => onChange(value ? undefined : filter.kind === "mine" ? "mine" : "1")}
        className={look}
      >
        {filter.label}
      </button>
    );
  const date = filter.input === "date";
  const said = value ? describe(filter, value, timeZone) : date ? w.anyDate : "";
  return (
    <Panel
      label={filter.label}
      title={date ? w.dateRange : filter.label}
      wide={date}
      className={look}
      button={
        <>
          {date && <Calendar aria-hidden className="size-4 shrink-0" />}
          <span className="truncate">
            {/* Left out where it is the only date, but not for a screen reader. */}
            <span className={cn(alone && "sr-only")}>
              {filter.label}
              {said && ": "}
            </span>
            {said}
          </span>
          <ChevronDown aria-hidden className="size-4 shrink-0" />
        </>
      }
      footer={
        filter.kind !== "range" && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="disabled:bg-transparent"
            disabled={!value}
            onClick={() => onChange(undefined)}
          >
            {w.reset}
          </Button>
        )
      }
    >
      <Field {...field} />
    </Panel>
  );
}

const CHIP =
  "inline-flex min-h-8 cursor-pointer items-center gap-1.5 rounded-full border border-input px-3 py-1 text-sm pointer-coarse:min-h-11";
const CHOSEN = "border-primary bg-primary text-primary-foreground";

/** One of a few, as chips: arrow keys move between them, as between any radio buttons. */
function OneOf({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: { value: string; label: string }[];
  value: string | undefined;
  onChange: (value: string) => void;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label={label} className="flex flex-wrap gap-2">
      {options.map((o) => (
        <label
          key={o.value}
          data-on={o.value === value || undefined}
          className={cn(
            CHIP,
            "relative has-focus-visible:ring-2 has-focus-visible:ring-ring has-focus-visible:ring-offset-2 has-focus-visible:ring-offset-background",
            o.value === value ? CHOSEN : "bg-card hover:bg-hover",
          )}
        >
          <input
            type="radio"
            name={name}
            checked={o.value === value}
            onChange={() => onChange(o.value)}
            className="absolute inset-0 cursor-pointer appearance-none rounded-full focus-visible:outline-hidden"
          />
          {o.label}
        </label>
      ))}
    </div>
  );
}

/** A filter's control: alone in its own panel, or grouped under its name with others. */
function Field({ grouped = false, ...field }: FieldProps & { grouped?: boolean }) {
  const { filter, value, onChange, onAlter } = field;
  const id = useId();
  // The record just chosen in a search, named by the field itself until the list's answer has it.
  const [chose, setChose] = useState("");
  if (filter.kind === "mine" || filter.kind === "unread") {
    const on = filter.kind === "mine" ? "mine" : "1";
    return (
      <label className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-semibold">
        {filter.label}
        <input
          type="checkbox"
          checked={value === on}
          onChange={(e) => onChange(e.target.checked ? on : undefined)}
          className="size-5 accent-primary"
        />
      </label>
    );
  }
  if (filter.kind === "toggle")
    return (
      <div
        className={cn(
          "flex gap-3",
          grouped ? "flex-col" : "flex-wrap items-center justify-between",
        )}
      >
        {grouped && <span className="text-sm font-semibold">{filter.label}</span>}
        <OneOf
          label={filter.label}
          options={[
            { value: "", label: w.any },
            { value: "true", label: w.yes },
            { value: "false", label: w.no },
          ]}
          value={value ?? ""}
          onChange={(v) => onChange(v || undefined)}
        />
      </div>
    );
  if (filter.kind === "range") return <Range {...field} grouped={grouped} />;
  if (filter.search) {
    // An id the viewer may not read, or that no longer exists, filters nothing: said so.
    const known = value
      ?.split(",")
      .find((v) => v === chose || filter.options?.some((o) => o.value === v));
    const lost = !!value && !known;
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={id} className={cn(!grouped && "sr-only w-px")}>
          {filter.label}
        </Label>
        <Combobox
          id={id}
          value={known ?? ""}
          options={filter.options ?? []}
          required={false}
          invalid={lost}
          describedBy={lost ? `${id}-lost` : undefined}
          search={filter.search}
          onChange={(v) => {
            setChose(v);
            onChange(v || undefined);
          }}
        />
        {lost && (
          <p id={`${id}-lost`} className="text-xs text-muted-foreground">
            {w.notFound}
          </p>
        )}
      </div>
    );
  }
  const options = optionsOf(filter);
  const chosen = picks(value);
  // One option flips from what is in force: a second click before the redraw undoes the first.
  const toggle = (one: string) =>
    onAlter((now) => {
      if (!now.delete(one)) now.add(one);
      return now;
    });
  // A few read well as chips; many as a list to tick, which scrolls.
  const chips = filter.chips || options.length <= 8;
  return (
    <fieldset>
      <legend className={cn("mb-2 text-sm font-semibold", !grouped && "sr-only")}>
        {filter.label}
      </legend>
      <div
        className={cn(
          chips ? "flex flex-wrap gap-2" : "space-y-0.5",
          !chips && grouped && "max-h-60 overflow-y-auto rounded-md border p-1",
        )}
      >
        {options.map((o) =>
          chips ? (
            <button
              key={o.value}
              type="button"
              aria-pressed={chosen.has(o.value)}
              onClick={() => toggle(o.value)}
              className={cn(
                CHIP,
                FOCUS,
                o.picture && "pl-1",
                chosen.has(o.value) ? CHOSEN : "bg-card hover:bg-hover",
              )}
            >
              {o.picture && (
                <AiMarked generated={o.generated} kind={o.kind} tiny className="shrink-0">
                  <img
                    src={o.picture}
                    alt=""
                    data-photo="tone"
                    className="size-6 rounded-full object-cover"
                  />
                </AiMarked>
              )}
              {o.label}
            </button>
          ) : (
            <label
              key={o.value}
              className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 text-sm hover:bg-hover pointer-coarse:min-h-11"
            >
              <input
                type="checkbox"
                checked={chosen.has(o.value)}
                onChange={() => toggle(o.value)}
                className="size-4 shrink-0 accent-primary"
              />
              {o.label}
            </label>
          ),
        )}
      </div>
    </fieldset>
  );
}

/** A filter's choices; a person's (record-rules.md §6) begin with Mine and Unassigned. */
const optionsOf = (filter: FilterUi): NonNullable<FilterUi["options"]> => [
  ...(filter.kind === "person"
    ? [
        { value: "me", label: w.mine },
        { value: "none", label: w.unassigned },
      ]
    : []),
  ...(filter.options ?? []),
];

/**
 * From and to, with a date's periods above them: a period fills the two dates, and dates that are a
 * period's choose it. In its own panel it is sent by Apply; grouped with others as it changes, a
 * typed value once typing pauses, so the list never jumps on every key.
 */
function Range({ filter, value, timeZone, grouped, onChange }: FieldProps & { grouped: boolean }) {
  const id = useId();
  // What is chosen here and not sent yet: a period, or the two fields as they are.
  const [draft, setDraft] = useState<string>();
  // A change from elsewhere (a reset, the address) replaces what was typed, or the typed range
  // would come straight back; the range these fields sent themselves does not.
  const [seen, setSeen] = useState({ value, sent: value });
  if (value !== seen.value) {
    setSeen({ ...seen, value });
    if (value !== seen.sent) setDraft(undefined);
  }
  const ends = endsOf(draft ?? value, filter, timeZone);
  const next = draft === undefined ? value : settled(draft, filter, timeZone);
  const send = (range: string | undefined) => {
    setSeen((s) => ({ ...s, sent: range }));
    if (range !== value) onChange(range);
  };
  const sending = useRef(send);
  sending.current = send;
  useEffect(() => {
    if (!grouped || next === value) return;
    const timer = setTimeout(() => sending.current(next), 400);
    return () => clearTimeout(timer);
  }, [grouped, next, value]);
  const date = filter.input === "date";
  const type = date ? "date" : "number";
  const end = (side: keyof Ends, label: string, name: string) => {
    // A browser shows an empty date as one still to fill in: an open side says what it is instead,
    // until the field is being used.
    const open = date ? openSide(ends, side) : undefined;
    return (
      <div className="min-w-0 flex-1 basis-38 space-y-1">
        <Label htmlFor={`${id}-${side}`}>{label}</Label>
        <div className="relative">
          <Input
            id={`${id}-${side}`}
            type={type}
            step={date ? undefined : "any"}
            aria-label={name}
            aria-describedby={open && `${id}-${side}-open`}
            className={cn("peer", open && "not-focus:text-transparent")}
            value={ends[side]}
            onChange={(e) => {
              const { from, to }: Ends = { ...ends, [side]: e.target.value };
              setDraft(`${from}..${to}`);
            }}
            onBlur={() => grouped && send(next)}
          />
          {open && (
            <span
              id={`${id}-${side}-open`}
              data-part="open-side"
              className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-base peer-focus:hidden md:text-sm forced-colors:hidden"
            >
              <span aria-hidden>-</span>
              <span className="sr-only">{open}</span>
            </span>
          )}
        </div>
      </div>
    );
  };
  return (
    <form
      method="post"
      onSubmit={(e) => {
        e.preventDefault();
        send(next);
        closePanel(e.currentTarget);
      }}
    >
      <fieldset className="min-w-0 space-y-3">
        <legend className={cn("mb-2 text-sm font-semibold", !grouped && "sr-only")}>
          {filter.label}
        </legend>
        {date && (
          <OneOf
            label={filter.label}
            options={[
              { value: "", label: w.anyDate },
              ...(filter.relative ?? RELATIVE).map((r) => ({ value: r, label: relativeWord(r) })),
            ]}
            // Dates of one's own are no chip's: the fields say them.
            value={!next ? "" : isRelative(next) ? next : undefined}
            onChange={(picked) => {
              setDraft(picked);
              if (grouped) send(picked || undefined);
            }}
          />
        )}
        <div className="flex flex-wrap gap-3">
          {end("from", w.from, w.rangeFrom(filter.label))}
          {end("to", w.to, w.rangeTo(filter.label))}
        </div>
      </fieldset>
      {!grouped && (
        <div className="mt-4 flex items-center justify-between gap-3 border-t pt-4">
          {!date && (
            <Button
              type="button"
              variant="ghost"
              className="disabled:bg-transparent"
              disabled={!value && !next}
              onClick={(e) => {
                setDraft(undefined);
                send(undefined);
                closePanel(e.currentTarget);
              }}
            >
              {w.reset}
            </Button>
          )}
          <Button type="submit" className="ml-auto">
            {w.apply}
          </Button>
        </div>
      )}
    </form>
  );
}

/** A filter's value in words, for its button: the first choice, and how many more. */
function describe(filter: FilterUi, value: string, timeZone?: string): string {
  if (filter.kind === "toggle") return value === "true" ? w.yes : w.no;
  if (filter.kind === "range") {
    const range = settled(value, filter, timeZone);
    if (isRelative(range)) return relativeWord(range);
    const { from, to } = endsOf(range, filter);
    if (filter.input === "date") return datesText({ from, to }, timeZone);
    return from && to ? `${from}–${to}` : from ? w.fromValue(from) : w.upToValue(to);
  }
  const options = optionsOf(filter);
  const [first = "", ...more] = value.split(",");
  const label =
    options.find((o) => o.value === first)?.label ?? (filter.search ? w.notFound : first);
  return more.length ? `${label} +${more.length}` : label;
}

/** All records or only the viewer's saved ones (marketplace.md §2.3): two tabs above the list. */
export function SavedTabs({
  saved,
  onChange,
}: {
  saved: boolean;
  onChange: (saved: boolean) => void;
}) {
  const tab = (active: boolean, label: string, value: boolean) => (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onChange(value)}
      className={cn(
        "min-h-11 cursor-pointer rounded-md px-4 text-sm font-medium focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring",
        active
          ? "bg-background text-foreground shadow-sm"
          : "text-muted-foreground hover:text-foreground",
      )}
    >
      {label}
    </button>
  );
  return (
    <div data-part="saved-tabs" className="mb-4 inline-flex gap-1 rounded-lg bg-muted p-1">
      {tab(!saved, w.all, false)}
      {tab(saved, w.saved, true)}
    </div>
  );
}
