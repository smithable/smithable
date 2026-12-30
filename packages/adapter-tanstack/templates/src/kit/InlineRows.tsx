// Smithable app kit: a list of related records edited in place on their parent's page
// (`record.lists: { lines: inline }`): a row per record with its fields as inputs, computed
// fields shown, an empty row at the end to add one. Each row saves on its own, through the
// related model's own create, change and delete, when the focus leaves it or on Enter. A row that
// could not be saved keeps what was written and says what is wrong, and the page's form waits for it.
import { useEffect, useId, useRef, useState } from "react";
import { Button } from "#/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "#/components/ui/table";
import { cn } from "#/lib/utils";
import { ConfirmDialog } from "./ConfirmDialog";
import { FieldInput } from "./FieldInput";
import { focusField } from "./focus";
import { displayValue, formatValue, fromInput, toInput } from "./format";
import type { RowsBeside } from "./ModelForm";
import type { AppUi, FieldUi, Options, RecordUi, Row } from "./model";
import { newOnce, type Once } from "./once";
import { refusalText, wrongFields } from "./refusal";
import { type Cleared, useCleared, WillShowNone } from "./Together";
import { InTextZone } from "./text-zone";
import { w } from "./words";

type Inputs = Record<string, string | boolean>;
type Values = Record<string, unknown>;

/** The page's rows, for its form and its lists to share (ModelForm's `rows`). */
export const useRows = (): RowsBeside => useState<RowsBeside>(() => new Set())[0];

export function InlineRows({
  ui,
  app,
  rows,
  fields,
  label,
  create,
  update,
  remove,
  clears,
  closed = {},
  options,
  sum,
  beside,
  under,
}: {
  // biome-ignore lint/suspicious/noExplicitAny: the related model's rows, of whichever model
  ui: RecordUi<any>;
  app: AppUi;
  rows: Row[];
  /** The fields a row shows, in order: entered ones as inputs, computed ones as text. */
  fields: string[];
  /** The related record's name, lowercase: "invoice line". */
  label: string;
  create?: (values: Values, once: Once) => Promise<void>;
  update?: (id: number, values: Values) => Promise<void>;
  remove?: (id: number) => Promise<void>;
  /** What removing a row would clear: the removal asks first when it clears anything. */
  clears?: (id: number) => Promise<Cleared[]>;
  /** The rows that can only be read now, by id, each with why (closed-lines.md §5). */
  closed?: Record<number, string>;
  /** The choices for the rows' references. */
  options?: Options;
  /** The parent's own total of these rows, shown under them. */
  sum?: { label: string; value: string };
  /** The page's rows (useRows), which its form asks before it saves and before the page is left. */
  beside?: RowsBeside;
  /** The record the rows stand under, as a save fills it in: a row's controls read it too. */
  under?: Record<string, string>;
}) {
  const shown = fields
    .map((name) => ui.fields.find((f) => f.name === name))
    .filter((f): f is FieldUi & (typeof ui.fields)[number] => Boolean(f));
  const editable = Boolean(create || update);
  // A related list's rows come without their computed values: worked out here, as ModelTable does.
  const filled = ui.compute
    ? rows.map((row) => {
        const computed = Object.entries(ui.compute?.(row) ?? {}).filter(
          ([name]) => row[name] == null,
        );
        return { ...row, ...Object.fromEntries(computed) } as Row;
      })
    : rows;
  return (
    <div data-kit="inline-rows">
      <Table>
        <TableHeader>
          <TableRow>
            {shown.map((f) => (
              <TableHead key={f.name} className={f.computed ? "text-right" : undefined}>
                {f.label}
              </TableHead>
            ))}
            {editable && remove && (
              <TableHead className="w-px">
                <span className="sr-only">{w.remove}</span>
              </TableHead>
            )}
          </TableRow>
        </TableHeader>
        <TableBody className="[&>tr]:border-divider">
          {filled.map((row) => (
            <InlineRow
              // A row that changed elsewhere (or was saved) starts again from what is stored.
              key={`${row.id}-${String(row.updatedAt)}`}
              row={row}
              fields={shown}
              app={app}
              label={label}
              options={options}
              beside={beside}
              under={under}
              save={
                editable && update && !closed[row.id]
                  ? (values) => update(row.id, values)
                  : undefined
              }
              remove={editable && remove && !closed[row.id] ? () => remove(row.id) : undefined}
              clears={clears && (() => clears(row.id))}
              hasRemove={editable && Boolean(remove)}
              closed={editable ? closed[row.id] : undefined}
            />
          ))}
          {editable && create && (
            <InlineRow
              key="new"
              fields={shown}
              app={app}
              label={label}
              options={options}
              beside={beside}
              under={under}
              save={create}
              hasRemove={Boolean(remove)}
            />
          )}
        </TableBody>
        {sum && (
          <tfoot className="border-t">
            <TableRow>
              <TableCell colSpan={Math.max(1, shown.length - 1)} className="text-right font-medium">
                {sum.label}
              </TableCell>
              <TableCell data-part="sum" className="text-right font-semibold tabular-nums">
                {sum.value}
              </TableCell>
              {editable && remove && <TableCell />}
            </TableRow>
          </tfoot>
        )}
      </Table>
    </div>
  );
}

/** One row: its own inputs, saved when the focus leaves the row or on Enter. */
function InlineRow({
  row,
  fields,
  app,
  label,
  save,
  remove,
  clears,
  hasRemove,
  closed,
  options,
  beside,
  under,
}: {
  row?: Row;
  fields: FieldUi[];
  app: AppUi;
  label: string;
  save?: (values: Values, once: Once) => Promise<void>;
  remove?: () => Promise<void>;
  clears?: () => Promise<Cleared[]>;
  /** The empty row and a closed one keep the remove column's place. */
  hasRemove?: boolean;
  /** Why the row can only be read, under it. */
  closed?: string;
  options?: Options;
  beside?: RowsBeside;
  under?: Record<string, string>;
}) {
  // The row's own: two lists on a page may show the same record, and each has an empty row.
  const id = useId();
  const start = (): Inputs =>
    Object.fromEntries(
      fields
        .filter((f) => !f.computed)
        .map((f) => [f.name, toInput(f, row ? row[f.name] : f.default, app.timeZone)]),
    );
  const [inputs, setInputs] = useState<Inputs>(start);
  // What was last saved: a second Enter or the blur after it saves nothing more.
  const [saved, setSaved] = useState<Inputs>(start);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  // The empty row's records so far: its controls start over after each, and ask the server anew.
  const [added, setAdded] = useState(0);
  const first = fields.find((f) => !f.computed)?.name ?? "";
  // The refusal itself, for a field's control that asks the server again (the free times).
  const [refused, setRefused] = useState<{ error: unknown; sent: Inputs }>();
  /** The fields the last save found wrong. */
  const [wrong, setWrong] = useState<string[]>([]);
  // The empty row adds a record once something is written in it.
  const unsaved =
    Boolean(save) &&
    JSON.stringify(inputs) !== JSON.stringify(saved) &&
    (Boolean(row) || Object.values(inputs).some((v) => v !== "" && v !== false));
  const saving = useRef<Promise<string | undefined>>(undefined);
  // A new row whose save got no answer may be there already: only the person sends it again, by
  // Enter or by changing it, never the focus or the form.
  const unanswered = useRef(false);
  const once = useRef<Once>(undefined);
  /** Saves what is written, once: nothing when it went through, else the field to mend. */
  const commit = (asked = false): Promise<string | undefined> => {
    if (saving.current) return saving.current;
    if (unanswered.current && unsaved && !asked) return Promise.resolve(first);
    if (!unsaved) {
      // Put back as it was: there is nothing left to mend.
      setError(undefined);
      setWrong([]);
      return Promise.resolve(undefined);
    }
    saving.current = send().finally(() => {
      saving.current = undefined;
    });
    return saving.current;
  };
  const send = async () => {
    if (!save) return;
    setBusy(true);
    setError(undefined);
    setWrong([]);
    once.current ??= newOnce();
    try {
      await save(
        Object.fromEntries(
          fields
            .filter((f) => !f.computed)
            .map((f) => [f.name, fromInput(f, inputs[f.name] ?? "", app.timeZone)]),
        ),
        once.current,
      );
      once.current = undefined;
      // Saved: an earlier refusal is not of anything written from now on.
      setRefused(undefined);
      if (row) setSaved(inputs);
      else {
        setInputs(start());
        setAdded((n) => n + 1);
      }
    } catch (e) {
      const names = Object.keys(wrongFields(fields, e, label));
      setRefused({ error: e, sent: inputs });
      setError(
        refusalText(e, w.tryAgain, { label, fields, timeZone: app.timeZone, changes: true }),
      );
      setWrong(names);
      unanswered.current = !row && e instanceof TypeError;
      return names[0] ?? first;
    } finally {
      setBusy(false);
    }
  };
  // The row as it is now, for the page's form to ask.
  const now = useRef({ unsaved, commit });
  now.current = { unsaved, commit };
  useEffect(() => {
    if (!beside) return;
    const held = {
      unsaved: () => now.current.unsaved,
      save: async () => {
        const mend = await now.current.commit();
        if (mend !== undefined) focusField(`${id}-${mend}`);
        return mend === undefined;
      },
    };
    beside.add(held);
    return () => {
      beside.delete(held);
    };
  }, [beside, id]);
  const confirm = useRef<HTMLDialogElement>(null);
  const { cleared, ask } = useCleared();
  /** Removes the row, or says why it stays. */
  const removing = async (remove: () => Promise<void>) => {
    setBusy(true);
    try {
      await remove();
    } catch (e) {
      notRemoved(e);
      setBusy(false);
    }
  };
  const notRemoved = (e: unknown) =>
    setError(refusalText(e, w.tryAgain, { label, fields, timeZone: app.timeZone }));
  const name = row ? String(row[fields[0]?.name ?? "id"] ?? row.id) : w.newOne(label);
  return (
    <>
      <TableRow
        data-part={row ? "row" : "new-row"}
        aria-busy={busy || undefined}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) void commit();
        }}
        onKeyDown={(e) => {
          // Enter that a field has used (a choice picked in its list) saves nothing yet, and on a
          // button it presses the button.
          if (e.key !== "Enter" || e.defaultPrevented) return;
          if (["TEXTAREA", "BUTTON"].includes((e.target as HTMLElement).tagName)) return;
          e.preventDefault();
          const at = e.target;
          void commit(true).then((mend) => {
            if (mend === undefined) return;
            // Only while the person has not moved on during the save.
            const active = document.activeElement;
            if (active === at || active === document.body) focusField(`${id}-${mend}`);
          });
        }}
      >
        {fields.map((f) => (
          <TableCell
            key={f.name}
            className={f.computed ? "text-right tabular-nums" : cn("py-1.5", width(f.kind))}
            data-field={f.name}
            data-label={f.label}
          >
            {f.computed ? (
              row ? (
                <InTextZone app={app}>{(app) => formatValue(f, row[f.name], app)}</InTextZone>
              ) : (
                ""
              )
            ) : save ? (
              <>
                <label htmlFor={`${id}-${f.name}`} id={`${id}-${f.name}-label`} className="sr-only">
                  {f.label}
                </label>
                <FieldInput
                  // A control of its own starts over; a plain input stays, and the focus in it.
                  key={f.input ? added : 0}
                  field={f}
                  id={`${id}-${f.name}`}
                  value={inputs[f.name] ?? ""}
                  invalid={wrong.includes(f.name)}
                  options={options}
                  record={row?.id}
                  currency={app.currency}
                  // What a control reads of the record's other fields, those the row does not show too.
                  values={{ ...(row as Inputs | undefined), ...inputs, ...under }}
                  // Only what the row saves: a choice made beside a column is kept in that column.
                  set={(name, value) => {
                    if (fields.some((x) => x.name === name && !x.computed))
                      setInputs((now) => ({ ...now, [name]: value }));
                  }}
                  refused={refused?.error}
                  sent={refused?.sent[f.name]}
                  timeZone={app.timeZone}
                  onChange={(value) => {
                    unanswered.current = false;
                    setInputs((now) => ({ ...now, [f.name]: value }));
                  }}
                />
              </>
            ) : row ? (
              <InTextZone app={app}>
                {(app) => formatValue(f, displayValue(f as never, row), app)}
              </InTextZone>
            ) : (
              ""
            )}
          </TableCell>
        ))}
        {(remove || hasRemove) && (
          <TableCell className="w-px">
            {remove && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                className="pointer-coarse:min-w-11"
                disabled={busy}
                onClick={() =>
                  ask(clears, (now) =>
                    now.length ? confirm.current?.showModal() : removing(remove),
                  ).catch(notRemoved)
                }
              >
                <span className="sr-only">{w.removeIt(name)}</span>
                <span aria-hidden>×</span>
              </Button>
            )}
            {remove && clears && (
              <ConfirmDialog
                dialog={confirm}
                title={`${w.removeIt(name)}?`}
                action={w.remove}
                onConfirm={() => {
                  confirm.current?.close();
                  return removing(remove);
                }}
              >
                <WillShowNone cleared={cleared} />
              </ConfirmDialog>
            )}
          </TableCell>
        )}
      </TableRow>
      {closed && (
        <TableRow data-part="row-closed">
          <TableCell
            colSpan={fields.length + (hasRemove ? 1 : 0)}
            className="pt-0 text-xs text-muted-foreground"
          >
            {closed}
          </TableCell>
        </TableRow>
      )}
      {error && (
        <TableRow>
          <TableCell
            colSpan={fields.length + (remove || hasRemove ? 1 : 0)}
            role="alert"
            className="text-sm text-destructive"
          >
            {error}
          </TableCell>
        </TableRow>
      )}
    </>
  );
}

/** A field edited in place shows its whole value: money and words need more than a number does. */
function width(kind: string): string {
  if (kind === "money") return "min-w-40";
  return [
    "string",
    "text",
    "markdown",
    "email",
    "url",
    "phone",
    "choice",
    "relation",
    "user",
  ].includes(kind)
    ? "min-w-44"
    : "min-w-24";
}
