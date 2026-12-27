import {
  checkKeys,
  mapEntries,
  type ParseContext,
  readBoolean,
  readString,
  TAKEN_NAME,
} from "../context.js";
import type { QueryIR } from "../ir.js";
import { plural } from "../naming.js";
import { type Operation, OperationError, refTo } from "../operation.js";
import { noSuch, taken } from "../plain.js";
import type { SpecSection } from "../section.js";
import { FIELD_NAME_PATTERN, nameRule, RESERVED_WORDS } from "./names.js";
import { readSemanticText, TEXT_KEYS } from "./text.js";
import { textSchema } from "./text-schema.js";
import { checkNewName, writtenOf } from "./written-code.js";

/**
 * Queries: records chosen or ordered by code, for what a filter cannot say (the customers
 * most likely to churn). The spec names the query and what it returns; its implementation
 * is src/custom/queries/<query>.ts, created once as a stub that returns every readable record.
 */
const addQuery: Operation<{ query: string; returns: string; intent?: string }> = {
  name: "addQuery",
  summary:
    "Add a custom query: records of a model chosen or ordered by code (e.g. customers most likely to churn). Its code is written afterwards, in src/custom/queries/.",
  sets: [
    "smithable.yml:queries.*",
    "smithable.yml:queries.*.custom",
    "smithable.yml:queries.*.returns",
    "smithable.yml:queries.*.intent",
  ],
  schema: {
    type: "object",
    required: ["query", "returns"],
    additionalProperties: false,
    properties: {
      query: { type: "string", description: "camelCase name, e.g. churnRisk." },
      returns: refTo(
        { ref: "model", label: "Kind of record" },
        { description: "The model whose records it returns, e.g. Customer." },
      ),
      intent: { type: "string", description: "What it finds and in which order, in one sentence." },
    },
  },
  positional: ["query", "returns"],
  describe: ({ query, returns }) => `Add query ${query} (${returns} records chosen by code)`,
  destructive: () => false,
  apply({ spec }, { query, returns, intent }, ir) {
    if (!FIELD_NAME_PATTERN.test(query))
      throw new OperationError(`Query name "${query}" must be camelCase, like "churnRisk".`);
    if (ir.queries.some((q) => q.name === query)) throw taken("query", query);
    const model = returns.replace(/\[\]$/, "");
    if (!ir.models.some((m) => m.name === model)) throw noSuch("model", model, ir);
    const value = { custom: true, returns: `${model}[]`, ...(intent ? { intent } : {}) };
    if (spec.has(["queries"])) spec.add(["queries"], query, value);
    else spec.add([], "queries", { [query]: value });
    return [];
  },
};

const removeQuery: Operation<{ query: string }> = {
  name: "removeQuery",
  summary:
    "Remove a custom query. Code written for it in src/custom/queries/ goes with it, once confirmed.",
  sets: ["smithable.yml:queries.*"],
  schema: {
    type: "object",
    required: ["query"],
    additionalProperties: false,
    properties: { query: { type: "string", description: "The query, e.g. churnRisk." } },
  },
  positional: ["query"],
  describe: ({ query }) => `Remove query ${query}`,
  destructive: () => false,
  apply({ spec, written }, { query }, ir) {
    if (!ir.queries.some((q) => q.name === query)) throw noSuch("query", query, ir);
    for (const { id, pattern } of ir.pages) {
      const tile =
        pattern.kind === "dashboard" ? pattern.items.find((i) => i.query === query) : undefined;
      if (tile)
        throw new OperationError(
          `The "${tile.name}" tile of the ${id} page shows the query "${query}"; change or remove it first.`,
        );
    }
    const mail = ir.outgoing.find((o) => o.list?.query === query);
    if (mail)
      throw new OperationError(
        `"${mail.name}" under outgoing lists the query "${query}"; change or remove it first.`,
      );
    spec.removeAndPrune(["queries", query], 0);
    const code = writtenOf(written, "query", query);
    return [{ kind: "remove-query", query, ...(code.length ? { code } : {}) }];
  },
};

const renameQuery: Operation<{ from: string; to: string }> = {
  name: "renameQuery",
  summary:
    "Rename a custom query, keeping the code written for it. The dashboards and mails that show it follow.",
  schema: {
    type: "object",
    required: ["from", "to"],
    additionalProperties: false,
    properties: {
      from: { type: "string", description: "The query, e.g. churnRisk." },
      to: { type: "string", description: "The new name, camelCase, like atRisk." },
    },
  },
  positional: ["from", "to"],
  describe: ({ from, to }) => `Rename query ${from} to ${to}`,
  destructive: () => false,
  apply(editors, { from, to }, ir) {
    checkNewName(
      editors,
      "query",
      ir.queries.map((q) => q.name),
      from,
      to,
    );
    // The key and the places that name it are rewritten by applyOperation from the effect.
    const code = writtenOf(editors.written, "query", from);
    return [{ kind: "rename-query", from, to, ...(code.length ? { code } : {}) }];
  },
};

export const queriesSection: SpecSection<"queries"> = {
  key: "queries",
  required: false,
  operations: [addQuery, removeQuery, renameQuery],
  schema: {
    type: "object",
    description: "Records chosen or ordered by code in src/custom/queries/.",
    propertyNames: { pattern: FIELD_NAME_PATTERN.source },
    additionalProperties: {
      type: "object",
      required: ["custom", "returns"],
      additionalProperties: false,
      properties: {
        custom: { const: true, description: "Implemented in src/custom/queries/." },
        returns: {
          type: "string",
          pattern: "^[A-Z][A-Za-z0-9]*\\[\\]$",
          description: 'The records it returns, e.g. "Customer[]".',
        },
        ...textSchema,
      },
    },
  },
  parse(ctx, node) {
    if (node === undefined) return [];
    const queries: QueryIR[] = [];
    for (const { key, keyNode, value } of mapEntries(ctx, node, `"queries"`) ?? []) {
      if (!FIELD_NAME_PATTERN.test(key)) {
        ctx.error(keyNode, "invalid-name", nameRule("query", key));
        continue;
      }
      ctx.define("query", key);
      const where = `query "${key}"`;
      const known = checkKeys(ctx, mapEntries(ctx, value, where) ?? [], where, {
        allowed: ["custom", "returns", ...TEXT_KEYS],
        later: ["input", "sql", "where"],
        content: ["label", "title"],
      });
      const byKey = new Map(known.map((e) => [e.key, e]));
      const custom = byKey.get("custom");
      if (!custom || readBoolean(ctx, custom.value, `"custom"`) !== true) {
        ctx.error(custom?.value ?? keyNode, "missing-key", `Query "${key}" needs "custom: true".`);
        continue;
      }
      const returns = byKey.get("returns");
      const text = returns ? readString(ctx, returns.value, `"returns" of ${where}`) : undefined;
      const model = /^([A-Z][A-Za-z0-9]*)\[\]$/.exec(text ?? "")?.[1];
      if (!model) {
        ctx.error(
          returns?.value ?? keyNode,
          "invalid-query",
          `${where.charAt(0).toUpperCase()}${where.slice(1)} needs "returns: <Model>[]", the records it returns.`,
        );
        continue;
      }
      ctx.reference("model", model, returns?.value ?? keyNode);
      ctx.mark(`query:${key}`, keyNode);
      // Kept even when refused, as an action is.
      queries.push({ name: key, custom: true, returns: model, ...readSemanticText(ctx, known) });
    }
    checkQueryNames(ctx, queries);
    return queries;
  },
};

/** Refuses a query named as a word the code reserves (its function has its name), with a name that fits. */
function checkQueryNames(ctx: ParseContext, queries: QueryIR[]): void {
  for (const { name, returns } of queries) {
    if (!RESERVED_WORDS.has(name)) continue;
    const better = `${name}${plural(returns)}`;
    const fits = !queries.some((q) => q.name === better);
    ctx.error(
      ctx.at(`query:${name}`),
      TAKEN_NAME,
      `Query name "${name}" is a word the code reserves: ${fits ? `name the query "${better}"` : "choose another name"}.`,
    );
  }
}
