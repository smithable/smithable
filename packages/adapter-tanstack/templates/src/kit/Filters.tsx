// Smithable app kit: a list's filters and its sort order, above the list beside the search box.
// The state lives in the address (?segment=enterprise&creditLimit=1000..&sort=-creditLimit), so a
// filtered view can be linked and reloaded; the page passes it in and gets the next state back.
// On phones the filters fold behind a "Filters" button; the active ones show as removable chips.
import { SlidersHorizontal, X } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { Button } from "#/components/ui/button";
import { Input, Label } from "#/components/ui/input";
import { cn } from "#/lib/utils";
import { AiMarked, type PictureKind } from "./AiMark";
import { Combobox } from "./Combobox";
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
const isRelative = (value: string | undefined): value is Relative =>
  (RELATIVE as readonly string[]).includes(value ?? "");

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
  /** Every value as a chip however many there are, never a list to pick from (filters.look: chips). */
  chips?: boolean;
  /**
   * A reference with too many records to list (A 208): found as the person types, one chosen;
   * `options` then holds only the chosen record, named.
   */
  search?: (text: string) => Promise<{ value: string; label: string }[]>;
  /** A range's inputs: numbers, amounts (in the currency's units) or dates. */
  input?: "number" | "date";
  /** A date range's chips, where not every relative value fits (a dashboard's period). */
  relative?: readonly Relative[];
  /** Folded behind "More filters" when the list is first reached (the ux file's shown). */
  folded?: boolean;
  /** Only for those who keep the records: a show window's filter (show-window.md §5). */
  keepers?: boolean;
}

export interface SortUi {
  value: string;
  label: string;
}

/** A filter's state in the address: chips as "a,b", a range as "from..to", a toggle as "true". */
export type FilterValues = Record<string, string | undefined>;

/** What a click changes, worked out from the values in force when it is applied. */
export type FilterChange = (now: Record<string, unknown>) => FilterValues & { sort?: string };

/** Chips' "a,b" as a set. */
const picks = (value: string | undefined) => new Set((value ?? "").split(",").filter(Boolean));

export function Filters({
  filters: given,
  values,
  sorts = [],
  sort,
  signedIn = false,
  keeping = false,
  defaults = {},
  onChange,
}: {
  filters: FilterUi[];
  values: FilterValues;
  sorts?: SortUi[];
  sort?: string;
  /** Whether the viewer is signed in: only then is there a "Mine". */
  signedIn?: boolean;
  /** Whether the viewer keeps some of the records: only then is there a show window's filter. */
  keeping?: boolean;
  /** The page's default filters: clearing one writes "all", so the default stays away. */
  defaults?: Record<string, string>;
  /**
   * `next` is every value as drawn, with the change; `change` works out the change alone from
   * the values in force. A page puts `change(now)` on the address's `now`, so a second click
   * before the redraw keeps the first, also on another chip of the same filter.
   */
  onChange: (next: FilterValues & { sort?: string }, change: FilterChange) => void;
}) {
  // The labels in the language now (languages.md §4).
  const filters = given.map((f) => ({
    ...f,
    label: tx(f.label),
    ...(f.options ? { options: f.options.map((o) => ({ ...o, label: tx(o.label) })) } : {}),
  }));
  const [open, setOpen] = useState(false);
  // The ux file's shown: the other filters wait behind "More filters", unless one has a value.
  const [more, setMore] = useState(false);
  const id = useId();
  const shown = filters.filter(
    (f) => ((f.kind !== "mine" && f.kind !== "unread") || signedIn) && (!f.keepers || keeping),
  );
  // What is in force: the address, with the page's defaults where it says nothing. The address
  // is written back as it is, so a default stays implicit and a cleared one ("all") stays cleared.
  const effective = withDefaults(values, defaults);
  const active = shown.filter((f) => effective[f.name]);
  const folded = shown.filter((f) => f.folded && !effective[f.name]);
  const visible = more ? shown : shown.filter((f) => !folded.includes(f));
  const send = (change: FilterChange) => onChange({ ...values, sort, ...change(values) }, change);
  const written = (name: string, value: string | undefined) => ({
    [name]: value || (defaults[name] !== undefined ? "all" : undefined),
  });
  const set = (name: string, value: string | undefined) => send(() => written(name, value));
  // Chips add to what is chosen, so what is chosen is read from the values in force.
  const alter = (name: string, change: (chosen: Set<string>) => Set<string>) =>
    send((now) => {
      const chosen = picks(withDefaults(now as FilterValues, defaults)[name]);
      return written(name, [...change(chosen)].join(",") || undefined);
    });
  return (
    <div data-kit="filters" className="mb-6 space-y-3">
      {/* Phones: the Filters button and the sort, the filters under them; wider: the filters, then the sort. */}
      <div className="flex flex-wrap items-end gap-3">
        {shown.length > 0 && (
          <Button
            type="button"
            variant="outline"
            aria-expanded={open}
            aria-controls={`${id}-panel`}
            onClick={() => setOpen(!open)}
            className="order-1 md:hidden"
          >
            <SlidersHorizontal aria-hidden className="size-4" /> {w.filters}
            {active.length > 0 && ` (${active.length})`}
          </Button>
        )}
        {sorts.length > 0 && (
          <div className="order-2 ml-auto flex items-center gap-2 md:order-3">
            <Label htmlFor={`${id}-sort`} className="text-sm">
              {w.sortBy}
            </Label>
            <select
              id={`${id}-sort`}
              value={sort ?? ""}
              onChange={(e) => {
                const sort = e.target.value || undefined;
                send(() => ({ sort }));
              }}
              className="h-control rounded-md border border-input bg-card px-3 text-sm"
            >
              <option value="">{w.newestFirst}</option>
              {sorts.map((s) => (
                <option key={s.value} value={s.value}>
                  {s.label}
                </option>
              ))}
            </select>
          </div>
        )}
        {shown.length > 0 && (
          <div
            id={`${id}-panel`}
            className={cn(
              "order-3 w-full flex-wrap items-start gap-x-6 gap-y-3 md:order-2 md:flex md:w-auto md:flex-1",
              open ? "flex" : "hidden",
            )}
          >
            {visible.map((f) => (
              <Filter
                key={f.name}
                filter={f}
                value={effective[f.name]}
                onChange={(v) => set(f.name, v)}
                onAlter={(change) => alter(f.name, change)}
              />
            ))}
            {folded.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                aria-expanded={more}
                onClick={() => setMore(!more)}
                className="self-end"
              >
                {more ? w.fewerFilters : w.moreFilters}
              </Button>
            )}
          </div>
        )}
      </div>
      {active.length > 0 && (
        <ul aria-label={w.activeFilters} className="flex flex-wrap gap-2">
          {active.map((f) => (
            <li
              key={f.name}
              className="inline-flex items-center gap-1 rounded-full bg-accent py-1 pr-1 pl-3 text-sm text-accent-foreground"
            >
              {f.label}: {describe(f, effective[f.name] as string)}
              {/* The page's default, in force without being chosen: All shows every record. */}
              {defaults[f.name] !== undefined && values[f.name] === undefined ? (
                <button
                  type="button"
                  onClick={() => set(f.name, undefined)}
                  className="cursor-pointer rounded-full px-2 py-0.5 font-semibold underline-offset-4 pointer-coarse:min-h-11 pointer-coarse:min-w-11 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring"
                >
                  {w.all}
                </button>
              ) : (
                /* Only the × removes it, not a click on its words. */
                <button
                  type="button"
                  aria-label={w.removeFilter(f.label)}
                  onClick={() => set(f.name, undefined)}
                  className="inline-flex cursor-pointer items-center justify-center rounded-full p-0.5 outline-none pointer-coarse:size-11 hover:bg-hover focus-visible:ring-2 focus-visible:ring-ring"
                >
                  <X aria-hidden className="size-4" />
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function Filter({
  filter,
  value,
  onChange,
  onAlter,
}: {
  filter: FilterUi;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
  /** Chips and the person list: a change to the chosen set. */
  onAlter: (change: (chosen: Set<string>) => Set<string>) => void;
}) {
  const id = useId();
  // The record just chosen in a search, named by the field itself until the list's answer has it.
  const [chose, setChose] = useState("");
  const chosen = picks(value);
  // One chip flips from what is in force: a second click before the redraw undoes the first.
  const toggle = (one: string) =>
    onAlter((now) => {
      if (!now.delete(one)) now.add(one);
      return now;
    });
  if (filter.kind === "mine" || filter.kind === "unread") {
    const on = filter.kind === "mine" ? "mine" : "1";
    return (
      <label className="flex h-control items-center gap-2 text-sm font-semibold">
        <input
          type="checkbox"
          checked={value === on}
          onChange={(e) => onChange(e.target.checked ? on : undefined)}
          className="size-4 accent-primary"
        />
        {filter.label}
      </label>
    );
  }
  if (filter.kind === "toggle")
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={id}>{filter.label}</Label>
        <select
          id={id}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
          className="h-control rounded-md border border-input bg-card px-3 text-sm"
        >
          <option value="">{w.any}</option>
          <option value="true">{w.yes}</option>
          <option value="false">{w.no}</option>
        </select>
      </div>
    );
  if (filter.kind === "range") return <Range filter={filter} value={value} onChange={onChange} />;
  if (filter.search) {
    // An id the viewer may not read, or that no longer exists, filters nothing: said so.
    const known = value
      ?.split(",")
      .find((v) => v === chose || filter.options?.some((o) => o.value === v));
    const lost = !!value && !known;
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={id}>{filter.label}</Label>
        <div className="w-60">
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
        </div>
        {lost && (
          <p id={`${id}-lost`} className="text-xs text-muted-foreground">
            {w.notFound}
          </p>
        )}
      </div>
    );
  }
  // A person (record-rules.md §6): Mine and Unassigned, then the people as chips, or a list to
  // pick one from when there are many.
  const people = filter.kind === "person" ? (filter.options ?? []) : [];
  const many = !filter.chips && people.length > 8;
  const options =
    filter.kind === "person"
      ? [
          { value: "me", label: w.mine },
          { value: "none", label: w.unassigned },
          ...(many ? [] : people),
        ]
      : (filter.options ?? []);
  if (many) {
    const picked = [...chosen].find((v) => people.some((p) => p.value === v)) ?? "";
    return (
      <fieldset className="space-y-1">
        <legend className="text-sm font-semibold">{filter.label}</legend>
        <div className="flex flex-wrap items-center gap-2">
          {options.map((o) => {
            const on = chosen.has(o.value);
            return (
              <button
                key={o.value}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(o.value)}
                className={cn(
                  "rounded-full border px-3 py-1 text-sm",
                  on
                    ? "border-primary bg-primary text-primary-foreground"
                    : "bg-card hover:bg-hover",
                )}
              >
                {o.label}
              </button>
            );
          })}
          <select
            aria-label={filter.label}
            value={picked}
            onChange={(e) => {
              const person = e.target.value;
              onAlter((now) => {
                const next = new Set<string>([...now].filter((v) => v === "me" || v === "none"));
                if (person) next.add(person);
                return next;
              });
            }}
            className="h-control max-w-60 rounded-md border border-input bg-card px-3 text-sm"
          >
            <option value="">{w.any}</option>
            {people.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label}
              </option>
            ))}
          </select>
        </div>
      </fieldset>
    );
  }
  // Many values read better as a list to pick one from than as a row of chips.
  if (!filter.chips && filter.kind !== "person" && options.length > 8)
    return (
      <div className="flex flex-col gap-1">
        <Label htmlFor={id}>{filter.label}</Label>
        <select
          id={id}
          value={value ?? ""}
          onChange={(e) => onChange(e.target.value || undefined)}
          className="h-control max-w-60 rounded-md border border-input bg-card px-3 text-sm"
        >
          <option value="">{w.any}</option>
          {options.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      </div>
    );
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-semibold">{filter.label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map((o) => {
          const on = chosen.has(o.value);
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              onClick={() => toggle(o.value)}
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm",
                o.picture && "pl-1",
                on ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:bg-hover",
              )}
            >
              {o.picture && (
                <AiMarked generated={o.generated} kind={o.kind} tiny className="shrink-0">
                  <img src={o.picture} alt="" className="size-6 rounded-full object-cover" />
                </AiMarked>
              )}
              {o.label}
            </button>
          );
        })}
      </div>
    </fieldset>
  );
}

/** "From" and "to", applied once typing pauses, so the list never jumps on every key. */
function Range({
  filter,
  value,
  onChange,
}: {
  filter: FilterUi;
  value: string | undefined;
  onChange: (value: string | undefined) => void;
}) {
  const id = useId();
  const relative = isRelative(value) ? value : undefined;
  const [from = "", to = ""] = relative ? [] : (value ?? "").split("..");
  const [text, setText] = useState({ from, to });
  // A change from elsewhere (its chip removed, the address changed) replaces what was typed, or
  // the typed range would come straight back; the range this field sent itself does not.
  const [seen, setSeen] = useState({ value, sent: value });
  if (value !== seen.value) {
    setSeen({ ...seen, value });
    if (value !== seen.sent) setText({ from, to });
  }
  useEffect(() => {
    const next = text.from || text.to ? `${text.from}..${text.to}` : undefined;
    // A relative value stays until a date is typed.
    if (next === value || (relative && !next)) return;
    const timer = setTimeout(() => {
      setSeen((s) => ({ ...s, sent: next }));
      onChange(next);
    }, 400);
    return () => clearTimeout(timer);
  }, [text, value, onChange]);
  const type = filter.input === "date" ? "date" : "number";
  return (
    <fieldset className="space-y-1">
      <legend className="text-sm font-semibold">{filter.label}</legend>
      {filter.input === "date" && (
        <div className="flex flex-wrap gap-2">
          {(filter.relative ?? RELATIVE).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={relative === r}
              onClick={() => {
                setText({ from: "", to: "" });
                onChange(relative === r ? undefined : r);
              }}
              className={cn(
                "rounded-full border px-3 py-1 text-sm",
                relative === r
                  ? "border-primary bg-primary text-primary-foreground"
                  : "bg-card hover:bg-hover",
              )}
            >
              {relativeWord(r)}
            </button>
          ))}
        </div>
      )}
      <div className="flex items-center gap-2">
        <Label htmlFor={`${id}-from`} className="sr-only">
          {w.rangeFrom(filter.label)}
        </Label>
        <Input
          id={`${id}-from`}
          type={type}
          placeholder={w.from}
          value={text.from}
          onChange={(e) => setText({ ...text, from: e.target.value })}
          className="w-32"
        />
        <span aria-hidden>–</span>
        <Label htmlFor={`${id}-to`} className="sr-only">
          {w.rangeTo(filter.label)}
        </Label>
        <Input
          id={`${id}-to`}
          type={type}
          placeholder={w.to}
          value={text.to}
          onChange={(e) => setText({ ...text, to: e.target.value })}
          className="w-32"
        />
      </div>
    </fieldset>
  );
}

/** An active filter in words, for its removable chip. */
function describe(filter: FilterUi, value: string): string {
  if (filter.kind === "mine" || filter.kind === "unread") return w.yes;
  if (filter.kind === "toggle") return value === "true" ? w.yes : w.no;
  if (filter.kind === "range") {
    if (isRelative(value)) return relativeWord(value);
    const [from, to] = value.split("..");
    return from && to ? `${from}–${to}` : from ? w.fromValue(from) : w.upToValue(to);
  }
  const labels = new Map([
    ...(filter.kind === "person"
      ? [
          ["me", w.mine],
          ["none", w.unassigned],
        ]
      : []),
    ...(filter.options ?? []).map((o) => [o.value, o.label]),
  ] as [string, string][]);
  return value
    .split(",")
    .map((v) => labels.get(v) ?? (filter.search ? w.notFound : v))
    .join(", ");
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
        "min-h-11 cursor-pointer rounded-md px-4 text-sm font-medium outline-none focus-visible:ring-2 focus-visible:ring-ring",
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
