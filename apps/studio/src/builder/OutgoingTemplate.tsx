// An outgoing entry's words in Content (docs/design/outgoing-templates.md §8 step 3): the
// placeholders its texts may use, with an example of each, and a preview of the mail filled from
// the model's sample record, so it reads right without a running app. A template with no text of
// its own starts from one generated with the record's details as placeholders (T2367).
import {
  type AuthIR,
  article,
  channelsOf,
  type FieldIR,
  fillText,
  humanize,
  linesMailed,
  type ModelIR,
  modelAccess,
  notSendable,
  type OutgoingIR,
  placeholderProblem,
  placeholdersOf,
  type SpecIR,
  titleField,
  USER_MODEL,
  untoldVisitors,
} from "@smithable/core";
import { useId, useRef, useState } from "react";
import { parse } from "yaml";
import { StudioOverlay } from "../StudioOverlay";
import { Button, Input, useMedia } from "../ui";
import type { Run } from "./ChangeForms";
import { type DraftClose, useDraftClose } from "./draft-close";
import { usePendingEdit } from "./pending-edit";
import { sampleRecordsOf } from "./sample-records";

/** A field a placeholder or a mail's list can name, as core's validator has it. */
const sendable = (f: FieldIR) => !f.formula && !notSendable(f);

/** An order's list of lines, which its mail says in short: by rule, whatever the entry lists. */
const linesIn = (entry: OutgoingIR, ir: SpecIR, auth?: AuthIR) =>
  linesMailed({ ...entry, show: undefined }, ir, auth);

/** The placeholders an entry on `model` may use, as the validator's list has them. */
function placeholders(model: ModelIR, changed: boolean, lines?: string): string[] {
  const fields = model.fields.filter(sendable).map((f) => f.name);
  if (lines) fields.push(lines);
  return [...fields, "title", "link", "by", ...(changed ? fields.map((f) => `before.${f}`) : [])];
}

/**
 * The fields one reference away, by reference ({customer.name}): a user's name and email, another
 * record's sendable fields that the validator accepts (with a warning or without).
 */
function hops(
  model: ModelIR,
  entry: OutgoingIR,
  ir: SpecIR,
  auth?: AuthIR,
): { ref: string; paths: string[] }[] {
  return model.fields.flatMap((f) => {
    if (f.type.kind !== "relation" || f.type.many) return [];
    const target = f.type.model;
    const other = ir.models.find((m) => m.name === target);
    const names =
      target === USER_MODEL
        ? ["name", "email"]
        : (other?.fields.filter(sendable).map((x) => x.name) ?? []);
    const paths = names
      .map((n) => `${f.name}.${n}`)
      .filter((p) => {
        const problem = placeholderProblem(p, entry, ir, auth);
        return !problem || problem.warning === true;
      });
    return paths.length ? [{ ref: f.name, paths }] : [];
  });
}

/** A sample value as text: a list or object compactly, a missing one as nothing. */
const shown = (value: unknown): string | undefined =>
  value == null ? undefined : typeof value === "object" ? JSON.stringify(value) : String(value);

/** The labels smithable.content.yml gives models and fields, else the humanized name. */
export type Labels = {
  model: (model: string) => string;
  field: (model: string, field: string) => string;
  action: (action: string) => string;
};
type ContentLabels = {
  models?: Record<string, { label?: string; fields?: Record<string, { label?: string }> }>;
  actions?: Record<string, { label?: string }>;
};
export const labelsOf = (content: ContentLabels | undefined): Labels => ({
  model: (m) => content?.models?.[m]?.label ?? humanize(m),
  field: (m, f) => content?.models?.[m]?.fields?.[f]?.label ?? humanize(f),
  action: (a) => content?.actions?.[a]?.label ?? humanize(a),
});

/**
 * The words a template starts from, and goes back to on Reset: no subject of its own (the app's
 * stays, see appSubject), and a text with the details its mail lists, each as a placeholder under
 * its label.
 */
export function defaultWords(
  entry: OutgoingIR,
  model: ModelIR | undefined,
  labels: Labels = labelsOf(undefined),
  lines?: string,
): Record<"subject" | "text", string> {
  // A list mail and a custom action's have no record: no placeholder.
  if (!model || entry.list) return { subject: "", text: "" };
  const fields = [...model.fields.filter(sendable).map((f) => f.name), ...(lines ? [lines] : [])];
  const listed =
    Array.isArray(entry.show) && !entry.show.includes("default")
      ? entry.show.filter((n) => fields.includes(n))
      : fields;
  return {
    subject: "",
    text: listed.map((n) => `${labels.field(model.name, n)}: {${n}}`).join("\n"),
  };
}

/**
 * The subject the app sends when the template has none of its own, by the generator's rule
 * (adapter-tanstack outgoing.ts): a mail thread's records keep the thread's title, which replies
 * hang on; any other record its model's label and title; a custom action's its label, else its
 * name in words; a list mail its entry's name.
 */
export function appSubject(
  entry: OutgoingIR,
  model: ModelIR | undefined,
  ir: SpecIR,
  labels: Labels = labelsOf(undefined),
): { subject: string; thread: boolean } {
  if ("custom" in entry.when) return { subject: labels.action(entry.when.custom), thread: false };
  if (!model || entry.list) return { subject: humanize(entry.name), thread: false };
  for (const i of ir.incoming ?? []) {
    if (!i.reply || !i.create) continue;
    if (i.create === model.name || i.reply.create === model.name)
      return { subject: `The ${labels.model(i.create).toLowerCase()}'s title`, thread: true };
  }
  return { subject: `${labels.model(model.name)}: {title}`, thread: false };
}

/**
 * The operations Save runs, in order: the texts, then the list under the text turned off when the
 * text carries the details (a show setting saved before stays until then), then the changed-fields
 * line. Each runs only when it changes something.
 */
export function saveSteps({
  entry,
  texts,
  dropList,
  show,
  previous,
}: {
  entry: string;
  texts: Partial<Record<"subject" | "text", string>>;
  dropList: boolean;
  show: OutgoingIR["show"];
  previous?: boolean;
}): [string, Record<string, unknown>][] {
  const named = Object.entries(texts).map(([field, text]) => [`outgoing.${entry}.${field}`, text]);
  return [
    ...(named.length
      ? [["setTexts", { texts: Object.fromEntries(named) }] as [string, Record<string, unknown>]]
      : []),
    ...(dropList && show !== "none"
      ? [
          ["setOutgoingBody", { outgoing: entry, show: ["none"] }] as [
            string,
            Record<string, unknown>,
          ],
        ]
      : []),
    ...(previous !== undefined
      ? [["setOutgoingBody", { outgoing: entry, previous }] as [string, Record<string, unknown>]]
      : []),
  ];
}

/** The words Reset puts back: every detail of the record, whatever list was saved before. */
export const resetWords = (
  entry: OutgoingIR,
  model: ModelIR | undefined,
  labels?: Labels,
  lines?: string,
) => defaultWords({ ...entry, show: undefined }, model, labels, lines);

/** Whether Reset would change the words in the editor. */
export const resetChanges = (
  words: Partial<Record<"subject" | "text", string>>,
  to: Record<"subject" | "text", string>,
) => (words.subject ?? "") !== to.subject || (words.text ?? "") !== to.text;

/**
 * The words the editor opens with: the template's own, and for a record template the generated
 * text (unless it lists nothing) where it has none. The subject is never filled in: with none of
 * its own the app's stays, shown as the field's hint.
 */
export function startWords(
  own: Partial<Record<"subject" | "text", string>>,
  entry: OutgoingIR,
  model: ModelIR | undefined,
  labels?: Labels,
  lines?: string,
): Partial<Record<"subject" | "text", string>> {
  if (!model || entry.list) return own;
  return {
    ...own,
    ...(!own.text && entry.show !== "none"
      ? { text: defaultWords(entry, model, labels, lines).text }
      : {}),
  };
}

/** A plain word of what a placeholder gives, where its name alone does not say. */
function meaning(path: string, model?: ModelIR): string | undefined {
  if (path === "title") return "the record's title, as the app shows it";
  if (path === "link") return "a link to the record";
  if (path === "by") return "who made the change";
  if (path === "count") return "how many records are listed";
  if (path === "date") return "the date the mail is sent";
  const field = model?.fields.find((f) => f.name === path);
  if (field?.type.kind === "relation")
    return `the ${humanize(field.type.model).toLowerCase()}'s title, as the app shows it`;
  if (path.startsWith("before.")) return "the value before the change";
  return undefined;
}

/** What the window says of a mail that a visitor never gets (T7337), or undefined. */
export function notForVisitors(
  entry: string,
  ir: SpecIR,
  auth: AuthIR | undefined,
  labels: Labels = labelsOf(undefined),
): string | undefined {
  const untold = untoldVisitors(ir, auth).find((x) => x.entry.name === entry);
  if (!untold) return undefined;
  const what = article(labels.model(untold.model.name).toLowerCase());
  const staff = auth && modelAccess(untold.model, auth).create.roles.length > 0;
  return `A visitor who sends ${what} does not get this mail. When a visitor sends one, the app does not write to the address typed on it, so that nobody can make it write to a stranger.${staff ? ` It goes only for ${what} that somebody signed in adds.` : ""}`;
}

export function mailTemplates(ir?: SpecIR) {
  return ir?.outgoing.filter((entry) => channelsOf(entry)?.includes("mail")) ?? [];
}

export function OutgoingTemplate({
  entry,
  ir,
  auth,
  contentText,
  samples,
  run,
  onClose,
  fromOutbox = false,
}: {
  entry: string;
  ir: SpecIR;
  auth?: AuthIR;
  /** smithable.content.yml as it is, for the entry's subject and text. */
  contentText?: string;
  /** Each model's sample records file (samples/<Model>.yml), as text. */
  samples: Record<string, string>;
  run: Run;
  onClose?: () => void;
  fromOutbox?: boolean;
}) {
  const o = ir.outgoing.find((x) => x.name === entry);
  const subjectId = useId();
  const subjectRef = useRef<HTMLInputElement>(null);
  const textRef = useRef<HTMLTextAreaElement>(null);
  const focused = useRef<"subject" | "text">("text");
  const narrow = useMedia("(max-width: 1023px)");
  const on = o && "model" in o.when ? o.when.model : undefined;
  const model = ir.models.find((m) => m.name === on);
  const changed = o && "event" in o.when && o.when.event === "changed";
  const list = o?.list;
  const order = o && linesIn(o, ir, auth);
  const lines = order?.lines;
  const offered = list
    ? ["count", "date"]
    : model
      ? placeholders(model, Boolean(changed), lines)
      : [];
  const fields = model?.fields.filter((f) => sendable(f) || f.name === lines) ?? [];
  const listed = o?.show === "none" ? [] : (o?.show ?? fields.map((f) => f.name));
  let own: Partial<Record<"subject" | "text", string>> = {};
  let content: (ContentLabels & { outgoing?: Record<string, typeof own> }) | undefined;
  try {
    content = parse(contentText ?? "") ?? undefined;
  } catch {}
  own = content?.outgoing?.[entry] ?? {};
  const labels = labelsOf(content);
  // Reset gives back every detail, whatever list was saved before, and the app's own subject.
  const all = o ? resetWords(o, model, labels, lines) : { subject: "", text: "" };
  const unsent = o && notForVisitors(entry, ir, auth, labels);
  const hint = o ? appSubject(o, model, ir, labels) : { subject: "", thread: false };
  // With no text of its own, a mail template on a record starts from the generated text: what
  // the app sends then, the details listed, in words that can be edited. One that lists nothing
  // keeps the text alone.
  const startsGenerated = !own.text && !list && Boolean(model) && o?.show !== "none";
  const saved = o ? startWords(own, o, model, labels, lines) : own;
  const [draft, setDraft] = useState<
    Partial<Record<"subject" | "text", { text: string; base: string | undefined }>>
  >({});
  const [saving, setSaving] = useState(false);
  const writing = useRef(false);
  const draftClose = useRef<DraftClose>(undefined);
  // The text now carries the details (generated, or put back by Reset): the list under it goes
  // with the next save, kept through a failed save until it is applied.
  const [dropList, setDropList] = useState(false);
  // "Say what the changed fields were" is part of the draft too: applied by Save, dropped by
  // Discard.
  const [previousDraft, setPrevious] = useState<boolean>();
  const previous = previousDraft ?? Boolean(o?.previous);
  const previousDirty = previous !== Boolean(o?.previous);
  const [failed, setFailed] = useState(false);
  const words = {
    subject: draft.subject?.text ?? saved.subject,
    text: draft.text?.text ?? saved.text,
  };
  const dirty = (["subject", "text"] as const).filter(
    (field) => (words[field] ?? "") !== (saved[field] ?? ""),
  );
  const conflicted = dirty.some((field) => draft[field]?.base !== saved[field]);
  // The list's removal waits for Save, through a failed one too.
  const pendingList =
    (dropList || (startsGenerated && dirty.includes("text"))) && o?.show !== "none";
  const unsaved = dirty.length > 0 || previousDirty || pendingList;
  usePendingEdit(saving || unsaved);
  const { requestClose, confirmation } = useDraftClose(
    draftClose,
    () => onClose?.(),
    unsaved,
    writing,
    "Discard mail template draft?",
  );
  const closeTemplate = () => {
    if (unsaved && !writing.current) {
      // The confirmation returns focus to the control that had it when the question opened.
      const field = focused.current === "subject" ? subjectRef : textRef;
      field.current?.focus();
    }
    requestClose();
  };
  if (!o) return null;
  const edit = (field: "subject" | "text", text: string) => {
    setFailed(false);
    setDraft((current) => ({
      ...current,
      [field]: { text, base: current[field] ? current[field].base : saved[field] },
    }));
  };
  const save = async () => {
    if (writing.current) return;
    writing.current = true;
    setSaving(true);
    setFailed(false);
    try {
      const steps = saveSteps({
        entry,
        // With the list going, the text carrying the details is saved too, even when it was only
        // shown (generated) and never saved.
        texts: Object.fromEntries(
          (["subject", "text"] as const)
            .filter(
              (f) =>
                dirty.includes(f) ||
                (f === "text" && pendingList && (own.text ?? "") !== (words.text ?? "")),
            )
            .map((field) => [field, words[field] ?? ""]),
        ),
        dropList: pendingList,
        show: o?.show,
        previous: previousDirty ? previous : undefined,
      });
      let done = true;
      for (const [op, args] of steps)
        if (!(await run(op, args))) {
          done = false;
          break;
        }
      // A failed save keeps the list's removal for the next one, even once the text is saved.
      if (!done && steps.some(([, args]) => "show" in args)) setDropList(true);
      if (done) {
        setDropList(false);
        setDraft({});
        setPrevious(undefined);
      } else setFailed(true);
    } finally {
      writing.current = false;
      setSaving(false);
    }
  };
  const sampleRecords = on ? sampleRecordsOf(samples, on) : [];
  const sample = sampleRecords[0] ?? {};
  const further = model && !list ? hops(model, o, ir, auth) : [];
  // What the validator says about the texts' placeholders, warnings included ({by} to an address).
  const problems = [
    ...new Set([...placeholdersOf(words.subject ?? ""), ...placeholdersOf(words.text ?? "")]),
  ].flatMap((p) => {
    const problem = placeholderProblem(p, o, ir, auth);
    return problem ? [{ path: p, ...problem }] : [];
  });
  // A sample names a referenced record by its title: {customer.name} is that record's field.
  const value = (path: string): string | undefined => {
    if (list) {
      if (path === "count") return String(sampleRecords.length);
      if (path === "date")
        return new Intl.DateTimeFormat(undefined, { dateStyle: "short" }).format();
      return undefined;
    }
    if (!model) return undefined;
    if (path === "title") return shown(sample[titleField(model)]);
    if (path === "link") return "https://your-app.example/…";
    if (path === "by") return "Sam Sample";
    const [first = "", second] = path.split(".");
    // A sample has one state: the value before a change is marked as such, not made up.
    if (first === "before") {
      const before = shown(sample[second ?? ""]);
      return before === undefined ? undefined : `${before} (before)`;
    }
    const v = sample[first];
    // What was ordered, as the mail writes it: from the sample lines of this order.
    if (model && order && first === lines) {
      const title = sample[titleField(model)];
      const said = sampleRecordsOf(samples, order.line)
        .filter((line) => Object.values(line).includes(title))
        .map(
          (line) => `${order.quantity ? `${line[order.quantity] ?? 1} × ` : ""}${line[order.item]}`,
        );
      return said.length
        ? `${said.slice(0, 3).join(", ")}${said.length > 3 ? ` and ${said.length - 3} more` : ""}`
        : undefined;
    }
    if (second === undefined) return shown(v);
    const type = model?.fields.find((x) => x.name === first)?.type;
    const target =
      type?.kind === "relation" ? ir.models.find((m) => m.name === type.model) : undefined;
    if (!target) return undefined;
    const named = sampleRecordsOf(samples, target.name).find((r) => r[titleField(target)] === v);
    return shown(named?.[second]);
  };
  // A placeholder goes in at the cursor of the field last used, subject or text.
  const insert = (path: string) => {
    const field = focused.current;
    const box = field === "subject" ? subjectRef.current : textRef.current;
    const current = words[field] ?? "";
    const at = box?.selectionStart ?? current.length;
    const end = box?.selectionEnd ?? at;
    const token = `{${path}}`;
    edit(field, current.slice(0, at) + token + current.slice(end));
    requestAnimationFrame(() => {
      box?.focus();
      box?.setSelectionRange(at + token.length, at + token.length);
    });
  };
  const reset = () => {
    edit("subject", all.subject);
    edit("text", all.text);
    // Only a text that carries the details takes the list's place (not a list mail's, nor a
    // custom action's).
    setDropList(all.text !== "");
  };
  const chip = (p: string) => {
    const example = value(p);
    const word = meaning(p, model);
    return (
      <li key={p}>
        <button
          type="button"
          title={`Put {${p}} where the cursor is${word ? `: ${word}` : ""}`}
          disabled={saving}
          onClick={() => insert(p)}
          className="flex w-full items-baseline gap-2 rounded px-1 py-0.5 text-left hover:bg-panel hover:text-accent"
        >
          <span className="font-mono">{`{${p}}`}</span>
          {example !== undefined && <span className="truncate text-quiet">{example}</span>}
          {word && <span className="text-muted">({word})</span>}
        </button>
      </li>
    );
  };
  const settings = (
    <div className="space-y-3 text-xs">
      {!model ? (
        <p className="text-muted">The texts for a custom action take no placeholders.</p>
      ) : (
        <div className="space-y-1">
          <details>
            <summary className="cursor-pointer font-medium">
              Placeholders for the subject and text
            </summary>
            <ul className="mt-1 space-y-0.5">{offered.map(chip)}</ul>
          </details>
          {further.map(({ ref, paths }) => (
            <details key={ref}>
              <summary className="cursor-pointer text-quiet">{humanize(ref)}</summary>
              <ul className="mt-1 space-y-0.5">{paths.map(chip)}</ul>
            </details>
          ))}
          {problems.map((p) => (
            <p
              key={p.path}
              role={p.warning ? undefined : "alert"}
              className={p.warning ? "text-warning" : "text-red-700"}
            >
              {p.message}
              {p.hint ? ` ${p.hint}` : ""}
            </p>
          ))}
        </div>
      )}
      {/* In a mail it marks the listed fields only: with the list off it would do nothing. */}
      {onClose && changed && !(o.to === "mail" && (o.show === "none" || pendingList)) && (
        <label className="flex items-center gap-1">
          <input
            type="checkbox"
            checked={previous}
            disabled={saving}
            onChange={(e) => setPrevious(e.target.checked)}
          />
          Say what the changed fields were
        </label>
      )}
    </div>
  );
  if (!onClose)
    return (
      <section aria-label={`The words of ${entry}`} className="w-full rounded-md bg-subtle p-2">
        {unsent && <p className="mb-2 text-xs text-warning">{unsent}</p>}
        {settings}
      </section>
    );
  const title = `Edit mail template for ${humanize(entry)}`;
  return (
    <StudioOverlay
      name="mail-template"
      title={title}
      narrow={narrow}
      width="editor"
      modal
      closeLabel="Close template"
      canClose={!saving}
      onClose={closeTemplate}
    >
      <div className="space-y-4 p-4 md:p-5">
        {unsent && (
          <p role="note" className="text-sm text-warning">
            {unsent}
          </p>
        )}
        <div className="grid items-start gap-5 md:grid-cols-2">
          <div className="min-w-0 space-y-3">
            {/* The hint is the field's description, not part of its name ("Subject"). */}
            <div className="space-y-1 text-sm font-medium">
              <label htmlFor={subjectId} className="block">
                Subject
              </label>
              <Input
                id={subjectId}
                ref={subjectRef}
                value={words.subject ?? ""}
                disabled={saving}
                aria-describedby={words.subject ? undefined : `${subjectId}-hint`}
                onFocus={() => {
                  focused.current = "subject";
                }}
                placeholder={hint.subject}
                onChange={(event) => edit("subject", event.target.value)}
              />
              {!words.subject && (
                <span id={`${subjectId}-hint`} className="block text-xs font-normal text-quiet">
                  {hint.thread
                    ? "Empty: the app sends the thread's title, which replies keep."
                    : "Empty: the app sends its own subject."}
                </span>
              )}
            </div>
            <label className="block space-y-1 text-sm font-medium">
              Text
              <textarea
                ref={textRef}
                value={words.text ?? ""}
                disabled={saving}
                onFocus={() => {
                  focused.current = "text";
                }}
                onChange={(event) => edit("text", event.target.value)}
                rows={7}
                className="w-full rounded-md border border-line bg-surface px-2 py-1 text-sm"
              />
            </label>
          </div>
          <section
            aria-label="Mail preview"
            className="min-w-0 space-y-2 md:col-start-2 md:row-span-2 md:row-start-1"
            data-preview
          >
            <h3 className="text-sm font-semibold">Mail preview</h3>
            {model && (
              <p className="text-xs text-muted">
                {sampleRecords.length
                  ? list
                    ? "Using the sample records"
                    : `From the first sample ${labels.model(model.name).toLowerCase()}`
                  : `Add a sample ${labels.model(model.name).toLowerCase()} to fill in this preview.`}
              </p>
            )}
            <div className="space-y-2 rounded-md border border-line bg-surface p-3 text-sm whitespace-pre-wrap wrap-break-word">
              <p className="font-semibold">
                {words.subject
                  ? fillText(words.subject, value, true)
                  : fillText(hint.subject, value, true)}
              </p>
              {words.text && <p>{fillText(words.text, value)}</p>}
              {list && sampleRecords.length > 0 && (
                <p className="text-muted">
                  {sampleRecords
                    .map((record) =>
                      list.columns.map((column) => shown(record[column]) ?? "").join(" · "),
                    )
                    .join("\n")}
                </p>
              )}
              {!list && !startsGenerated && !pendingList && listed.length > 0 && (
                <p className="text-muted">
                  {listed.map((n) => `${humanize(n)}: ${value(n) ?? ""}`).join("\n")}
                </p>
              )}
            </div>
          </section>
          <div className="min-w-0 md:col-start-1 md:row-start-2">{settings}</div>
        </div>
        {conflicted && (
          <p role="alert" className="text-sm text-red-700">
            This template changed while you were editing. Reopen it to edit the latest version.
          </p>
        )}
        {failed && (
          <p role="alert" className="text-sm text-red-700">
            The template could not be saved. Check its content and try again.
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button
            variant="ghost"
            className="mr-auto"
            disabled={
              saving ||
              !(
                resetChanges(words, all) ||
                // Words as the default already, with a saved list that repeats them: Reset (and
                // Save) takes the list away.
                (all.text !== "" && o.show !== "none" && !startsGenerated && !pendingList)
              )
            }
            onClick={reset}
          >
            Reset to default
          </Button>
          <Button variant="ghost" disabled={saving} onClick={closeTemplate}>
            {fromOutbox ? "Back to Mail" : "Close"}
          </Button>
          <Button disabled={saving || conflicted || !unsaved} onClick={() => void save()}>
            {saving ? "Saving…" : "Save template"}
          </Button>
        </div>
      </div>
      {confirmation}
    </StudioOverlay>
  );
}
