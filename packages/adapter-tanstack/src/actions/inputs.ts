// An action's names, the types of its input and output fields, and its input schema's own module.

import { type ActionIR, type FieldIR, kebab, pascal, USER_MODEL } from "@smithable/core";
import { textBounds } from "../data.js";
import { HEADER, literal } from "../shared.js";

// ── Actions ──────────────────────────────────────────────────────────────────

/** The Zod schema of one input field of an action. */
export function zodFor(field: FieldIR): string {
  let schema: string;
  if (field.type.kind === "choice") schema = `z.enum(${literal(field.type.values)})`;
  else if (field.type.kind === "relation")
    schema =
      field.type.model === USER_MODEL
        ? "z.string()"
        : field.type.many
          ? // The rows picked, each once; a program gives at most a thousand at a time.
            "z.array(z.number().int()).min(1).max(1000).transform((ids) => [...new Set(ids)])"
          : "z.number().int()";
  else {
    switch (field.type.name) {
      case "int":
      case "money":
        schema = "z.number().int()";
        break;
      case "decimal":
        schema = "z.number()";
        break;
      case "bool":
        schema = "z.boolean()";
        break;
      case "datetime":
        schema = "z.date()";
        break;
      case "email":
        schema = "z.email(w.enterValidEmail)";
        break;
      case "url":
        schema = "z.url(w.enterValidUrl)";
        break;
      case "date":
        schema = "z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/, w.enterValidDate)";
        break;
      default:
        schema = `z.string()${["string", "text", "markdown"].includes(field.type.name) ? textBounds(field) : field.required ? ".trim().min(1, w.required)" : ""}`;
    }
  }
  return field.required ? schema : `${schema}.nullish()`;
}

/** The TypeScript type of one output field of an action. */
export function outputType(field: FieldIR): string {
  const base =
    field.type.kind === "choice"
      ? field.type.values.map((v) => JSON.stringify(v)).join(" | ")
      : field.type.kind === "relation"
        ? field.type.model === USER_MODEL
          ? "string"
          : "number"
        : ["int", "decimal", "money"].includes(field.type.name)
          ? "number"
          : field.type.name === "bool"
            ? "boolean"
            : field.type.name === "datetime"
              ? "Date"
              : "string";
  return field.required ? base : `${base} | null`;
}

/**
 * What the generated code calls an action and its parts. Each value has an underscore, which no
 * name in a spec may hold (FIELD_NAME_PATTERN), so whatever an action is called, it is never the
 * name of something else in a file that uses it: an import, a page's own variable, a model's part
 * or another action's.
 */
export function actionNames(action: ActionIR) {
  const type = pascal(action.name);
  return {
    /** The action itself, as a page calls it. */
    call: `${action.name}_action`,
    /** Its button above a list, for one with a page of its own. */
    button: `${action.name}_button`,
    input: `${action.name}_input`,
    inputType: `${type}Input`,
    outputType: `${type}Output`,
    ui: `${action.name}_ui`,
    access: `${action.name}_access`,
    fits: `${action.name}_fits`,
    asks: `${action.name}_asks`,
    runMany: `run${type}Many`,
    /** The two under a name of their own, for a file with others that begin with run. */
    ownRun: `${action.name}_run`,
    ownRunMany: `${action.name}_run_many`,
    many: `${action.name}_many`,
    askUi: `${action.name}_ask_ui`,
    askOptions: `${action.name}_ask_options`,
    /** A custom action's people to choose from, for who may run it (T3261). */
    userOptions: `${action.name}_user_options`,
    run: `run${type}`,
    /** A standard action that asks first (record-documents.md §6): its question, on the server and as the page calls it. */
    question: `question${type}`,
    questionFn: `${action.name}_question`,
    /** A custom action's fence (intents.md §6): the type of what its code may reach. */
    touches: `${type}Touches`,
    /** A merge (intents.md §3): which stays, and what merging two would do (the server's, the form's). */
    keep: `${action.name}_keep`,
    preview: `preview${type}`,
    previewFn: `${action.name}_preview`,
    /** A split (intents.md §4): its undo, on the server and as the page calls it. */
    undo: `undo${type}`,
    undoFn: `${action.name}_undo`,
    module: `#/generated/actions/${kebab(action.name)}`,
    custom: `#/custom/actions/${kebab(action.name)}`,
  };
}

/** What a part of an action was called before its name had an underscore: close_ask_ui was closeAskUi. */
export const earlierActionName = (name: string): string =>
  name.replace(/_action$/, "").replace(/_([a-z])/g, (_, letter: string) => letter.toUpperCase());

/**
 * An action's module with its parts under their earlier names too, for an app with pages of its own:
 * one that `customize` made before takes them by those. An export's name is no variable of the
 * file, so these meet nothing there.
 */
export function withEarlierNames(module: string): string {
  const parts = [...module.matchAll(/^export (?:const|function|async function) (\w+_\w+)/gm)];
  return `${module}
// The names a page made before may use.
export {
${parts.map(([, name = ""]) => `  ${name} as ${earlierActionName(name)},`).join("\n")}
};
`;
}

/**
 * A custom action's input schema, in a module of its own: only its form and its server function
 * load it, so the validation library is not in every first page (the action's module is shared
 * by several of a page's chunks and may end up in the entry).
 */
/** Whether a generated schema references the kit's words (`w.…`) outside its string literals, so a choice value spelled "w.x" does not count. */
export function usesWords(schema: string): boolean {
  return /(^|[^\w$.])w\.[A-Za-z_$]/.test(
    schema.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|`(?:[^`\\]|\\.)*`/g, '""'),
  );
}

export function actionInputModule(action: ActionIR): string {
  const a = actionNames(action);
  const inputs = action.input.map((field) => ({ field, schema: zodFor(field) }));
  const words = inputs.some(({ schema }) => usesWords(schema))
    ? '\nimport { w } from "#/kit/words";'
    : "";
  return `${HEADER}import { z } from "zod";${words}

/** What the "${action.name}" action needs. */
export const ${a.input} = z.object({
${inputs.map(({ field, schema }) => `  ${field.name}: ${schema},`).join("\n")}
});

export type ${a.inputType} = z.infer<typeof ${a.input}>;
`;
}
