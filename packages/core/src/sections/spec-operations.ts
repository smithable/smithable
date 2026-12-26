import { parseDocument } from "yaml";
import { COMPANIONS } from "../companion.js";
import type { YamlValue } from "../edit.js";
import { isLongText, type SpecIR, storageOf } from "../ir.js";
import {
  type AnyOperation,
  convertsField,
  type Effect,
  type Operation,
  OperationError,
} from "../operation.js";
import { called, noAuthFile } from "../plain.js";
import type { SpecPlugin } from "../plugin.js";
import { validateSpec } from "../spec.js";

const notThere = (path: (string | number)[], file: string) =>
  new OperationError(`${path.join(".")} is not in ${file}.`, {
    plain: `${called(path.slice(-2).join("."))} is not there any more. It may have been renamed or removed: look again before you change it.`,
  });

/** The spec a text holds, or nothing when it has errors (which the operation's checks then say). */
const readSpec = (text: string, plugins?: SpecPlugin[]): SpecIR | undefined =>
  validateSpec({ path: "smithable.yml", text }, plugins ? { plugins } : {}).ir;

/**
 * What the edited spec does to the records, as the effects its own operations would give: a field
 * gone (removeField), a stored one of another type or with other choices (changeField), a trash
 * turned off (setTrash); a model gone; and an outgoing message gone (removeOutgoing). So the same
 * questions and refusals follow, and the same files.
 */
function editEffects(before: SpecIR, after: SpecIR | undefined): Effect[] {
  if (!after) return [];
  const messages = before.outgoing
    .filter((o) => !after.outgoing.some((x) => x.name === o.name))
    .map((o): Effect => ({ kind: "remove-outgoing", outgoing: o.name }));
  const records = before.models.flatMap((model): Effect[] => {
    const now = after.models.find((m) => m.name === model.name);
    const fields = model.fields.flatMap((f): Effect[] => {
      const names = { model: model.name, field: f.name };
      const type = now?.fields.find((g) => g.name === f.name)?.type;
      if (!type) return [{ kind: "remove-field", ...names, storage: storageOf(f) }];
      if (storageOf(f) === "none" || JSON.stringify(type) === JSON.stringify(f.type)) return [];
      return [
        {
          kind: "change-field",
          ...names,
          choices: type.kind === "choice" ? type.values : [],
          picture: type.kind === "scalar" && (type.name === "picture" || type.name === "pictures"),
          ...(isLongText({ type }) ? { longText: true as const } : {}),
        },
      ];
    });
    if (!now) return [...fields, { kind: "remove-model", model: model.name }];
    return model.trash && !now.trash
      ? [...fields, { kind: "remove-trash", model: model.name }]
      : fields;
  });
  return [...records, ...messages];
}

/**
 * Whether an edit loses data: any of those effects, but a change of choices within the type, the
 * end of a field no column holds (a formula, a list of others) and the end of a message.
 */
const losesData = (before: SpecIR, after: SpecIR | undefined): boolean =>
  editEffects(before, after).some((e) =>
    e.kind === "change-field"
      ? convertsField(e, before, after)
      : e.kind !== "remove-outgoing" && !(e.kind === "remove-field" && e.storage === "none"),
  );

/** The files an edited text may replace, by the editor that holds each. */
export const EDITABLE_FILES = {
  "smithable.yml": "spec",
  "smithable.auth.yml": "auth",
  "smithable.ux.yml": "ux",
  "smithable.content.yml": "content",
  "smithable.context.yml": "context",
} as const;
export type EditableFile = keyof typeof EDITABLE_FILES;

/** A companion file as it begins when the project has none yet; none for the auth file. */
export const emptyFile = (file: EditableFile): string | undefined =>
  COMPANIONS.find((c) => c.file === file)?.empty;

/**
 * Studio's editor: the edited smithable.yml, or one of its companion files, replaces the current
 * one, through the same checks, migrations, checkpoint and undo as every operation. The specific
 * operations stay better for agents: a renamed field shows here as a removed and an added one.
 * With `path`, only that part of the file is set to `value` (null takes it away): what a form of
 * the spec writes where no operation of its own covers the key (docs/design/what-it-does.md §2).
 */
const editSpec: Operation<{
  text?: string;
  file?: EditableFile;
  path?: (string | number)[];
  value?: unknown;
}> = {
  name: "editSpec",
  summary:
    "Replace smithable.yml, or one of its companion files, with an edited version, as a whole.",
  schema: {
    type: "object",
    additionalProperties: false,
    properties: {
      text: { type: "string", description: "The complete new file (without path)." },
      path: {
        type: "array",
        items: { type: ["string", "integer"] },
        minItems: 1,
        description:
          "Only this part of the file, e.g. [app, timezone] or [pages, menu, order, lead].",
      },
      value: {
        description: "The part's new value with path; null takes the part away.",
      },
      file: {
        enum: Object.keys(EDITABLE_FILES),
        description: "Which file; smithable.yml when not said.",
      },
    },
  },
  positional: ["text"],
  describe: ({ file, path }) =>
    path
      ? `Set ${path.join(".")} in ${file ?? "smithable.yml"}`
      : `Edit ${file ?? "smithable.yml"}`,
  destructive: ({ text, file, path, value }, ir, after) =>
    (file ?? "smithable.yml") === "smithable.yml" &&
    // Data lost either way, the whole text or one part (a model's fields set anew), asks.
    (path
      ? after
        ? losesData(ir, after)
        : path[0] === "models" && value === null
      : text !== undefined && losesData(ir, after ?? readSpec(text))),
  apply(editors, { text, file = "smithable.yml", path, value }, ir) {
    if (path) {
      // A form that forgot the value must not delete: null says so.
      if (value === undefined)
        throw new OperationError("path needs value; null takes the part away.");
      // A list's item by its place, as the YAML library reads a key: "0", "1", …
      const at = path.map(String);
      const editor = editors[EDITABLE_FILES[file]];
      if (!editor) throw noAuthFile();
      if (value === null) {
        if (!editor.has(at)) throw notThere(path, file);
        editor.remove(at);
      } else if (editor.has(at)) editor.set(at, value as YamlValue);
      else {
        // A key the part does not have yet is added under its parent, which must be a mapping
        // there is (a form writing a merge's fields or a split's move for the first time), so the
        // entry's comments and its neighbours stay as they are. The first missing part of the
        // path is named; a list takes no item by path, and a scalar takes no key.
        const parent = at.slice(0, -1);
        for (let i = 1; i <= parent.length; i++)
          if (!editor.has(parent.slice(0, i))) throw notThere(parent.slice(0, i), file);
        const node = parent.length ? editor.get(parent) : editor.get([]);
        const key = path[path.length - 1];
        if (typeof key !== "string" || Array.isArray(node))
          throw new OperationError(
            `${parent.join(".") || file} is a list; a path adds no item to it.`,
          );
        if (node === null || typeof node !== "object")
          throw new OperationError(`${parent.join(".")} is a value, not a part with keys.`);
        editor.add(parent, key, value as YamlValue);
      }
      return file === "smithable.yml"
        ? editEffects(ir, readSpec(editors.spec.text, editors.plugins))
        : [];
    }
    if (text === undefined)
      throw new OperationError("editSpec needs the file's text, or a path and its value.");
    const doc = parseDocument(text);
    if (doc.errors.length)
      throw new OperationError(`The YAML is not valid: ${doc.errors[0]?.message.split("\n")[0]}`);
    if (file === "smithable.yml") {
      editors.spec.replaceAll(text);
      return editEffects(ir, readSpec(text, editors.plugins));
    }
    const editor = editors[EDITABLE_FILES[file]];
    if (!editor) throw noAuthFile();
    editor.replaceAll(text);
    return [];
  },
};

export const specOperations: AnyOperation[] = [editSpec];
