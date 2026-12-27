// What a loaded plugin module must be. Apart from plugin.ts, which the sections and companions
// import: the built-in keys are read off their lists, so this file must be imported by none of them.
import { COMPANIONS } from "./companion.js";
import {
  PLUGIN_API,
  PLUGIN_INTERFACE,
  PLUGIN_INTERFACE_OLDEST,
  type PluginApi,
  refuseUnchecked,
  type SpecPlugin,
} from "./plugin.js";
import { SECTIONS } from "./spec.js";

/** Whether Smithable has a section or a companion file of this name: no plugin takes it. */
export const builtInKey = (key: string): boolean =>
  key === "smithable" ||
  SECTIONS.some((s) => s.key === key) ||
  COMPANIONS.some((c) => c.key === key);

/**
 * Why a plugin made for this version of the plugin interface is not run, or undefined when it is.
 * `name` is how the message calls the plugin; `current` and `oldest` are the engine's own versions.
 */
export function versionRefusal(
  made: unknown,
  name: string,
  current = PLUGIN_INTERFACE,
  oldest = PLUGIN_INTERFACE_OLDEST,
): string | undefined {
  // A plugin written before there was a version says none.
  const version = made === undefined ? 1 : made;
  if (typeof version !== "number" || !Number.isInteger(version) || version < 1)
    return `${name} has a \`for\` that is not a version of the plugin interface. It must be a whole number from 1 up, such as \`for: ${current}\`.`;
  if (version > current)
    return `${name} is made for version ${version} of the plugin interface; this Smithable has version ${current}. Update Smithable.`;
  if (version < oldest)
    return `${name} is made for version ${version} of the plugin interface; this Smithable runs version ${oldest} and later. What to change is under Breaking in Smithable's changelog, in the entry for version ${oldest} of the plugin interface.`;
  return undefined;
}

/** What a factory returns. It runs before its `for` can be read, so an error in it says ours. */
function made(factory: (api: PluginApi) => unknown, where: string): unknown {
  try {
    return factory(PLUGIN_API);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new Error(
      `${where}: the plugin's function failed: ${message} (This Smithable has version ${PLUGIN_INTERFACE} of the plugin interface.)`,
      { cause: error },
    );
  }
}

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
      ? made(exported as (api: PluginApi) => unknown, where)
      : exported;
  const p = plugin as Partial<SpecPlugin> | undefined;
  // Before anything else is asked of it: another version's plugin may have another shape.
  if (p && typeof p === "object") {
    const key = typeof p.key === "string" ? p.key : folder;
    const name = key === undefined ? where : `The ${key} plugin`;
    const refusal = versionRefusal(p.for, name);
    if (refusal) throw new Error(refusal);
    // An engine of version 1 would load it and never call its follow.
    if (p.follow !== undefined && (p.for ?? 1) < 2)
      throw new Error(`${name}: \`follow\` needs \`for: 2\`.`);
  }
  if (!p || typeof p !== "object" || typeof p.key !== "string" || !p.schema)
    throw new Error(
      `${where} must export default { for?, key, description, schema, expand?, patch?, generate?, operations?, follow?, summarize? }, or a function of the plugin API returning it.`,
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
