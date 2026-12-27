// What an operation does with the project's plugins (docs/design/plugin-version-and-follow.md §3):
// each keeps its own section in step with a rename or a removal elsewhere in the spec, or refuses it.
import type { YamlEditor, YamlValue } from "./edit.js";
import type { Effect, Refusal } from "./operation.js";
import type { PluginEffect, PluginFollowed, SpecPlugin } from "./plugin.js";
import { type PluggedSpec, pluginStorageChanges } from "./plugin-storage.js";
import { writeValue } from "./write-value.js";

/** An effect as plugins are told it, or undefined for one they are not told. */
function pluginEffect(effect: Effect): PluginEffect | undefined {
  switch (effect.kind) {
    case "rename-model":
    case "rename-page":
    case "rename-action":
    case "rename-query":
      return { kind: effect.kind, from: effect.from, to: effect.to };
    case "rename-field":
      return { kind: effect.kind, model: effect.model, from: effect.from, to: effect.to };
    case "remove-field":
      return { kind: effect.kind, model: effect.model, field: effect.field };
    case "remove-page":
      return { kind: effect.kind, page: effect.page };
    case "remove-section":
      return { kind: effect.kind, page: effect.page, section: effect.section };
    case "remove-action":
      return { kind: effect.kind, action: effect.action };
    case "remove-query":
      return { kind: effect.kind, query: effect.query };
    default:
      return undefined;
  }
}

/**
 * Lets a plugin follow an effect: its new value is written into its section where it differs.
 * `wrote` says whether anything did. Nothing when the plugin has no say in it.
 */
export function followWithPlugin(
  plugin: SpecPlugin,
  spec: YamlEditor,
  effect: Effect,
): Refusal | { wrote: boolean; note?: string } | undefined {
  const told = pluginEffect(effect);
  if (!told || !plugin.follow || !spec.has([plugin.key])) return undefined;
  let followed: PluginFollowed;
  let value: YamlValue | undefined;
  try {
    // The editor reads the value anew each time, so the plugin has a copy of its own.
    followed = plugin.follow(spec.get([plugin.key]), told);
    if (followed === undefined || followed === null) return undefined;
    if ("refusal" in followed && followed.refusal !== undefined)
      return { refusal: String(followed.refusal) };
    // As YAML can hold it: a key set to undefined is a key left out.
    const text = JSON.stringify((followed as { value: unknown }).value);
    if (text === undefined)
      throw new Error("follow must return { value, note? }, { refusal } or nothing.");
    value = JSON.parse(text) as YamlValue;
  } catch (error) {
    return { refusal: `The ${plugin.key} plugin failed: ${String(error)}` };
  }
  const before = spec.text;
  writeValue(spec, [plugin.key], value);
  return {
    wrote: spec.text !== before,
    ...("note" in followed && followed.note ? { note: String(followed.note) } : {}),
  };
}

/**
 * Why an operation is refused after `followed`, the plugins whose follow changed their section:
 * what they store would not be the same, the operation's own renames counted, so the migration
 * would drop a table or a column that the operation says nothing of.
 */
export function pluginStorageRefusal(
  operation: string,
  followed: ReadonlySet<string>,
  before: PluggedSpec,
  after: PluggedSpec,
  effects: readonly Effect[],
): string | undefined {
  if (!followed.size) return undefined;
  const changes = pluginStorageChanges(before, after, effects).map(
    ({ change, model, field }) =>
      `${field === undefined ? model : `${model}.${field}`} would be ${change}`,
  );
  if (!changes.length) return undefined;
  const keys = [...followed];
  const plugins = `the ${keys.join(" and ")} plugin${keys.length === 1 ? " stores" : "s store"}`;
  return `${operation} would change what ${plugins}: ${changes.join(", ")}. In the plugin, give what it stores a name and a type that do not depend on the section's value.`;
}
