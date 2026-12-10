// A concept's properties (a field's kind, label and name; a page's texts and icon; a model's
// names), each control an operation. One component for both modes: Code mode's details and
// Builder's parts (docs/design/studio-v2.md §5).
import {
  ACCESS_OPERATIONS,
  type AccessOperation,
  type EditableFile,
  type FieldIR,
  formatFormula,
  humanize,
  identifier,
  isUpload,
  type ModelIR,
  modelAccess,
  plural,
  type SpecIR,
} from "@smithable/core";
import { useState } from "react";
import type { Project } from "./api";
import { defaultOf, listOf, type Run, shorthandOf } from "./builder/ChangeForms";
import { SpecPart } from "./builder/SpecForm";
import { PAGE_KINDS } from "./builder/spec-form";
import { useCodeModeOn } from "./code-jump";
import type { Spec } from "./engine";
import { Button, cx, Input, Label, Select } from "./ui";

/** One visible text, saved with setText; empty restores the text Smithable derives. */
function TextSetting({
  label,
  shown = label,
  path,
  current,
  fallback,
  run,
}: {
  label: string;
  /** The words above the box, when they say more than its name. */
  shown?: string;
  path: string[];
  current?: string;
  fallback: string;
  run: Run;
}) {
  const [text, setText] = useState(current ?? "");
  return (
    <form
      className="flex items-end gap-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run("setText", { path, text: text.trim() });
      }}
    >
      <Label text={shown}>
        <Input
          aria-label={label}
          value={text}
          placeholder={fallback}
          onChange={(e) => setText(e.target.value)}
        />
      </Label>
      <Button
        type="submit"
        variant="ghost"
        aria-label={`Save ${label.toLowerCase()}`}
        className="border border-line"
        disabled={text.trim() === (current ?? "")}
      >
        Save
      </Button>
    </form>
  );
}

/**
 * What a kind of record is called, for one and for several, saved as one change that also
 * retitles its list page where it had the old name.
 */
function RecordNames({
  model,
  one,
  several,
  run,
}: {
  model: string;
  one: string;
  several: string;
  run: Run;
}) {
  const [single, setSingle] = useState(one);
  const [many, setMany] = useState(several);
  // The plural follows the name for one until it is typed.
  const [own, setOwn] = useState(false);
  // New names saved (here or elsewhere): shown in place, without making the form again (A 121).
  const [seen, setSeen] = useState(`${one}/${several}`);
  if (`${one}/${several}` !== seen) {
    setSeen(`${one}/${several}`);
    setSingle(one);
    setMany(several);
    setOwn(false);
  }
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void run("nameRecords", { model, one: single.trim(), several: many.trim() });
      }}
    >
      <Label text="Called, for one">
        <Input
          aria-label="Called, for one"
          value={single}
          onChange={(e) => {
            setSingle(e.target.value);
            if (!own) setMany(e.target.value.trim() ? plural(e.target.value.trim()) : "");
          }}
        />
      </Label>
      <Label text="For several">
        <Input
          aria-label="Called, for several"
          value={many}
          onChange={(e) => {
            setMany(e.target.value);
            setOwn(true);
          }}
        />
      </Label>
      <Button
        type="submit"
        variant="ghost"
        className="border border-line"
        disabled={!single.trim() || (single.trim() === one && many.trim() === several)}
      >
        Rename everywhere
      </Button>
    </form>
  );
}

/** Icons a page may have in the menu; "auto" picks one from its records. */
export const ICON_CHOICES = [
  "auto",
  "users",
  "user",
  "file",
  "receipt",
  "cart",
  "package",
  "calendar",
  "layers",
  "book",
  "briefcase",
  "building",
  "chart",
  "clipboard",
  "home",
  "mail",
  "settings",
  "star",
  "tag",
  "truck",
  "list",
];

/** The selected concept's properties, changed with operations (the Photoshop-like panel). */
export function Properties({
  concept,
  spec,
  run,
  onLook,
  files,
}: {
  concept: string;
  spec: Spec;
  run: Run;
  /** The project's files: with them, every setting of the part is under "All settings". */
  files?: Project["files"];
  /** Opens the page's Layout, where its list columns and form fields are set. */
  onLook?: (page?: string) => void;
}) {
  const codeMode = useCodeModeOn();
  const ir = spec.ir;
  const [kind = "", rest = ""] = concept.split(":");
  const [name = "", fieldName] = rest.split(".");
  const [rename, setRename] = useState("");
  if (!ir) return null;
  const heading = <h3 className="text-xs font-semibold text-quiet">Properties</h3>;
  // Every setting of the part, as the spec's form has it (what-it-does.md §5 step 3).
  const all = (path: string[]) =>
    files && <AllSettings files={files} run={run} path={path} ir={ir} />;
  if (kind === "field" && fieldName) {
    const field = ir.models.find((m) => m.name === name)?.fields.find((f) => f.name === fieldName);
    if (!field) return null;
    const to = identifier(rename);
    return (
      <div className="space-y-3 border-b border-line p-3 text-sm">
        {heading}
        {/* What it is, as the spec's form has it: its kind, required and unique through
            changeField (what-it-does.md §5 step 3); the hand-made shape went. */}
        {files && (
          <PartOf
            title="What it is"
            files={files}
            run={run}
            file="smithable.yml"
            path={["models", name, "fields", fieldName]}
            ir={ir}
          />
        )}
        <Listed spec={spec} model={name} field={fieldName} onLook={onLook} />
        {!field.formula && !(field.type.kind === "relation" && field.type.many) && (
          <FieldRules
            ir={ir}
            model={ir.models.find((m) => m.name === name) as ModelIR}
            field={field}
            run={run}
          />
        )}
        {isUpload(field) && <ReviewChip spec={spec} run={run} model={name} field={fieldName} />}
        <TextSetting
          label="Label"
          shown="Label (what people see)"
          path={["models", name, "fields", fieldName, "label"]}
          current={spec.content?.models[name]?.fields[fieldName]?.label}
          fallback={humanize(fieldName)}
          run={run}
        />
        {/* The name in the spec is not what people see (the label is): folded, second, and only
            for developers (T2072). */}
        {codeMode && (
          <details>
            <summary className="cursor-pointer text-xs font-medium text-muted">
              Name in the spec (used in code)
            </summary>
            <form
              className="mt-2 flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (to) void run("renameField", { model: name, from: fieldName, to });
              }}
            >
              <Label
                text={`Rename ${fieldName}`}
                hint={to ? `Will be named ${to}; the data is kept` : "The data is kept"}
              >
                <Input
                  aria-label="Rename"
                  value={rename}
                  onChange={(e) => setRename(e.target.value)}
                />
              </Label>
              <Button type="submit" variant="ghost" className="border border-line" disabled={!to}>
                Rename
              </Button>
            </form>
          </details>
        )}
        <Button
          variant="ghost"
          className="border border-red-200 text-red-700"
          onClick={() => void run("removeField", { model: name, field: fieldName })}
        >
          Remove field
        </Button>
      </div>
    );
  }
  if (kind === "action") {
    const action = ir.actions.find((x) => x.name === name);
    if (!action) return null;
    const texts = spec.content?.actions[name];
    return (
      <div className="space-y-3 border-b border-line p-3 text-sm">
        {heading}
        <TextSetting
          label="Button"
          path={["actions", name, "label"]}
          current={texts?.label}
          fallback={humanize(name)}
          run={run}
        />
        <TextSetting
          label="Help"
          shown="Help: the button's tooltip"
          path={["actions", name, "help"]}
          current={texts?.help}
          fallback="None"
          run={run}
        />
        {/* The intent is for the maker and the model, never shown in the app: it becomes the
            help only when the maker says so. */}
        {action.intent && action.intent !== texts?.help && (
          <div className="space-y-1">
            <p className="text-muted">Its intent: “{action.intent}”</p>
            <Button
              variant="ghost"
              onClick={() =>
                void run("setText", { path: ["actions", name, "help"], text: action.intent })
              }
            >
              Use as the help text
            </Button>
          </div>
        )}
        {all(["actions", name])}
      </div>
    );
  }
  if (kind === "page") {
    const page = ir.pages.find((p) => p.id === name);
    if (!page) return null;
    const pattern = page.pattern;
    return (
      <div className="space-y-3 border-b border-line p-3 text-sm">
        {heading}
        {/* Another kind is another page: its kind is set when it is added, and stays. */}
        <p className="text-muted" data-part="page-kind">
          {"model" in pattern
            ? `${PAGE_KINDS[pattern.kind] ?? humanize(pattern.kind)}: ${humanize(plural(pattern.model))}`
            : (PAGE_KINDS[pattern.kind] ?? humanize(pattern.kind))}
        </p>
        {/* Its texts, its look and what it is, each file's part as the spec's form has it
            (what-it-does.md §5 step 3): the hand-made title, subtitle and icon went. */}
        {files && (
          <>
            <PartOf
              title="Texts"
              files={files}
              run={run}
              file="smithable.content.yml"
              path={["pages", name]}
            />
            <PartOf
              title="Look"
              files={files}
              run={run}
              file="smithable.ux.yml"
              path={["pages", name]}
            />
            <PartOf
              title="What it is"
              files={files}
              run={run}
              file="smithable.yml"
              path={["pages", name]}
            />
          </>
        )}
        {page.pattern.kind === "crud" && (
          <p className="text-muted">
            The columns its list shows and the order of its form are part of the look:
            {onLook ? (
              <>
                {" "}
                <button
                  type="button"
                  className="text-accent hover:underline"
                  onClick={() => onLook(name)}
                >
                  set them in Layout
                </button>
                .
              </>
            ) : (
              " set in the layout."
            )}
          </p>
        )}
        <Button
          variant="ghost"
          className="border border-red-200 text-red-700"
          disabled={ir.pages.length < 2}
          onClick={() => void run("removePage", { page: name })}
        >
          Remove page
        </Button>
      </div>
    );
  }
  if (kind === "model") {
    const texts = spec.content?.models[name];
    return (
      <div className="space-y-3 border-b border-line p-3 text-sm">
        {heading}
        <RecordNames
          key={name}
          model={name}
          one={texts?.label ?? humanize(name)}
          several={
            texts?.pluralLabel ?? (texts?.label ? plural(texts.label) : humanize(plural(name)))
          }
          run={run}
        />
        {files && <WhoCan model={name} spec={spec} files={files} run={run} />}
        {all(["models", name])}
      </div>
    );
  }
  return null;
}

/** One file's part of a concept, open under its heading (a page's texts, its look, what it is). */
function PartOf({
  title,
  files,
  run,
  file,
  path,
  ir,
}: {
  title: string;
  files: Project["files"];
  run: Run;
  file: EditableFile;
  path: string[];
  ir?: SpecIR;
}) {
  return (
    <section aria-label={title} className="space-y-1">
      <h4 className="text-xs font-semibold text-quiet">{title}</h4>
      <SpecPart files={files} run={run} file={file} path={path} ir={ir} />
    </section>
  );
}

/** A part's every setting, folded; drawn only once opened. */
function AllSettings({
  files,
  run,
  path,
  ir,
}: {
  files: Project["files"];
  run: Run;
  path: string[];
  ir?: SpecIR;
}) {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer text-xs font-medium text-muted">All settings</summary>
      {open && (
        <div className="mt-2">
          <SpecPart files={files} run={run} path={path} ir={ir} />
        </div>
      )}
    </details>
  );
}

/**
 * A picture or file field held for review before others see it (docs/design/file-review.md):
 * one chip that adds the field to its model's review, or takes it out (setReview).
 */
function ReviewChip({
  spec,
  run,
  model,
  field,
}: {
  spec: Spec;
  run: Run;
  model: string;
  field: string;
}) {
  const reviewed = spec.ir?.models.find((m) => m.name === model)?.review ?? [];
  const on = reviewed.includes(field);
  const next = on ? reviewed.filter((f) => f !== field) : [...reviewed, field];
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={() => void run("setReview", { model, fields: next.length ? next : ["none"] })}
      className={cx(
        "h-6 rounded-full border px-2 text-xs",
        on ? "border-accent bg-accent-soft text-accent" : "border-line text-muted",
      )}
    >
      Reviewed before others see it
    </button>
  );
}

const ACCESS_WORDS: Record<AccessOperation, string> = {
  read: "See",
  create: "Add",
  write: "Change",
  delete: "Delete",
};

/**
 * Who may do what with a model's records: a line per operation naming the roles that may for
 * everyone's (the record rule and admins stay as they are), and under it the roles as the spec's
 * form has them, where a grant is changed through grant (what-it-does.md §5 step 3).
 */
function WhoCan({
  model,
  spec,
  files,
  run,
}: {
  model: string;
  spec: Spec;
  files: Project["files"];
  run: Run;
}) {
  const found = spec.ir?.models.find((m) => m.name === model);
  const auth = spec.auth;
  if (!found || !auth || auth.signIn === "none") return null;
  const allowed = modelAccess(found, auth);
  return (
    <section aria-label="Who can" className="space-y-1">
      <h4 className="text-xs font-semibold text-quiet">Who can</h4>
      <p className="text-xs text-quiet">
        {auth.defaultAccess === "shared"
          ? "Everyone sees all records and changes and deletes their own. Admins always may."
          : "Everyone sees, changes and deletes their own records. Admins always may."}
      </p>
      <ul className="text-xs text-muted" data-part="who-can">
        {ACCESS_OPERATIONS.map((op) => {
          const roles = allowed[op].roles.filter((r) => r !== "admin");
          return (
            <li key={op}>
              <span className="inline-block w-14">{ACCESS_WORDS[op]}</span>
              {roles.length ? roles.join(", ") : "only their own"}
              {allowed.read.public && op === "read" ? ", and visitors" : ""}
            </li>
          );
        })}
      </ul>
      <SpecPart files={files} run={run} file="smithable.auth.yml" path={["roles"]} />
    </section>
  );
}

/** Whether a field is a column of its list, and a switch to show or hide it there. */
/**
 * A field's rules on the record (record-rules.md): filled by the app, when it can be changed and
 * when it is required, each a setFieldRules. A condition is one choice or yes/no field's value.
 */
function FieldRules({
  ir,
  model,
  field,
  run,
}: {
  ir: SpecIR;
  model: ModelIR;
  field: FieldIR;
  run: Run;
}) {
  const set = (args: Record<string, unknown>) =>
    void run("setFieldRules", { model: model.name, field: field.name, ...args });
  const fields = model.fields.filter(
    (f) =>
      f.name !== field.name &&
      !f.formula &&
      (f.type.kind === "choice" || (f.type.kind === "scalar" && f.type.name === "bool")),
  );
  const lock = field.locked === true ? "once" : field.locked ? "when" : "always";
  return (
    <fieldset className="space-y-2">
      <legend className="text-xs font-semibold text-quiet">Rules</legend>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={Boolean(field.byApp)}
          onChange={(e) => set({ by: e.target.checked ? "app" : "" })}
        />
        Filled by the app, not in the form
      </label>
      {field.byApp && <FilledBy ir={ir} model={model} field={field} />}
      {defaultable(field) && (
        <DefaultBox
          key={`${model.name}.${field.name}=${defaultOf(field)}`}
          model={model}
          field={field}
          run={run}
        />
      )}
      <Label text="Can be changed">
        <Select
          aria-label="Can be changed"
          value={lock}
          onChange={(e) => {
            if (e.target.value === "always") set({ locked: {}, once: false });
            if (e.target.value === "once") set({ once: true });
          }}
          options={[
            ["always", "Always"],
            ["once", "Never, once it is made"],
            ...(lock === "when"
              ? [["when", "Not while a condition holds"] as [string, string]]
              : []),
          ]}
        />
      </Label>
      {fields.length > 0 && (
        <ConditionPicker
          label="Not while"
          fields={fields}
          current={field.locked === true ? undefined : field.locked}
          onPick={(condition) => set({ locked: condition })}
        />
      )}
      {fields.length > 0 && !field.required && (
        <ConditionPicker
          label="Required while"
          fields={fields}
          current={field.requiredWhen}
          onPick={(condition) => set({ required: condition })}
        />
      )}
    </fieldset>
  );
}

/**
 * Where a field the app fills gets its value (record-rules.md §1): its default, the actions and
 * incoming entries that set it, or custom code; the default can be set here.
 */
export function fillSources(ir: SpecIR, model: string, field: FieldIR): string[] {
  const sources: string[] = [];
  if (field.sequence) sources.push("the next number after the highest");
  if (field.defaultMe) sources.push("who makes the record");
  else if (field.defaultFormula)
    sources.push(`the formula ${formatFormula(field.defaultFormula)}, when the record is made`);
  else if (field.default !== undefined) sources.push(`its default, ${String(field.default)}`);
  const sets = (values: { field: string }[] | undefined) =>
    (values ?? []).some((v) => v.field === field.name);
  for (const a of ir.actions) {
    if (a.custom) continue;
    if (
      (a.on === model && (sets(a.set) || sets(a.copy))) ||
      a.add?.some((x) => x.model === model && sets(x.values))
    )
      sources.push(`set by the action ${humanize(a.name)}`);
  }
  for (const entry of ir.incoming) {
    const mail = (m?: Record<string, string | undefined>) =>
      Object.values(m ?? {}).includes(field.name);
    if (
      (entry.create === model && (sets(entry.set) || mail(entry.mail))) ||
      (entry.reply?.create === model && (sets(entry.reply.set) || mail(entry.reply.mail)))
    )
      sources.push(`set by the incoming entry ${humanize(entry.name)}`);
  }
  return sources;
}

function FilledBy({ ir, model, field }: { ir: SpecIR; model: ModelIR; field: FieldIR }) {
  const sources = fillSources(ir, model.name, field);
  return (
    <p data-part="filled-by" className="rounded-md bg-subtle p-2 text-xs">
      {sources.length
        ? `Its value comes from ${sources.join("; ")}.`
        : `Nothing gives it a value yet: ${defaultable(field) ? "give it a default below, " : ""}let an action set it, or let a step made for this app fill it.`}
    </p>
  );
}

/** A plain value (not a link, a choice, a counter or a stored file) can have a default. */
export function defaultable(field: FieldIR): boolean {
  return field.type.kind === "scalar" && !field.sequence && !field.formula && !isUpload(field);
}

/** The type a Default box sends: the field's shorthand with the new default, or none. */
export function withDefault(field: FieldIR, value: string): string {
  const bare = shorthandOf({
    ...field,
    default: undefined,
    defaultFormula: undefined,
    defaultMe: undefined,
  });
  return value.trim() ? `${bare} = ${value.trim()}` : bare;
}

/** A field's default, shown and changed through changeField; TODAY() is offered for a date. */
function DefaultBox({ model, field, run }: { model: ModelIR; field: FieldIR; run: Run }) {
  const [value, setValue] = useState(defaultOf(field));
  const dated = field.type.kind === "scalar" && ["date", "datetime"].includes(field.type.name);
  return (
    <form
      className="space-y-1 text-xs"
      onSubmit={(e) => {
        e.preventDefault();
        void run("changeField", {
          model: model.name,
          field: field.name,
          type: withDefault(field, value),
        });
      }}
    >
      <div className="flex items-end gap-2">
        <Label text="Default">
          <Input aria-label="Default" value={value} onChange={(e) => setValue(e.target.value)} />
        </Label>
        <Button type="submit" variant="ghost" className="border border-line">
          Set
        </Button>
      </div>
      {dated && (
        <p className="text-quiet">
          TODAY() gives the day the record is made; empty means no default.
        </p>
      )}
    </form>
  );
}

/** A condition as one field and its value, picked and applied; Clear removes it. */
function ConditionPicker({
  label,
  fields,
  current,
  onPick,
}: {
  label: string;
  fields: FieldIR[];
  current?: Record<string, string | boolean | string[]>;
  onPick: (condition: Record<string, string>) => void;
}) {
  const [name, setName] = useState(Object.keys(current ?? {})[0] ?? fields[0]?.name ?? "");
  const chosen = fields.find((f) => f.name === name);
  const values =
    chosen?.type.kind === "choice" ? chosen.type.values : chosen ? ["true", "false"] : [];
  const [value, setValue] = useState(
    String([Object.values(current ?? {})[0]].flat()[0] ?? values[0] ?? ""),
  );
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Label text={label}>
        <Select
          aria-label={`${label}: field`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          options={fields.map((f) => [f.name, humanize(f.name)])}
        />
      </Label>
      <Select
        aria-label={`${label}: value`}
        value={value}
        onChange={(e) => setValue(e.target.value)}
        options={values.map((v) => [v, v === "true" ? "Yes" : v === "false" ? "No" : humanize(v)])}
      />
      <Button
        variant="ghost"
        className="border border-line"
        onClick={() => onPick({ [name]: value })}
      >
        Set
      </Button>
      {current && (
        <Button variant="ghost" onClick={() => onPick({})}>
          Clear
        </Button>
      )}
    </div>
  );
}

/**
 * Whether a field is a column of its records' list, as a pointer to where the columns are set
 * (the page's look, which offers only the model's fields): never a second control for them.
 */
function Listed({
  spec,
  model,
  field,
  onLook,
}: {
  spec: Spec;
  model: string;
  field: string;
  onLook?: (page?: string) => void;
}) {
  const list = listOf(spec, model);
  if (!list) return null;
  const page = spec.content?.pages[list.page]?.title ?? humanize(list.page);
  return (
    <p className="text-xs text-muted" data-part="listed">
      {list.columns.includes(field) ? `Shown in listings on ${page}` : `Not in listings on ${page}`}
      {" · "}
      {onLook ? (
        <button
          type="button"
          className="text-accent hover:underline"
          onClick={() => onLook(list.page)}
        >
          its columns are set in Layout
        </button>
      ) : (
        "its columns are set in the layout"
      )}
    </p>
  );
}
