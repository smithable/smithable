// A standard action's condition and values as forms (backlog A 203, Johan 2026-10-30): rows of a
// field and a control by the field's type, in place of "field: value" lines. Nothing changes in
// core: the rows read the action's IR and give back setAction's and addAction's arguments.
import type { ActionValueIR, Condition, ModelIR } from "@smithable/core";
import { humanize } from "@smithable/core";
import { useRef, useState } from "react";
import { Button, Input, Select } from "../ui";
import { usePendingEdit } from "./pending-edit";
import { ReferencePicker } from "./ReferencePicker";

type Field = ModelIR["fields"][number];
const USER = "User";

/** The fields a condition may name: choices, yes/no, single references, computed text or yes/no. */
export const whenable = (
  model: ModelIR | undefined,
  { computed = true, references = true }: { computed?: boolean; references?: boolean } = {},
): Field[] =>
  (model?.fields ?? []).filter((f) =>
    f.formula
      ? computed && f.type.kind === "scalar" && ["string", "text", "bool"].includes(f.type.name)
      : f.type.kind === "choice" ||
        (f.type.kind === "scalar" && f.type.name === "bool") ||
        (references && f.type.kind === "relation" && !f.type.many),
  );

/** The fields an action may set: stored, one value each. */
export const settable = (model: ModelIR | undefined): Field[] =>
  (model?.fields ?? []).filter((f) => !f.formula && !(f.type.kind === "relation" && f.type.many));

/** A row's field choices: the fields no other row has, and its own even when not offered. */
const optionsFor = (
  fields: Field[],
  rows: { field: string }[],
  own: string,
): [string, string][] => [
  ...(fields.some((f) => f.name === own) ? [] : ([[own, humanize(own)]] as [string, string][])),
  ...fields
    .filter((f) => f.name === own || !rows.some((r) => r.field === f.name))
    .map((f) => [f.name, humanize(f.name)] as [string, string]),
];

/** A row still to be filled in: a value or a formula left empty (empty means asked). */
export const unfinished = (rows: SetRow[]) =>
  rows.some((r) => (r.how === "value" || r.how === "formula") && !r.value.trim());

/** A row of the condition: a field and what it wants (a choice's values, yes or no, a text). */
export interface WhenRow {
  field: string;
  value: string | boolean | string[];
  /** An existing comparison, or the person's explicit choice to match empty text. */
  emptyText?: true;
}

export const whenRowsOf = (when: Condition | undefined): WhenRow[] =>
  Object.entries(when ?? {}).map(([field, value]) => ({
    field,
    value,
    ...(value === "" ? { emptyText: true as const } : {}),
  }));

/** A saved computed-text condition may deliberately compare with empty text. */
export const unfinishedConditions = (rows: WhenRow[], original: WhenRow[]) =>
  rows.some(
    (row) =>
      ((row.value === "" && !row.emptyText) || (Array.isArray(row.value) && !row.value.length)) &&
      !original.some(
        (before) =>
          before.field === row.field && JSON.stringify(before.value) === JSON.stringify(row.value),
      ),
  );

/** The rows as a condition: a choice with one value is that value, none picked leaves the row out. */
export const conditionOf = (rows: WhenRow[]): Condition =>
  Object.fromEntries(
    rows
      .filter((r) => r.field && !(Array.isArray(r.value) && r.value.length === 0))
      .map((r) => [
        r.field,
        Array.isArray(r.value) && r.value.length === 1 ? (r.value[0] as string) : r.value,
      ]),
  );

/** A row of what the action sets: a field, how it gets its value, and the value or formula. */
export interface SetRow {
  field: string;
  how: "value" | "formula" | "ask" | "me";
  value: string;
}

/** What a formula that is only a text says, `"Call back (mobile)"`: to a person that is a value. */
const onlyText = (formula: string) => /^"([^"]*)"$/.exec(formula.trim())?.[1];

/** A formula as a row: a value where it is only a text. */
const formulaRow = (field: string, formula: string): SetRow => {
  const text = onlyText(formula);
  return text === undefined
    ? { field, how: "formula", value: formula }
    : { field, how: "value", value: text };
};

/** A value as it is written: one with a bracket would be read as a formula, so it goes in quotes. */
const written = (value: string) =>
  value.includes("(") && !value.includes('"') ? `"${value}"` : value;

export const setRowsOf = (set: ActionValueIR[] | undefined): SetRow[] =>
  (set ?? []).map((v) =>
    "value" in v
      ? { field: v.field, how: "value", value: String(v.value) }
      : "text" in v
        ? formulaRow(v.field, v.text)
        : "me" in v
          ? { field: v.field, how: "me", value: "" }
          : { field: v.field, how: "ask", value: "" },
  );

/** The rows as setAction's values: a literal, a formula, nothing (asked), or ME(). */
export const valuesOf = (rows: SetRow[]): Record<string, string> =>
  Object.fromEntries(
    rows
      .filter((r) => r.field)
      .map(({ field, how, value }) => [
        field,
        how === "ask"
          ? ""
          : how === "me"
            ? "ME()"
            : how === "value"
              ? written(value.trim())
              : value.trim(),
      ]),
  );

/** How a field may get its value in a row: a value, a formula, asked, or the person (User). */
export const waysFor = (field: Field | undefined): SetRow["how"][] =>
  !field
    ? ["value"]
    : field.type.kind === "relation"
      ? field.type.model === USER
        ? ["me", "ask"]
        : ["ask"]
      : ["value", "formula", "ask"];

const WAYS: Record<SetRow["how"], string> = {
  value: "a value",
  formula: "a formula",
  ask: "ask when pressed",
  me: "the person who presses it",
};

/** The condition's rows: a field picker and a control by type each, and a way to add one. */
export function WhenRows({
  model,
  rows,
  onChange,
  computed = true,
  references = true,
  person = true,
}: {
  model: ModelIR | undefined;
  rows: WhenRow[];
  onChange: (rows: WhenRow[]) => void;
  computed?: boolean;
  references?: boolean;
  /** Payments run as the app, so a condition there cannot name the person signed in. */
  person?: boolean;
}) {
  const fields = whenable(model, { computed, references });
  const put = (i: number, row: WhenRow) => onChange(rows.map((r, j) => (j === i ? row : r)));
  return (
    <fieldset className="space-y-2" aria-label="For records with">
      {rows.length === 0 && <p className="text-xs text-quiet">Every record.</p>}
      {rows.map((row, i) => {
        const field = fields.find((f) => f.name === row.field);
        return (
          <div
            key={row.field}
            data-when-row={row.field}
            className="space-y-1.5 rounded-md border border-line p-2"
          >
            <div className="flex items-center gap-2">
              <ReferencePicker
                label="Field"
                value={row.field || undefined}
                options={optionsFor(fields, rows, row.field)
                  .filter(([value]) => Boolean(value))
                  .map(([value, label]) => ({ value, label }))}
                onChange={async (value) => {
                  const field = String(value ?? "");
                  put(i, { field, value: startOf(fields, field) });
                  return true;
                }}
              />
              <Button
                variant="ghost"
                className="h-7"
                aria-label={`Remove ${humanize(row.field)}`}
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
              >
                ✕
              </Button>
            </div>
            <WhenControl
              field={field}
              value={row.value}
              person={person}
              onChange={(value, emptyText) =>
                put(i, {
                  field: row.field,
                  value,
                  ...(emptyText ? { emptyText: true } : {}),
                })
              }
            />
          </div>
        );
      })}
      {fields.some((f) => !rows.some((r) => r.field === f.name)) && (
        <Button
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => {
            const free = fields.find((f) => !rows.some((r) => r.field === f.name));
            if (free) onChange([...rows, { field: free.name, value: startOf(fields, free.name) }]);
          }}
        >
          Add a condition
        </Button>
      )}
    </fieldset>
  );
}

/** What a new condition row starts with: the first value, yes, any, or nothing typed. */
function startOf(fields: Field[], name: string): WhenRow["value"] {
  const f = fields.find((x) => x.name === name);
  if (!f) return "";
  if (f.type.kind === "choice") return [f.type.values[0] as string];
  if (f.type.kind === "relation") return "any";
  if (f.type.kind === "scalar" && f.type.name === "bool") return true;
  return [];
}

/** What a condition wants of one field, by its type. */
function WhenControl({
  field,
  value,
  onChange,
  person,
}: {
  field: Field | undefined;
  value: WhenRow["value"];
  onChange: (value: WhenRow["value"], emptyText?: boolean) => void;
  person: boolean;
}) {
  const nextTextKey = useRef(0);
  const textKeys = useRef<number[]>([]);
  const textCount = Array.isArray(value) ? value.length : 0;
  while (textKeys.current.length < textCount) textKeys.current.push(++nextTextKey.current);
  textKeys.current.length = textCount;
  const removeText = (index: number) => {
    textKeys.current.splice(index, 1);
    if (Array.isArray(value)) onChange(value.filter((_, at) => at !== index));
  };
  if (!field) return <p className="text-xs text-quiet">Saved value: {JSON.stringify(value)}</p>;
  const label = `${humanize(field.name)} is`;
  if (field.type.kind === "choice") {
    const values = field.type.values;
    const picked = Array.isArray(value) ? value : [String(value)];
    return (
      <fieldset aria-label={label} className="flex flex-wrap gap-x-3 gap-y-1 text-sm">
        {picked.some((item) => !values.includes(item)) && (
          <p className="text-xs text-quiet">Saved values: {picked.join(", ")}</p>
        )}
        {values.map((v) => (
          <label key={v} className="flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={picked.includes(v)}
              onChange={(e) =>
                onChange(e.target.checked ? [...picked, v] : picked.filter((p) => p !== v))
              }
            />
            {humanize(v)}
          </label>
        ))}
      </fieldset>
    );
  }
  if (field.type.kind === "scalar" && field.type.name === "bool")
    return (
      <Select
        aria-label={label}
        value={typeof value === "boolean" ? String(value) : JSON.stringify(value)}
        onChange={(e) => onChange(e.target.value === "true")}
        options={[
          ...(typeof value === "boolean"
            ? []
            : [[JSON.stringify(value), `Saved: ${JSON.stringify(value)}`] as [string, string]]),
          ["true", "yes"],
          ["false", "no"],
        ]}
      />
    );
  if (field.type.kind === "relation") {
    const options: [string, string][] = [
      ["none", "empty"],
      ["any", "set"],
      ...(person && field.type.model === USER
        ? ([
            ["ME()", "the person signed in"],
            ["not ME()", "not the person signed in"],
          ] as [string, string][])
        : []),
    ];
    if (!options.some(([candidate]) => candidate === value))
      options.unshift([String(value), `Saved: ${String(value)}`]);
    return (
      <Select
        aria-label={label}
        value={String(value)}
        onChange={(e) => onChange(e.target.value)}
        options={options}
      />
    );
  }
  if (Array.isArray(value) && value.length)
    return (
      <fieldset className="space-y-1" aria-label={label}>
        <p className="text-xs text-quiet">Matches any of these text values.</p>
        {value.map((text, index) => (
          <div key={textKeys.current[index]} className="flex items-center gap-2">
            <Input
              aria-label={`${label} value ${index + 1}`}
              value={text}
              onChange={(event) =>
                event.target.value.length
                  ? onChange(
                      value.map((before, at) => (at === index ? event.target.value : before)),
                    )
                  : removeText(index)
              }
            />
            <Button
              variant="ghost"
              aria-label={`Remove ${humanize(field.name)} value ${index + 1}`}
              onClick={() => removeText(index)}
            >
              ✕
            </Button>
          </div>
        ))}
      </fieldset>
    );
  return (
    <div className="space-y-1">
      <Input
        aria-label={label}
        value={typeof value === "string" ? value : ""}
        onChange={(event) => onChange(event.target.value.length ? event.target.value : [])}
      />
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          aria-label={`${humanize(field.name)} matches empty text`}
          checked={value === ""}
          onChange={(event) => onChange(event.target.checked ? "" : [], event.target.checked)}
        />
        Match empty text
      </label>
    </div>
  );
}

/** What the action sets: rows of a field, how it gets its value, and the value. */
export function SetRows({
  model,
  rows,
  onChange,
  help,
}: {
  model: ModelIR | undefined;
  rows: SetRow[];
  onChange: (rows: SetRow[]) => void;
  /** The help beside a formula (A 204). */
  help?: React.ReactNode;
}) {
  const fields = settable(model);
  const put = (i: number, row: SetRow) => onChange(rows.map((r, j) => (j === i ? row : r)));
  const fresh = (name: string): SetRow => {
    const how = waysFor(fields.find((f) => f.name === name))[0] ?? "value";
    return { field: name, how, value: firstValue(fields.find((f) => f.name === name)) };
  };
  return (
    <fieldset className="space-y-2" aria-label="It sets">
      {rows.map((row, i) => {
        const field = fields.find((f) => f.name === row.field);
        const ways = waysFor(field);
        return (
          <div
            key={row.field}
            data-set-row={row.field}
            className="space-y-1.5 rounded-md border border-line p-2"
          >
            <div className="flex items-center gap-2">
              <ReferencePicker
                label="Field"
                value={row.field || undefined}
                options={optionsFor(fields, rows, row.field)
                  .filter(([value]) => Boolean(value))
                  .map(([value, label]) => ({ value, label }))}
                onChange={async (value) => {
                  put(i, fresh(String(value ?? "")));
                  return true;
                }}
              />
              <Button
                variant="ghost"
                className="h-7"
                aria-label={`Remove ${humanize(row.field)}`}
                onClick={() => onChange(rows.filter((_, j) => j !== i))}
              >
                ✕
              </Button>
            </div>
            {ways.length > 1 && (
              <fieldset
                aria-label={`How ${humanize(row.field)} is set`}
                className="flex flex-wrap gap-x-3 text-sm"
              >
                {ways.map((w) => (
                  <label key={w} className="flex items-center gap-1.5">
                    <input
                      type="radio"
                      checked={row.how === w}
                      onChange={() =>
                        put(i, { ...row, how: w, value: w === "value" ? firstValue(field) : "" })
                      }
                    />
                    {WAYS[w]}
                  </label>
                ))}
              </fieldset>
            )}
            {row.how === "value" && (
              <SetControl
                field={field}
                value={row.value}
                onChange={(value) => put(i, { ...row, value })}
              />
            )}
            {row.how === "formula" && (
              <div className="flex items-center gap-1.5">
                <Input
                  aria-label={`${humanize(row.field)} formula`}
                  placeholder="e.g. TODAY()"
                  className="flex-1 font-mono text-xs"
                  value={row.value}
                  onChange={(e) => put(i, { ...row, value: e.target.value })}
                />
                {help}
              </div>
            )}
          </div>
        );
      })}
      {fields.some((f) => !rows.some((r) => r.field === f.name)) && (
        <Button
          variant="ghost"
          className="h-7 text-xs"
          onClick={() => {
            const free = fields.find((f) => !rows.some((r) => r.field === f.name));
            if (free) onChange([...rows, fresh(free.name)]);
          }}
        >
          Add a value
        </Button>
      )}
    </fieldset>
  );
}

/** A new value row's start: a choice's first value, yes, or nothing typed. */
export function firstValue(field: Field | undefined): string {
  if (field?.type.kind === "choice") return field.type.values[0] ?? "";
  if (field?.type.kind === "scalar" && field.type.name === "bool") return "true";
  return "";
}

/** The field's own control for a literal: a pick list, yes or no, a date, a number, a text. */
function SetControl({
  field,
  value,
  onChange,
}: {
  field: Field | undefined;
  value: string;
  onChange: (value: string) => void;
}) {
  if (!field) return null;
  const label = `${humanize(field.name)} becomes`;
  if (field.type.kind === "choice")
    return (
      <Select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        options={field.type.values.map((v) => [v, humanize(v)] as [string, string])}
      />
    );
  if (field.type.kind === "scalar" && field.type.name === "bool")
    return (
      <Select
        aria-label={label}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        options={[
          ["true", "yes"],
          ["false", "no"],
        ]}
      />
    );
  const kind =
    field.type.kind === "scalar"
      ? ["int", "decimal", "money"].includes(field.type.name)
        ? "number"
        : field.type.name === "date"
          ? "date"
          : field.type.name === "datetime"
            ? "datetime-local"
            : "text"
      : "text";
  return (
    <Input
      aria-label={label}
      type={kind}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

/**
 * An action's condition or values in Behavior's entry (A 203): its rows, and Change, which sends
 * only that part through setAction; unchanged rows send nothing.
 */
export function ActionRowsEditor({
  part,
  model,
  when,
  set,
  onSave,
  help,
}: {
  part: "when" | "set";
  model: ModelIR | undefined;
  when?: Condition;
  set?: ActionValueIR[];
  onSave: (value: Condition | Record<string, string>) => Promise<boolean>;
  /** The help beside the rows and a formula (A 204). */
  help?: (topic: "condition" | "formula") => React.ReactNode;
}) {
  const [whenRows, setWhenRows] = useState(() => whenRowsOf(when));
  const [setRows, setSetRows] = useState(() => setRowsOf(set));
  const value = part === "when" ? conditionOf(whenRows) : valuesOf(setRows);
  const was = part === "when" ? conditionOf(whenRowsOf(when)) : valuesOf(setRowsOf(set));
  const changed = JSON.stringify(value) !== JSON.stringify(was);
  usePendingEdit(
    changed ||
      (part === "when" ? unfinishedConditions(whenRows, whenRowsOf(when)) : unfinished(setRows)),
  );
  const empty =
    part === "set" ? unfinished(setRows) : unfinishedConditions(whenRows, whenRowsOf(when));
  return (
    <div className="space-y-2">
      {part === "when" ? (
        <>
          {help && <div className="flex justify-end">{help("condition")}</div>}
          <WhenRows model={model} rows={whenRows} onChange={setWhenRows} />
        </>
      ) : (
        <SetRows model={model} rows={setRows} onChange={setSetRows} help={help?.("formula")} />
      )}
      {(changed || empty) && (
        <div className="flex items-center gap-2">
          <Button className="h-7 text-xs" disabled={empty} onClick={() => void onSave(value)}>
            {part === "when" ? "Change the condition" : "Change the values"}
          </Button>
          {empty && (
            <span className="text-xs text-quiet">
              {part === "when"
                ? "Choose a value for each condition, or remove its row."
                : "Fill in each value, or ask for it."}
            </span>
          )}
        </div>
      )}
    </div>
  );
}

/** setAction's or addAction's values as rows: "" or nothing asks, ME() the person, "(" a formula. */
export const setRowsFromArgs = (set: Record<string, unknown> | undefined): SetRow[] =>
  Object.entries(set ?? {}).map(([field, v]) =>
    v === null || v === undefined || v === ""
      ? { field, how: "ask", value: "" }
      : String(v).replace(/\s/g, "") === "ME()"
        ? { field, how: "me", value: "" }
        : typeof v === "string" && v.includes("(")
          ? formulaRow(field, v)
          : { field, how: "value", value: String(v) },
  );

/**
 * A standard action as the creation wizard proposes it (A 203): its condition and values as the
 * same rows, giving back addAction's arguments as edited.
 */
export function ProposedActionRows({
  args,
  model,
  onArgs,
  help,
  onProblem,
}: {
  args: Record<string, unknown>;
  model: ModelIR;
  onArgs: (args: Record<string, unknown>) => void;
  help?: (topic: "condition" | "formula") => React.ReactNode;
  onProblem?: (problem: string | undefined) => void;
}) {
  const [when, setWhen] = useState(() => whenRowsOf(args.when as Condition | undefined));
  const [set, setSet] = useState(() => setRowsFromArgs(args.set as Record<string, unknown>));
  const put = (nextWhen: WhenRow[], nextSet: SetRow[]) => {
    onProblem?.(
      unfinishedConditions(nextWhen, whenRowsOf(args.when as Condition | undefined))
        ? "Choose a value for each condition, or remove its row."
        : unfinished(nextSet)
          ? "Fill in each value, or ask for it."
          : undefined,
    );
    const condition = conditionOf(nextWhen);
    const { when: _, ...rest } = args;
    onArgs({
      ...rest,
      set: valuesOf(nextSet),
      ...(Object.keys(condition).length ? { when: condition } : {}),
    });
  };
  return (
    <div className="space-y-2 rounded-md border border-line bg-panel p-2">
      <p className="text-xs font-medium text-muted">It sets</p>
      <SetRows
        model={model}
        rows={set}
        onChange={(rows) => {
          setSet(rows);
          put(when, rows);
        }}
        help={help?.("formula")}
      />
      <div className="flex items-center justify-between text-xs font-medium text-muted">
        For records with
        {help?.("condition")}
      </div>
      <WhenRows
        model={model}
        rows={when}
        onChange={(rows) => {
          setWhen(rows);
          put(rows, set);
        }}
      />
    </div>
  );
}
