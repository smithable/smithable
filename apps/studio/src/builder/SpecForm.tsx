// "What it does" from the spec (docs/design/what-it-does.md §2, step 2): every file's every key
// as its control, labelled by the schema, showing the value written and changing it. A change is
// one operation: editSpec with the key's path (the specific operations come per key next), so
// it is checked as a whole, refused in the validator's words, and taken back by undo.
import {
  COMPANION_SCHEMAS,
  type EditableFile,
  humanize,
  type JsonSchema,
  type SpecIR,
  validateAuth,
  writtenLink,
} from "@smithable/core";
import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import "yaml";
import type { Project } from "../api";
import { HelpMark, type HelpTopic } from "../help";
import { cx } from "../ui";
import { CopyPicker, MergePicker, SplitPicker } from "./action-pickers";
import { ActionRowsEditor } from "./action-rows";
import { AreaIcon } from "./areas";
import { FieldShapeForm, type Run } from "./ChangeForms";
import { ConditionRows } from "./ConditionRows";
import { conditionContext, conditionTreeReady } from "./condition-paths";
import { DateSetting } from "./DateExpression";
import { dateControl, dateTreeReady } from "./date-expression";
import { KeepRule } from "./KeepRule";
import { NumberBox } from "./NumberBox";
import { openWhen, settleOpen } from "./open-when";
import { usePendingEdit } from "./pending-edit";
import { ReferencePicker } from "./ReferencePicker";
import { type CreateReference, ReferenceCreation } from "./reference-creation";
import { sampleRecordsOf } from "./sample-records";

export type { CreateReference } from "./reference-creation";

import { useCodeModeOn } from "../code-jump";
import { AddEntry } from "./AddEntry";
import { Chips } from "./Chips";
import { ReferenceKeyAdd } from "./ReferenceKeyAdd";
import { Rename } from "./Rename";
import {
  referenceAt,
  referenceControl,
  referenceGroup,
  referenceKeys,
  referenceReady,
  referenceWith,
} from "./reference-paths";
import { referenceVariant } from "./reference-variant";
import {
  alternativeFor,
  CREATE_WORDS,
  controlOf,
  finiteAlternatives,
  isRuleList,
  kindLabel,
  labelOf,
  numberLimits,
  PAGE_KINDS,
  pathLabel,
  semanticDraftReady,
  shortLabel,
  wordOrList,
} from "./spec-form";
import { choicesOf, type Path, read, renamerOf, writeKey } from "./spec-keys";
import { narrowedOf } from "./spec-narrowed";
import { schemaAt, specSchema } from "./spec-schema";
import { box, TextBox } from "./TextBox";
import { TimerForm } from "./TimerForm";
import { actionsKeyQuestion } from "./who-can";

const FILES: [Exclude<keyof Project["files"], "translations">, EditableFile, string][] = [
  ["spec", "smithable.yml", "What the app does"],
  ["auth", "smithable.auth.yml", "Sign-in and access"],
  ["ux", "smithable.ux.yml", "The look"],
  ["content", "smithable.content.yml", "The texts"],
  ["context", "smithable.context.yml", "How it is built"],
];

const References = createContext<
  | {
      document: unknown;
      ir: SpecIR;
      auth?: ReturnType<typeof validateAuth>["auth"];
      create?: CreateReference;
    }
  | undefined
>(undefined);

/** Writes a part of the file being shown: its path and the new value (undefined takes it away). */
const Writer = createContext<
  (path: Path, value: unknown, onRead?: (read: number) => void) => Promise<boolean>
>(async () => false);
const InDraft = createContext(false);
/** What is said below a saved part's own draft: a deadline's rule to keep (keep-checking.md §2). */
const Below = createContext<(path: Path) => React.ReactNode>(() => undefined);
/**
 * A field's type (its short form, or type: in its long form) as the field's own control: the
 * kind, required, unique, a choice's values, through changeField. Undefined for any other key,
 * a calculated field and a list of related records, which keep the plain text.
 */
const Shape = createContext<(path: Path, value?: unknown) => React.ReactNode>(() => undefined);
const Omitted = createContext<string[]>([]);
const shapeOf =
  (run: Run, file: EditableFile, ir: SpecIR | undefined, samples: Record<string, string>) =>
  (path: Path, value?: unknown) => {
    const [first, model, third, name, key] = path;
    if (file === "smithable.yml" && ir && first === "timers" && path.length === 2) {
      const timer = ir.timers.find((item) => item.name === model);
      if (timer) return <TimerForm key={JSON.stringify(value)} timer={timer} ir={ir} run={run} />;
    }
    // A standard action's condition and values as rows of controls (A 203), in place of its
    // settings as text; a merge, split, copy or custom action keeps the text for now.
    if (file === "smithable.yml" && ir && first === "actions" && path.length === 2) {
      const action = ir.actions.find((a) => a.name === model);
      if (!action || action.custom) return undefined;
      const on = ir.models.find((m) => m.name === action.on);
      // A merge, a split and a copy: their own pickers, each key written at its path as the spec has
      // it (A 206); editSpec adds a key the action has not written yet, its comments kept.
      const written = (value && typeof value === "object" ? value : {}) as Record<string, unknown>;
      // Taking away a key the action never wrote is nothing to do.
      const write = (key: string, next: unknown) =>
        next === undefined && !(key in written)
          ? Promise.resolve(true)
          : run("editSpec", {
              file: "smithable.yml",
              path: ["actions", String(model), key],
              value: next === undefined ? null : next,
            });
      const intro = (
        <p className="text-xs text-muted">
          On each {humanize(action.on).toLowerCase()}
          {action.intent ? `: ${action.intent}` : ""}
        </p>
      );
      if (action.merge)
        return (
          <div className="space-y-3">
            {intro}
            <MergePicker
              key={JSON.stringify(action.merge.fields)}
              model={on}
              into={action.merge.into}
              fields={action.merge.fields}
              write={write}
            />
          </div>
        );
      if (action.split)
        return (
          <div className="space-y-3">
            {intro}
            <SplitPicker
              key={JSON.stringify(action.split)}
              model={on}
              move={action.split.move}
              copy={action.split.copy}
              write={write}
            />
          </div>
        );
      if (action.copy)
        return (
          <div className="space-y-3">
            {intro}
            <CopyPicker
              key={JSON.stringify(action.copy)}
              model={on}
              copy={action.copy}
              lists={action.with ?? []}
              write={write}
              help={<HelpMark topic="formula" />}
            />
          </div>
        );
      // What the rows do not hold (who sees it, its add, its look…), shown as written.
      const { on: _on, when: _when, set: _set, intent: _intent, ...rest } = written;
      const rulesSchema = schemaAt(specSchema(), { actions: { [String(model)]: written } }, [
        "actions",
        String(model),
        "rules",
      ]);
      if (rulesSchema) delete rest.rules;
      const save = (part: "when" | "set") => (value: unknown) =>
        run("setAction", { action: String(model), [part]: value });
      const help = (topic: "condition" | "formula") => <HelpMark topic={topic} />;
      return (
        <div className="space-y-3">
          <p className="text-xs text-muted">
            On each {humanize(action.on).toLowerCase()}
            {action.intent ? `: ${action.intent}` : ""}
          </p>
          <div className="space-y-1">
            <p className="text-xs font-medium">It sets</p>
            <ActionRowsEditor
              // Each part made anew when it changes in the file, so the other keeps what is typed.
              key={`set:${JSON.stringify(action.set)}`}
              part="set"
              model={on}
              set={action.set}
              onSave={save("set")}
              help={help}
            />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-medium">For records with</p>
            <ActionRowsEditor
              key={`when:${JSON.stringify(action.when ?? null)}`}
              part="when"
              model={on}
              {...(action.when ? { when: action.when } : {})}
              onSave={save("when")}
              help={help}
            />
          </div>
          {rulesSchema && (
            <div className="space-y-1" data-key="rules">
              <p className="text-xs font-medium">Rules</p>
              <Value
                schema={rulesSchema}
                value={written.rules}
                path={["actions", String(model), "rules"]}
              />
            </div>
          )}
          {Object.keys(rest).length > 0 && (
            <code className="block text-xs text-quiet">{JSON.stringify(rest)}</code>
          )}
        </div>
      );
    }
    if (file !== "smithable.yml" || !ir || first !== "models" || third !== "fields")
      return undefined;
    if (!(path.length === 4 || (path.length === 5 && key === "type"))) return undefined;
    const on = ir.models.find((m) => m.name === model);
    const field = on?.fields.find((f) => f.name === name);
    if (!field || field.formula || (field.type.kind === "relation" && field.type.many))
      return undefined;
    return (
      <FieldShapeForm
        key={`${String(model)}.${String(name)}`}
        field={field}
        models={ir.models.map((m) => m.name)}
        // A sample record that names its owner (`owner: Maja`) has a value in the owner's field.
        samples={sampleRecordsOf(samples, String(model)).filter(
          (row) => on?.ownedBy !== name || !row.owner,
        )}
        run={(type, renames, forSamples) =>
          run("changeField", {
            model: String(model),
            field: String(name),
            type,
            ...(renames.length ? { renames } : {}),
            ...(forSamples ? { samples: forSamples } : {}),
          })
        }
        rule={(unique) =>
          run("setFieldRules", { model: String(model), field: String(name), unique })
        }
      />
    );
  };

/** Renames the entry at a path through its operation; undefined where there is none. */
const Renamer = createContext<(path: Path) => ((to: string) => Promise<boolean>) | undefined>(
  () => undefined,
);
/** The names a list at a path offers (a role's pages, kinds of record, actions); none for most. */
const Choices = createContext<(path: Path) => string[]>(() => []);
/** A fixed choice's values at a path, narrowed by the file around it (a chart's view). */
const Narrowed = createContext<(path: Path, values: string[]) => string[]>((_, values) => values);

/** An area's own way of adding (the creation wizard), by its path; the plain name box for most. */
const Adder = createContext<(path: Path) => React.ReactNode>(() => undefined);
/** Entries with a dedicated editor beside the form. */
const OmitEntry = createContext<(path: Path) => boolean>(() => false);
/** What an entry can do beyond its settings (EntryTools.tsx), by its path; nothing for most. */
const Tools = createContext<(path: Path) => React.ReactNode>(() => undefined);

/** The part asked to be shown (a kind of record, a field picked in the preview): open down to it. */
const Opened = createContext<Path | undefined>(undefined);
/** The project and file whose entries these are: how an entry was left belongs to them alone. */
const OpenScope = createContext("");

/**
 * The spec's files as a form from their schemas. `parts` are the files shown: Behavior shows
 * the spec, Content the content file (docs/design/studio-v3.md §1, §5); `open` opens the form
 * down to one part.
 */
/** The companion files' format version keys, never shown in a form. */
const COMPANION_VERSIONS = ["smithableAuth", "smithableUx", "smithableContent", "smithableContext"];

export function SpecForm({
  files,
  run,
  ir,
  hosted = false,
  parts = ["spec"],
  open,
  scope = "",
  tools,
  adder,
  omit = [],
  omitEntry,
  createReference,
  samples = {},
  ruleStatus,
}: {
  files: Project["files"];
  run: Run;
  ir?: SpecIR;
  /** On the hosted service. */
  hosted?: boolean | undefined;
  parts?: Exclude<keyof Project["files"], "translations">[];
  open?: Path;
  /** The project, so an entry's state is never carried into another one. */
  scope?: string;
  /** What an entry can do beyond its settings (an import, a page's own code). */
  tools?: (path: Path) => React.ReactNode;
  /** An area's own way of adding instead of the name box (the creation wizard). */
  adder?: (path: Path) => React.ReactNode;
  /** Root settings that have a dedicated control beside this form. */
  omit?: string[];
  omitEntry?: (path: Path) => boolean;
  createReference?: CreateReference;
  /** Each model's sample records file (samples/<Model>.yml), as text. */
  samples?: Record<string, string>;
  /** Each rule's status as the server found it, and the words for it. */
  ruleStatus?: RuleStatuses | undefined;
}) {
  const hostedCreation = useContext(ReferenceCreation);
  // The entries rebuilt in this commit have taken over how the old ones were left.
  // Only this form's own: a sibling form rebuilt in the same commit may not have attached yet.
  useLayoutEffect(() => settleOpen(`${scope}:`));
  const create = createReference ?? hostedCreation;
  const codeMode = useCodeModeOn();
  const schemas = useMemo(
    () => ({ "smithable.yml": specSchema(), ...COMPANION_SCHEMAS }) as Record<string, JsonSchema>,
    [],
  );
  return (
    <div className="space-y-6 p-4 text-sm">
      {FILES.map(([key, file, title]) => {
        const schema = schemas[file];
        if (!schema || !parts.includes(key) || (key !== "spec" && files[key] === undefined))
          return null;
        const write = async (path: Path, value: unknown, onRead?: (read: number) => void) => {
          const question =
            file === "smithable.auth.yml" && ir && actionsKeyQuestion(ir, files.auth, path, value);
          if (question && !confirm(question)) return false;
          return writeKey(run, file, path, value, read(files[key]), onRead);
        };
        return (
          <section key={file} aria-label={title}>
            <h2 className="mb-2 border-b border-line pb-1 text-xs font-semibold tracking-wide text-quiet uppercase">
              {title} {codeMode && <span className="font-normal normal-case">({file})</span>}
            </h2>
            <Writer.Provider value={write}>
              <Choices.Provider value={choicesOf(files, file)}>
                <Narrowed.Provider value={narrowedOf(files, file)}>
                  <Renamer.Provider value={renamerOf(run, file)}>
                    <Shape.Provider value={shapeOf(run, file, ir, samples)}>
                      <Opened.Provider value={open}>
                        <OpenScope.Provider value={`${scope}:${file}`}>
                          <Tools.Provider value={tools ?? (() => undefined)}>
                            <Adder.Provider value={adder ?? (() => undefined)}>
                              <Omitted.Provider value={omit}>
                                <References.Provider
                                  value={
                                    file === "smithable.yml" && ir
                                      ? {
                                          document: read(files[key]),
                                          ir,
                                          auth: validateAuth(
                                            {
                                              path: "smithable.auth.yml",
                                              text: files.auth ?? "smithableAuth: 0.1\n",
                                            },
                                            ir,
                                          ).auth,
                                          create,
                                        }
                                      : undefined
                                  }
                                >
                                  <OmitEntry.Provider value={omitEntry ?? (() => false)}>
                                    <Below.Provider value={belowOf(run, files, ir, hosted)}>
                                      <Statuses.Provider
                                        value={file === "smithable.yml" ? ruleStatus : undefined}
                                      >
                                        <Value schema={schema} value={read(files[key])} path={[]} />
                                      </Statuses.Provider>
                                    </Below.Provider>
                                  </OmitEntry.Provider>
                                </References.Provider>
                              </Omitted.Provider>
                            </Adder.Provider>
                          </Tools.Provider>
                        </OpenScope.Provider>
                      </Opened.Provider>
                    </Shape.Provider>
                  </Renamer.Provider>
                </Narrowed.Provider>
              </Choices.Provider>
            </Writer.Provider>
          </section>
        );
      })}
    </div>
  );
}

type RuleStatuses = { concepts: Project["concepts"]; words: Project["ruleStatusText"] };
const Statuses = createContext<RuleStatuses | undefined>(undefined);

/** Under a rule's text, how far it is kept, as `smithable inspect` says. Nothing for unsaved words. */
function RuleStatusLine({ path, rule }: { path: Path; rule: unknown }) {
  const statuses = useContext(Statuses);
  const { id, rule: text } = (typeof rule === "string" ? { rule } : (rule ?? {})) as {
    id?: string;
    rule?: string;
  };
  const concept = statuses?.concepts.find(
    (c) => JSON.stringify([...c.specPath, "rules"]) === JSON.stringify(path),
  );
  const found = concept?.rules.find(
    (r) => r.text === text && (id ? r.id?.endsWith(`.${id}`) : !r.id),
  );
  if (!statuses || !found) return null;
  return (
    <p className={cx("text-xs", found.status === "tested" ? "text-muted" : "text-amber-700")}>
      {statuses.words[found.status]}
    </p>
  );
}

/** A kind of record's cancelling deadline, once saved, can be kept checked. */
const belowOf =
  (run: Run, files: Project["files"], ir: SpecIR | undefined, hosted: boolean) => (path: Path) => {
    const [area, model, key] = path;
    if (!ir || area !== "models" || key !== "capacity" || path.length !== 3) return undefined;
    const { auth } = validateAuth({ path: "smithable.auth.yml", text: files.auth ?? "" }, ir);
    return (
      auth && (
        <KeepRule
          model={String(model)}
          kept={files.kept}
          app={{ ir, auth }}
          hosted={hosted}
          run={run}
        />
      )
    );
  };

/** The spec's areas by a short name and an icon (A 167); the description stays the tooltip. */
export const AREAS: Record<string, { label: string; icon: string }> = {
  app: { label: "App", icon: "M4 5h16v14H4zM4 9h16" },
  models: {
    label: "Data",
    icon: "M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3Zm0 0v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6M5 12c0 1.7 3.1 3 7 3s7-1.3 7-3",
  },
  actions: { label: "Actions", icon: "M13 3 5 14h6l-1 7 8-11h-6l1-7Z" },
  pages: { label: "Pages", icon: "M7 3h7l4 4v14H7zM14 3v4h4" },
  navigation: { label: "Menus", icon: "M5 7h14M5 12h14M5 17h14" },
  siteNavigation: { label: "Site menu", icon: "M3 5h18v14H3zM3 9h18M7 7h.01M13 7h5" },
  // Every area has its own (Johan, 2026-10-27): a clock, a paper plane, a tray, a magnifier.
  timers: { label: "Timers", icon: "M12 21a8 8 0 1 0 0-16 8 8 0 0 0 0 16ZM12 9v4l2.5 1.5M10 2h4" },
  outgoing: { label: "Outgoing", icon: "M21 3 3 10.5l7 2.5 2.5 7L21 3ZM10 13l5-5" },
  incoming: { label: "Incoming", icon: "M3 13h5l2 3h4l2-3h5M5.5 5h13L21 13v6H3v-6l2.5-8Z" },
  queries: { label: "Queries", icon: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM20 20l-4-4" },
};

/** A value under its schema: its control, filled with what the file says, writing at `path`. */
function Value({
  schema,
  value,
  path,
  drafted = false,
  variants = true,
  labelOverride,
}: {
  schema: JsonSchema;
  value: unknown;
  path: Path;
  drafted?: boolean;
  variants?: boolean;
  labelOverride?: string;
}) {
  const write = useContext(Writer);
  const choices = useContext(Choices);
  const narrowed = useContext(Narrowed);
  const renamer = useContext(Renamer);
  const opened = useContext(Opened);
  const openScope = useContext(OpenScope);
  const tools = useContext(Tools);
  const adder = useContext(Adder);
  const omitted = useContext(Omitted);
  const below = useContext(Below);
  const omitEntry = useContext(OmitEntry);
  const shaped = useContext(Shape)(path, value);
  const references = useContext(References);
  const inDraft = useContext(InDraft);
  const nextListKey = useRef(0);
  const listKeys = useRef<number[]>([]);
  const listCount = Array.isArray(value) ? value.length : 0;
  while (listKeys.current.length < listCount) listKeys.current.push(++nextListKey.current);
  listKeys.current.length = listCount;
  const latest = useRef({ write, value, path });
  latest.current = { write, value, path };
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  // The control's name read aloud is the label shown above it, never the file's key (T3272).
  const label = labelOverride ?? pathLabel(path);
  // Inside another name ("Add to …", "Save …") a label that is a whole sentence is its key in words.
  const short = shortLabel(label, path);
  if (
    shaped &&
    (typeof value === "string" ||
      value === undefined ||
      path[0] === "actions" ||
      path[0] === "timers")
  )
    return shaped;
  const condition = references && conditionContext(path, references.document, references.ir);
  const rules = Boolean(references && isRuleList(schema));
  const date = references && dateControl(path, references.document, references.ir);
  if (references && !drafted && !inDraft && (referenceGroup(path) || condition || rules || date))
    return (
      <>
        <ReferenceDraft
          schema={schema}
          value={value}
          path={path}
          condition={Boolean(condition)}
          rules={rules}
          label={label}
        />
        {below(path)}
      </>
    );
  if (date) return <DateSetting value={value} control={date} write={(next) => write(path, next)} />;
  if (condition)
    return (
      <ConditionRows
        context={condition}
        value={value}
        onChange={(next) => void write(path, next)}
      />
    );
  if (references && variants && referenceVariant(path))
    return <ReferenceVariant schema={schema} value={value} path={path} label={short} />;
  const reference =
    references &&
    referenceControl(path, value, references.document, references.ir, references.auth);
  if (reference) {
    const key = String(path.at(-1) ?? "");
    const parent = schemaAt(specSchema(), references.document, path.slice(0, -1));
    const parentControl = parent && controlOf(parent);
    const required =
      (Array.isArray(parent?.required) && parent.required.includes(key)) ||
      (parentControl?.kind === "group" &&
        Boolean(parentControl.kinds?.includes(key)) &&
        value !== undefined);
    const word = reference.word;
    // A link to a part of a page is picked by one name and written as the two it stands for.
    const linkName = (link: unknown) => {
      const { page, section } = Object(link) as { page?: unknown; section?: unknown };
      return page && section ? `${page}.${section}` : link;
    };
    const named = !reference.links
      ? value
      : Array.isArray(value)
        ? value.map(linkName)
        : linkName(value);
    return (
      <div className="space-y-2">
        {word && (
          <label className="flex items-center gap-2 text-xs">
            <input
              type="checkbox"
              aria-label={`${short}: ${word}`}
              checked={value === word}
              onChange={() => void write(path, value === word ? undefined : word)}
            />
            {word}
          </label>
        )}
        {(!word || value !== word) && (
          <ReferencePicker
            label={kindLabel(path) && reference.create === "model" ? "Kind of record" : short}
            options={reference.options}
            value={
              typeof named === "string" || Array.isArray(named)
                ? (named as string | string[])
                : undefined
            }
            multiple={reference.multiple}
            unset={required ? undefined : "Not set"}
            onChange={(next) =>
              write(
                path,
                reference.multiple &&
                  Array.isArray(next) &&
                  !next.length &&
                  !required &&
                  path[0] !== "navigation" &&
                  path[0] !== "siteNavigation"
                  ? undefined
                  : reference.links && next
                    ? Array.isArray(next)
                      ? next.map(writtenLink)
                      : writtenLink(next)
                    : next,
              )
            }
            create={
              reference.create && references.create
                ? {
                    label: `New ${CREATE_WORDS[reference.create]}…`,
                    open: () => {
                      const requestedPath = JSON.stringify(path);
                      void (
                        reference.create && references.create
                          ? references.create(reference.create)
                          : Promise.resolve(undefined)
                      ).then((name) => {
                        const current = latest.current;
                        if (
                          name &&
                          mounted.current &&
                          JSON.stringify(current.path) === requestedPath
                        )
                          void current.write(
                            current.path,
                            reference.multiple
                              ? [
                                  ...new Set([
                                    ...(Array.isArray(current.value)
                                      ? current.value
                                      : typeof current.value === "string"
                                        ? [current.value]
                                        : []),
                                    name,
                                  ]),
                                ]
                              : name,
                          );
                      });
                    },
                  }
                : undefined
            }
          />
        )}
      </div>
    );
  }
  const control = controlOf(schema);
  if (!control) return <code className="text-xs">{JSON.stringify(value)}</code>;
  switch (control.kind) {
    case "alternatives": {
      const finite = references && finiteAlternatives(control.options);
      if (finite) {
        const selected = value === undefined ? "" : JSON.stringify(value);
        return (
          <select
            aria-label={label}
            className={box}
            value={selected}
            onChange={(event) =>
              void write(
                path,
                event.target.value === "" ? undefined : JSON.parse(event.target.value),
              )
            }
          >
            <option value="">Not set</option>
            {value !== undefined && !finite.some((item) => JSON.stringify(item) === selected) && (
              <option value={selected}>Saved: {String(value)}</option>
            )}
            {finite.map((item) => (
              <option key={JSON.stringify(item)} value={JSON.stringify(item)}>
                {typeof item === "boolean" ? (item ? "Yes" : "No") : String(item)}
              </option>
            ))}
          </select>
        );
      }
      const either = wordOrList(control.options);
      if (either) {
        const whole = either.words.some(({ word }) => word === value);
        return (
          <div className="space-y-1">
            {either.words.map(({ word, says }) => (
              <label key={word} className="flex items-center gap-1.5 text-xs">
                <input
                  type="checkbox"
                  aria-label={`${short}: ${word}`}
                  checked={value === word}
                  onChange={() => void write(path, value === word ? undefined : word)}
                />
                {word}
                {says && <span className="text-muted">{says}</span>}
              </label>
            ))}
            {!whole && (
              <Value schema={either.list} value={value} path={path} labelOverride={label} />
            )}
          </div>
        );
      }
      const chosen = alternativeFor(control.options, value);
      return chosen ? (
        <Value schema={chosen} value={value} path={path} labelOverride={label} />
      ) : (
        <code className="text-xs">{JSON.stringify(value)}</code>
      );
    }
    case "choice":
      return (
        <select
          aria-label={label}
          value={value === undefined ? "" : String(value)}
          onChange={(e) => void write(path, e.target.value === "" ? undefined : e.target.value)}
          className={box}
        >
          {/* A choice with examples (the app's formats) shows each value as it reads, and what
              unset means: the default and why (formats.md §4). */}
          <option value="">
            {typeof schema["x-unset"] === "string" ? `Not set: ${schema["x-unset"]}` : "Not set"}
          </option>
          {narrowed(path, control.values).map((v) => {
            const example = (schema["x-examples"] as Record<string, string> | undefined)?.[v];
            return (
              <option key={v} value={v}>
                {example ? `${v} · ${example}` : v}
              </option>
            );
          })}
        </select>
      );
    case "check":
      return (
        <input
          type="checkbox"
          aria-label={label}
          checked={value === true}
          onChange={(e) => void write(path, e.target.checked)}
        />
      );
    case "number":
    case "text":
      if (control.kind === "number" && references)
        return (
          <NumberBox
            label={label}
            value={value}
            {...numberLimits(schema, path, references.document)}
            onCommit={(next) => write(path, next)}
            {...(inDraft
              ? {
                  onDraft: (next: unknown) => {
                    void write(path, next);
                  },
                }
              : {})}
          />
        );
      return (
        <TextBox
          label={label}
          value={value}
          placeholder={Array.isArray(schema.examples) ? String(schema.examples[0]) : undefined}
          suggestions={
            schema["x-suggest"] === "time-zones" ? Intl.supportedValuesOf("timeZone") : undefined
          }
          numeric={control.kind === "number"}
          lines={schema["x-lines"] === true}
          onCommit={(next, onRead) => write(path, next, onRead)}
        />
      );
    case "fixed":
      return <span className="text-muted">{String(control.value)}</span>;
    case "nothing":
      return <span className="text-quiet">Nothing more</span>;
    case "list": {
      const items = Array.isArray(value) ? value : [];
      const unique = path[0] === "models" && path[2] === "unique" && path.length === 3;
      const simple = ["choice", "text", "number", "fixed"].includes(
        controlOf(control.items)?.kind ?? "",
      );
      return simple ? (
        <Chips
          label={short}
          items={items}
          choices={choices(path)}
          onChange={(next) => write(path, next.length ? next : undefined)}
        />
      ) : (
        <ol className="space-y-2">
          {items.map((item, i) => (
            <li key={rules ? listKeys.current[i] : i} className="rounded-md border border-line p-2">
              <Value
                schema={control.items}
                value={item}
                path={[...path, i]}
                labelOverride={rules ? `Rule ${i + 1}` : `${short} ${i + 1}`}
              />
              {rules && <RuleStatusLine path={path} rule={item} />}
              {(unique || rules) && (
                <button
                  type="button"
                  className="text-xs underline"
                  aria-label={`Remove ${unique ? "unique " : ""}rule ${i + 1}`}
                  onClick={() => {
                    if (rules) listKeys.current.splice(i, 1);
                    const next = items.filter((_, index) => index !== i);
                    void write(path, next.length ? next : undefined);
                  }}
                >
                  Remove rule
                </button>
              )}
            </li>
          ))}
          {!items.length && <li className="text-xs text-quiet">None</li>}
          {unique && (
            <li>
              <button
                type="button"
                className="text-xs underline"
                onClick={() => void write(path, [...items, []])}
              >
                Add unique rule
              </button>
            </li>
          )}
          {rules && (
            <li>
              <button
                type="button"
                className="text-xs underline"
                onClick={() => void write(path, [...items, ""])}
              >
                Add a rule
              </button>
            </li>
          )}
        </ol>
      );
    }
    case "entries": {
      const entries = Object.entries((value ?? {}) as Record<string, unknown>);
      const visibleEntries = entries.filter(([name]) => !omitEntry([...path, name]));
      const keys = references && referenceKeys(path, references.document, references.ir);
      return (
        <div className="space-y-1">
          {visibleEntries.map(([name, v]) => (
            <details
              key={name}
              data-path={JSON.stringify([...path, name])}
              className="rounded-md border border-line"
              ref={openWhen([...path, name], opened, openScope)}
            >
              <summary className="cursor-pointer px-2 py-1 font-medium">{humanize(name)}</summary>
              <div className="space-y-2 border-t border-line p-2">
                <div className="flex flex-wrap items-center gap-2">
                  {renamer([...path, name]) && (
                    <Rename
                      name={name}
                      onRename={renamer([...path, name]) as (to: string) => Promise<boolean>}
                    />
                  )}
                  {/* Taken away through its own operation where it has one; a loss of data
                      asks first, as every change does. */}
                  {tools([...path, name])}
                  <button
                    type="button"
                    aria-label={`Remove ${humanize(name)}`}
                    className="ml-auto h-6 rounded-md border border-line px-2 text-xs text-muted hover:text-red-700"
                    onClick={() => void write([...path, name], undefined)}
                  >
                    Remove
                  </button>
                </div>
                <Value
                  schema={control.entry}
                  value={v}
                  path={[...path, name]}
                  labelOverride={humanize(name)}
                />
              </div>
            </details>
          ))}
          {keys ? (
            <ReferenceKeyAdd
              label={short}
              options={keys.filter((option) => !entries.some(([name]) => name === option.value))}
              onAdd={(name, value) => write([...path, name], value)}
              valueOptions={
                path[0] === "pages" && path[2] === "period" && references
                  ? (name) =>
                      referenceControl(
                        [...path, name],
                        undefined,
                        references.document,
                        references.ir,
                        references.auth,
                      )?.options ?? []
                  : undefined
              }
            />
          ) : (
            (adder(path) ?? (
              <AddEntry
                label={short}
                onAdd={(name) =>
                  write([...path, name], controlOf(control.entry)?.kind === "list" ? [] : {})
                }
              />
            ))
          )}
        </div>
      );
    }
    case "group": {
      const own = (value ?? {}) as Record<string, unknown>;
      // A key the schema hides (the spec format version) is not shown, nor a companion file's
      // version line (smithableContent: 0.1 and the like).
      const shown = control.keys.filter(
        ([key, s]) =>
          s["x-hidden"] !== true &&
          !COMPANION_VERSIONS.includes(key) &&
          (path.length > 0 || !omitted.includes(key)),
      );
      const set = shown.filter(([key]) => own[key] !== undefined);
      const unset = shown.filter(([key]) => own[key] === undefined);
      // Its own entries beside the named keys (a content page's sections), as the file has them.
      const entry = control.entry;
      const extra = entry
        ? Object.keys(own).filter((key) => !control.keys.some(([named]) => named === key))
        : [];
      // A group of kinds (a page) names the kind it is: chosen when it was added, then fixed.
      const kind = control.kinds?.find((k) => own[k] !== undefined);
      return (
        <div className="space-y-3">
          {control.kinds && (
            <p className="text-xs text-muted">
              Kind:{" "}
              <span className="font-medium">
                {!kind
                  ? "not chosen"
                  : path[0] === "pages"
                    ? (PAGE_KINDS[kind] ?? kind).replace(/ (of|for|from)$/, "")
                    : kind}
              </span>
            </p>
          )}
          {set.map(([key, s]) => (
            <Key key={key} name={key} schema={s} value={own[key]} path={[...path, key]} />
          ))}
          {/* Lists by names of the maker's own (the site menu's groups) are added, renamed and
              removed as where there is no named key beside them. */}
          {entry && controlOf(entry)?.kind === "list" ? (
            <Value
              schema={{ type: "object", additionalProperties: entry }}
              value={Object.fromEntries(extra.map((key) => [key, own[key]]))}
              path={path}
              labelOverride={label}
            />
          ) : (
            entry &&
            extra.map((key) => (
              <Key key={key} name={key} schema={entry} value={own[key]} path={[...path, key]} />
            ))
          )}
          {unset.length > 0 && (
            <details>
              <summary className="cursor-pointer text-xs text-quiet">
                Not set: {unset.length} more
              </summary>
              <div className="mt-2 space-y-2">
                {unset.map(([key, s]) => (
                  <Key key={key} name={key} schema={s} value={undefined} path={[...path, key]} />
                ))}
              </div>
            </details>
          )}
        </div>
      );
    }
  }
}

/** The grammar's scalar/object and literal/reference alternatives remain explicit local choices. */
function ReferenceVariant({
  schema,
  value,
  path,
  label,
}: {
  schema: JsonSchema;
  value: unknown;
  path: Path;
  label: string;
}) {
  const write = useContext(Writer);
  const references = useContext(References);
  const capacity = path[0] === "models" && path[2] === "capacity";
  const channels = path[0] === "outgoing";
  const period = path[0] === "pages" && path[2] === "period";
  const initial = capacity
    ? typeof value === "string"
      ? "reference"
      : "literal"
    : channels
      ? typeof value === "string" && !["mail", "push", "sms"].includes(value)
        ? "target"
        : "channels"
      : value && typeof value === "object"
        ? "detailed"
        : "short";
  const [mode, setMode] = useState(initial);
  const current = JSON.stringify(value);
  const [seen, setSeen] = useState(current);
  if (current !== seen) {
    setSeen(current);
    // An empty value is also the intermediate state of an explicit format change.
    if (value !== undefined) setMode(initial);
  }
  const modes = capacity
    ? [
        ["literal", "Fixed number"],
        ["reference", "A linked field"],
      ]
    : channels
      ? [
          ["channels", "By mail, notification or text message"],
          ["target", "To another service"],
        ]
      : period
        ? [
            ["short", "One field for every kind of record"],
            ["detailed", "A field per kind of record"],
          ]
        : [
            ["short", "Kind of record only"],
            ["detailed", "Choose a kind of record and fields"],
          ];
  return (
    <fieldset className="space-y-2">
      <label className="block text-xs">
        {channels ? "How it is sent" : `${label} format`}
        <select
          className={box}
          aria-label={channels ? "How it is sent" : `${label} format`}
          value={mode}
          onChange={(event) => {
            const next = event.target.value;
            setMode(next);
            if (channels && references) {
              let parent = referenceWith(
                referenceAt(references.document, path.slice(0, -1)),
                ["to"],
                next === "target" ? "" : [],
              );
              if (next === "target") parent = referenceWith(parent, ["recipient"], undefined);
              void write(path.slice(0, -1), parent);
            } else if (capacity) void write(path, next === "reference" ? "" : 1);
            else if (period) void write(path, next === "detailed" ? {} : undefined);
            else
              void write(
                path,
                next === "detailed"
                  ? { model: typeof value === "string" ? value : "" }
                  : value && typeof value === "object"
                    ? (value as Record<string, unknown>).model
                    : undefined,
              );
          }}
        >
          {modes.map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </label>
      {capacity && mode === "literal" ? (
        <input
          type="number"
          min={1}
          step={1}
          className={box}
          aria-label="Maximum records"
          value={typeof value === "number" ? value : ""}
          onChange={(event) =>
            void write(path, event.target.value === "" ? undefined : Number(event.target.value))
          }
        />
      ) : channels ? (
        mode === "target" ? (
          <TextBox
            label="Target name"
            numeric={false}
            value={value}
            onCommit={(next, onRead) => write(path, next, onRead)}
          />
        ) : (
          <ReferencePicker
            label="Channels"
            options={["mail", "push", "sms"].map((value) => ({ value, label: value }))}
            value={
              Array.isArray(value)
                ? value
                : typeof value === "string" && ["mail", "push", "sms"].includes(value)
                  ? [value]
                  : []
            }
            multiple
            onChange={(next) => write(path, next)}
          />
        )
      ) : mode === "detailed" ? (
        <Value
          schema={
            controlOf(schema)?.kind === "alternatives"
              ? (((schema.oneOf ?? schema.anyOf) as JsonSchema[] | undefined)?.find(
                  (item: JsonSchema) => item.type === "object",
                ) ?? schema)
              : schema
          }
          value={value ?? {}}
          path={path}
          variants={false}
          labelOverride={label}
        />
      ) : capacity && references ? (
        <ReferencePicker
          label="Maximum field"
          options={
            referenceControl(path, "", references.document, references.ir, references.auth)
              ?.options ?? []
          }
          value={typeof value === "string" ? value : undefined}
          onChange={(next) => write(path, next)}
        />
      ) : (
        <Value schema={schema} value={value} path={path} variants={false} labelOverride={label} />
      )}
    </fieldset>
  );
}

/** Local dependent choices are submitted as a complete value through the original Writer. */
function ReferenceDraft({
  schema,
  value,
  path,
  condition = false,
  rules = false,
  label,
}: {
  schema: JsonSchema;
  value: unknown;
  path: Path;
  condition?: boolean;
  rules?: boolean;
  label: string;
}) {
  const write = useContext(Writer);
  const references = useContext(References);
  const [draft, setDraft] = useState(value);
  const [baseline, setBaseline] = useState(JSON.stringify(value));
  const [seen, setSeen] = useState(JSON.stringify(value));
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string>();
  const [generation, setGeneration] = useState(0);
  const current = JSON.stringify(value);
  const dirty = JSON.stringify(draft) !== baseline;
  if (!dirty && current !== seen) {
    setSeen(current);
    setBaseline(current);
    setDraft(value);
  }
  const stale = dirty && current !== seen;
  usePendingEdit(dirty || busy);
  // Set by Enter in a text box, and saved after the render that holds its words.
  const [entered, setEntered] = useState(0);
  const saveDirty = useRef<() => void>(undefined);
  useEffect(() => {
    if (entered) saveDirty.current?.();
  }, [entered]);
  if (!references) return null;
  const document = referenceWith(references.document, path, draft);
  const ready =
    referenceReady(schema, draft, path, document, references.ir, references.auth) &&
    conditionTreeReady(path, draft, document, references.ir) &&
    semanticDraftReady(schema, draft, value) &&
    dateTreeReady(path, draft, document, references.ir);
  const reset = () => {
    setDraft(value);
    setBaseline(current);
    setSeen(current);
    setProblem(undefined);
    setGeneration((value) => value + 1);
  };
  const save = async () => {
    if (busy || stale || !ready) return;
    setBusy(true);
    try {
      if (await write(path, draft)) setBaseline(JSON.stringify(draft));
      else setProblem("Not saved yet. See the message at the top.");
    } catch (error) {
      setProblem(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  };
  // Enter in a text box saves, as under Content.
  saveDirty.current = () => {
    if (dirty) void save();
  };
  const typedIn = (target: EventTarget) =>
    target instanceof HTMLInputElement && target.type === "text";
  return (
    <fieldset
      onKeyDown={(event) => {
        // Not the Enter that ends an input method's composition.
        if (event.key === "Enter" && !event.nativeEvent.isComposing && typedIn(event.target))
          setEntered((n) => n + 1);
      }}
      disabled={busy}
      className="space-y-3"
      aria-label={
        rules
          ? "Edit domain rules"
          : `Edit ${shortLabel(label, path)} ${condition ? "condition" : "links"}`
      }
    >
      <References.Provider
        value={{ ...references, document: referenceWith(references.document, path, draft) }}
      >
        <Writer.Provider
          value={async (at, next) => {
            if (busy) return false;
            setDraft((before: unknown) => referenceWith(before, at.slice(path.length), next));
            setProblem(undefined);
            return true;
          }}
        >
          <InDraft.Provider value={true}>
            <Value
              key={generation}
              schema={schema}
              value={draft}
              path={path}
              drafted
              labelOverride={label}
            />
          </InDraft.Provider>
        </Writer.Provider>
      </References.Provider>
      {dirty && (
        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy || stale || !ready}
            className="rounded-md border border-line px-2 py-1 text-xs"
            onClick={() => void save()}
          >
            Save {shortLabel(label, path)}
          </button>
          <button type="button" disabled={busy} className="text-xs underline" onClick={reset}>
            Cancel changes
          </button>
        </div>
      )}
      {stale && (
        <p role="alert">
          The saved settings changed. Cancel these changes to load the current settings.
        </p>
      )}
      {problem && <p role="alert">{problem}</p>}
    </fieldset>
  );
}

/** One key: its label (the key's own name on hover), and its control. */
function Key({
  name,
  schema,
  value,
  path,
}: {
  name: string;
  schema: JsonSchema;
  value: unknown;
  path: Path;
}) {
  const nested = ["group", "entries", "list"].includes(controlOf(schema)?.kind ?? "");
  const opened = useContext(Opened);
  const openScope = useContext(OpenScope);
  // The scope ends in the file's name (SpecForm): one path can mean two things in two files.
  const label = kindLabel(path, openScope.split(":").at(-1)) ?? labelOf(name, schema);
  // The areas of a file (the app, kinds of record, pages, menus…) are closed at first, as their
  // entries are, whatever the value's shape: the tab's own folding (A 167).
  if (path.length === 1 && (nested || AREAS[name]))
    return (
      <details
        className="rounded-md border border-line"
        data-key={name}
        data-path={JSON.stringify(path)}
        ref={openWhen(path, opened, openScope)}
      >
        <summary
          className="flex cursor-pointer items-center gap-2 px-3 py-2 text-sm font-medium"
          title={typeof schema.description === "string" ? schema.description : undefined}
        >
          {AREAS[name] ? (
            <>
              <AreaIcon d={AREAS[name].icon} />
              {schema.title ? labelOf(name, schema) : AREAS[name].label}
            </>
          ) : (
            label
          )}
        </summary>
        <div className="border-t border-line p-3">
          <Value schema={schema} value={value} path={path} labelOverride={label} />
        </div>
      </details>
    );
  return (
    <div className={cx(nested && "rounded-md border border-line p-2")} data-key={name}>
      {/* The label in words, the description as its tooltip, and where a text a model reads is
          explained, the docs page (opens in a new tab). */}
      <div className="mb-1 flex items-center gap-1.5 text-xs font-medium">
        <span title={typeof schema.description === "string" ? schema.description : undefined}>
          {label}
        </span>
        {/* A key that is hard to grasp has its question mark (A 204). */}
        {HARD[name] && <HelpMark topic={HARD[name]} />}
        {typeof schema["x-docs"] === "string" && (
          // A small "?" as the help marks are; its name, read aloud and as the tooltip, says where it
          // leads (T907).
          <a
            href={schema["x-docs"]}
            target="_blank"
            rel="noreferrer"
            aria-label="What this is for"
            title="What this is for"
            className="flex size-5 shrink-0 items-center justify-center rounded-full border border-line text-[11px] font-semibold text-muted no-underline hover:border-accent hover:text-accent"
          >
            ?
          </a>
        )}
      </div>
      <Value schema={schema} value={value} path={path} labelOverride={label} />
    </div>
  );
}

/** The keys whose meaning does not fit a tooltip, and their help (help.tsx). */
const HARD: Record<string, HelpTopic> = {
  formula: "formula",
  when: "condition",
  merge: "merge",
  touches: "contract",
  ai: "aiPolicy",
};
