// What a loaded plugin module must be. Apart from plugin.ts, which the sections and companions
// import: the built-in keys are read off their lists, so this file must be imported by none of them.
import { COMPANIONS } from "./companion.js";
import { PLUGIN_API, type PluginApi, refuseUnchecked, type SpecPlugin } from "./plugin.js";
import { SECTIONS } from "./spec.js";

/** Whether Smithable has a section or a companion file of this name: no plugin takes it. */
export const builtInKey = (key: string): boolean =>
  key === "smithable" ||
  SECTIONS.some((s) => s.key === key) ||
  COMPANIONS.some((c) => c.key === key);

/**
 * The plugin a module exported, checked to be one; `where` names the module in the error, and
 * `folder` the folder under smithable/plugins/ it was loaded from, which its key must be.
 */
export function resolvePlugin(
  exported: unknown,
  where = "The plugin module",
  folder?: string,
): SpecPlugin {
  const plugin =
    typeof exported === "function"
      ? (exported as (api: PluginApi) => unknown)(PLUGIN_API)
      : exported;
  const p = plugin as Partial<SpecPlugin> | undefined;
  if (!p || typeof p !== "object" || typeof p.key !== "string" || !p.schema)
    throw new Error(
      `${where} must export default { key, description, schema, expand?, patch?, generate?, operations?, summarize? }, or a function of the plugin API returning it.`,
    );
  for (const op of p.operations ?? [])
    if (typeof op.name !== "string" || !op.schema || typeof op.apply !== "function")
      throw new Error(`${where}: each operation needs a name, a schema and apply().`);
  if (builtInKey(p.key))
    throw new Error(`${where}: "${p.key}" is built into Smithable. Give the plugin another key.`);
  if (folder !== undefined && p.key !== folder)
    throw new Error(
      `${where}: the plugin's key is "${p.key}" but its folder is "${folder}". The two must be the same.`,
    );
  refuseUnchecked(p.schema, `${where}: the schema`);
  for (const op of p.operations ?? [])
    refuseUnchecked(op.schema, `${where}: the schema of operation ${op.name}`);
  return p as SpecPlugin;
}
