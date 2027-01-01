// Smithable app kit: the input control for one field, chosen by its kind.
import { Button } from "#/components/ui/button";
import { Checkbox, Input, NativeSelect, Textarea } from "#/components/ui/input";
import { Combobox } from "./Combobox";
import { fromInput, instantText, readNumber, toInput } from "./format";
import type { FieldUi, Options } from "./model";
import { w } from "./words";

interface FieldInputProps {
  field: FieldUi;
  id: string;
  value: string | boolean;
  invalid: boolean;
  /** Told to screen readers: the form asks for a value here, always or as it is filled in now. */
  required?: boolean;
  /** Ids of the field's help and error text. */
  describedBy?: string;
  /** Choices for reference fields. */
  options?: Options;
  /** The record being edited, when it exists (a picture shows from its address). */
  record?: number;
  /** The app's currency (EUR), shown beside an amount of money. */
  currency?: string;
  /** The form's inputs, and setting another field, for a control that depends on them. */
  values?: Record<string, string | boolean>;
  set?: (name: string, value: string) => void;
  working?: (on: boolean) => void;
  timeZone?: string;
  /** What the form's last save was refused with, and what this field held in it. */
  refused?: unknown;
  sent?: string | boolean;
  /** What the browser may offer of the person's own details, in a plain input. */
  autoComplete?: string;
  onChange: (value: string | boolean) => void;
}

const inputTypes: Partial<Record<FieldUi["kind"], string>> = {
  email: "email",
  phone: "tel",
  url: "url",
  date: "date",
  datetime: "datetime-local",
};

export function FieldInput({
  field,
  id,
  value,
  invalid,
  required,
  describedBy,
  options,
  record,
  currency,
  values,
  set,
  working,
  timeZone,
  refused,
  sent,
  autoComplete,
  onChange,
}: FieldInputProps) {
  const skipped = field.kind === "datetime" ? skippedTime(field, value, timeZone) : undefined;
  const common = {
    id,
    name: field.name,
    "data-part": "input",
    "data-field": field.name,
    "aria-invalid": invalid || undefined,
    "aria-required": required || undefined,
    "aria-describedby":
      [
        describedBy,
        field.kind === "money" && currency && `${id}-currency`,
        skipped && `${id}-skipped`,
      ]
        .filter(Boolean)
        .join(" ") || undefined,
  };
  if (field.kind === "bool" && field.control === "radio") {
    return (
      <Radios
        {...common}
        value={value === true ? "yes" : value === false ? "no" : ""}
        choices={[
          { value: "yes", label: w.yes },
          { value: "no", label: w.no },
        ]}
        onChange={(v) => onChange(v === "yes")}
      />
    );
  }
  if (field.kind === "bool") {
    // On a touch screen the box is small to aim at: a frame around it is the target, 44 by 44,
    // giving back on its right what it adds there, so the field's words stay where they were.
    return (
      <label
        htmlFor={id}
        className="inline-flex shrink-0 items-center pointer-coarse:-mr-6 pointer-coarse:size-11"
      >
        <Checkbox
          {...common}
          role={field.control === "switch" ? "switch" : undefined}
          checked={value === true}
          onChange={(e) => onChange(e.target.checked)}
        />
      </label>
    );
  }
  const text = typeof value === "string" ? value : "";
  // A value the record holds that is no choice now (one renamed in the spec by hand) is shown as it
  // is stored: a list without it would show its first choice as the record's.
  const choices =
    !text || field.choices?.some((c) => c.value === text)
      ? field.choices
      : [{ value: text, label: text }, ...(field.choices ?? [])];
  if (field.input) {
    const Control = field.input;
    return (
      <Control
        {...common}
        value={text}
        record={record}
        values={values}
        set={set}
        working={working}
        timeZone={timeZone}
        refused={refused}
        sent={sent}
        onChange={onChange}
      />
    );
  }
  if (field.kind === "text" || field.kind === "markdown" || field.control === "textarea") {
    return <Textarea {...common} value={text} onChange={(e) => onChange(e.target.value)} />;
  }
  // A number as a slider (the value shown beside it) or a stepper.
  if (field.control === "slider" && field.min !== undefined && field.max !== undefined) {
    const step = field.kind === "int" ? 1 : Math.max((field.max - field.min) / 100, 0.01);
    return (
      <div className="flex items-center gap-3" data-part="slider">
        <input
          {...common}
          type="range"
          min={field.min}
          max={field.max}
          step={step}
          value={text === "" || Number.isNaN(readNumber(text)) ? field.min : readNumber(text)}
          // With no value it stands at its lowest: said, as the dash beside it is seen.
          aria-valuetext={text === "" ? w.orderEmpty : undefined}
          onChange={(e) => onChange(e.target.value)}
          className="h-6 grow accent-primary pointer-coarse:h-11"
        />
        <output htmlFor={id} className="min-w-12 text-right text-sm tabular-nums">
          {text === "" ? "—" : text}
        </output>
      </div>
    );
  }
  if (field.control === "stepper") {
    // Read by the app's decimal mark (formats.md §4); a number input takes a point.
    const read = readNumber(text);
    const n = text === "" || Number.isNaN(read) ? undefined : read;
    const step = (by: number) => {
      const next = (n ?? field.min ?? 0) + by;
      if (field.min !== undefined && next < field.min) return;
      if (field.max !== undefined && next > field.max) return;
      onChange(String(next));
    };
    // Each button is named with its field, "Less Seats", by the id each form gives the label.
    return (
      <div className="flex items-center gap-2" data-part="stepper">
        <Button
          id={`${id}-less`}
          type="button"
          variant="outline"
          size="icon"
          aria-label={w.less}
          aria-labelledby={`${id}-less ${id}-label`}
          onClick={() => step(-1)}
        >
          −
        </Button>
        <Input
          {...common}
          type="number"
          inputMode="numeric"
          min={field.min}
          max={field.max}
          value={n === undefined ? "" : String(n)}
          onChange={(e) => onChange(e.target.value)}
          className="w-24 text-center"
        />
        <Button
          id={`${id}-more`}
          type="button"
          variant="outline"
          size="icon"
          aria-label={w.more}
          aria-labelledby={`${id}-more ${id}-label`}
          onClick={() => step(1)}
        >
          +
        </Button>
      </div>
    );
  }
  if (field.control === "radio" && choices) {
    return (
      <Radios
        {...common}
        value={text}
        choices={choices}
        required={field.required}
        onChange={onChange}
      />
    );
  }
  const loaded = options?.[field.name];
  const offered = Array.isArray(loaded) ? loaded : (loaded?.rows ?? []);
  const remote = loaded && !Array.isArray(loaded) && loaded.search ? loaded : undefined;
  // A record chosen before may be one this person may not read: the field says it is set, not empty.
  const records =
    text &&
    loaded &&
    (!remote || String(remote.id) === text) &&
    !offered.some((o) => String(o.value) === text)
      ? [{ value: text, label: w.setNotShown }, ...offered]
      : offered;
  if (
    !remote &&
    (field.kind === "relation" || field.kind === "user") &&
    field.control === "select"
  ) {
    return (
      <NativeSelect {...common} value={text} onChange={(e) => onChange(e.target.value)}>
        {!field.required && <option value="">—</option>}
        {records.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </NativeSelect>
    );
  }
  if (field.kind === "relation" || field.kind === "user") {
    return (
      <Combobox
        id={id}
        value={text}
        options={records}
        search={remote && (async (text) => (await remote.find({ text: text.slice(0, 100) })).rows)}
        resolve={
          remote &&
          (async (id) => {
            // The set can shrink below the threshold while the form is open.
            const { rows } = await remote.find({ id: Number(id) });
            return rows.find((row) => String(row.value) === id)?.label ?? w.setNotShown;
          })
        }
        required={field.required}
        invalid={invalid}
        aria-required={common["aria-required"]}
        describedBy={describedBy}
        onChange={onChange}
      />
    );
  }
  if (field.kind === "choice") {
    return (
      <NativeSelect {...common} value={text} onChange={(e) => onChange(e.target.value)}>
        {!field.required && <option value="">—</option>}
        {choices?.map((choice) => (
          <option key={choice.value} value={choice.value}>
            {choice.label}
          </option>
        ))}
      </NativeSelect>
    );
  }
  const numeric = field.kind === "int" || field.kind === "decimal" || field.kind === "money";
  const input = (
    <Input
      {...common}
      type={inputTypes[field.kind] ?? "text"}
      min={field.earliest && String(toInput(field, field.earliest, timeZone))}
      inputMode={numeric ? (field.kind === "int" ? "numeric" : "decimal") : undefined}
      value={text}
      autoComplete={autoComplete}
      onChange={(e) => onChange(e.target.value)}
    />
  );
  if (skipped)
    return (
      <>
        {input}
        <p id={`${id}-skipped`} role="status" className="text-sm text-muted-foreground">
          {w.timeSkipped(instantText(skipped, timeZone))}
        </p>
      </>
    );
  // An amount says its currency, as lists and dashboards do; the app has one (app.currency).
  if (field.kind !== "money" || !currency) return input;
  return (
    <div data-part="amount" className="flex items-center gap-2">
      {input}
      <span id={`${id}-currency`} className="shrink-0 text-sm text-muted-foreground">
        {currency}
      </span>
    </div>
  );
}

/** The time saved for one that does not exist, which the change to summer time skips. */
function skippedTime(field: FieldUi, value: string | boolean, timeZone?: string) {
  // Whole, not a year still being typed (0202).
  if (typeof value !== "string" || !/^[12]\d{3}-\d\d-\d\dT\d\d:\d\d$/.test(value)) return undefined;
  const taken = fromInput(field, value, timeZone) as Date;
  return toInput(field, taken, timeZone) === value ? undefined : taken;
}

/** A choice as radio buttons: a small choice reads at a glance. */
function Radios({
  id,
  name,
  value,
  choices,
  required,
  onChange,
  ...aria
}: {
  id: string;
  name: string;
  value: string;
  choices: { value: string; label: string }[];
  required?: boolean;
  onChange: (value: string) => void;
  "aria-invalid"?: boolean;
  "aria-required"?: boolean;
  "aria-describedby"?: string;
}) {
  return (
    <div
      role="radiogroup"
      id={id}
      // A label names only form controls: the group takes its name from the field's label, whose
      // id each form gives as <id>-label.
      aria-labelledby={`${id}-label`}
      {...aria}
      className="flex flex-wrap gap-x-5 gap-y-2"
      data-part="radios"
    >
      {choices.map((choice) => (
        <label key={choice.value} className="flex min-h-11 items-center gap-2 text-sm lg:min-h-0">
          <input
            type="radio"
            name={name}
            value={choice.value}
            checked={value === choice.value}
            required={required}
            onChange={() => onChange(choice.value)}
            className="size-4 accent-primary"
          />
          {choice.label}
        </label>
      ))}
    </div>
  );
}
