// Project plugins (ARCHITECTURE §5.1): a top-level section Smithable does not know, handled by
// code in the project (smithable/plugins/<key>/plugin.mjs, declared in smithable.context.yml).
// The host loads the module; the engine only calls it, so this stays pure and browser-safe.
import { type Document, isMap, isSeq, type ParsedNode, visit } from "yaml";
import type { Entry, ParseContext } from "./context.js";
import type { FieldIR, SpecIR } from "./ir.js";
import { identifier, kebab } from "./naming.js";
import { type AnyOperation, OperationError, refTo } from "./operation.js";
import type { JsonSchema } from "./section.js";
import { didYouMean } from "./suggest.js";

/**
 * An addition to an entry smithable.yml already has: a field on an existing model, a section
 * on an existing landing page, a page in a menu. Never a change or a removal: what the spec
 * says stays true, which is what makes a plugin safe to regenerate with.
 */
export type Patch =
  | { add: "field"; model: string; field: string; type: unknown }
  | { add: "section"; page: string; section: string; value?: unknown }
  | { add: "menu"; page: string; menu?: string; position?: number };

/**
 * What an operation did elsewhere in the spec, as a plugin's `follow` is told it: the renames and
 * removals its section may name. Not an operation's own Effect, which also has what is meant for
 * the host or for a migration. A kind added here puts PLUGIN_INTERFACE up by one.
 */
export type PluginEffect =
  | {
      kind: "rename-model" | "rename-page" | "rename-action" | "rename-query";
      from: string;
      to: string;
    }
  | { kind: "rename-field"; model: string; from: string; to: string }
  | { kind: "remove-field"; model: string; field: string }
  | { kind: "remove-page"; page: string }
  | { kind: "remove-section"; page: string; section: string }
  | { kind: "remove-action"; action: string }
  | { kind: "remove-query"; query: string };

/**
 * A plugin's answer to an effect: its section's new value, with a note for the confirmation if
 * there is something to say; why the change cannot be made; or nothing, when it is no concern of
 * the section's.
 */
export type PluginFollowed = { value: unknown; note?: string } | { refusal: string } | undefined;

export interface SpecPlugin {
  /** The version of the plugin interface it is written for (PLUGIN_INTERFACE). Missing is 1. */
  for?: number;
  /** The top-level key of smithable.yml it handles, e.g. "newsletter". */
  key: string;
  /** What the section means, for people and for AI. */
  description: string;
  /** JSON Schema of the section's value; checked before anything else. */
  schema: JsonSchema;
  /**
   * The ordinary spec the section stands for (models, pages, queries, actions), merged in as
   * if written by hand, so the built-in generators build it.
   */
  expand?(value: unknown): Record<string, Record<string, unknown>>;
  /** Additions to entries the spec already has (see Patch), applied after `expand`. */
  patch?(value: unknown): Patch[];
  /** Extra files, only under src/generated/plugins/<key>/. Must be deterministic. */
  generate?(value: unknown, ir: SpecIR): { path: string; content: string }[];
  /**
   * Operations on the section, like the built-in ones: they appear in the CLI, the MCP tools,
   * Studio's forms and what the AI may propose. A name a built-in operation already has is
   * prefixed with the plugin's key ("newsletter:addList").
   */
  operations?: AnyOperation[];
  /**
   * Keeps the section's value in step with a rename or a removal elsewhere in the spec (since
   * version 2). Pure, like `expand`. The value is a copy; what comes back is written only where
   * it differs.
   */
  follow?(value: unknown, effect: PluginEffect): PluginFollowed;
  /** The section in plain language for Builder's "Your app", one sentence per item. */
  summarize?(value: unknown): string[];
}

/**
 * What a plugin module may use without importing anything: a plugin is one ES module that also
 * runs in the browser, so it exports either the plugin, or a function of this API returning it.
 */
export interface PluginApi {
  OperationError: typeof OperationError;
  didYouMean: typeof didYouMean;
  identifier: typeof identifier;
  kebab: typeof kebab;
  refTo: typeof refTo;
}

export const PLUGIN_API: PluginApi = { OperationError, didYouMean, identifier, kebab, refTo };

/**
 * The version of the plugin interface, which a plugin's `for` names: a number of its own, neither
 * the engine's version nor the spec's. It goes up by one with every change a plugin can notice, an
 * addition too. docs/spec/v0.1.md says what it promises. 2 added `follow`; 3 a hint
 * and plain words on `OperationError`.
 */
export const PLUGIN_INTERFACE = 3;

/**
 * The oldest version the engine still runs. It moves only when something a plugin used is taken
 * away or changes its meaning, which is a Breaking changelog entry.
 */
export const PLUGIN_INTERFACE_OLDEST = 1;

/** What a plugin module exports: the plugin, or a factory given the API. */
export type PluginModule = SpecPlugin | ((api: PluginApi) => SpecPlugin);

/** The keywords checkJson checks. */
const CHECKED = new Set([
  "type",
  "enum",
  "properties",
  "required",
  "additionalProperties",
  "items",
  "pattern",
  "minimum",
  "maximum",
  "minItems",
  "maxItems",
  "uniqueItems",
  "minProperties",
]);

/** Keywords that say something about a value and ask nothing of it; so do all "x-" ones. */
const ANNOTATIONS = new Set([
  "$schema",
  "$comment",
  "title",
  "description",
  "default",
  "examples",
  "deprecated",
]);

/**
 * Throws on the first keyword checkJson would pass over, in the schema or one inside it: a
 * plugin's author would take it to be checked. `at` says where, for the message.
 */
export function refuseUnchecked(schema: unknown, at: string): void {
  if (!schema || typeof schema !== "object") return;
  for (const [keyword, value] of Object.entries(schema)) {
    if (!CHECKED.has(keyword) && !ANNOTATIONS.has(keyword) && !keyword.startsWith("x-"))
      throw new Error(
        `${at} uses "${keyword}", which Smithable does not check. It checks ${[...CHECKED].join(", ")}.`,
      );
    if (keyword === "properties")
      for (const [name, property] of Object.entries((value ?? {}) as object))
        refuseUnchecked(property, `${at}, at "${name}",`);
    if (keyword === "items" || keyword === "additionalProperties") refuseUnchecked(value, at);
  }
}

/** The sections a plugin may add to: the ones with named entries. */
const EXPANDABLE = ["models", "actions", "queries", "pages"];

/**
 * What the plugins added to the spec, by place: an entry ("models.Point"), a field on a model of
 * smithable.yml ("models.Customer.points") or a section on one of its landing pages
 * ("pages.home.subscribe").
 */
export type PluginAdditions = ReadonlySet<string>;

/**
 * The spec as smithable.yml writes it, for the sections' `follow`: what a plugin added is not in
 * the text, so nothing there can be edited, and the plugin's own section answers for it. Its
 * pages, landing sections and actions are left out; its models and fields stay by name and type,
 * since what is written may name them (a capacity per a field the plugin added).
 */
export function writtenSpec(ir: SpecIR, added: PluginAdditions): SpecIR {
  if (!added.size) return ir;
  const bare = ({ name, type, required, unique }: FieldIR): FieldIR => ({
    name,
    type,
    required,
    unique,
  });
  return {
    ...ir,
    models: ir.models.map((m) =>
      added.has(`models.${m.name}`)
        ? { name: m.name, fields: m.fields.map(bare) }
        : {
            ...m,
            fields: m.fields.map((f) => (added.has(`models.${m.name}.${f.name}`) ? bare(f) : f)),
          },
    ),
    actions: ir.actions.filter((a) => !added.has(`actions.${a.name}`)),
    pages: ir.pages
      .filter((p) => !added.has(`pages.${p.id}`))
      .map((p) => ({
        ...p,
        sections: p.sections.filter((s) => !added.has(`pages.${p.id}.${s.name}`)),
      })),
  };
}

/**
 * Checks each plugin section against its schema and merges its expansion into the document's
 * sections. Returns the sections' values, by key, for the IR's `extensions`, and what was added.
 */
export function applyPlugins(
  ctx: ParseContext,
  doc: Document.Parsed,
  byKey: Map<string, Entry>,
  plugins: SpecPlugin[],
): { extensions: Record<string, unknown>; added: PluginAdditions } {
  const extensions: Record<string, unknown> = {};
  const added = new Set<string>();
  for (const plugin of plugins) {
    const entry = byKey.get(plugin.key);
    if (!entry) continue;
    const value = entry.value?.toJSON();
    const problems = checkJson(plugin.schema, value, plugin.key);
    for (const problem of problems)
      ctx.error(entry.value ?? entry.keyNode, "invalid-plugin-value", problem);
    if (problems.length) continue;
    extensions[plugin.key] = value;
    let expansion: Record<string, Record<string, unknown>> = {};
    try {
      expansion = plugin.expand?.(value) ?? {};
    } catch (error) {
      ctx.error(
        entry.keyNode,
        "plugin-failed",
        `The ${plugin.key} plugin failed: ${String(error)}`,
      );
      continue;
    }
    for (const [section, items] of Object.entries(expansion)) {
      if (!EXPANDABLE.includes(section)) {
        ctx.error(
          entry.keyNode,
          "plugin-failed",
          `The ${plugin.key} plugin may not add to "${section}".`,
        );
        continue;
      }
      let target = byKey.get(section)?.value;
      if (!isMap(target)) {
        target = doc.createNode({}) as ParsedNode;
        byKey.set(section, { key: section, keyNode: entry.keyNode, value: target });
      }
      const map = target as unknown as { has(k: string): boolean; add(pair: unknown): void };
      for (const [name, item] of Object.entries(items)) {
        if (map.has(name)) {
          ctx.error(
            entry.keyNode,
            "plugin-conflict",
            `The ${plugin.key} plugin adds ${section} "${name}", which smithable.yml already has.`,
          );
          continue;
        }
        const pair = doc.createPair(name, item);
        // Problems inside the expansion point at the plugin's section.
        visit(pair as never, {
          Node(_, node) {
            ctx.placeAtPlugin(node, entry.keyNode);
          },
        });
        ctx.placeAtPlugin(pair.key as object, entry.keyNode);
        map.add(pair);
        added.add(`${section}.${name}`);
      }
    }
    let patches: Patch[] = [];
    try {
      patches = plugin.patch?.(value) ?? [];
    } catch (error) {
      ctx.error(
        entry.keyNode,
        "plugin-failed",
        `The ${plugin.key} plugin failed: ${String(error)}`,
      );
      continue;
    }
    for (const patch of patches) applyPatch(ctx, doc, byKey, plugin.key, entry, patch, added);
  }
  return { extensions, added };
}

/** Adds what a patch asks for to an entry smithable.yml has; a missing target or a clash is an error at the plugin's section. */
function applyPatch(
  ctx: ParseContext,
  doc: Document.Parsed,
  byKey: Map<string, Entry>,
  key: string,
  entry: Entry,
  patch: Patch,
  added: Set<string>,
): undefined {
  const fail = (message: string) => {
    ctx.error(entry.keyNode, "plugin-conflict", `The ${key} plugin ${message}`);
    return undefined;
  };
  // Everything a patch creates is reported at the plugin's section.
  const attribute = (node: unknown) => {
    visit(node as never, {
      Node(_, n) {
        ctx.placeAtPlugin(n, entry.keyNode);
      },
    });
    return node;
  };
  const mapAt = (
    path: string[],
  ): { has(k: string): boolean; add(pair: unknown): void; get(k: string): unknown } | undefined => {
    let node: unknown = byKey.get(path[0] ?? "")?.value;
    for (const step of path.slice(1)) node = isMap(node) ? node.get(step, true) : undefined;
    return isMap(node) ? (node as never) : undefined;
  };
  if (patch.add === "field") {
    const fields = mapAt(["models", patch.model, "fields"]);
    if (!fields) return fail(`adds a field to ${patch.model}, which smithable.yml does not have.`);
    if (fields.has(patch.field))
      return fail(`adds ${patch.model}.${patch.field}, which smithable.yml already has.`);
    fields.add(attribute(doc.createPair(patch.field, patch.type)));
    added.add(`models.${patch.model}.${patch.field}`);
  } else if (patch.add === "section") {
    const landing = mapAt(["pages", patch.page, "landing"]);
    if (!landing)
      return fail(
        `adds a section to the ${patch.page} page, which is not a landing page in smithable.yml.`,
      );
    if (landing.has(patch.section))
      return fail(`adds the ${patch.section} section to ${patch.page}, which already has one.`);
    landing.add(attribute(doc.createPair(patch.section, patch.value ?? null)));
    added.add(`pages.${patch.page}.${patch.section}`);
  } else if (patch.add === "menu") {
    const navigation = byKey.get("navigation")?.value;
    // Without a navigation key every page is in the main menu by default; nothing to add.
    if (!navigation) return undefined;
    const menu = isSeq(navigation)
      ? navigation
      : isMap(navigation)
        ? navigation.get(patch.menu ?? "main", true)
        : undefined;
    if (!isSeq(menu))
      return fail(
        `adds ${patch.page} to the ${patch.menu ?? "main"} menu, which smithable.yml does not have.`,
      );
    if (menu.items.some((i) => (i as { value?: unknown }).value === patch.page)) return undefined;
    const node = attribute(doc.createNode(patch.page));
    const at =
      patch.position === undefined
        ? menu.items.length
        : Math.max(0, Math.min(patch.position, menu.items.length));
    menu.items.splice(at, 0, node as never);
  }
}

/**
 * A small JSON Schema check (type, properties, required, additionalProperties, items, enum,
 * pattern, minimum, maximum, minItems, maxItems, uniqueItems, minProperties), enough for plugin
 * sections, with messages that name the path. Other keywords are not checked here: resolvePlugin
 * (plugin-load.ts) refuses a plugin whose schemas use one.
 */
const TYPE_WORDS: Record<string, string> = {
  array: "a list",
  integer: "a whole number",
  number: "a number",
  string: "a string",
  boolean: "true or false",
  object: "an object",
  null: "null",
};

/** Checks a value against a JSON Schema's common keywords; `path` names it in the problems. */
export function checkJson(schema: JsonSchema, value: unknown, path: string): string[] {
  const s = schema as {
    type?: string | string[];
    enum?: unknown[];
    properties?: Record<string, JsonSchema>;
    required?: string[];
    additionalProperties?: boolean | JsonSchema;
    items?: JsonSchema;
    pattern?: string;
    /** What a value must be, in words, said instead of the pattern: "an exact version like 4.4.1". */
    "x-expected"?: string;
    minItems?: number;
    maxItems?: number;
    uniqueItems?: boolean;
    minimum?: number;
    maximum?: number;
    minProperties?: number;
  };
  const kind = Array.isArray(value)
    ? "array"
    : value === null
      ? "null"
      : Number.isInteger(value)
        ? "integer"
        : typeof value;
  const types = s.type === undefined ? undefined : Array.isArray(s.type) ? s.type : [s.type];
  if (types && !types.some((t) => t === kind || (t === "number" && kind === "integer")))
    return [`"${path}" must be ${types.map((t) => TYPE_WORDS[t] ?? t).join(" or ")}.`];
  if (s.enum && !s.enum.includes(value))
    return [`"${path}" must be one of ${s.enum.map((v) => JSON.stringify(v)).join(", ")}.`];
  if (s.pattern && typeof value === "string" && !new RegExp(s.pattern).test(value))
    return [`"${path}" must ${s["x-expected"] ? `be ${s["x-expected"]}` : `match ${s.pattern}`}.`];
  if (typeof value === "number" && s.minimum !== undefined && value < s.minimum)
    return [`"${path}" must be at least ${s.minimum}.`];
  if (typeof value === "number" && s.maximum !== undefined && value > s.maximum)
    return [`"${path}" must be at most ${s.maximum}.`];
  const problems: string[] = [];
  if (kind === "object") {
    const object = value as Record<string, unknown>;
    if (s.minProperties !== undefined && Object.keys(object).length < s.minProperties)
      problems.push(
        `"${path}" needs at least ${s.minProperties} entr${s.minProperties === 1 ? "y" : "ies"}.`,
      );
    for (const key of s.required ?? [])
      if (object[key] === undefined)
        problems.push(path ? `"${path}" needs "${key}".` : `"${key}" is missing.`);
    for (const [key, item] of Object.entries(object)) {
      const at = path ? `${path}.${key}` : key;
      const property = s.properties?.[key];
      if (property) problems.push(...checkJson(property, item, at));
      else if (s.additionalProperties === false)
        problems.push(path ? `Unknown key "${key}" in "${path}".` : `Unknown key "${key}".`);
      else if (typeof s.additionalProperties === "object")
        problems.push(...checkJson(s.additionalProperties, item, at));
    }
  }
  if (kind === "array") {
    const items = value as unknown[];
    if (s.minItems !== undefined && items.length < s.minItems)
      problems.push(`"${path}" needs at least ${s.minItems} item${s.minItems === 1 ? "" : "s"}.`);
    if (s.maxItems !== undefined && items.length > s.maxItems)
      problems.push(`"${path}" takes at most ${s.maxItems} item${s.maxItems === 1 ? "" : "s"}.`);
    if (s.uniqueItems && new Set(items.map((i) => JSON.stringify(i))).size < items.length)
      problems.push(`"${path}" has the same item twice.`);
    if (s.items)
      items.forEach((item, i) => {
        problems.push(...checkJson(s.items as JsonSchema, item, `${path}[${i}]`));
      });
  }
  return problems;
}
