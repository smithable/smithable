// Smithable app kit: a create/edit form for any model, validated with the model's Zod schema.
// To customize a form, copy this file into src/custom/components/ and edit the copy.
import { useBlocker } from "@tanstack/react-router";
import { Calculator, CircleAlert } from "lucide-react";
import { type Ref, useId, useImperativeHandle, useLayoutEffect, useRef, useState } from "react";
import type { z } from "zod";
import { Button } from "#/components/ui/button";
import { Card } from "#/components/ui/card";
import { Label } from "#/components/ui/input";
import { announce } from "./announce";
import { ConfirmDialog } from "./ConfirmDialog";
import { Dialog, DiscardDialog } from "./Dialog";
import { FieldInput } from "./FieldInput";
import { focusAfter, focusField, focusTarget } from "./focus";
import { formatValue, fromInput, toInput } from "./format";
import {
  type AppUi,
  editorMarker,
  type FieldUi,
  fits,
  type ModelUi,
  type Options,
  textMarker,
} from "./model";
import { newOnce, type Once } from "./once";
import { contactLink, groups, RecordView, shown } from "./RecordView";
import { problemText, refusalText, wrongFields } from "./refusal";
import { WINDOW_FIELDS, windowLine } from "./show-window";
import {
  type Cleared,
  type InUse,
  inUseFacts,
  TogetherDialog,
  useCleared,
  WillShowNone,
} from "./Together";
import { InTextZone } from "./text-zone";
import { w } from "./words";

/**
 * The rows edited in place on a form's page (InlineRows.tsx). Each says whether something in it is
 * not saved, and saves it when asked: whether that went through. The form asks them before it
 * saves and before the page is left.
 */
export type RowsBeside = Set<{ unsaved: () => boolean; save: () => Promise<boolean> }>;

interface ModelFormProps<S extends z.ZodType> {
  ui: ModelUi;
  app: AppUi;
  schema: S;
  /** The stored record when editing; omit to create a new one. */
  initial?: Record<string, unknown>;
  /** Values a new record starts with, e.g. the start of the hour chosen in a calendar. */
  preset?: Record<string, unknown>;
  /** Choices for reference fields, e.g. { customerId: [...] }. */
  options?: Options;
  submitLabel: string;
  /** The person fills it in about themselves: their browser may offer their e-mail, phone, name. */
  ownDetails?: boolean;
  /** Long record editors keep Save in view; a form embedded in a page keeps its natural order. */
  stickyActions?: boolean;
  /** `once` names this submission: the headers of the call that makes a record (once.ts). */
  onSubmit: (values: z.output<S>, once: Once) => Promise<unknown>;
  onCancel?: () => void;
  /** A containing dialog requests the same guarded dismissal as the form's Cancel button. */
  dismissRef?: Ref<() => void>;
  onDismissStatus?: (status: { dirty: boolean; pending: boolean }) => void;
  /** The cancel button's text, e.g. "Back" in a step of an onboarding. */
  cancelLabel?: string;
  /** Deletes the record; `together` takes what points to it along (docs/design/delete-together.md). */
  onDelete?: (together?: boolean) => Promise<unknown>;
  /** What deleting the record would clear, read when Delete is pressed and said before it is done. */
  clears?: () => Promise<Cleared[]>;
  /**
   * Deleting moves the record to the trash (docs/design/trash.md): it can be restored, so it asks
   * only when others would show no such record.
   */
  trash?: boolean;
  /** Shows the record without letting it be changed. */
  readOnly?: boolean;
  /** On the read-only view, leaves out the fields with nothing in them: a visitor's page. */
  bare?: boolean;
  /**
   * Save and Delete wait: the page is still fetching the record it shows (a copy loaded on hover
   * can be older than what is stored, and a save from it would be refused as changed since).
   */
  hold?: boolean;
  /** The rows edited in place on the same page: a save and leaving wait for them. */
  rows?: RowsBeside;
  /** On the read-only view, the record's first picture field large: aside the fields or on top. */
  pictures?: "aside" | "top";
  /**
   * Mails a change of these fields (none: of any field) sends to the records of one of the
   * record's lists (a session moved: each booking's member): saving such a change asks first,
   * saying what changes and how many are told.
   */
  tells?: { fields: string[]; list: string; label: string }[];
  /** Fields shown with their preset value but not changed here, e.g. the invoice a new line is on. */
  fixed?: string[];
  /** These fields first, in this order; the others follow. */
  fieldOrder?: string[];
  /** The form's groups, columns and controls, when the page chose them (the ux file). */
  sections?: { name: string; title: string; fields: string[] }[];
  formColumns?: 1 | 2;
  control?: Record<string, FieldUi["control"]>;
}

export function ModelForm<S extends z.ZodType>(props: ModelFormProps<S>) {
  const {
    app,
    schema,
    initial,
    options,
    submitLabel,
    onSubmit,
    onCancel,
    cancelLabel,
    onDelete,
    clears,
    trash,
    readOnly,
    bare,
    hold,
    fixed,
    tells,
    pictures: picturesLook,
  } = props;
  const all = presented(props.ui, props);
  // A field the app fills is never in the form, only on the record's page (record-rules.md §1);
  // nor one the viewer may not fill (whose record it is, for someone who can only make their own).
  const left = (f: FieldUi) => !f.byApp && props.options?.[f.name] !== null;
  // A field locked on the record as it is (record-rules.md §2): shown, not changed.
  const locked = (field: FieldUi) =>
    typeof initial?.id === "number" &&
    field.locked !== undefined &&
    (field.locked === true || fits(field.locked, initial));
  // A record with no field left to change (each locked, worked out, filled by the app or not this
  // person's to fill) is read, the app's own fields with it, and has nothing to save.
  const settled =
    typeof initial?.id === "number" &&
    all.fields.every((f) => f.computed || !left(f) || fixed?.includes(f.name) || locked(f));
  const ui =
    readOnly || settled || all.fields.every(left)
      ? all
      : { ...all, fields: all.fields.filter(left) };
  // The app's own fields a saved record's form leaves out, still on its page (record-rules.md §1).
  const kept =
    ui !== all && typeof initial?.id === "number" ? all.fields.filter((f) => f.byApp) : [];
  const [inputs, setInputs] = useState(() =>
    initialInputs(ui, initial ?? props.preset, app.timeZone, !initial),
  );
  const [errors, setErrors] = useState<Record<string, string>>({});
  // The errors a failed save found, listed over the form until the next save.
  const [summary, setSummary] = useState<string[]>([]);
  // Edits not saved yet: leaving the page asks first. Not once a save or a delete is under way.
  const [start, setStart] = useState(inputs);
  const leaving = useRef(false);
  const dirty = !readOnly && Object.keys(inputs).some((k) => inputs[k] !== start[k]);
  const [busy, setBusy] = useState(false);
  // Fields still working on their value (a picture on its way): saving now would leave it out.
  const [working, setWorking] = useState(0);
  const pending = busy || working > 0;
  const { onDismissStatus } = props;
  useLayoutEffect(() => onDismissStatus?.({ dirty, pending }), [onDismissStatus, dirty, pending]);
  const [discard, setDiscard] = useState(false);
  const dismiss = () => {
    if (!props.dismissRef) return onCancel?.();
    if (pending) return;
    if (dirty) setDiscard(true);
    else onCancel?.();
  };
  useImperativeHandle(props.dismissRef, () => dismiss);
  /** Saves what is written in the page's rows; whether nothing in them is left unsaved. */
  const rowsSaved = async () => {
    const all = await Promise.all([...(props.rows ?? [])].map((row) => row.save()));
    return all.every(Boolean);
  };
  const blocker = useBlocker({
    shouldBlockFn: async () => !leaving.current && (dirty || !(await rowsSaved())),
    enableBeforeUnload: () =>
      !leaving.current && (dirty || [...(props.rows ?? [])].some((row) => row.unsaved())),
    withResolver: true,
  });
  // During a save, the action can navigate to its result. Browser history traversal still waits.
  useBlocker({
    shouldBlockFn: ({ action }) =>
      Boolean(
        props.dismissRef &&
          pending &&
          (!leaving.current || (action !== "PUSH" && action !== "REPLACE")),
      ),
    enableBeforeUnload: () => Boolean(props.dismissRef && pending),
  });
  // Computed fields follow what has been entered so far.
  // The record comes first so values that are not inputs (like related lines) are included.
  const workedOut = (entered: Record<string, string | boolean>) =>
    ui.compute?.({ ...initial, ...storedValues(ui, entered, app.timeZone) }) ?? {};
  // The server's value stays until an entry changes the result: it was worked out from all the
  // related records, and this person may be sent only some of them. With none sent (a new record)
  // there is nothing to keep, and the record as given is not worked out.
  const asEntered = workedOut(inputs);
  const asGiven = Object.keys(asEntered).some((name) => initial?.[name] !== undefined)
    ? workedOut(initialInputs(ui, initial, app.timeZone))
    : {};
  const computed = Object.fromEntries(
    Object.entries(asEntered).map(([name, value]) => [
      name,
      // An empty one the server sent (null) is its answer too; one it did not send is not.
      initial?.[name] !== undefined && same(value, asGiven[name]) ? initial[name] : value,
    ]),
  );
  const [failure, setFailure] = useState<string>();
  // The refusal itself, for a field's control that asks the server again (the free times).
  const [refused, setRefused] = useState<{ error: unknown; sent: typeof inputs }>();
  // A delete refused because other records point to the record: the facts, for the dialog.
  const [inUse, setInUse] = useState<InUse>();
  const { cleared, ask } = useCleared();
  const confirmDelete = useRef<HTMLDialogElement>(null);
  // A change that tells people, waiting for the person to confirm it (A 134).
  const confirmTell = useRef<HTMLDialogElement>(null);
  const [telling, setTelling] = useState<{
    values: z.output<S>;
    entered: typeof inputs;
    changes: { label: string; from: string; to: string }[];
    /** Each list the save mails: how many records it has and what they are called. */
    told: { count: number; label: string }[];
    /** What the model itself asks before these values are saved (ui.asks). */
    question?: string;
  }>();
  // By the field's kind and the model's shape, never its name. The field a record is named by is
  // the person's name only where the form also asks how to reach them (else it may be a subject).
  const reached = ui.fields.some((f) => f.kind === "email" || f.kind === "phone");
  const offered = ({ name, kind }: FieldUi) => {
    if (!props.ownDetails) return undefined;
    if (kind === "email") return "email";
    if (kind === "phone") return "tel";
    return reached && kind === "string" && name === ui.titleField ? "name" : undefined;
  };
  // Ids unique to this form: a page may show the same form twice (a row's action dialog in the
  // phone list and in the table), and a label must reach its own field.
  const formId = useId();
  const saveButton = useRef<HTMLButtonElement>(null);
  const deleteButton = useRef<HTMLButtonElement>(null);
  const once = useRef<Once>(undefined);
  const recordName = initial?.[ui.titleField];

  // Required while the values fit the field's condition (record-rules.md §3).
  const requiredNow = (field: FieldUi, values: Record<string, unknown>) =>
    field.required ||
    (field.requiredWhen !== undefined && fits(field.requiredWhen, { ...initial, ...values }));

  /** What is wrong with the values, by field, in words a non-developer understands. */
  function problems(values: Record<string, unknown>) {
    let result = schema.safeParse(values);
    // A required field this person may not fill is not in the form: a saved record keeps its own.
    const refused = result.error?.issues.map((issue) => issue.path[0]);
    const unfilled = all.fields.filter((f) => !ui.fields.includes(f) && refused?.includes(f.name));
    const own = unfilled.filter((f) => typeof initial?.id === "number" && initial[f.name] != null);
    if (own.length)
      result = schema.safeParse({
        ...values,
        ...Object.fromEntries(own.map((f) => [f.name, initial?.[f.name]])),
      });
    const messages: Record<string, string> = {};
    if (!result.success)
      for (const issue of result.error.issues) {
        const field = ui.fields.find((f) => f.name === issue.path[0]);
        if (field && !messages[field.name])
          messages[field.name] = problemText(
            issue,
            field.kind,
            values[field.name] === null || values[field.name] === undefined,
          );
      }
    for (const field of ui.fields) {
      const value = values[field.name];
      if (
        !messages[field.name] &&
        field.requiredWhen &&
        requiredNow(field, values) &&
        (value === null || value === undefined || value === "")
      )
        messages[field.name] = w.requiredNow(field.label);
    }
    return {
      result,
      messages,
      ok: result.success && Object.keys(messages).length === 0,
      // What only someone else can fill, which no field of the form can say.
      missing: unfilled.find((f) => !own.includes(f)),
    };
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (hold || working) return;
    const { result, messages, ok, missing } = problems(storedValues(ui, inputs, app.timeZone));
    const said = ok ? messages : { ...stillRefused(inputs), ...messages };
    setErrors(said);
    setFailure(missing && w.notYoursToFill(missing.label));
    const wrong = ui.fields.filter((f) => said[f.name]).map((f) => f.name);
    setSummary(wrong);
    if (ok && result.success) {
      // A row that cannot be saved says why; the form is not saved without it, and stays.
      if (props.rows?.size) {
        setBusy(true);
        const saved = await rowsSaved();
        setBusy(false);
        setFailure(saved ? undefined : w.rowNotSaved);
        if (!saved) return;
      }
      // A change that tells people asks first (A 134).
      const tell = initial && tellsOf(result.data as Record<string, unknown>);
      let question: string | undefined;
      // What could not be asked is not saved unasked.
      if (
        ui.asks &&
        !(await run(async () => {
          question = await ui.asks?.(result.data as Record<string, unknown>, initial);
        }))
      )
        return;
      if (tell || question) {
        setTelling({
          values: result.data,
          entered: inputs,
          changes: [],
          told: [],
          ...tell,
          question,
        });
        confirmTell.current?.showModal();
      } else await save(result.data);
      return;
    }
    // The first field to fix gets the focus; the summary over the form is read out.
    const first = wrong[0];
    if (first) focusField(`${formId}field-${first}`);
  }

  /** `entered`: the inputs the values were read from, which may have changed since. */
  async function save(values: z.output<S>, entered = inputs) {
    if (hold) return;
    leaving.current = true;
    once.current ??= newOnce();
    const sent = once.current;
    const saved = await run(() => onSubmit(values, sent), entered);
    // A form that stays after its save (a dialog's, a page that does not move on) guards again,
    // from what was saved.
    leaving.current = false;
    if (saved) {
      setStart(entered);
      once.current = undefined;
    }
  }

  /** What a save would tell people: the fields it changes and how many records hear of it. */
  function tellsOf(values: Record<string, unknown>) {
    const changes = new Map<string, { label: string; from: string; to: string }>();
    const told: { count: number; label: string }[] = [];
    // Every list the save mails, each said, with every field it changes that counts for one.
    for (const tell of tells ?? []) {
      // The list as the page loaded it: what this person may read of it, which for a role that
      // may change the record but not read all its records is fewer than are mailed.
      const count = (initial?.[tell.list] as unknown[] | undefined)?.length ?? 0;
      // No fields named: a change of any field mails.
      const changed = ui.fields.filter(
        (f) =>
          (!tell.fields.length || tell.fields.includes(f.name)) &&
          !same(values[f.name], initial?.[f.name]),
      );
      if (!count || !changed.length) continue;
      told.push({ count, label: tell.label });
      for (const f of changed)
        changes.set(f.name, {
          label: f.label,
          from: formatValue(f, initial?.[f.name], app),
          to: formatValue(f, values[f.name], app),
        });
    }
    return told.length ? { changes: [...changes.values()], told } : undefined;
  }

  /** What the server refused, of each field whose value is still the one it refused. */
  function stillRefused(current: typeof inputs): Record<string, string> {
    if (!refused) return {};
    const wrong = wrongFields(ui.fields, refused.error, ui.label, app.timeZone);
    return Object.fromEntries(
      Object.entries(wrong).filter(([name]) => refused.sent[name] === current[name]),
    );
  }

  /**
   * A field is checked when it is left, with the message saving would give. One left empty is not reported before saving (tabbing past
   * a field is no mistake), unless it already was. What the server refused stays said while the value
   * is the one it refused.
   */
  function check(field: FieldUi, current = inputs) {
    const values = storedValues(ui, current, app.timeZone);
    const value = values[field.name];
    const message = problems(values).messages[field.name] ?? stillRefused(current)[field.name];
    if ((value === null || value === undefined || value === "") && !errors[field.name]) return;
    if (message && message !== errors[field.name]) announce(`${field.label}: ${message}`);
    setErrors(({ [field.name]: _, ...rest }) =>
      message ? { ...rest, [field.name]: message } : rest,
    );
  }

  /**
   * Typing in a field with a message takes the message away once what is typed is right; until
   * then the message stays as it was, not changing with every key, and leaving the field checks
   * it again.
   */
  function change(field: FieldUi, value: string | boolean) {
    const next = { ...inputs, [field.name]: value };
    // On the inputs as they are now: a picture's change comes when it has been sent, and what was
    // entered in the meantime stays.
    setInputs((current) => ({ ...current, [field.name]: value }));
    if (errors[field.name] && !problems(storedValues(ui, next, app.timeZone)).messages[field.name])
      setErrors(({ [field.name]: _, ...rest }) => rest);
  }

  /** Runs a save or a delete; whether it went through. What was entered stays when it fails. */
  async function run(action: () => Promise<unknown>, entered = inputs): Promise<boolean> {
    setBusy(true);
    setFailure(undefined);
    try {
      await action();
      // Saved: an earlier refusal is not of anything written from now on.
      setRefused(undefined);
      return true;
    } catch (error) {
      setRefused({ error, sent: entered });
      const facts = inUseFacts(error);
      if (facts) setInUse(facts);
      else setFailure(failureMessage(ui, error, app.timeZone));
      // What is wrong with a field (another record has its value): the field says so too, as a
      // required one left empty does.
      const wrong = wrongFields(ui.fields, error, ui.label, app.timeZone);
      const first = Object.keys(wrong)[0];
      if (first) {
        setErrors((before) => ({ ...before, ...wrong }));
        focusField(`${formId}field-${first}`);
      }
      return false;
    } finally {
      setBusy(false);
    }
  }
  /** A delete leaves the page when it goes through: the edits on the form go with the record. */
  const remove = async (together?: boolean) => {
    if (!onDelete || hold) return;
    leaving.current = true;
    if (!(await run(() => onDelete(together)))) leaving.current = false;
  };
  /** Delete pressed: asks first, or moves the record to the trash when nothing else changes by it. */
  const askDelete = () => {
    setFailure(undefined);
    return ask(clears, (now) =>
      trash && !now.length ? remove() : confirmDelete.current?.showModal(),
    ).catch((error) => setFailure(failureMessage(ui, error, app.timeZone)));
  };
  const quoted =
    typeof recordName === "string" && recordName ? `“${recordName}”` : w.thisOne(ui.label);

  // A long text, a picture or a list takes the full width when the form has two columns.
  const wide = (field: FieldUi) =>
    ui.formColumns === 2 &&
    (field.kind === "text" ||
      field.kind === "markdown" ||
      field.kind === "picture" ||
      field.kind === "pictures" ||
      field.kind === "files" ||
      field.control === "textarea");
  const renderField = (field: FieldUi) => {
    const id = `${formId}field-${field.name}`;
    const error = errors[field.name];
    const inline = field.kind === "bool";
    const required =
      !inline && !settled && requiredNow(field, storedValues(ui, inputs, app.timeZone));
    // A control of several parts, or a slider, cannot say it is required: its label does.
    const inLabel = Boolean(field.input) || field.control === "slider";
    const help = [field.help, !error && field.hint].filter(Boolean).join(" ");
    const described =
      [help && `${id}-help`, error && `${id}-error`].filter(Boolean).join(" ") || undefined;
    const input = (
      <FieldInput
        field={field}
        id={id}
        value={inputs[field.name] ?? ""}
        invalid={error !== undefined}
        required={required && !inLabel}
        describedBy={described}
        options={options}
        record={typeof initial?.id === "number" ? initial.id : undefined}
        currency={app.currency}
        values={inputs}
        // Another field set beside this one's own change: from the latest inputs, so neither is lost.
        set={(name, value) => setInputs((current) => ({ ...current, [name]: value }))}
        working={(on) => setWorking((count) => count + (on ? 1 : -1))}
        timeZone={app.timeZone}
        refused={refused?.error}
        sent={refused?.sent[field.name]}
        autoComplete={offered(field)}
        onChange={(value) => change(field, value)}
      />
    );
    return (
      <div
        key={field.name}
        data-kit="field"
        data-field={field.name}
        className={`${inline ? "flex items-center gap-3" : "space-y-2"}${wide(field) ? " sm:col-span-2" : ""}`}
        {...editorMarker(ui, field, "field")}
      >
        {!inline && (
          <Label htmlFor={id} id={`${id}-label`} data-part="label">
            <span
              // A show window's labels are its own words in the content file (show-window.md §9).
              {...(ui.window && WINDOW_FIELDS.includes(field.name)
                ? textMarker(
                    `models.${ui.model}.window.${field.name === "windowFrom" ? "from" : "until"}`,
                  )
                : textMarker(
                    field.text ??
                      `models.${ui.model}.fields.${field.relation?.key ?? field.name}.label`,
                  ))}
            >
              {field.label}
            </span>
            {required && <span className="text-destructive"> *</span>}
            {required && inLabel && <span className="sr-only"> {w.required}</span>}
          </Label>
        )}
        {settled && initial ? (
          <div id={id}>
            <InTextZone app={app}>
              {(app) => shown(ui, field, { ...initial, ...computed }, app)}
            </InTextZone>
          </div>
        ) : field.computed ? (
          <p
            id={id}
            className="flex min-h-control items-center gap-2 rounded-md bg-muted px-3 text-sm font-semibold tabular-nums"
          >
            <Calculator aria-hidden className="size-5 text-muted-foreground" />
            <InTextZone app={app}>
              {(app) => formatValue(field, computed[field.name], app)}
            </InTextZone>
            <span className="sr-only">{w.calculated}</span>
          </p>
        ) : fixed?.includes(field.name) || locked(field) ? (
          // Shown with its value, as an input that cannot be changed; an address or a number as
          // the link it is used through.
          (contactLink(field, initial?.[field.name], id) ?? (
            <fieldset disabled className="contents">
              {input}
            </fieldset>
          ))
        ) : WINDOW_FIELDS.includes(field.name) && ui.window && inputs[field.name] ? (
          // A show window's time is cleared as a whole (show-window.md §5): empty means no limit.
          <div className="flex items-center gap-2">
            {input}
            <Button type="button" variant="outline" size="sm" onClick={() => change(field, "")}>
              {w.clear}
            </Button>
          </div>
        ) : (
          <>
            {input}
            {/* A saved address or number is also the link it is used through. */}
            {typeof initial?.id === "number" && contactLink(field, initial[field.name])}
          </>
        )}
        {inline && (
          <Label htmlFor={id} id={`${id}-label`} data-part="label">
            {field.label}
          </Label>
        )}
        {help && (
          <p id={`${id}-help`} data-part="help" className="text-sm text-muted-foreground">
            {help}
          </p>
        )}
        {error && (
          <p
            id={`${id}-error`}
            data-part="error"
            className="flex items-center gap-1.5 text-sm text-destructive"
          >
            <CircleAlert aria-hidden className="size-4 shrink-0" />
            {error}
          </p>
        )}
      </div>
    );
  };

  // Someone who may only read sees the record, not a form they cannot use.
  if (readOnly && initial)
    return (
      <RecordView
        ui={ui}
        app={app}
        record={{ ...initial, ...computed }}
        bare={bare}
        pictures={picturesLook}
        wide={wide}
        onCancel={onCancel && dismiss}
        cancelLabel={cancelLabel}
      />
    );

  return (
    <Card data-kit="model-form" className="max-w-3xl">
      <form
        method="post"
        onSubmit={submit}
        noValidate
        className="space-y-6 p-card"
        onBlur={(event) => {
          // Leaving a field, not moving within it (the parts of a choice list). Not for one of
          // the form's buttons: saving checks everything, and a message appearing now would move
          // the button from under the click.
          const box = (event.target as Element).closest("[data-field]");
          const to = event.relatedTarget as HTMLElement | null;
          const field = ui.fields.find((f) => f.name === box?.getAttribute("data-field"));
          if (
            field &&
            !box?.contains(to) &&
            !to?.closest("[data-part=actions], [data-part=delete]")
          )
            check(field);
        }}
      >
        {summary.some((name) => errors[name]) && (
          <div
            role="alert"
            data-part="error-summary"
            className="space-y-2 rounded-md border border-destructive p-3 text-sm text-destructive"
          >
            <p className="flex items-center gap-2 font-semibold">
              <CircleAlert aria-hidden className="size-4 shrink-0" />
              {w.fieldsToFix(summary.filter((name) => errors[name]).length)}
            </p>
            <ul className="list-disc space-y-1 pl-8">
              {ui.fields
                .filter((f) => summary.includes(f.name) && errors[f.name])
                .map((f) => (
                  <li key={f.name}>
                    <a
                      href={`#${formId}field-${f.name}`}
                      className="underline"
                      onClick={(event) => {
                        event.preventDefault();
                        focusField(`${formId}field-${f.name}`);
                      }}
                    >
                      {f.label}
                    </a>
                    : {errors[f.name]}
                  </li>
                ))}
            </ul>
          </div>
        )}
        {!readOnly &&
          !settled &&
          ui.fields.some((f) => (f.required || f.requiredWhen) && !f.computed) && (
            <p className="text-sm text-muted-foreground">
              {w.fieldsMarked} <span className="text-destructive">*</span> {w.areRequired}
            </p>
          )}
        <fieldset disabled={readOnly} className="space-y-6">
          {groups(ui).map((group) => (
            <div key={group.name ?? ""} data-part="section" className="space-y-4">
              {group.title && (
                <h2 className="text-base font-semibold" data-part="title">
                  {group.title}
                </h2>
              )}
              <div className={ui.formColumns === 2 ? "grid gap-6 sm:grid-cols-2" : "space-y-6"}>
                {group.fields.map((field) => renderField(field))}
              </div>
              {group.window && (
                <p data-part="window-line" className="text-sm text-muted-foreground">
                  <InTextZone app={app}>
                    {(shownIn) =>
                      windowLine(
                        ...(WINDOW_FIELDS.map((name) => {
                          const field = group.fields.find((x) => x.name === name);
                          return field
                            ? (fromInput(field, inputs[name] ?? "", app.timeZone) as Date | null)
                            : null;
                        }) as [Date | null, Date | null]),
                        shownIn.timeZone,
                      )
                    }
                  </InTextZone>
                </p>
              )}
            </div>
          ))}
          {kept.map((field) => (
            <div key={field.name} data-kit="field" data-field={field.name} className="space-y-2">
              <p className="text-sm font-medium" data-part="label">
                {field.label}
              </p>
              <div>
                <InTextZone app={app}>
                  {(app) => shown(all, field, { ...initial, ...computed }, app)}
                </InTextZone>
              </div>
            </div>
          ))}
        </fieldset>
        {failure && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-md border border-destructive p-3 text-sm text-destructive"
          >
            <CircleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
            {failure}
          </p>
        )}
        {/* Save stays in reach on a long form: the row sticks to the bottom of the window. */}
        <div
          data-part="actions"
          // With Delete under it, the row ends where the delete block starts; without, at the card's foot.
          className={`${props.stickyActions === false ? "" : "sticky bottom-0 z-10 "}-mx-card flex flex-wrap items-center gap-3 border-t bg-card px-card py-4${onDelete ? "" : " -mb-card rounded-b-lg"}`}
        >
          {!readOnly && !settled && (
            <Button ref={saveButton} type="submit" disabled={busy || hold || working > 0}>
              {busy ? w.saving : working > 0 ? w.adding : submitLabel}
            </Button>
          )}
          {onCancel && (
            <Button
              type="button"
              variant="outline"
              onClick={dismiss}
              disabled={busy || Boolean(props.dismissRef && working)}
            >
              {cancelLabel ?? (readOnly || settled ? w.back : w.cancel)}
            </Button>
          )}
        </div>
        {/* Deleting is apart from saving, under the form, never beside Save. */}
        {onDelete && (
          <div
            data-part="delete"
            className="flex flex-wrap items-center justify-between gap-3 border-t border-destructive/30 pt-6"
          >
            <p className="text-sm text-muted-foreground">
              {trash ? w.trashKeepsIt : w.cannotBeUndone}
            </p>
            <Button
              ref={deleteButton}
              type="button"
              variant="outline"
              className="border-destructive text-destructive"
              disabled={busy || hold}
              onClick={askDelete}
            >
              {trash ? w.moveToTrash : w.delete}
            </Button>
          </div>
        )}
        <>
          {onDelete && inUse && (
            <TogetherDialog
              facts={inUse}
              what={quoted}
              rootLabel={ui.label}
              busy={busy}
              onTogether={() => {
                setInUse(undefined);
                remove(true);
              }}
              onClose={() => {
                setInUse(undefined);
                // Disabled while it asked, the button lost the focus the dialog would give back.
                requestAnimationFrame(() => focusTarget(deleteButton.current));
              }}
            />
          )}
          {(tells || ui.asks) && (
            <Dialog
              ref={confirmTell}
              aria-labelledby={`${formId}tell`}
              onClose={() => focusAfter(() => saveButton.current)}
              heading={
                <h2 id={`${formId}tell`} className="text-lg">
                  {initial ? w.saveTheChange : w.saveAnyway}
                </h2>
              }
              className="m-auto w-[calc(100%-2.5rem)] max-w-md rounded-lg border bg-card p-0 text-card-foreground backdrop:bg-black/50"
            >
              <ul className="mt-2 space-y-1">
                {telling?.changes.map((c) => (
                  <li key={c.label}>
                    {c.label}: {c.from} → {c.to}
                  </li>
                ))}
              </ul>
              {telling?.question && <p className="mt-2">{telling.question}</p>}
              {telling?.told.map((t) => (
                <p key={t.label} className="mt-2 text-muted-foreground">
                  {w.eachIsTold(t.count, t.label)}
                </p>
              ))}
              <div className="mt-6 flex flex-wrap justify-end gap-3">
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => confirmTell.current?.close()}
                >
                  {w.cancel}
                </Button>
                <Button
                  type="button"
                  disabled={busy || hold}
                  onClick={() => {
                    confirmTell.current?.close();
                    if (telling) void save(telling.values, telling.entered);
                  }}
                >
                  {submitLabel}
                </Button>
              </div>
            </Dialog>
          )}
          {onDelete && (!trash || clears) && (
            <ConfirmDialog
              dialog={confirmDelete}
              title={trash ? w.moveToTrashAsk(quoted) : `${w.delete} ${quoted}?`}
              action={trash ? w.moveToTrash : w.deleteIt(ui.label.toLowerCase())}
              onConfirm={() => {
                confirmDelete.current?.close();
                remove();
              }}
            >
              <WillShowNone cleared={cleared} />
              <p className="mt-2 text-muted-foreground">
                {trash ? w.trashKeepsIt : w.cannotBeUndone}
              </p>
            </ConfirmDialog>
          )}
          {discard && (
            <DiscardDialog
              onStay={() => setDiscard(false)}
              onDiscard={() => {
                setDiscard(false);
                onCancel?.();
              }}
            />
          )}
          {blocker.status === "blocked" && !discard && (
            <DiscardDialog onStay={() => blocker.reset?.()} onDiscard={() => blocker.proceed?.()} />
          )}
        </>
      </form>
    </Card>
  );
}

/** Explains server errors (refusal.ts): a unique field taken, a record in use, a booking full. */
function failureMessage(ui: ModelUi, error: unknown, timeZone?: string): string {
  return refusalText(error, w.tryAgain, {
    label: ui.label,
    fields: ui.fields,
    timeZone,
    changes: true,
  });
}

/** Form inputs for a record being edited, or for a new one: defaults, including formula defaults. */
/** A list (a gallery's pictures, several choices) is the same when its items are. */
function same(a: unknown, b: unknown): boolean {
  return a instanceof Date || b instanceof Date
    ? new Date(a as Date).getTime() === new Date(b as Date).getTime()
    : Array.isArray(a) || Array.isArray(b)
      ? JSON.stringify(a ?? []) === JSON.stringify(b ?? [])
      : (a ?? null) === (b ?? null);
}

function initialInputs(
  ui: ModelUi,
  initial: Record<string, unknown> | undefined,
  timeZone: string | undefined,
  /** A new record: what `initial` leaves out comes from the defaults. */
  fresh = false,
): Record<string, string | boolean> {
  const inputs: Record<string, string | boolean> = {};
  const values: Record<string, unknown> = {};
  for (const field of ui.fields) {
    if (field.computed) continue;
    const suggested = ui.defaults?.[field.name];
    const value =
      initial && (!fresh || initial[field.name] !== undefined)
        ? initial[field.name]
        : suggested
          ? suggested(values)
          : field.default;
    values[field.name] = value;
    inputs[field.name] = toInput(field, value, timeZone);
  }
  return inputs;
}

/** The values to validate and save: every entered field, never computed ones. */
function storedValues(
  ui: ModelUi,
  inputs: Record<string, string | boolean>,
  timeZone: string | undefined,
): Record<string, unknown> {
  return Object.fromEntries(
    ui.fields
      .filter((f) => !f.computed)
      .map((f) => [f.name, fromInput(f, inputs[f.name] ?? "", timeZone)]),
  );
}

/** The model's fields with `order` first, in that order. */
/** The model's description with the page's presentation: field order, sections, columns, controls. */
function presented(
  ui: ModelUi,
  page: {
    fieldOrder?: string[];
    sections?: ModelUi["sections"];
    formColumns?: 1 | 2;
    control?: Record<string, FieldUi["control"]>;
  },
): ModelUi {
  const order = page.fieldOrder ?? page.sections?.flatMap((s) => s.fields);
  const rank = (name: string) => {
    const i = order?.indexOf(name) ?? -1;
    return i === -1 ? (order?.length ?? 0) : i;
  };
  const fields = [...ui.fields]
    .sort((a, b) => (order ? rank(a.name) - rank(b.name) : 0))
    .map((f) => (page.control?.[f.name] ? { ...f, control: page.control[f.name] } : f));
  return {
    ...ui,
    fields,
    ...(page.sections ? { sections: page.sections } : {}),
    ...(page.formColumns ? { formColumns: page.formColumns } : {}),
  };
}
