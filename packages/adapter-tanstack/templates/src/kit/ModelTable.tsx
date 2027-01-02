// Smithable app kit: a table of records for any model. Choice values show as badges.
// To customize a table, copy this file into src/custom/components/ and edit the copy.

import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ChevronRight,
  Download,
  Heart,
  ImageIcon,
  type LucideIcon,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Badge } from "#/components/ui/badge";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { cn } from "#/lib/utils";
import { AiMarked, type PictureKind } from "./AiMark";
import { AppLink } from "./AppLink";
import { announce } from "./announce";
import { csvName, csvOf, download } from "./csv";
import { pictureSet, versioned } from "./file-address";
import { focusAfter } from "./focus";
import { displayValue, formatValue, numberText } from "./format";
import { MoreOnScroll } from "./MoreOnScroll";
import { type AppUi, editorMarker, type RecordFieldUi, type RecordUi, type Row } from "./model";
import { RowName } from "./Overflow";
import { PictureDialog } from "./PictureDialog";
import { refusalText } from "./refusal";
import { windowMark } from "./show-window";
import { useTextApp } from "./text-zone";
import { w } from "./words";

interface ModelTableProps<R extends Row> {
  ui: RecordUi<R>;
  app: AppUi;
  rows: R[];
  /** Opens a row; without it rows are not clickable. */
  onOpen?: (row: R) => void;
  /**
   * The address a row opens at, on a page visitors see: its name is then a real link in the served
   * page, so that whoever follows links, as a search engine does, finds the record.
   */
  href?: (row: R) => string;
  /** Columns to leave out, e.g. the reference back to the record a list belongs to. */
  hide?: (keyof R & string)[];
  /** Shown when there are no records, e.g. a "New …" button. */
  emptyAction?: React.ReactNode;
  /** Replaces "No … yet", e.g. when a search matches nothing. */
  emptyMessage?: string;
  /** The columns to show, in order, instead of the model's default ones. */
  columns?: (keyof R & string)[];
  /** A second field shown under a column's value, e.g. { email: "phone" }. */
  below?: Partial<Record<keyof R & string, keyof R & string>>;
  /** The page showing the table, so the preview editor can change its columns. */
  page?: string;
  /** Cards on wide screens too, instead of a table (a phone shows cards anyway). */
  view?: "table" | "cards";
  /** The picture field on top of each card; unsaid, the model's first (the generator names it). */
  cover?: keyof R & string;
  /** The long text under each card's title, or false for none: unsaid, the model's (`descriptionField`). */
  text?: string | false;
  /**
   * `picture`: a card's picture opens whole, then steps through the pictures of the records shown;
   * the cards are two across and their pictures bigger.
   */
  opens?: "picture";
  /**
   * A round mark before each title (look-gap §4): the record's initials on a colour of their own,
   * or its picture (initials where it has none).
   */
  mark?: "initials" | "picture";
  /** Field order and record mark overrides for the narrow cards. */
  phone?: { fields?: (keyof R & string)[]; mark?: "initials" | "picture" | "none" };
  /** The model's icon, shown where a picture is missing. */
  icon?: LucideIcon;
  /** A heart on each record: the ids the viewer saved, and what a click does (sign in, for a visitor). */
  saved?: { ids: number[]; onToggle: (id: number) => void };
  /**
   * A conversation on each record (conversation.md §1): the list's name, and each record's
   * count of messages and how many of them the viewer has not read.
   */
  thread?: { label: string; counts: Record<number, { count: number; unread: number }> };
  /** A number that only sets the list's order: a column of the table, not a line on a card. */
  orderedBy?: string;
  /** Buttons for a record, e.g. its standard actions; above the row's own link. */
  rowActions?: (row: R) => React.ReactNode;
  /** Checkboxes to choose records (a page offering actions or delete): the chosen ids, and a change. */
  selection?: { ids: ReadonlySet<number>; onChange: (ids: Set<number>) => void };
  /** One page of a longer list (a table): which page, its size, how many in all, and going to another. */
  paging?: { page: number; size: number; total: number; to: (page: number) => void };
  /** More of a longer list as the reader scrolls (cards): how many in all, and loading the next. */
  more?: { total: number; load: () => Promise<void> };
  /**
   * A last row (docs/design/intents.md §5): how many records fit the filters and the search, and
   * the sum of each named number over all of them, worked out by the server.
   */
  totals?: { count: number; sums: Record<string, number> };
  /** The whole list as it is filtered, for "Export CSV" under a table, not under cards (the
   * selection bar exports chosen rows). */
  /** The rows to export, or with how many fit (an export past the cap says so); a page copied
   * before the count came may still give the rows alone. */
  exportRows?: () => Promise<R[] | { rows: R[]; total?: number }>;
  /** The page's name, for the file's: bookings-2026-11-03.csv. */
  exportName?: string;
  /**
   * Sorting by a column's header (the page's sortable fields): each column's key in the address,
   * the order now ("key", or "-key" for largest or latest first) and choosing another.
   */
  sorting?: {
    keys: Partial<Record<keyof R & string, string>>;
    value?: string;
    onChange: (sort?: string) => void;
  };
}

/** "1–50 of 1,234" and Previous / Next, under a table that is one page of a longer list. */
export function Pager({ page, size, total, to }: NonNullable<ModelTableProps<Row>["paging"]>) {
  const pager = useRef<HTMLElement>(null);
  const requested = useRef<number | undefined>(undefined);
  useEffect(() => {
    // Without scrolling: a new page opens at its top, and the pager is at the list's foot.
    if (requested.current === page) {
      focusAfter(() => pager.current?.querySelector("button:enabled"), { preventScroll: true });
      announce(pager.current?.querySelector("span")?.textContent ?? "");
    }
    requested.current = undefined;
  }, [page]);
  const go = (next: number) => {
    requested.current = next;
    to(next);
  };
  if (total <= size) return null;
  const last = Math.max(1, Math.ceil(total / size));
  const number = (n: number) => numberText(n);
  return (
    <nav
      ref={pager}
      aria-label={w.pages}
      data-part="pager"
      className="flex flex-wrap items-center justify-between gap-3 py-3 text-sm text-muted-foreground"
    >
      <span>
        {w.range(
          number((page - 1) * size + 1),
          number(Math.min(page * size, total)),
          number(total),
        )}
      </span>
      <span className="flex gap-2">
        <Button variant="outline" size="sm" disabled={page <= 1} onClick={() => go(page - 1)}>
          <ChevronLeft aria-hidden />
          {w.previous}
        </Button>
        <Button variant="outline" size="sm" disabled={page >= last} onClick={() => go(page + 1)}>
          {w.next}
          <ChevronRight aria-hidden />
        </Button>
      </span>
    </nav>
  );
}

/** Saves a record for the viewer, or unsaves it: a toggle above the row's own link. */
export function SaveButton({
  saved,
  label,
  onToggle,
}: {
  saved: boolean;
  label: string;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      data-part="save"
      aria-pressed={saved}
      aria-label={w.saveIt(label)}
      onClick={onToggle}
      className="relative z-10 -m-2.5 flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted-foreground focus-visible:outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Heart aria-hidden className={cn("size-5", saved && "fill-current text-primary-text")} />
    </button>
  );
}

/** What a record's picture (for several, the cover) is, as recorded when it was placed (AiMark.tsx). */
function pictureKind<R>(row: R, field: RecordFieldUi<R>): PictureKind | undefined {
  const value = field.get(row);
  const picture = Array.isArray(value) ? value[0] : value;
  return picture && typeof picture === "object" && "kind" in picture
    ? (picture.kind as PictureKind)
    : undefined;
}

/** Whether a record's picture (for several, the cover) was made by an AI (AiMark.tsx). */
function generatedPicture<R>(row: R, field: RecordFieldUi<R>): boolean {
  const value = field.get(row);
  const picture = Array.isArray(value) ? value[0] : value;
  return Boolean(
    picture && typeof picture === "object" && "generated" in picture && picture.generated,
  );
}

/** Where a picture is missing: the theme's muted tone with the model's icon. */
export function PicturePlaceholder({
  icon: Icon = ImageIcon,
  className,
}: {
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <div
      aria-hidden
      data-part="placeholder"
      className={cn("flex items-center justify-center bg-muted text-muted-foreground", className)}
    >
      <Icon className="size-1/3 max-h-12 max-w-12 min-h-4 min-w-4" />
    </div>
  );
}

export function ModelTable<R extends Row>({
  ui,
  app: given,
  rows,
  onOpen,
  href,
  hide = [],
  emptyAction,
  emptyMessage,
  columns: chosen,
  below = {},
  page,
  view = "table",
  cover,
  text = ui.descriptionField,
  opens,
  icon,
  saved,
  thread,
  rowActions,
  mark,
  phone,
  selection,
  paging,
  more,
  totals,
  exportRows,
  exportName,
  sorting,
  orderedBy,
}: ModelTableProps<R>) {
  // The row a shift-click selects from: a range, as in a file list or a spreadsheet.
  const anchor = useRef<number | null>(null);
  const app = useTextApp(given);
  // A card's picture shown whole: the dialog, and the record whose picture it shows (by id, so a
  // refresh of the rows never turns it into another record's).
  const dialog = useRef<HTMLDialogElement>(null);
  const [shownId, setShownId] = useState<R["id"]>();
  // A computed field the server sent is kept: a total over related records is worked out there,
  // where the records are (a list strips them). One it did not (a related list's rows) is filled in.
  const shown = ui.compute
    ? rows.map((row) => {
        const computed = Object.entries(ui.compute?.(row) ?? {}).filter(
          ([name]) => (row as Record<string, unknown>)[name] == null,
        );
        return { ...row, ...Object.fromEntries(computed) } as R;
      })
    : rows;
  const visible = (chosen ?? ui.columns)
    .filter((name) => !(hide as string[]).includes(name))
    // A picture mark is the picture: not again in a column of its own.
    .filter(
      (name) =>
        mark !== "picture" ||
        !ui.fields.some((f) => f.name === name && (f.kind === "picture" || f.kind === "pictures")),
    )
    .flatMap((name) => ui.fields.filter((f) => f.name === name));
  // Every column hidden (a related list whose only field is the record it is on): the record's
  // own title, so each row can still be told apart and opened.
  const fallback = (hide as string[]).includes(ui.titleField) ? "id" : ui.titleField;
  const columns: RecordFieldUi<R>[] = visible.length
    ? visible
    : [
        ui.fields.find((f) => f.name === fallback) ?? {
          name: fallback,
          label: ui.label,
          kind: fallback === "id" ? "int" : "string",
          required: true,
          get: (row) => (row as Record<string, unknown>)[fallback],
        },
      ];
  // Before the empty list's early return: React needs the same hooks on every render.
  const pictureField = ui.fields.find((f) => f.kind === "picture" || f.kind === "pictures");
  // Cards show a picture on top when the model has pictures and a record shown has one: a
  // record without one gets the placeholder so the cards stay even, and a page of records
  // without any shows text cards, never a row of empty slots.
  const coverField = ui.filesPath && (ui.fields.find((f) => f.name === cover) ?? pictureField);
  const hasPicture = (row: R) =>
    coverField && formatValue(coverField, displayValue(coverField, row), app) !== "—";
  const cardPicture = view === "cards" && shown.some(hasPicture) ? coverField : undefined;
  // Pictures that open step through those of the records shown, in the list's order; the record
  // shown gone from the list (deleted, filtered out), the dialog closes and shows nothing meanwhile.
  const opening = opens === "picture" && cardPicture !== undefined;
  // The layout follows the choice, not what the filters leave: two across even with no picture.
  const wide = view === "cards" && opens === "picture";
  const covered = opening ? shown.filter(hasPicture) : [];
  const shownAt = covered.findIndex((row) => row.id === shownId);
  useEffect(() => {
    if (shownAt >= 0) return;
    dialog.current?.close();
    // The dialog may be gone already (no picture left), so no close event clears it.
    setShownId(undefined);
  }, [shownAt]);
  if (rows.length === 0) {
    return (
      <Card
        data-kit="model-table"
        data-part="empty"
        className="flex flex-col items-center gap-3 px-6 py-16 text-center"
      >
        {emptyMessage ? (
          <p className="font-medium">{emptyMessage}</p>
        ) : (
          <>
            <p className="font-medium">{w.noneYet(ui.pluralLabel.toLowerCase())}</p>
            {/* Asked to create one only when there is a button for it (a visitor gets none). */}
            {emptyAction && (
              <>
                <p className="text-sm text-muted-foreground">{w.createFirst}</p>
                {emptyAction}
              </>
            )}
          </>
        )}
      </Card>
    );
  }
  // A record not on show now, for those who keep it (show-window.md §5): "From 12 Dec, 18:00",
  // "Ended 7 Dec". Only they are given such a record; one per record, beside its title.
  const windowed = (row: R) => {
    const values = row as unknown as Record<string, Date | string | null | undefined>;
    const text = ui.window
      ? windowMark(
          values.windowFrom,
          values.windowUntil,
          app.timeZone,
          undefined,
          // The maker's word for From, or the kit's, which says the same as the kit's mark.
          ui.fields.find((f) => f.name === "windowFrom")?.label,
        )
      : undefined;
    return (
      text && (
        <Badge variant="warning" data-part="window-mark" className="shrink-0 whitespace-nowrap">
          {text}
        </Badge>
      )
    );
  };
  // A record's messages, with a badge for those the viewer has not read.
  const messages = (row: R) => {
    const c = thread?.counts[row.id] ?? { count: 0, unread: 0 };
    return (
      <span data-part="thread" className="inline-flex items-center gap-2 tabular-nums">
        {c.count}
        {c.unread > 0 && <Badge>{w.unreadCount(c.unread)}</Badge>}
      </span>
    );
  };
  const second = (field: RecordFieldUi<R>) =>
    ui.fields.find((f) => f.name === (below as Record<string, string>)[field.name]);
  // A column with a second field below its value: both on their own line; on a card a plain number
  // with its label, which a column has in its header.
  const stacked = (field: RecordFieldUi<R>, row: R, labelled = false) => {
    const other = second(field);
    return other && !(labelled && said.includes(other.name)) ? (
      <>
        <span className="block">{cell(field, row, labelled)}</span>
        <span className="block text-muted-foreground">{cell(other, row, labelled)}</span>
      </>
    ) : (
      cell(field, row, labelled)
    );
  };
  const title = columns.find((f) => f.name === ui.titleField) ?? columns[0];
  // A name made of parts, and the lines under it, as the server sets them (record-names.md).
  const named = (row: R) => (row as { $name?: string }).$name;
  const lines = (row: R) => (row as { $lines?: { subtitle?: string; detail?: string } }).$lines;
  const namedFields = [
    ...(shown.some((row) => named(row) !== undefined) ? (ui.inName ?? []) : []),
    ...(shown.some(lines) ? (ui.inLines ?? []) : []),
  ];
  // The number that only sets the order also stays out of automatic card details.
  const said = orderedBy ? [...namedFields, orderedBy] : namedFields;
  const others = columns.filter(
    (f) =>
      f !== title &&
      !said.includes(f.name) &&
      !(view === "cards" && (f.kind === "picture" || f.kind === "pictures")),
  );
  const status = others.find((f) => f.kind === "choice");
  const amount = others.find((f) => numeric(f.kind));
  const date = others.find((f) => isDate(f.kind));
  const dates = others.filter((f) => isDate(f.kind)).length > 1;
  // The card says these by the fields' kinds alone. The model's fields outside the columns count
  // too where the page names no columns of its own: five default columns may have no room for a
  // state or a reference declared after the fields around it. Rows carry them all.
  const spare = chosen
    ? []
    : ui.fields.filter(
        (f) => !columns.includes(f) && !said.includes(f.name) && !hide.includes(f.name as never),
      );
  // A choice is a badge, not the card's line, unless a value stands under it: only the line draws
  // that value on a card that opens.
  const secondary = others.find(
    (f) => f !== status && f !== amount && f !== date && (f.kind !== "choice" || second(f)),
  );
  const stackedUnder = secondary && second(secondary);
  const states = [...others, ...spare].filter(
    (f) => f.kind === "choice" && f !== secondary && f !== stackedUnder,
  );
  // The record this one is about, unless the line says one already.
  const reference =
    secondary?.kind === "relation" || stackedUnder?.kind === "relation"
      ? undefined
      : [...others, ...spare].find((f) => f.kind === "relation");
  const description = ui.fields.find((f) => f.name === text);
  const phoneTitle =
    ui.fields.find((f) => f.name === ui.titleField && !(hide as string[]).includes(f.name)) ??
    title;
  const phoneMark = phone?.mark === "none" ? undefined : (phone?.mark ?? mark);
  const phoneFields = phone?.fields?.flatMap((name) => {
    const field = ui.fields.find((f) => f.name === name);
    return field &&
      field !== phoneTitle &&
      !(hide as string[]).includes(name) &&
      !namedFields.includes(name) &&
      field !== cardPicture &&
      !(phoneMark === "picture" && field === pictureField)
      ? [field]
      : [];
  });
  const cardTitle = phoneFields ? phoneTitle : title;
  const standardCard = !phoneFields || view === "cards";
  const wideDetails = phoneFields && "hidden md:block";
  const contact =
    secondary && [secondary, second(secondary)].some((field) => contactField(field?.kind));
  // Where a row does not open, its card is all a phone shows: every other column too, each with its
  // label, and the field under a column's value as one of its own.
  const told = [
    title,
    ...states,
    amount,
    date,
    secondary,
    secondary && second(secondary),
    reference,
    description,
  ];
  const rest =
    onOpen || href
      ? []
      : [...new Set(columns.flatMap((f) => [f, second(f) ?? f]))].filter(
          (f) =>
            !told.includes(f) && !said.includes(f.name) && !(view === "cards" && f === coverField),
        );
  // A picture's address; for several pictures, the cover's (the first). With its smaller copies
  // as a srcset, so a thumbnail or a card loads no more than it shows.
  const pictureAt = (field: RecordFieldUi<R>, row: R) => {
    const value = (row as Record<string, unknown>)[field.name];
    const address = `${ui.filesPath}/${row.id}/${field.name}${field.kind === "pictures" ? "/0" : ""}`;
    const stored = (Array.isArray(value) ? value[0] : value) as Parameters<typeof pictureSet>[1];
    return { src: versioned(address, stored), srcSet: pictureSet(address, stored) };
  };
  // The mark before a title: a picture where asked and there is one, else initials on a hue of the
  // chart's, the same for the same name everywhere.
  const nameOf = (row: R) =>
    named(row) ??
    formatValue(title as RecordFieldUi<R>, displayValue(title as RecordFieldUi<R>, row), app);
  const markOf = (row: R, kind: typeof mark, titleField = title) => {
    if (!kind) return null;
    const name = named(row) ?? formatValue(titleField, displayValue(titleField, row), app);
    if (
      kind === "picture" &&
      pictureField &&
      formatValue(pictureField, displayValue(pictureField, row), app) !== "—" &&
      ui.filesPath
    )
      return (
        <AiMarked
          generated={generatedPicture(row, pictureField)}
          kind={pictureKind(row, pictureField)}
          tiny
          className="shrink-0"
        >
          <img
            data-photo="tone"
            data-part="mark"
            {...pictureAt(pictureField, row)}
            sizes="2rem"
            alt=""
            className="size-8 shrink-0 rounded-full object-cover"
          />
        </AiMarked>
      );
    const initials = name
      .split(/\s+/)
      .filter((word) => /\p{L}/u.test(word))
      .slice(0, 2)
      .map((word) => (word.match(/\p{L}/u)?.[0] ?? "").toUpperCase())
      .join("");
    const hue = [...name].reduce((sum, c) => (sum * 31 + (c.codePointAt(0) ?? 0)) % 9973, 0) % 5;
    return (
      // The letters drawn from an attribute, so the cell's own text stays the name alone (what a
      // screen reader reads, and what is copied).
      <span
        data-part="mark"
        data-initials={initials || "·"}
        aria-hidden
        className="flex size-8 shrink-0 items-center justify-center rounded-full text-xs font-semibold text-foreground before:content-[attr(data-initials)]"
        style={{ backgroundColor: `color-mix(in oklch, var(--chart-${hue + 1}) 30%, var(--card))` }}
      />
    );
  };
  const cell = (field: RecordFieldUi<R>, row: R, labelled = false) => {
    const text = formatValue(field, displayValue(field, row), app);
    if ((field.kind === "picture" || field.kind === "pictures") && text === "—")
      return <PicturePlaceholder icon={icon} className="size-10 rounded-md border" />;
    // A picture as a thumbnail; its address is the record's, so it is as private as the record.
    if ((field.kind === "picture" || field.kind === "pictures") && ui.filesPath)
      return (
        <AiMarked
          generated={generatedPicture(row, field)}
          kind={pictureKind(row, field)}
          tiny
          className="w-fit"
        >
          <img
            data-photo="full"
            {...pictureAt(field, row)}
            sizes="2.5rem"
            alt={text}
            className="h-10 w-10 [--photo-radius:var(--radius-md)] border object-cover"
          />
        </AiMarked>
      );
    // A long text (a message's words, where a model has nothing shorter to show) cut to two lines.
    if ((field.kind === "text" || field.kind === "markdown") && text !== "—")
      return <span className="line-clamp-2 max-w-md">{text}</span>;
    if (field.kind !== "choice" || text === "—") {
      // Two dates on a card say which is which.
      const which = plain(field.kind) || (dates && isDate(field.kind));
      return labelled && which ? `${field.label} ${text}` : text;
    }
    const tone = field.choices?.find((c) => c.value === displayValue(field, row))?.tone;
    return <Badge variant={tone}>{text}</Badge>;
  };
  // Opening a record is a real button or link (keyboard and screen readers), stretched over the row.
  const open = (row: R, children: React.ReactNode, className?: string) => {
    const look = cn(
      "cursor-pointer text-left font-semibold focus-visible:outline-hidden after:absolute after:inset-0 focus-visible:after:rounded-md focus-visible:after:ring-2 focus-visible:after:ring-ring",
      className,
    );
    if (href)
      return (
        <AppLink
          href={href(row)}
          data-part="record-open"
          data-record-id={String(row.id)}
          className={cn("inline-block", look)}
        >
          {children}
        </AppLink>
      );
    return onOpen ? (
      <button
        type="button"
        data-part="record-open"
        data-record-id={String(row.id)}
        onClick={() => onOpen(row)}
        className={look}
      >
        {children}
      </button>
    ) : (
      children
    );
  };
  // A record's checkbox; shift-click sets the range from the last one clicked to its state. Its label
  // is what is hit, and the box keeps its size: in a table the whole cell, above the row's own link,
  // so a near miss never opens the record; on a card the 44 by 44 a finger needs.
  const check = (
    row: R,
    index: number,
    size = "size-4",
    target = "absolute inset-0 z-10 flex cursor-pointer items-center px-cell",
  ) =>
    selection && (
      <label className={cn(target, "print:hidden")}>
        <input
          type="checkbox"
          data-part="select"
          aria-label={w.selectIt(
            title ? formatValue(title, displayValue(title, row), app) : `#${row.id}`,
          )}
          checked={selection.ids.has(row.id)}
          onChange={(e) => {
            const next = new Set(selection.ids);
            const from =
              (e.nativeEvent as MouseEvent).shiftKey && anchor.current !== null
                ? anchor.current
                : index;
            for (let i = Math.min(from, index); i <= Math.max(from, index); i++) {
              const id = shown[i]?.id;
              if (id === undefined) continue;
              if (e.target.checked) next.add(id);
              else next.delete(id);
            }
            anchor.current = index;
            selection.onChange(next);
          }}
          className={`relative z-10 ${size} cursor-pointer accent-primary`}
        />
      </label>
    );
  const all =
    selection !== undefined && shown.length > 0 && shown.every((r) => selection.ids.has(r.id));
  const some = selection !== undefined && shown.some((r) => selection.ids.has(r.id));
  const heart = (row: R) =>
    saved && (
      <SaveButton
        saved={saved.ids.includes(row.id)}
        label={title ? formatValue(title, displayValue(title, row), app) : String(row.id)}
        onToggle={() => saved.onToggle(row.id)}
      />
    );
  const onCard = (narrow: React.ReactNode, wide: React.ReactNode) =>
    view === "table" ? (
      narrow
    ) : (
      <>
        {narrow && <span className="contents md:hidden">{narrow}</span>}
        {wide && <span className="hidden md:contents">{wide}</span>}
      </>
    );
  const openTitle = (row: R, field: RecordFieldUi<R>) =>
    open(row, named(row) ?? cell(field, row), "break-words text-base font-semibold");
  return (
    <div data-kit="model-table">
      {/* Phones: one card per record: its name and status, a contact or other identifier, its description, then a date and a key amount. */}
      <ul
        className={
          wide
            ? "grid gap-4 md:grid-cols-2"
            : view === "cards"
              ? "grid gap-3 md:grid-cols-2 xl:grid-cols-3"
              : "space-y-3 md:hidden"
        }
      >
        {shown.map((row, index) => (
          <li key={row.id} data-part="row">
            <Card
              className={cn(
                "relative space-y-3 p-5 hover:bg-hover",
                cardPicture && "overflow-hidden pt-0",
              )}
            >
              {/* The checkbox sits in the picture's corner, or in a column of its own beside the title. */}
              {selection && cardPicture && (
                <span className="absolute top-1 left-1 z-20">
                  {check(
                    row,
                    index,
                    "size-6",
                    "relative flex size-11 cursor-pointer items-center justify-center before:absolute before:size-8 before:rounded-sm before:bg-card/90",
                  )}
                </span>
              )}
              {/* Cards of a model with pictures show the record's, or a placeholder without one; a
                  picture that opens is a button: the picture whole, then the next record's. */}
              {cardPicture &&
                (opening && hasPicture(row) ? (
                  <button
                    type="button"
                    data-part="cover"
                    aria-label={w.openPicture(nameOf(row))}
                    className="relative z-10 -mx-5 block w-[calc(100%+2.5rem)] cursor-zoom-in focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring"
                    onClick={() => {
                      setShownId(row.id);
                      dialog.current?.showModal();
                    }}
                  >
                    <AiMarked
                      generated={generatedPicture(row, cardPicture)}
                      kind={pictureKind(row, cardPicture)}
                      className="w-full"
                    >
                      <img
                        data-photo="tone"
                        {...pictureAt(cardPicture, row)}
                        sizes="(min-width: 768px) 50vw, 100vw"
                        alt={nameOf(row)}
                        loading="lazy"
                        className="aspect-[4/3] w-full object-cover"
                      />
                    </AiMarked>
                  </button>
                ) : hasPicture(row) ? (
                  <AiMarked
                    generated={generatedPicture(row, cardPicture)}
                    kind={pictureKind(row, cardPicture)}
                    className="-mx-5 w-[calc(100%+2.5rem)]"
                  >
                    <img
                      data-photo="tone"
                      {...pictureAt(cardPicture, row)}
                      sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                      alt={formatValue(cardPicture, displayValue(cardPicture, row), app)}
                      loading="lazy"
                      className={cn(
                        "aspect-[3/2] object-cover",
                        generatedPicture(row, cardPicture)
                          ? "w-full"
                          : "-mx-5 w-[calc(100%+2.5rem)] max-w-none",
                      )}
                    />
                  </AiMarked>
                ) : (
                  <PicturePlaceholder
                    icon={icon}
                    className={cn(
                      "-mx-5 w-[calc(100%+2.5rem)]",
                      wide ? "aspect-[4/3]" : "aspect-[3/2]",
                    )}
                  />
                ))}
              <div className="flex items-start justify-between gap-3">
                {selection && !cardPicture && (
                  <span className="relative z-10 -my-2.5 -ml-3 flex size-11 shrink-0 print:hidden">
                    {check(
                      row,
                      index,
                      "size-6",
                      "flex size-11 cursor-pointer items-center justify-center",
                    )}
                  </span>
                )}
                {/* The mark before the title, on a card too (a phone shows cards); a cards view
                    with a picture shows it on top instead. */}
                {!cardPicture &&
                  (phoneMark === mark && cardTitle === title
                    ? markOf(row, mark)
                    : onCard(markOf(row, phoneMark, cardTitle), markOf(row, mark)))}
                <div className="min-w-0 flex-1 space-y-1">
                  {title === cardTitle || named(row) !== undefined
                    ? openTitle(row, title)
                    : onCard(openTitle(row, cardTitle), openTitle(row, title))}
                  {windowed(row)}
                  {lines(row)?.subtitle && (
                    <p className="break-words text-sm">{lines(row)?.subtitle}</p>
                  )}
                  {lines(row)?.detail && (
                    <p className="break-words text-sm text-muted-foreground">
                      {lines(row)?.detail}
                    </p>
                  )}
                  {standardCard && reference && (
                    <div
                      data-part="card-reference"
                      className={cn("break-words text-sm", wideDetails)}
                    >
                      {cell(reference, row)}
                    </div>
                  )}
                  {standardCard && secondary && (!contact || view === "cards") && (
                    <div
                      className={cn(
                        "break-words text-sm",
                        (contact || phoneFields) && "hidden md:block",
                      )}
                    >
                      {stacked(secondary, row, true)}
                    </div>
                  )}
                  {standardCard && description && Boolean(displayValue(description, row)) && (
                    <p
                      data-part="description"
                      className={cn(
                        "break-words text-sm text-muted-foreground",
                        phoneFields ? "hidden md:line-clamp-2" : "line-clamp-2",
                      )}
                    >
                      {formatValue(description, displayValue(description, row), app)}
                    </p>
                  )}
                </div>
                {standardCard && states.length > 0 && (
                  <div
                    className={cn(
                      "flex shrink-0 flex-col items-end gap-1",
                      phoneFields && "hidden md:flex",
                    )}
                  >
                    {states.map((f) => (
                      <span key={f.name} data-field={f.name}>
                        {cell(f, row)}
                      </span>
                    ))}
                  </div>
                )}
                {heart(row)}
                {onOpen && !saved && (!status || phoneFields) && (
                  <ChevronRight
                    aria-hidden
                    className={cn("mt-0.5 size-5 shrink-0", status && "md:hidden")}
                  />
                )}
              </div>
              {!phoneFields && contact && secondary && (
                <div data-part="card-contact" className="break-words text-sm md:hidden">
                  {stacked(secondary, row, true)}
                </div>
              )}
              {phoneFields && phoneFields.length > 0 && (
                <dl data-part="phone-fields" className="space-y-1 break-words text-sm md:hidden">
                  {phoneFields.map((field) => (
                    <div
                      key={field.name}
                      data-field={field.name}
                      className={cn(
                        !contactField(field.kind) && "flex items-baseline justify-between gap-3",
                      )}
                    >
                      <dt
                        className={contactField(field.kind) ? "sr-only" : "text-muted-foreground"}
                      >
                        {field.label}
                      </dt>
                      <dd className="min-w-0">{cell(field, row)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {standardCard && rest.length > 0 && (
                // Not in a hero's picture of a list (Landing's stage), which is there to be looked at.
                <dl
                  data-part="card-fields"
                  className={cn("space-y-1 text-sm in-data-[part=stage]:hidden", wideDetails)}
                >
                  {rest.map((field) => (
                    <div key={field.name} className="flex items-baseline justify-between gap-3">
                      <dt className="shrink-0 text-muted-foreground">{field.label}</dt>
                      <dd className="min-w-0 break-words text-right">{cell(field, row)}</dd>
                    </div>
                  ))}
                </dl>
              )}
              {rowActions && (
                <div
                  data-part="row-actions"
                  className="relative z-10 flex flex-wrap gap-2 print:hidden"
                >
                  <RowName value={nameOf(row)}>{rowActions(row)}</RowName>
                </div>
              )}
              {thread && (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  {thread.label} {messages(row)}
                </p>
              )}
              {standardCard && (date || amount) && (
                <p
                  className={cn(
                    "items-baseline justify-between gap-3 pt-2 text-sm",
                    phoneFields ? "hidden md:flex" : "flex",
                  )}
                >
                  <span className="text-muted-foreground">
                    {date ? cell(date, row, true) : amount?.label}
                  </span>
                  {amount && (
                    <span className="whitespace-nowrap">
                      {/* Beside a date a plain number says what it counts; an amount says it itself. */}
                      {date && plain(amount.kind) && (
                        <span className="text-muted-foreground">{amount.label} </span>
                      )}
                      <span className="text-lg font-semibold tabular-nums">
                        {cell(amount, row)}
                      </span>
                    </span>
                  )}
                </p>
              )}
            </Card>
          </li>
        ))}
      </ul>
      {view === "table" && (
        <Card className="hidden overflow-hidden md:block">
          <Table>
            <TableHeader data-part="header">
              <TableRow className="hover:bg-transparent">
                {selection && (
                  <TableHead className="w-10 print:hidden">
                    <input
                      type="checkbox"
                      data-part="select-all"
                      aria-label={w.selectAll}
                      checked={all}
                      ref={(el) => {
                        if (el) el.indeterminate = some && !all;
                      }}
                      onChange={(e) =>
                        selection.onChange(
                          e.target.checked ? new Set(shown.map((r) => r.id)) : new Set(),
                        )
                      }
                      className="size-4 cursor-pointer accent-primary"
                    />
                  </TableHead>
                )}
                {columns.map((field) => {
                  const label = second(field)
                    ? `${field.label} / ${second(field)?.label}`
                    : field.label;
                  const key = sorting?.keys[field.name as keyof R & string];
                  const order =
                    key && sorting?.value === key
                      ? "ascending"
                      : key && sorting?.value === `-${key}`
                        ? "descending"
                        : undefined;
                  return (
                    <TableHead
                      key={field.name}
                      aria-sort={key ? (order ?? "none") : undefined}
                      className={numeric(field.kind) ? "text-right" : undefined}
                      {...editorMarker(ui, field, "column", page)}
                    >
                      {key && sorting ? (
                        // Once ascending, again descending, a third time the page's own order.
                        <button
                          type="button"
                          onClick={() =>
                            sorting.onChange(
                              order === "ascending" ? `-${key}` : order ? undefined : key,
                            )
                          }
                          className="inline-flex cursor-pointer items-center gap-1 label-text focus-visible:outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
                        >
                          {label}
                          {order === "ascending" ? (
                            <ArrowUp aria-hidden className="size-3.5" />
                          ) : order === "descending" ? (
                            <ArrowDown aria-hidden className="size-3.5" />
                          ) : null}
                        </button>
                      ) : (
                        label
                      )}
                    </TableHead>
                  );
                })}
                {thread && <TableHead>{thread.label}</TableHead>}
                {saved && (
                  <TableHead className="w-12">
                    <span className="sr-only">{w.saved}</span>
                  </TableHead>
                )}
                {rowActions && (
                  <TableHead className="sticky right-0 bg-muted print:hidden">
                    <span className="sr-only">{w.actions}</span>
                  </TableHead>
                )}
              </TableRow>
            </TableHeader>
            <TableBody>
              {shown.map((row, index) => (
                <TableRow
                  key={row.id}
                  data-part="row"
                  data-state={selection?.ids.has(row.id) ? "selected" : undefined}
                  className={onOpen ? "relative cursor-pointer" : undefined}
                >
                  {selection && (
                    <TableCell className="relative print:hidden">{check(row, index)}</TableCell>
                  )}
                  {columns.map((field) => (
                    <RowCell
                      names={field === title}
                      key={field.name}
                      data-part="cell"
                      data-field={field.name}
                      {...editorMarker(ui, field, "value")}
                      className={cn(
                        numeric(field.kind) && "text-right tabular-nums",
                        // A date and its time on one line.
                        (field.kind === "date" || field.kind === "datetime") && "whitespace-nowrap",
                        // The title wraps at words, never one word a line.
                        field.name === ui.titleField && "min-w-40 font-semibold",
                      )}
                    >
                      {field === title ? (
                        mark || windowed(row) ? (
                          <span className="flex items-center gap-3">
                            {mark && markOf(row, mark)}
                            {open(row, cell(field, row))}
                            {windowed(row)}
                          </span>
                        ) : (
                          open(row, cell(field, row))
                        )
                      ) : (
                        stacked(field, row)
                      )}
                    </RowCell>
                  ))}
                  {thread && <TableCell>{messages(row)}</TableCell>}
                  {saved && <TableCell className="py-0">{heart(row)}</TableCell>}
                  {rowActions && (
                    // At its natural width, so the title is not the column that wraps; kept at the
                    // right edge when the table is wider than its box, the other columns scrolling
                    // under it.
                    <TableCell
                      data-part="row-actions"
                      className="sticky right-0 z-10 w-px bg-card py-2 shadow-[-8px_0_8px_-8px_rgb(0_0_0/0.3)] print:hidden"
                    >
                      <div className="flex items-center justify-end gap-2 whitespace-nowrap">
                        <RowName value={nameOf(row)}>{rowActions(row)}</RowName>
                      </div>
                    </TableCell>
                  )}
                </TableRow>
              ))}
              {totals && (
                <TableRow
                  data-part="totals"
                  className="bg-muted/50 font-semibold hover:bg-muted/50"
                >
                  {selection && <TableCell className="print:hidden" />}
                  {columns.map((field) => (
                    <TableCell
                      key={field.name}
                      data-field={field.name}
                      className={cn(numeric(field.kind) && "text-right tabular-nums")}
                    >
                      {field.name in totals.sums
                        ? formatValue(field, totals.sums[field.name], app)
                        : field === columns.find((f) => !(f.name in totals.sums))
                          ? w.totalsRow(totals.count)
                          : null}
                    </TableCell>
                  ))}
                  {thread && <TableCell />}
                  {saved && <TableCell />}
                  {rowActions && <TableCell className="sticky right-0 bg-muted/50 print:hidden" />}
                </TableRow>
              )}
            </TableBody>
          </Table>
        </Card>
      )}
      {totals && (
        // Cards, and the phone's list, have no last row: the totals as a line under them.
        <p
          data-part="totals-line"
          className={cn("text-sm font-semibold", view !== "cards" && "md:hidden")}
        >
          {[
            w.totalsRow(totals.count),
            ...columns
              .filter((f) => f.name in totals.sums)
              .map((f) => `${f.label}: ${formatValue(f, totals.sums[f.name], app)}`),
          ].join(" · ")}
        </p>
      )}
      {paging && <Pager {...paging} />}
      {more && <MoreOnScroll shown={rows.length} total={more.total} onMore={more.load} />}
      {exportRows && (
        <ExportCsv
          ui={ui}
          all={exportRows}
          name={exportName ?? ui.pluralLabel.toLowerCase().replace(/\s+/g, "-")}
          timeZone={app.timeZone}
        />
      )}
      {opening && cardPicture && (
        <PictureDialog
          dialog={dialog}
          open={shownAt}
          show={(i) => setShownId(covered[(i + covered.length) % covered.length]?.id)}
          onClose={() => setShownId(undefined)}
          pictures={covered.map((row) => ({
            image: {
              src: pictureAt(cardPicture, row).src,
              alt: nameOf(row),
              generated: generatedPicture(row, cardPicture),
              kind: pictureKind(row, cardPicture),
            },
            caption: nameOf(row),
            action: onOpen && (
              <button
                type="button"
                data-part="record-open"
                className="cursor-pointer underline underline-offset-4"
                onClick={() => {
                  dialog.current?.close();
                  onOpen(row);
                }}
              >
                {w.openIt}
              </button>
            ),
          }))}
        />
      )}
    </div>
  );
}

/** "Export CSV" under a list: every record it shows as filtered, not only this page. */
/**
 * Export CSV: the list as it is filtered and sorted, up to the app's cap; past it, the page and the
 * file's name say how many of how many were exported, never a silent cut.
 */
function ExportCsv<R extends Row>({
  ui,
  all,
  name,
  timeZone,
}: {
  ui: RecordUi<R>;
  all: () => Promise<R[] | { rows: R[]; total?: number }>;
  name: string;
  timeZone?: string;
}) {
  const [busy, setBusy] = useState(false);
  const [cut, setCut] = useState<string>();
  const [failure, setFailure] = useState<string>();
  const save = async () => {
    setBusy(true);
    setFailure(undefined);
    try {
      const got = await all();
      const rows = Array.isArray(got) ? got : got.rows;
      const total = Array.isArray(got) ? rows.length : (got.total ?? rows.length);
      const cut = total > rows.length;
      setCut(cut ? w.exportedSome(rows.length, total) : undefined);
      // The file stays a table (its first line the header); its name says what it holds.
      download(
        csvName(name, timeZone, cut ? { shown: rows.length, total } : undefined),
        csvOf(ui, rows, timeZone),
      );
    } catch (error) {
      setCut(undefined);
      setFailure(refusalText(error, w.tryAgain));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div data-part="export" className="flex items-center justify-end gap-2 py-1">
      {cut && (
        <span role="status" className="text-xs text-muted-foreground">
          {cut}
        </span>
      )}
      {failure && (
        <span role="alert" className="text-xs text-destructive">
          {failure}
        </span>
      )}
      <Button variant="ghost" size="sm" disabled={busy} onClick={() => void save()}>
        <Download aria-hidden />
        {w.exportCsv}
      </Button>
    </div>
  );
}

/** A row's cell; the one that names the record heads the row, so the others are read with its name. */
function RowCell({
  names,
  className,
  ...props
}: React.ComponentProps<"th"> & React.ComponentProps<"td"> & { names: boolean }) {
  if (!names) return <TableCell className={className} {...props} />;
  const look = "h-row px-cell py-2 text-left align-middle font-normal"; // as TableCell
  return <th scope="row" className={cn(look, className)} {...props} />;
}

function numeric(kind: string): boolean {
  return plain(kind) || kind === "money";
}

function contactField(kind: string | undefined): boolean {
  return kind === "email" || kind === "phone";
}

function isDate(kind: string): boolean {
  return kind === "date" || kind === "datetime";
}

/** A number that does not say what it is. */
function plain(kind: string): boolean {
  return kind === "int" || kind === "decimal";
}
