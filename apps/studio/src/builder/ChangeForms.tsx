// What the Builder's forms share: how an operation is run, and a field's shape as controls
// (the field form in Behavior). Adding a kind of record, a page or an action is the creation
// wizard's (Wizard.tsx, docs/design/studio-v3.md §4).
import { type FieldIR, formatFormula, humanize, identifier, typeKey } from "@smithable/core";
import { useState } from "react";
import type { OperationEnvelope } from "../api";
import { useCodeModeOn } from "../code-jump";
import { Button, Check, Input, Label, Select } from "../ui";
import { usePendingEdit } from "./pending-edit";
import { ReferencePicker } from "./ReferencePicker";
import { distinctWords } from "./spec-form";
import { UNIQUE, type UniqueChoice, uniqueOf, uniqueRule } from "./unique";

/**
 * Applies an operation; `confirm` accepts a loss of data the user has already seen, and `file`
 * is a picture the change brings (its path in the project, base64).
 */
export type Run = (
  name: string,
  args: Record<string, unknown>,
  confirm?: boolean,
  file?: { path: string; data: string },
  envelope?: OperationEnvelope,
  options?: { fromGuide?: boolean; onRead?: (read: number) => void },
) => Promise<boolean>;

const KINDS: [string, string][] = [
  ["string", "Text"],
  ["text", "Long text"],
  ["markdown", "Formatted text"],
  ["picture", "Picture"],
  ["pictures", "Pictures"],
  ["file", "File"],
  ["files", "Files"],
  ["sound", "Sound"],
  ["int", "Whole number"],
  ["decimal", "Number"],
  ["money", "Amount"],
  ["bool", "Yes or no"],
  ["date", "Date"],
  ["datetime", "Date and time"],
  ["email", "Email address"],
  ["phone", "Phone number"],
  ["url", "Web address"],
  ["choice", "One of a list…"],
  ["relation", "A link to…"],
];

/** How a sample record's value is written, for the kinds a person could write in several ways. */
const SAMPLE_HINTS: Record<string, string> = {
  bool: "yes or no",
  date: "a date, like 2026-10-05",
  datetime: "a date and time, like 2026-10-05 08:00",
  relation: "the title of a sample record it links to",
};

/** A field as written in the spec's shorthand, e.g. "email! unique" or "a | b". */
export function shorthandOf(field: FieldIR): string {
  const type = field.type.kind === "choice" ? field.type.values.join(" | ") : typeKey(field.type);
  const required = field.required && field.type.kind !== "choice" ? "!" : "";
  const fallback = defaultOf(field);
  return `${type}${required}${field.unique ? " unique" : ""}${fallback && field.type.kind !== "choice" ? ` = ${fallback}` : ""}`;
}

/** A field's default as the spec writes it: a value, ME() or a formula such as TODAY(); "" for none. */
function defaultOf(field: FieldIR): string {
  if (field.defaultMe) return "ME()";
  if (field.defaultFormula) return formatFormula(field.defaultFormula);
  return field.default === undefined ? "" : String(field.default);
}

/** What a field form edits: the kind of value and its modifiers. */
interface FieldShape {
  kind: string;
  values: string;
  target: string;
  required: boolean;
  unique: UniqueChoice;
  /** The rest of a shorthand the form does not edit, e.g. " = 0". */
  rest?: string;
}

/** A field's choices in words, as a person types them. */
const choiceWords = (values: string[]): string[] =>
  distinctWords(values).map((w, i) => (w === values[i] ? w : w.toLowerCase()));

function shapeOf(field: FieldIR): FieldShape {
  const t = field.type;
  return {
    kind: t.kind === "scalar" ? t.name : t.kind,
    values: t.kind === "choice" ? choiceWords(t.values).join(", ") : "",
    target: t.kind === "relation" ? t.model : "",
    required: field.required,
    unique: uniqueOf(field.unique),
  };
}

/** A shape from the spec's shorthand, e.g. a proposed field's type. */
function parseShape(type: string, models: string[]): FieldShape {
  if (type.includes("|"))
    return {
      kind: "choice",
      values: type
        .split("|")
        .map((v) => v.trim().replace(/!$/, ""))
        .join(", "),
      target: "",
      required: false,
      unique: "no",
    };
  const [, base = "string", bang, unique, rest] = /^\s*(\w+)(!?)(\s+unique)?(.*)$/.exec(type) ?? [];
  const relation = models.includes(base) || base === "User";
  return {
    kind: relation ? "relation" : KINDS.some(([k]) => k === base) ? base : "string",
    values: "",
    target: relation ? base : (models[0] ?? ""),
    required: bang === "!",
    unique: unique ? "yes" : "no",
    rest: rest?.trim() ? rest : undefined,
  };
}

/**
 * A shape's choice values as the spec writes them: a value the field has, by its name or its
 * words, or one already written as one word, as it is; anything else as fields' names are made ("in progress" → inProgress).
 */
export function choiceValues(shape: Pick<FieldShape, "values">, field?: FieldIR): string[] {
  const kept = field?.type.kind === "choice" ? field.type.values : [];
  const said = choiceWords(kept);
  return shape.values
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean)
    .map(
      (v) =>
        kept.find((k) => k === v) ??
        kept[said.indexOf(v.toLowerCase())] ??
        (/^[A-Za-z][A-Za-z0-9]*$/.test(v) ? v : identifier(v)),
    );
}

/** The spec's shorthand for a shape, e.g. "email! unique" or "draft | sent". */
function shorthand(shape: FieldShape, keepDefault?: FieldIR): string {
  if (shape.kind === "choice") return choiceValues(shape, keepDefault).join(" | ");
  const type = shape.kind === "relation" ? shape.target : shape.kind;
  const kept =
    keepDefault?.default !== undefined && shapeOf(keepDefault).kind === shape.kind
      ? ` = ${keepDefault.default}`
      : "";
  return `${type}${shape.required ? "!" : ""}${shape.unique === "yes" ? " unique" : ""}${shape.rest ?? kept}`;
}

/** The controls for a field's kind of value, its choices or link, and its modifiers. */
function FieldShapeControls({
  shape,
  onChange,
  models,
}: {
  shape: FieldShape;
  onChange: (shape: FieldShape) => void;
  models: string[];
}) {
  const set = (change: Partial<FieldShape>) => onChange({ ...shape, ...change });
  return (
    <>
      <Label text="Field type">
        <Select
          aria-label="Field type"
          value={shape.kind}
          onChange={(e) =>
            set({
              kind: e.target.value,
              target: shape.target || (models[0] ?? ""),
              ...(["picture", "pictures", "file", "files", "sound"].includes(e.target.value)
                ? { unique: "no" as const, rest: "" }
                : {}),
            })
          }
          options={KINDS}
        />
      </Label>
      {shape.kind === "choice" && (
        <Label text="Values" hint="Separated by commas; the first is the default">
          <Input
            aria-label="Values"
            value={shape.values}
            onChange={(e) => set({ values: e.target.value })}
            placeholder="draft, sent, paid"
          />
        </Label>
      )}
      {shape.kind === "relation" && (
        <ReferencePicker
          label="Links to"
          value={shape.target || undefined}
          options={[...models, "User"].map((value) => ({ value, label: humanize(value) }))}
          onChange={async (value) => {
            set({ target: String(value ?? "") });
            return true;
          }}
        />
      )}
      {shape.kind !== "choice" && (
        <div className="flex gap-4">
          <Check
            className="text-sm"
            text="Required"
            tip="The form will not save a record until this field has a value."
            checked={shape.required}
            onChange={(required) => set({ required })}
          />
        </div>
      )}
      {!["choice", "picture", "pictures", "file", "files", "sound"].includes(shape.kind) && (
        <Label
          text="Unique"
          hint="No two records with the same value here: among one owner's records, in the whole app, or as who may read them says"
        >
          <Select
            aria-label="Unique"
            value={shape.unique}
            onChange={(e) => set({ unique: e.target.value as UniqueChoice })}
            options={UNIQUE}
          />
        </Label>
      )}
    </>
  );
}

/** A note under a form: the change it will make, or (in Studio) what it writes in the spec. */
function SpecNote({ label, text }: { label: string; text: string }) {
  const codeMode = useCodeModeOn();
  return text && codeMode ? (
    <p className="text-xs text-quiet">
      {label} <code className="rounded bg-subtle px-1">{text}</code>
    </p>
  ) : null;
}

function Submit({ label, disabled }: { label: string; disabled?: boolean }) {
  return (
    <Button type="submit" disabled={disabled} className="w-full">
      {label}
    </Button>
  );
}

function Form({
  onSubmit,
  children,
}: {
  onSubmit: () => Promise<unknown>;
  children: React.ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  usePendingEdit(busy);
  return (
    <form
      className="space-y-3"
      onSubmit={async (e) => {
        e.preventDefault();
        setBusy(true);
        await onSubmit();
        setBusy(false);
      }}
    >
      <fieldset disabled={busy} className="space-y-3">
        {children}
      </fieldset>
    </form>
  );
}

export function FieldShapeForm({
  field,
  models,
  type: proposed,
  describe,
  samples = [],
  run,
  rule,
}: {
  field: FieldIR;
  models: string[];
  /** A proposed type to start from instead of the field's own. */
  type?: string;
  /** The change in plain words (Builder); without it, the spec's shorthand (Studio). */
  describe?: (type: string) => string;
  /** The model's sample records (samples/<Model>.yml), which a required field needs a value in too. */
  samples?: Record<string, unknown>[];
  /**
   * The new type, for a choice field what records holding a value that goes get ("old=new"), and
   * what the sample records without a value get.
   */
  run: (type: string, renames: string[], samples?: string) => Promise<boolean>;
  /** setFieldRules --unique, for where a value is unique (owner or app): the field's own key. */
  rule: (unique: string) => Promise<boolean>;
}) {
  const [shape, setShape] = useState(() =>
    proposed ? parseShape(proposed, models) : shapeOf(field),
  );
  const [becomes, setBecomes] = useState<Record<string, string>>({});
  const [forSamples, setForSamples] = useState("");
  // What the person changed here and has not written yet.
  const [touched, setTouched] = useState<(keyof FieldShape)[]>([]);
  const edit = (next: FieldShape) => {
    const keys = (Object.keys(next) as (keyof FieldShape)[]).filter((k) => next[k] !== shape[k]);
    setTouched((t) => [...new Set([...t, ...keys])]);
    setShape(next);
  };
  // The field changed (this change, an undo, another window): start again from it, in place, so
  // the form keeps its spot and focus instead of being made again (A 121); a control the person
  // changed and has not written yet keeps their choice, so a refresh arriving a moment after a
  // change never takes back the next one being made.
  const now = JSON.stringify(field);
  const [seen, setSeen] = useState(now);
  if (now !== seen) {
    setSeen(now);
    const base = proposed ? parseShape(proposed, models) : shapeOf(field);
    const kept = { ...base, ...Object.fromEntries(touched.map((k) => [k, shape[k]])) };
    setShape(kept);
    setTouched(touched.filter((k) => kept[k] !== base[k]));
    if (!touched.length) setBecomes({});
  }
  const original = proposed ? parseShape(proposed, models) : shapeOf(field);
  usePendingEdit(
    shorthand(shape, field) !== shorthand(original, field) || shape.unique !== original.unique,
  );
  const type = shorthand(shape, field);
  // A choice value that goes: the records and samples holding it get one of the new ones.
  const values = shape.kind === "choice" ? choiceValues(shape, field) : [];
  // Each as the form writes it, so what is offered reads as what was typed (T3272).
  const typed = shape.values
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
  const choiceLabel = (v: string) => {
    const had = field.type.kind === "choice" ? field.type.values : [];
    return choiceWords(had)[had.indexOf(v)] ?? v;
  };
  const gone =
    shape.kind === "choice" && field.type.kind === "choice"
      ? field.type.values.filter((v) => !values.includes(v))
      : [];
  const renames = gone.map(
    (v) => `${v}=${becomes[v] ?? (field.required ? (values[0] ?? "") : "")}`,
  );
  // Made required without a default: the sample records without a value need one. One value cannot
  // stand in several records of a unique field, nor a picture or a person in any: refused, with why.
  const without = samples.filter((row) => (row[field.name] ?? null) === null).length;
  const asksSamples =
    shape.required &&
    !field.required &&
    !type.includes(" = ") &&
    !["choice", "picture", "pictures", "file", "files", "sound"].includes(shape.kind) &&
    !(shape.kind === "relation" && shape.target === "User") &&
    (shape.unique === "no" ? without > 0 : without === 1);
  return (
    <Form
      onSubmit={async () => {
        const unique = uniqueRule(shape.unique, field.unique);
        // Only where it is unique changed: that rule alone, one change.
        const same =
          shorthand({ ...shape, unique: "no" }, field) ===
          shorthand({ ...shapeOf(field), unique: "no" }, field);
        if (unique && same && !renames.length) return rule(unique);
        const changed = await run(type, renames, asksSamples ? forSamples.trim() : undefined);
        return changed && unique ? rule(unique) : changed;
      }}
    >
      <FieldShapeControls shape={shape} onChange={edit} models={models} />
      {gone.map((v) => (
        <Label key={v} text={`Records with “${choiceLabel(v)}” get`}>
          <Select
            aria-label={`Records with ${choiceLabel(v)} get`}
            value={becomes[v] ?? (field.required ? (values[0] ?? "") : "")}
            onChange={(e) => setBecomes({ ...becomes, [v]: e.target.value })}
            options={[
              ...(field.required ? [] : [["", "nothing"] as [string, string]]),
              ...values.map((to, i): [string, string] => [to, typed[i] ?? to]),
            ]}
          />
        </Label>
      ))}
      {asksSamples && (
        <Label
          text="Sample records without a value get"
          hint={`${without} of the ${samples.length} sample records ${without === 1 ? "has" : "have"} none, and a required field needs one${SAMPLE_HINTS[shape.kind] ? `: ${SAMPLE_HINTS[shape.kind]}` : ""}.`}
        >
          <Input
            aria-label="Sample records without a value get"
            required
            value={forSamples}
            onChange={(e) => setForSamples(e.target.value)}
          />
        </Label>
      )}
      {describe ? (
        <SpecNote label="Will read:" text={type === shorthandOf(field) ? "" : describe(type)} />
      ) : (
        <SpecNote label="In the spec:" text={`${field.name}: ${type}`} />
      )}
      {/* Where it is unique is no part of the shorthand: a change of it alone is a change too. */}
      <Submit
        label="Change field"
        disabled={type === shorthandOf(field) && !uniqueRule(shape.unique, field.unique)}
      />
    </Form>
  );
}
