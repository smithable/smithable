import { existsSync, lstatSync, readFileSync, realpathSync } from "node:fs";
import { createRequire } from "node:module";
import { join, resolve, sep } from "node:path";
import {
  PLUGIN_IMPORTS,
  pluginImports,
  resolvePlugin,
  type SpecPlugin,
  YamlEditor,
} from "@smithable/core";
import { loadsNoProjectCode } from "./secrets.js";

export const PLUGIN_NAME = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

const require = createRequire(import.meta.url);

/**
 * Where a project plugin lives: smithable/plugins/<name>/plugin.mjs. A name is one folder's
 * name (letters, digits, dashes and underscores), never a path out of the project ("../x").
 */
export function pluginPath(dir: string, name: string): string {
  if (!PLUGIN_NAME.test(name))
    throw new Error(`A plugin's name is letters, digits, dashes and underscores, not "${name}".`);
  return join(dir, "smithable", "plugins", name, "plugin.mjs");
}

/** The plugins smithable.context.yml declares ("plugins: [newsletter]"), in that order. */
export function declaredPlugins(dir: string): string[] {
  const path = join(dir, "smithable.context.yml");
  if (!existsSync(path)) return [];
  const names = new YamlEditor(readFileSync(path, "utf8")).get(["plugins"]);
  return Array.isArray(names) ? names.map(String) : [];
}

/** Why a process holding Studio's token or the model key loads no plugin (T991). */
export const NO_PLUGINS_HERE = "Plugins are not available in hosted workspaces yet.";

/**
 * The file of a declared plugin, checked without running any of it; `earlier` is the plugins
 * declared before it. Studio's tab is told what this refuses, in the same words.
 */
export function pluginFile(dir: string, name: string, earlier: readonly string[]): string {
  // Absolute: a relative path ("smithable/plugins/…", from dir ".") is read by require as a package name (T4197).
  const path = resolve(pluginPath(dir, name));
  if (!existsSync(path)) throw new Error(`Plugin "${name}" is declared but ${path} is missing.`);
  if (
    lstatSync(path).isSymbolicLink() ||
    !realpathSync(path).startsWith(`${realpathSync(dir)}${sep}`)
  )
    throw new Error(`Plugin "${name}" must be a regular file inside the project.`);
  if (pluginImports(readFileSync(path, "utf8"))) throw new Error(`${path}: ${PLUGIN_IMPORTS}`);
  // A plugin's key is its folder's name (resolvePlugin), so the same key is the same name.
  if (earlier.includes(name))
    throw new Error(
      `${path}: another plugin already has the key "${name}". Declare each plugin once in smithable.context.yml.`,
    );
  return path;
}

/**
 * Loads the project's plugins (ARCHITECTURE §5.1). They run code: locally they are trusted
 * like any package the project installs. A long-running process (Studio, MCP) keeps the
 * version it loaded first; restart it after changing a plugin.
 */
export function loadPlugins(dir: string, extra: string[] = []): SpecPlugin[] {
  const names = [
    ...declaredPlugins(dir),
    ...extra.filter((n) => !declaredPlugins(dir).includes(n)),
  ];
  if (names.length === 0) return [];
  // A plugin is the project's code: never loaded beside a secret. The check is on holding one,
  // not on a hosted flag, so it fails closed.
  if (loadsNoProjectCode()) throw new Error(NO_PLUGINS_HERE);
  return names.map((name, i) => {
    const path = pluginFile(dir, name, names.slice(0, i));
    return resolvePlugin((require(path) as { default?: unknown }).default, path, name);
  });
}
