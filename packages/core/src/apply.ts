import { LineCounter, parseDocument } from "yaml";
import { validateAuth } from "./auth.js";
import { changedDefaults } from "./changed-default.js";
import { COMPANIONS } from "./companion.js";
import { type Language, validateContent } from "./content.js";
import { cutoutFindings } from "./cutout.js";
import { type Diagnostic, hasErrors } from "./diagnostics.js";
import { type DrawingIR, drawingNamed, drawingPath } from "./drawing.js";
import { EditError, YamlEditor } from "./edit.js";
import { editAsRename } from "./edit-rename.js";
import { forgetKept } from "./kept.js";
import { namesAfter, settleKept } from "./kept-rules.js";
import { kindsStillUsed } from "./kind-still-used.js";
import { lostMedia, type MediaSlot, slotName } from "./media.js";
import {
  type AnyOperation,
  type DrawingFiles,
  type Editors,
  type Effect,
  type OperationArgs,
  OperationError,
  type ThemeFiles,
  type TranslationFiles,
} from "./operation.js";
import { checkJson, type SpecPlugin, writtenSpec } from "./plugin.js";
import { followWithPlugin, pluginStorageRefusal } from "./plugin-follow.js";
import { onDisk, type Texts, withoutUndoing } from "./refused-change.js";
import { renameReferences } from "./rename.js";
import type { JsonSchema } from "./section.js";
import { accessOperations } from "./sections/access-operations.js";
import { formulaExampleOperations } from "./sections/formula-example-operations.js";
import { ruleOperations } from "./sections/rule-operations.js";
import { specOperations } from "./sections/spec-operations.js";
import { renamedPath, writtenOf } from "./sections/written-code.js";
import { SECTIONS, type ValidateOptions, validateSpec } from "./spec.js";
import { didYouMean } from "./suggest.js";
import { type ThemeIR, themeNamed, themeNames } from "./theme.js";
import { sectionImages, validateUx } from "./ux.js";
import type { Verification } from "./verification.js";

/**
 * Every operation: those about the spec as a whole (rules and access belong to any concept),
 * then the companions', then each section's.
 */
export const OPERATIONS: readonly AnyOperation[] = [
  ...ruleOperations,
  ...formulaExampleOperations,
  ...accessOperations,
  ...specOperations,
  ...COMPANIONS.flatMap((c) => c.operations),
  ...SECTIONS.flatMap((s) => s.operations ?? []),
];

export interface ProjectFiles {
  spec: string;
  /**
   * The newest smithable.yml of the project's history without errors, given by the host when the
   * one it has now has some: what editSpec's mend of it is compared with (specBefore).
   */
  lastValid?: string;
  /** smithable.content.yml, when the project has one. */
  content?: string;
  /** smithable.auth.yml; without it, role names in the spec are not checked. */
  auth?: string;
  /** smithable.ux.yml, when the project has one. */
  ux?: string;
  /** smithable.context.yml, when the project has one. */
  context?: string;
  /** samples/people.yml, the sample users, when the project has one. */
  people?: string;
  /** smithable.kept.yml, the rules the owner keeps checked, when the project has one. */
  kept?: string;
  /** The project's plugins, for the sections of smithable.yml they handle. */
  plugins?: SpecPlugin[];
  /** The project's own themes (themes/<name>.yml), which the ux file's preset may name. */
  themes?: ThemeIR[];
  /** The project's drawings (drawings/<name>.yml), which a section's look may name. */
  drawings?: DrawingIR[];
  /** Existing project theme paths, so updates preserve .yaml and declared-name filenames. */
  themePaths?: Record<string, string>;
  /** Its language files' texts, smithable.content.<language>.yml, by language. */
  translations?: Record<string, string>;
  /**
   * The files in src/custom/actions/ and src/custom/queries/ that hold written code, by path: not
   * a stub as the compiler made it, which the compiler takes away itself. Unsaid, it is not known.
   */
  written?: readonly string[];
}

/** Whether an operation takes written code away with an action or a query. */
const losesCode = (effects: readonly Effect[]) =>
  effects.some((e) => (e.kind === "remove-action" || e.kind === "remove-query") && e.code);

/** The written code there is after an operation. */
function writtenAfter(written: readonly string[], effects: readonly Effect[]): string[] {
  return effects.reduce<string[]>(
    (paths, e) => {
      if (!("code" in e) || !e.code) return paths;
      const { code } = e;
      return "to" in e
        ? paths.map((p) => (code.includes(p) ? renamedPath(p, e.to) : p))
        : paths.filter((p) => !code.includes(p));
    },
    [...written],
  );
}

/** The written code of an action or a query this step removes and a later one adds again. */
function keptCode(
  written: readonly string[] | undefined,
  { op, args }: { op: string; args: OperationArgs },
  later: { op: string; args: OperationArgs }[],
): string[] {
  const kind = op === "removeAction" ? "action" : op === "removeQuery" ? "query" : undefined;
  const name = kind && args?.[kind];
  const add = kind === "action" ? "addAction" : "addQuery";
  return kind &&
    typeof name === "string" &&
    later.some((s) => s?.op === add && s.args?.[kind] === name)
    ? writtenOf(written, kind, name)
    : [];
}

/** A language's file in a project. */
export const translationPath = (language: string) => `smithable.content.${language}.yml`;

export type OperationResult =
  | {
      ok: true;
      files: ProjectFiles;
      /** Files the operation adds besides the five (themes/<name>.yml, drawings/<name>.yml), for the host to write. */
      added: { path: string; text: string }[];
      /** Files the operation takes away (a language's file), for the host to delete. */
      removed: string[];
      description: string;
      destructive: boolean;
      /**
       * The places that held a stored file and lose it (media-storage.md §2): the change is then
       * destructive, shown and confirmed slot by slot.
       */
      lostMedia?: MediaSlot[];
      /** Destructive only for the stored files it takes out: no data of the app's goes. */
      mediaOnly?: true;
      effects: Effect[];
      /** What the change will do and what was verified (verification.ts); the host fills it. */
      verification?: Verification;
    }
  | {
      ok: false;
      message: string;
      /** What to do about it, and the refusal in plain words, when the operation said them. */
      hint?: string;
      plain?: string;
      diagnostics: Diagnostic[];
      verification?: Verification;
    };

/**
 * The operations of a project: the built-in ones and its plugins'. A plugin operation whose name
 * a built-in (or an earlier plugin) already uses is offered as "<key>:<name>".
 */
export function operationsFor(plugins: readonly SpecPlugin[] = []): AnyOperation[] {
  const all = [...OPERATIONS];
  for (const plugin of plugins)
    for (const op of plugin.operations ?? [])
      all.push(
        all.some((o) => o.name === op.name) ? { ...op, name: `${plugin.key}:${op.name}` } : op,
      );
  return all;
}

export function findOperation(
  name: string,
  plugins?: readonly SpecPlugin[],
): AnyOperation | undefined {
  return operationsFor(plugins).find((op) => op.name === name);
}

/**
 * Whether a key's path in a file fits one of an operation's `sets` patterns: `*` is one name (or
 * a list's index), `**` (only at the end) anything below.
 */
export function setsKey(
  pattern: string,
  file: string,
  path: readonly (string | number)[],
): boolean {
  const [patternFile, keys = ""] = pattern.split(":");
  if (patternFile !== file) return false;
  const parts = keys.split(".");
  for (let i = 0; i < parts.length; i++) {
    if (parts[i] === "**") return path.length > i;
    if (i >= path.length || (parts[i] !== "*" && parts[i] !== String(path[i]))) return false;
  }
  return path.length === parts.length;
}

/**
 * The operations that set a spec key (what-it-does.md §4), by their `sets`: a form's control for
 * the key writes through one of them; none leaves it to editSpec of its part.
 */
export function operationsSetting(
  file: string,
  path: readonly (string | number)[],
  plugins?: readonly SpecPlugin[],
): AnyOperation[] {
  return operationsFor(plugins).filter((op) => op.sets?.some((p) => setsKey(p, file, path)));
}

/** What a rename's name is in the parser's references, and the section its key is in. */
const RENAMED = {
  "rename-model": ["model", "models"],
  "rename-page": ["page", "pages"],
  "rename-action": ["action", "actions"],
  "rename-query": ["query", "queries"],
} as const;

/** The most steps one batch change takes (the CLI refuses more; Studio offers no more at once). */
export const BATCH_STEPS = 50;

/**
 * Applies an operation to the project's files. Pure: returns the edited texts, or why the
 * operation cannot be applied. The result is always a valid spec and content file.
 */
/**
 * Several operations as one change (the creation wizard's edited proposal, studio-v3.md §4):
 * applied one after the other on the same files, the first refusal failing the whole; the
 * descriptions joined, the effects and the files added or removed gathered, destructive when
 * any is.
 */
export function applyOperations(
  files: ProjectFiles,
  steps: { op: string; args: OperationArgs }[],
): OperationResult {
  if (steps.length === 0)
    return { ok: false, message: "A change needs at least one operation.", diagnostics: [] };
  let current = files;
  const descriptions: string[] = [];
  const added: { path: string; text: string }[] = [];
  const removed: string[] = [];
  const effects: Effect[] = [];
  let own = false;
  for (const [index, step] of steps.entries()) {
    // An action removed and added again in one change keeps its code, as it keeps its name.
    const kept = keptCode(current.written, step, steps.slice(index + 1));
    const result = applyStep(
      kept.length
        ? { ...current, written: current.written?.filter((p) => !kept.includes(p)) ?? [] }
        : current,
      step.op,
      step.args,
      files,
    );
    // Nothing of the list is applied; with more than one step, the one that failed is named.
    if (!result.ok) {
      if (steps.length < 2) return result;
      // The message and each diagnostic name the step, as /api/op shows either (T1861).
      const at = (text: string) => `Step ${index + 1} of ${steps.length} (${step.op}): ${text}`;
      return {
        ...result,
        message: at(result.message),
        diagnostics: result.diagnostics.map((d) => ({ ...d, message: at(d.message) })),
      };
    }
    current = kept.length
      ? { ...result.files, written: [...(result.files.written ?? []), ...kept] }
      : result.files;
    descriptions.push(result.description);
    added.push(...result.added);
    removed.push(...result.removed);
    effects.push(...result.effects);
    own ||= result.destructive && !result.mediaOnly;
  }
  // Over the whole batch: a file one step takes out and a later one puts back elsewhere lost nothing.
  const read = (text?: string) => (text && !torn(text) ? new YamlEditor(text).get([]) : undefined);
  const lost = lostMedia(read(files.content), read(current.content));
  const destructive = own || lost.length > 0;
  return {
    ok: true,
    files: current,
    added,
    removed,
    description: descriptions.join("; "),
    destructive,
    ...(lost.length ? { lostMedia: lost, ...(own ? {} : { mediaOnly: true as const }) } : {}),
    effects,
  };
}

export function applyOperation(
  files: ProjectFiles,
  name: string,
  args: OperationArgs,
): OperationResult {
  return applyStep(files, name, args, files);
}

/**
 * A refusal as a person who does not read the spec is told it: the operation's own plain words, or
 * the errors' the change would have made, each once. An error that has none says its message and
 * hint; when none of them has any, nothing: whoever shows it has the message.
 */
export function plainReason(refused: Refusal): string | undefined {
  if (refused.plain !== undefined) return refused.plain;
  // Wrong before the change: none of these errors is a reason why this change was refused.
  if (
    refused.message === SPEC_HAS_ERRORS ||
    refused.diagnostics.some((d) => refused.message === hadErrors(d.file))
  )
    return undefined;
  const errors = refused.diagnostics.filter((d) => d.severity === "error");
  if (!errors.some((d) => d.plain)) return undefined;
  const said = errors.map((d) => d.plain?.message ?? [d.message, d.hint].filter(Boolean).join(" "));
  return [...new Set(said)].join("\n");
}

/** One operation on the files as they are; `disk` is what they were before the whole change. */
function applyStep(
  files: ProjectFiles,
  name: string,
  args: OperationArgs,
  disk: ProjectFiles,
): OperationResult {
  const asked = requestedOperation(files, name, args);
  if ("ok" in asked) return asked;
  // The text as it was asked, also when the edit turned out to be a rename.
  const before = readSpec(files, replacesSpec(name, args) ? (args.text as string) : undefined);
  if ("ok" in before) return before;
  const replaced = asked.op.name === "editSpec" && !asked.args.path ? asked.args.file : undefined;
  const unread = tornFile(files, replaced);
  if (unread) return unread;
  const opened = openEditors(files, before.text, replaced as string | undefined);
  const run = runOperation(asked.op, asked.args, files, opened, before);
  if ("ok" in run) return run;
  // Refused for what it would make: the errors alone, on the lines of the files as they are.
  const placed = (refused: Refusal): Refusal => ({
    ...refused,
    diagnostics: onDisk(
      refused.diagnostics.filter((d) => d.severity === "error"),
      editedTexts(opened),
      textsOf(disk),
      asked.op.name === "editSpec" && !asked.args.path
        ? ((asked.args.file as string | undefined) ?? "smithable.yml")
        : undefined,
    ),
  });
  // An edit that took out a kind of record is told what still uses it, and no hint asks for what
  // a change took away again; what was wrong before the change keeps its hints.
  const explained = (refused: Refusal): Refusal => {
    const { spec, auth } = opened.editors;
    const edited = { spec: spec.text, ...(auth ? { auth: auth.text } : {}) };
    const used = kindsStillUsed({ text: before.text, ir: before.ir }, edited, before.options);
    const problems = used ?? refused.diagnostics;
    const own = "broken" in before || problems.some((d) => refused.message === hadErrors(d.file));
    return placed({
      ...refused,
      diagnostics: own ? problems : withoutUndoing(problems, editedTexts(opened), textsOf(files)),
    });
  };
  const after = checkSpec(asked.name, files, opened.editors, before, run);
  if ("ok" in after) return explained(after);
  const checked = checkCompanions(asked.name, files, opened, before.ir, after.ir);
  if ("ok" in checked) return explained(checked);
  const misplaced = checkCutouts(asked.name, opened.editors, after.ir, checked.known);
  if (misplaced) return placed(misplaced);
  const translations = checkTranslations(asked.name, files, opened, before.ir, after.ir);
  if ("ok" in translations) return explained(translations);
  return changeResult(asked, files, opened, before, after.ir, run, checked, translations.texts);
}

type Refusal = Extract<OperationResult, { ok: false }>;

const fail = (message: string, diagnostics: Diagnostic[] = []): Refusal => ({
  ok: false,
  message,
  diagnostics,
});

/** What a file with errors of its own refuses a change with. */
const hadErrors = (file: string) => `${file} had errors before this change; fix them first.`;
const SPEC_HAS_ERRORS = "smithable.yml has errors; fix them before applying operations.";

const languageTexts = (texts: Iterable<[string, string]>): Texts =>
  Object.fromEntries([...texts].map(([language, text]) => [translationPath(language), text]));

/** The project's files by name. */
const textsOf = (files: ProjectFiles): Texts => ({
  "smithable.yml": files.spec,
  ...Object.fromEntries(COMPANIONS.map((c) => [c.file, files[c.key]])),
  ...languageTexts(Object.entries(files.translations ?? {})),
});

/** The same files as an operation leaves them. */
const editedTexts = ({ editors, translated }: Opened): Texts => ({
  "smithable.yml": editors.spec.text,
  ...Object.fromEntries(COMPANIONS.map((c) => [c.file, editors[c.key]?.text])),
  ...languageTexts([...translated].map(([language, editor]) => [language, editor.text])),
});

const roleNames = (text: string) =>
  validateAuth({ path: "smithable.auth.yml", text }).auth?.roles.map((r) => r.name);

/**
 * The rename operation a new text of smithable.yml is, if it is one (edit-rename.ts): only where
 * the project's own says what it holds, since the rename looks the old name up there.
 */
export function editRename(files: ProjectFiles, text: string) {
  const rename = editAsRename(files.spec, text);
  if (!rename) return undefined;
  const { ir, readable } = validateSpec(
    { path: "smithable.yml", text: files.spec },
    files.plugins ? { plugins: files.plugins } : {},
  );
  return (ir ?? readable) && rename;
}

/** The operation the name and arguments ask for, its arguments checked. */
function requestedOperation(files: ProjectFiles, name: string, args: OperationArgs) {
  // A model may send anything as the name: say so, so a retry can mend it.
  if (typeof name !== "string")
    return fail(`An operation's name must be text, like "addModel"; got ${JSON.stringify(name)}.`);
  // Code's editor renaming a key: the rename operation, which keeps the records and follows the
  // references, instead of a whole-file edit that would drop and remake (edit-rename.ts).
  if (
    name === "editSpec" &&
    typeof args.text === "string" &&
    (args.file === undefined || args.file === "smithable.yml")
  ) {
    const rename = editRename(files, args.text);
    if (rename) {
      name = rename.op;
      args = rename.args;
    }
  }
  const op = findOperation(name, files.plugins);
  if (!op) {
    const names = operationsFor(files.plugins).map((o) => o.name);
    return fail(
      `Unknown operation "${name}". ${didYouMean(name, names) ?? `Available: ${names.join(", ")}.`}`,
    );
  }
  const argError = checkArgs(op.schema, args);
  if (argError) return fail(`${name}: ${argError}`);
  return { op, name, args };
}

/**
 * The spec a change is compared with. The project's own; when it has errors, what it says all the
 * same if only names are refused (an app from before the rule), or else the newest one without
 * errors. Nothing when there is none: what a mend takes away is then not known.
 */
export function specBefore(files: ProjectFiles, options: ValidateOptions = {}) {
  const read = (text: string) => {
    const { ir, readable, ...rest } = validateSpec({ path: "smithable.yml", text }, options);
    const found = ir ?? readable;
    return found && { ...rest, ir: found, text };
  };
  return read(files.spec) ?? (files.lastValid === undefined ? undefined : read(files.lastValid));
}

/** Whether an operation gives smithable.yml anew, as a whole: the one that may mend a broken one. */
const replacesSpec = (name: string, args: OperationArgs) =>
  name === "editSpec" &&
  typeof args.text === "string" &&
  args.path === undefined &&
  (args.file === undefined || args.file === "smithable.yml");

/**
 * The spec as it is before the operation, which must be valid. Only its own replacement may come
 * over one with errors (`mend`, the new text): the new one is checked whole like any other.
 */
function readSpec(files: ProjectFiles, mend?: string) {
  const roles = files.auth === undefined ? undefined : roleNames(files.auth);
  const options = {
    ...(roles ? { roles } : {}),
    ...(files.plugins ? { plugins: files.plugins } : {}),
  };
  const before = validateSpec({ path: "smithable.yml", text: files.spec }, options);
  if (!before.ir && mend !== undefined) {
    const known = specBefore(files, options);
    // With nothing to compare with, the new text stands for both; its errors are said if it has any.
    const base = known ?? specBefore({ spec: mend }, options);
    if (base)
      return {
        ...base,
        written: writtenSpec(base.ir, base.added),
        roles,
        options,
        broken: true as const,
        ...(known ? {} : { unknown: true as const }),
      };
    return fail(
      "The new smithable.yml still has errors.",
      onDisk(
        validateSpec({ path: "smithable.yml", text: mend }, options).diagnostics,
        { "smithable.yml": mend },
        textsOf(files),
        "smithable.yml",
      ),
    );
  }
  if (!before.ir) return fail(SPEC_HAS_ERRORS, before.diagnostics);
  return {
    ir: before.ir,
    text: files.spec,
    added: before.added,
    written: writtenSpec(before.ir, before.added),
    references: before.references,
    roles,
    options,
  };
}

/**
 * What the operation edits, and what it adds or takes away; `spec` as it is compared with. A file
 * whose YAML cannot be read has no editor, unless the operation gives it anew (`replaced`).
 */
function openEditors(files: ProjectFiles, spec: string, replaced?: string) {
  // Each companion gets an editor: its file, or a new one if it may be created.
  const start = (key: (typeof COMPANIONS)[number]["key"], empty?: string) => files[key] ?? empty;
  const added: { theme: ThemeIR; text: string; path?: string }[] = [];
  const drawn: { drawing: DrawingIR; text: string }[] = [];
  const drawings: DrawingFiles = {
    // One added a step before in the same operation is there too.
    get: (name) =>
      drawn.find((d) => d.drawing.name === name)?.drawing ?? drawingNamed(name, files.drawings),
    names: (files.drawings ?? []).map((drawing) => drawing.name),
    add: (drawing, text) => void drawn.push({ drawing, text }),
  };
  const themes: ThemeFiles = {
    get: (name) => themeNamed(name, files.themes),
    names: themeNames(files.themes),
    projectNames: (files.themes ?? []).map((theme) => theme.name),
    add: (theme, text) => void added.push({ theme, text }),
    update: (theme, text) => {
      if (!files.themes?.some((own) => own.name === theme.name))
        throw new OperationError(`There is no project theme "${theme.name}" to update.`);
      const path = files.themePaths?.[theme.name] ?? `themes/${theme.name}.yml`;
      if (!/^themes\/[a-zA-Z0-9_-]+\.ya?ml$/.test(path))
        throw new OperationError("A theme update must stay in this project's themes folder.");
      added.push({ theme, text, path });
    },
  };
  // The language files: those the project has, those added, those taken away.
  const translated = new Map(
    Object.entries(files.translations ?? {}).map(([l, text]) => [l, new YamlEditor(text)]),
  );
  const removedLanguages = new Set<string>();
  const translations: TranslationFiles = {
    get: (language) => translated.get(language),
    add: (language, text) => {
      translated.set(language, new YamlEditor(text));
      removedLanguages.delete(language);
    },
    remove: (language) => {
      translated.delete(language);
      removedLanguages.add(language);
    },
  };
  const editors = {
    ...(files.written ? { written: files.written } : {}),
    ...(files.plugins ? { plugins: files.plugins } : {}),
    spec: new YamlEditor(spec),
    themes,
    drawings,
    translations,
    ...Object.fromEntries(
      COMPANIONS.flatMap((c) => {
        const text = c.file === replaced && torn(files[c.key]) ? "" : start(c.key, c.empty);
        return text === undefined ? [] : [[c.key, new YamlEditor(text)]];
      }),
    ),
  } as Editors;
  return { editors, added, drawn, translated, removedLanguages };
}

/** What is wrong with a text's YAML, if anything. */
const torn = (text: string | undefined) =>
  text === undefined ? undefined : parseDocument(text).errors[0];

/** Refuses a change while the YAML of another of the project's files cannot be read. */
function tornFile(files: ProjectFiles, replaced: unknown): Refusal | undefined {
  const others: [string, string | undefined][] = [
    ...COMPANIONS.map((c): [string, string | undefined] => [c.file, files[c.key]]),
    ...Object.entries(files.translations ?? {}).map(([l, t]): [string, string] => [
      translationPath(l),
      t,
    ]),
  ];
  for (const [file, text] of others) {
    const error = file === replaced ? undefined : torn(text);
    if (!error) continue;
    const at = new LineCounter();
    parseDocument(text as string, { lineCounter: at });
    const { line, col } = at.linePos(error.pos[0]);
    return fail(hadErrors(file), [
      {
        severity: "error",
        code: "yaml-syntax",
        message: error.message.split("\n")[0] as string,
        file,
        line,
        column: col,
      },
    ]);
  }
  return undefined;
}

type Before = Exclude<ReturnType<typeof readSpec>, Refusal>;
type Opened = ReturnType<typeof openEditors>;

/** Runs the operation, then lets the rest of the files follow what it did. */
function runOperation(
  op: AnyOperation,
  args: OperationArgs,
  files: ProjectFiles,
  { editors, translated }: Opened,
  before: Before,
) {
  let effects: Effect[];
  const notes: string[] = [];
  const lost: MediaSlot[] = [];
  /** The plugins whose follow changed their section. */
  const followedPlugins = new Set<string>();
  try {
    // What the operation says for the person (a note) is not something the others follow.
    const done = op.apply(editors, args, before.ir);
    effects = done.filter((e): e is Effect => !("note" in e));
    for (const e of done) if ("note" in e) notes.push(e.note);
    // A renamed model, page, action or query: every place the spec names it is rewritten from
    // where the parser saw the name in the text as it was, then its own key; the companions do
    // the same for their files in their follow. The operation itself only checks and says what it
    // renames.
    for (const effect of effects) {
      if (effect.kind === "rename-field" || !("to" in effect)) continue;
      const [kind, section] = RENAMED[effect.kind];
      editors.spec.replaceAll(
        renameReferences(editors.spec.text, before.references, kind, effect.from, effect.to),
      );
      editors.spec.renameKey([section, effect.from], effect.to);
    }
    // The other sections and the companions follow what the operation did (a field renamed, a
    // page removed); one of them may refuse, when something it owns still needs what went away.
    for (const effect of effects) {
      // An edited spec says itself what its other sections now name, and is checked as a whole:
      // following a changed or removed field from the spec before it would refuse, or write back,
      // what the same edit mended. The companions, which it does not touch, do follow.
      const edited = op.name === "editSpec";
      for (const s of edited ? [] : SECTIONS) {
        const followed = s.follow?.(editors.spec, effect, before.ir, before.written);
        if (followed && "refusal" in followed) return fail(followed.refusal);
        if (followed) notes.push(followed.note);
      }
      for (const plugin of files.plugins ?? []) {
        const followed = followWithPlugin(plugin, editors.spec, effect);
        if (followed && "refusal" in followed) return fail(followed.refusal);
        if (followed?.wrote) followedPlugins.add(plugin.key);
        if (followed?.note) notes.push(followed.note);
      }
      for (const c of COMPANIONS) {
        const editor = editors[c.key];
        const followed = editor && c.follow?.(editor, effect, before.ir);
        if (followed && "refusal" in followed) return fail(followed.refusal);
        if (followed) notes.push(followed.note);
        // A language file has the content file's keys: what moves there moves in each.
        if (c.key === "content")
          for (const language of translated.values()) c.follow?.(language, effect, before.ir);
      }
    }
    // A kept picture is kept as the picture it was: whatever operation put another file in its
    // place, the owner is asked again (picture-kinds.md §6). Here, so no operation has to remember.
    if (editors.content && files.content !== undefined && !torn(files.content)) {
      const was = new YamlEditor(files.content).get([]);
      forgetKept(was, editors.content);
      lost.push(...lostMedia(was, editors.content.get([])));
    }
  } catch (error) {
    // An edit the files cannot take is the operation failing too, not a crash.
    if (error instanceof OperationError) {
      const { hint, plain } = error;
      return {
        ...fail(error.message),
        ...(hint === undefined ? {} : { hint }),
        ...(plain === undefined ? {} : { plain }),
      };
    }
    if (error instanceof EditError) return fail(error.message);
    throw error;
  }
  return { effects, notes, lost, followedPlugins };
}

type Run = Exclude<ReturnType<typeof runOperation>, Refusal>;

/** The spec as the operation leaves it, which must be valid; the kept rules are settled on it. */
function checkSpec(
  name: string,
  files: ProjectFiles,
  editors: Editors,
  before: Before,
  { effects, notes, followedPlugins }: Run,
) {
  // The roles the spec may name are the auth file's as it is now: an operation may have changed them.
  const rolesAfter = editors.auth ? roleNames(editors.auth.text) : before.roles;
  const after = validateSpec(
    { path: "smithable.yml", text: editors.spec.text },
    { ...before.options, ...(rolesAfter ? { roles: rolesAfter } : {}) },
  );
  if (!after.ir)
    return fail(
      "broken" in before
        ? "The new smithable.yml still has errors."
        : `${name} would make smithable.yml invalid.`,
      after.diagnostics,
    );
  const refusal = pluginStorageRefusal(
    name,
    followedPlugins,
    before,
    { ir: after.ir, added: after.added },
    effects,
  );
  if (refusal) return fail(refusal);
  // Here, so no operation has to remember; the one that sets a default has said it.
  if (!("unknown" in before) && name !== "setFieldDefault")
    notes.push(...changedDefaults(before.ir, after.ir, effects));
  // A kept rule whose role, model or date is not the one the owner said yes about asks again
  // (docs/design/keep-checking.md §6). Here, so no operation has to remember.
  if (editors.kept)
    notes.push(
      ...settleKept(
        editors.kept,
        { ir: after.ir, roles: rolesAfter },
        { text: files.kept, ir: before.ir, names: namesAfter(effects) },
      ),
    );
  return { ir: after.ir };
}

/**
 * Refuses a file with problems. Those it had before the change are not the change's doing: when it
 * has no other, that is said; else only the new ones are shown.
 */
function refuseFile(name: string, file: string, problems: Diagnostic[], was: () => Diagnostic[]) {
  const errors = (found: Diagnostic[]) => found.filter((d) => d.severity === "error");
  const old = new Set(errors(was()).map((d) => d.message));
  const fresh = errors(problems).filter((d) => !old.has(d.message));
  if (!old.size) return fail(`${name} would make ${file} invalid.`, problems);
  return fresh.length
    ? fail(`${name} would make ${file} invalid.`, fresh)
    : fail(hadErrors(file), errors(problems));
}

/** Checks the companion files to write; also gives the project's files with the added themes. */
function checkCompanions(
  name: string,
  files: ProjectFiles,
  { editors, added }: Opened,
  before: Before["ir"],
  ir: Before["ir"],
) {
  // A companion file is written (and so checked) if the project has one or the operation
  // changed it. A theme added by the operation counts for the check, so the ux file may use it.
  const written: Partial<Record<(typeof COMPANIONS)[number]["key"], string>> = {};
  const known = added.length
    ? {
        ...files,
        themes: [
          ...(files.themes ?? []).filter(
            (theme) => !added.some((a) => a.theme.name === theme.name),
          ),
          ...added.map((a) => a.theme),
        ],
      }
    : files;
  for (const c of COMPANIONS) {
    const editor = editors[c.key];
    if (!editor || (files[c.key] === undefined && editor.text === c.empty)) continue;
    // Each companion sees the others as the operation leaves them: the sample users' roles and
    // what visitors may read (a public hero's facts, an outgoing text's view) are the auth file's
    // now, though the auth file is checked after the ux and content files (T3007).
    const problems = c.check(editor.text, ir, {
      ...known,
      ...(editors.content ? { content: editors.content.text } : {}),
      ...(editors.auth ? { auth: editors.auth.text } : {}),
      ...written,
    });
    if (hasErrors(problems))
      return refuseFile(name, c.file, problems, () => {
        const text = files[c.key];
        return text === undefined ? [] : c.check(text, before, files);
      });
    written[c.key] = editor.text;
  }
  return { known, written };
}

/** Why a cut-out cannot stand where the operation leaves it, if it cannot. */
function checkCutouts(
  name: string,
  editors: Editors,
  ir: Before["ir"],
  known: ProjectFiles,
): Refusal | undefined {
  // A licensed cut-out stands only in a split hero's own picture, which two files and the theme's
  // defaults say together (the layout is the one the page gets, not only the key written): a hand
  // edit of either, or a theme, cannot turn it into a backdrop (picture-providers.md §4). Closed on
  // doubt: a look that cannot be read is no split.
  if (editors.content?.text.includes("cutout")) {
    const authNow = editors.auth
      ? validateAuth({ path: "smithable.auth.yml", text: editors.auth.text }, ir).auth
      : undefined;
    const picture = validateContent(
      { path: "smithable.content.yml", text: editors.content.text },
      ir,
      undefined,
      authNow,
    ).content;
    const looks = validateUx(
      { path: "smithable.ux.yml", text: editors.ux.text },
      ir,
      known.themes ?? [],
      authNow,
      sectionImages(picture),
    ).ux;
    if (!picture || !looks)
      return fail(`${name} would put a cut-out where it cannot be checked.`, []);
    const placed = cutoutFindings(ir, picture, looks, "smithable.content.yml");
    if (placed.length) return fail(`${name} would put a cut-out where it cannot be.`, placed);
  }
}

/** Checks the language files and gives their texts. */
function checkTranslations(
  name: string,
  files: ProjectFiles,
  { editors, translated }: Opened,
  before: Before["ir"],
  ir: Before["ir"],
) {
  // Each language file against the content file as it is now: the same keys, texts only.
  const contentNow = translated.size
    ? validateContent({ path: "smithable.content.yml", text: editors.content?.text ?? "" }, ir)
        .content
    : undefined;
  const texts: Record<string, string> = {};
  for (const [language, editor] of translated) {
    if (contentNow) {
      const problems = validateContent({ path: translationPath(language), text: editor.text }, ir, {
        of: contentNow,
        language: language as Language,
      }).diagnostics;
      if (hasErrors(problems))
        return refuseFile(name, translationPath(language), problems, () => {
          const text = files.translations?.[language];
          const of = validateContent(
            { path: "smithable.content.yml", text: files.content ?? "" },
            before,
          ).content;
          return text === undefined || !of
            ? []
            : validateContent({ path: translationPath(language), text }, before, {
                of,
                language: language as Language,
              }).diagnostics;
        });
    }
    texts[language] = editor.text;
  }
  return { texts };
}

/** The result of an operation that passed every check. */
function changeResult(
  { op, args }: { op: AnyOperation; args: OperationArgs },
  files: ProjectFiles,
  { editors, added, drawn, translated, removedLanguages }: Opened,
  before: Before,
  after: Before["ir"],
  { effects, notes, lost }: Run,
  { known, written }: Exclude<ReturnType<typeof checkCompanions>, Refusal>,
  translationsNow: Record<string, string>,
): OperationResult {
  // The operation's own loss, apart from the stored files: the person is told of both.
  // Compared with nothing, a mend may lose anything: the person is asked.
  const unknown = "unknown" in before;
  const own = unknown || op.destructive(args, before.ir, after) || losesCode(effects);
  return {
    ok: true,
    files: {
      spec: editors.spec.text,
      ...(files.plugins ? { plugins: files.plugins } : {}),
      ...(known.themes ? { themes: known.themes } : {}),
      ...(files.drawings || drawn.length
        ? { drawings: [...(files.drawings ?? []), ...drawn.map((d) => d.drawing)] }
        : {}),
      ...(files.themePaths || added.length
        ? {
            themePaths: {
              ...files.themePaths,
              ...Object.fromEntries(
                added.map((a) => [a.theme.name, a.path ?? `themes/${a.theme.name}.yml`]),
              ),
            },
          }
        : {}),
      ...written,
      ...(translated.size ? { translations: translationsNow } : {}),
      ...(files.written ? { written: writtenAfter(files.written, effects) } : {}),
    },
    added: [
      ...added.map((a) => ({ path: a.path ?? `themes/${a.theme.name}.yml`, text: a.text })),
      ...drawn.map((d) => ({ path: drawingPath(d.drawing.name), text: d.text })),
    ],
    removed: [...removedLanguages].map(translationPath),
    description: [
      op.describe(args, before.ir),
      ...(unknown
        ? ["the smithable.yml before it cannot be read, so what this takes away is not known"]
        : []),
      ...notes,
      ...lost.map((slot) => `loses the stored file of ${slotName(slot)}`),
    ].join("; "),
    destructive: own || lost.length > 0,
    ...(lost.length ? { lostMedia: lost, ...(own ? {} : { mediaOnly: true as const }) } : {}),
    effects,
  };
}

/** Turns CLI positional arguments into an operation's arguments, following `positional`. */
/**
 * Where a word came from and what a bare one means, for a caller that reads words from the command line:
 * `fileWords` are the indexes of words that stood for a file's text, `nullKeys` the options a typed
 * `null` word takes away (null), as a file whose text is null never does.
 */
export type ParseWordsOptions = { fileWords?: ReadonlySet<number>; nullKeys?: readonly string[] };

export function parseOperationArgs(
  op: AnyOperation,
  words: string[],
  options: ParseWordsOptions = {},
): OperationArgs {
  const properties = (op.schema.properties ?? {}) as Record<string, JsonSchema>;
  const args: OperationArgs = {};
  // "--name value" gives an argument by name: a list as "a,b", an object as "a=x,b=y"; a boolean
  // needs no value ("--use").
  const values: string[] = [];
  // For each word no option took: the list option given just before it, if any ("--pages home
  // items": items), to say how a list is written.
  const after: (string | undefined)[] = [];
  let lastList: string | undefined;
  for (let i = 0; i < words.length; i++) {
    // "--dry-run" names dryRun.
    const key = /^--([\w-]+)$/
      .exec(words[i] as string)?.[1]
      ?.replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
    const type = key === undefined ? undefined : properties[key]?.type;
    const next = words[i + 1];
    if (type === "boolean" && (next === undefined || /^--[\w-]+$/.test(next))) {
      args[key as string] = true;
      continue;
    }
    // An object with no pairs ("--copy" alone) is an empty one.
    if (type === "object" && (next === undefined || /^--[\w-]+$/.test(next))) {
      args[key as string] = args[key as string] ?? {};
      continue;
    }
    if (key === undefined || !properties[key] || next === undefined) {
      values.push(words[i] as string);
      after.push(lastList);
      continue;
    }
    const value = words[++i] as string;
    if (value === "null" && options.nullKeys?.includes(key) && !options.fileWords?.has(i)) {
      args[key] = null;
      continue;
    }
    lastList = type === "array" ? key : undefined;
    const takesObject = type === "object" || (Array.isArray(type) && type.includes("object"));
    const itemType = (properties[key]?.items as { type?: unknown } | undefined)?.type;
    const listsObjects =
      type === "array" &&
      (itemType === "object" || (Array.isArray(itemType) && itemType.includes("object")));
    args[key] =
      takesObject && /^\s*[[{]/.test(value)
        ? // Records and nested values come as JSON: --given '{"Customer":[{"id":1}]}'.
          jsonOf(key, value)
        : listsObjects && /^\s*[[{]/.test(value)
          ? // A list of objects comes as JSON, a list or one item at a time (T1213); a list of
            // words keeps its commas, so a page named "[draft]" stays a word:
            // --items '[{"title":"a","text":"b"}]', or --items '{"title":"a"}' --items '{…}'.
            [...((args[key] as unknown[] | undefined) ?? []), ...listOf(key, value)]
          : type === "array"
            ? // Repeated ("--pages home --pages items") adds to the list given before.
              [
                ...((args[key] as string[] | undefined) ?? []),
                ...value
                  .split(",")
                  .map((v) => v.trim())
                  .filter(Boolean),
              ]
            : type === "object"
              ? // Repeated ("--set a=1 --set b=2") adds to the pairs given before.
                {
                  ...(args[key] as object | undefined),
                  ...Object.fromEntries(pairsOf(value).map(pairOf)),
                }
              : scalarOf(value, type);
  }
  op.positional.forEach((spec, index) => {
    if (spec.startsWith("...")) {
      const key = spec.slice(3);
      const rest = values.slice(index);
      if (rest.length === 0) return;
      const type = properties[key]?.type;
      if (type === "object") {
        args[key] = Object.fromEntries(rest.map(pairOf));
      } else if (type === "array") {
        args[key] = rest;
      } else {
        args[key] = rest.join(" ");
      }
    } else if (values[index] !== undefined) {
      args[spec] = scalarOf(values[index] as string, properties[spec]?.type);
    }
  });
  // A word nothing took is refused, never dropped: on an operation about what is public, a list
  // value lost without a word would open or close the wrong thing.
  if (!op.positional.some((p) => p.startsWith("..."))) {
    const index = op.positional.length;
    const word = values[index];
    if (word !== undefined) {
      const list = after[index];
      const flag = (k: string) => `--${k.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
      if (list)
        throw new OperationError(
          `"${word}" is left over: a list is written with commas, e.g. ${flag(list)} ${[...((args[list] as string[]) ?? []), word].join(",")}.`,
        );
      if (word.startsWith("--")) {
        const known = word.slice(2).replace(/-(\w)/g, (_, c: string) => c.toUpperCase());
        throw new OperationError(
          properties[known] ? `${word} needs a value.` : `${op.name} has no option ${word}.`,
        );
      }
      throw new OperationError(
        `"${word}" is more than ${op.name} takes: ${op.name} ${op.positional.map((p) => `<${p}>`).join(" ")}${Object.keys(properties).some((k) => !op.positional.includes(k)) ? " [--options]" : ""}.`,
      );
    }
  }
  return args;
}

/** A JSON value given on the command line for an object argument; bad JSON is refused naming the option. */
function jsonOf(key: string, text: string, list = false): unknown {
  try {
    return JSON.parse(text);
  } catch (error) {
    const flag = `--${key.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`)}`;
    // A list flag takes two forms; the message names both (T1216).
    const forms = list ? ` Give a JSON list, or one JSON object per ${flag}.` : "";
    throw new OperationError(`${flag} is not JSON: ${(error as Error).message}.${forms}`);
  }
}

/** A list flag's JSON: a list as it is, one object as a list of one. */
function listOf(key: string, text: string): unknown[] {
  const value = jsonOf(key, text, true);
  return Array.isArray(value) ? value : [value];
}

/** A word as the schema's type: a number or a boolean when it says so and the word is one. */
function scalarOf(word: string, type: unknown): unknown {
  if ((type === "integer" || type === "number") && /^-?\d+(?:\.\d+)?$/.test(word))
    return Number(word);
  if (type === "boolean" && (word === "true" || word === "false")) return word === "true";
  return word;
}

/** "a=x,b=y" as its pairs; a comma inside parentheses or quotes is a formula's, not a separator. */
function pairsOf(text: string): string[] {
  const pairs: string[] = [];
  let depth = 0;
  let quote = "";
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (quote) {
      if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "," && depth === 0) {
      pairs.push(text.slice(start, i));
      start = i + 1;
    }
  }
  pairs.push(text.slice(start));
  return pairs.map((p) => p.trim()).filter(Boolean);
}

/** "name=value" as a pair; a bare name has an empty value. */
function pairOf(pair: string): [string, string] {
  const eq = pair.indexOf("=");
  return eq === -1 ? [pair, ""] : [pair.slice(0, eq), pair.slice(eq + 1)];
}

/** Checks required keys and unknown keys in the operation's words, then the values' types. */
function checkArgs(schema: JsonSchema, args: OperationArgs): string | undefined {
  const properties = (schema.properties ?? {}) as Record<string, JsonSchema>;
  for (const key of (schema.required ?? []) as string[]) {
    // An empty text is a value only where the argument says so (x-may-be-empty).
    const empty = args[key] === "" && properties[key]?.["x-may-be-empty"] !== true;
    if (args[key] === undefined || empty) return `"${key}" is missing.`;
  }
  for (const key of Object.keys(args))
    if (!Object.hasOwn(properties, key))
      return `Unknown argument "${key}": it takes ${Object.keys(properties).join(", ")}.`;
  return checkJson({ properties }, args, "")[0];
}
