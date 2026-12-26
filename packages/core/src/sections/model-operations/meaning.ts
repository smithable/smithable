// The meaning of a concept for the assistant and developers (../model-operations.ts): setMeaning,
// and where each concept's semantic text sits in the spec.

import type { YamlValue } from "../../edit.js";
import type { SpecIR } from "../../ir.js";
import { type Operation, OperationError } from "../../operation.js";
import { called, noField, noSuch } from "../../plain.js";
import { longForm } from "./field-rules.js";
import { fieldPath } from "./shared.js";

/** Where a concept's semantic text sits in the spec, and the model and field when it is a field's. */
function meaningPath(
  ir: SpecIR,
  concept: string,
): { path: ReturnType<typeof fieldPath>; field?: { model: string; name: string } } {
  if (concept === "app") return { path: ["app"] };
  // A query's name may also be a page's or an action's: query:<name> says which.
  const query = concept.startsWith("query:") ? concept.slice(6) : undefined;
  if (query !== undefined) {
    if (!ir.queries.some((q) => q.name === query)) throw noSuch("query", query, ir);
    return { path: ["queries", query] };
  }
  if (
    ir.queries.some((q) => q.name === concept) &&
    (ir.models.some((m) => m.name === concept) ||
      ir.actions.some((a) => a.name === concept) ||
      ir.pages.some((p) => p.id === concept))
  )
    throw new OperationError(
      `"${concept}" is a query and something else too: say query:${concept} for the query.`,
    );
  if (ir.models.some((m) => m.name === concept)) return { path: ["models", concept] };
  if (ir.actions.some((a) => a.name === concept)) return { path: ["actions", concept] };
  if (ir.pages.some((p) => p.id === concept)) return { path: ["pages", concept] };
  if (ir.queries.some((q) => q.name === concept)) return { path: ["queries", concept] };
  const dot = concept.indexOf(".");
  if (dot > 0) {
    const m = concept.slice(0, dot);
    const f = concept.slice(dot + 1);
    const found = ir.models.find((x) => x.name === m);
    if (!found) throw noSuch("model", m, ir);
    if (!found.fields.some((x) => x.name === f)) throw noField(m, f, ir);
    return { path: fieldPath(m, f, ir), field: { model: m, name: f } };
  }
  throw new OperationError(
    `There is no "${concept}" to explain: say app, a model, a field as Model.field, an action, a page or a query.`,
    {
      plain: `There is nothing called ${called(concept)} to describe. It may have been renamed or removed: choose one that is there.`,
    },
  );
}

/** Meaning text for the assistant and developers (docs/design/ask-words.md §2): set, or removed when empty. */
export const setMeaning: Operation<{ concept: string; description?: string; intent?: string }> = {
  name: "setMeaning",
  sets: [
    "smithable.yml:app.intent",
    "smithable.yml:models.*.description",
    "smithable.yml:models.*.intent",
    "smithable.yml:models.*.fields.*.description",
    "smithable.yml:models.*.fields.*.intent",
    "smithable.yml:pages.*.description",
    "smithable.yml:pages.*.intent",
    "smithable.yml:actions.*.description",
    "smithable.yml:actions.*.intent",
    "smithable.yml:queries.*.description",
    "smithable.yml:queries.*.intent",
  ],
  summary:
    "Explain what something means, for the assistant and developers, never shown to visitors: the app, a model, a field (Model.field), an action, a page or a query gets a description (what it is) or an intent (what it should achieve). A choice field's short description goes in the assistant's summary, so a word that is both a value and a word people use loosely is read as the app means it. An empty text removes the key.",
  schema: {
    type: "object",
    required: ["concept"],
    additionalProperties: false,
    properties: {
      concept: {
        type: "string",
        minLength: 1,
        description:
          "app, a model, Model.field, an action, a page or a query (query:<name> when a page or an action has its name).",
      },
      description: {
        type: "string",
        description:
          'What it is, e.g. "In a question, down means any status but operational". Empty removes it.',
      },
      intent: { type: "string", description: "The outcome it should achieve. Empty removes it." },
    },
  },
  positional: ["concept", "description"],
  describe: ({ concept, description, intent }) =>
    [description, intent].some((t) => t !== undefined && t.trim())
      ? `Explained what ${concept} means to the assistant`
      : `Removed the explanation of ${concept}`,
  destructive: () => false,
  apply({ spec }, { concept, description, intent }, ir) {
    if (description === undefined && intent === undefined)
      throw new OperationError("Say a --description, an --intent, or both.");
    const { path, field } = meaningPath(ir, concept);
    if (field) {
      // A field written as shorthand gets the long form, its type as its own key, and is back
      // to the shorthand when the last extra key goes (as setUnique and the field rules do).
      const current = spec.get(path);
      const long: Record<string, YamlValue> =
        typeof current === "object" && current !== null
          ? { ...(current as Record<string, YamlValue>) }
          : longForm(String(current));
      for (const [key, value] of [
        ["description", description],
        ["intent", intent],
      ] as const) {
        if (value === undefined) continue;
        if (value.trim()) long[key] = value.trim();
        else delete long[key];
      }
      // A choice's default stays its own key: "=" on a choice is refused.
      const choice =
        ir.models.find((x) => x.name === field.model)?.fields.find((x) => x.name === field.name)
          ?.type.kind === "choice";
      const keys = Object.keys(long).filter((k) => k !== "type" && (choice || k !== "default"));
      spec.set(
        path,
        keys.length
          ? long
          : long.default === undefined
            ? String(long.type)
            : `${String(long.type)} = ${String(long.default)}`,
      );
      return [];
    }
    for (const [key, value] of [
      ["description", description],
      ["intent", intent],
    ] as const) {
      if (value === undefined) continue;
      spec.put([...path, key], value.trim() || undefined);
    }
    return [];
  },
};
