import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { REFERENCE } from "@smithable/ai";
import { builtInKey, YamlEditor } from "@smithable/core";
import { type Coder, coderFromEnv, runCoderLocked } from "./code.js";
import { generate } from "./generate.js";
import { exec, type Io, tool } from "./io.js";
import { declaredPlugins, NO_PLUGINS_HERE, PLUGIN_NAME, pluginPath } from "./plugins.js";
import { projectCommand } from "./project-command.js";
import type { ProjectWrites } from "./project-writes.js";
import { loadsNoProjectCode } from "./secrets.js";
import { changeTree } from "./tree-files.js";

/**
 * `smithable teach <section>` (ARCHITECTURE §5.1): for a section of smithable.yml that no
 * plugin handles, a coder writes a project plugin once, in smithable/plugins/<section>/. It
 * expands the section into ordinary spec, so regenerating afterwards needs no AI at all.
 */
export function teach(
  dir: string,
  io: Io,
  key: string | undefined,
  coder: Coder | undefined = coderFromEnv(),
): Promise<number> {
  return projectCommand(dir, io, (root) => teachLocked(root, io, key, coder));
}

/** What the coder is asked. Its `for` is the version of the plugin interface described here. */
export const teachPrompt = (
  key: string,
  area: string,
  section: string | undefined,
  specText: string,
): string => `You teach Smithable a new section of smithable.yml by writing a project plugin. Smithable generates whole web apps from smithable.yml; it does not know the section "${key}" yet.

The section:
\`\`\`yaml
${section}
\`\`\`

Write ${area}/plugin.mjs: one self-contained ES module without imports (it also runs in the browser), exporting

export default {
  for: 2, // the version of the plugin interface it is written for
  key: "${key}",
  description: "<what the section means, in one sentence>",
  schema: { /* JSON Schema of the section's value: type, properties, required, additionalProperties, items, enum */ },
  expand(value) {
    // The ordinary spec the section stands for, as the JavaScript form of its YAML:
    return { models: { ... }, pages: { ... }, queries: { ... }, actions: { ... } };
  },
  // Optional: additions to entries smithable.yml already has (never changes or removals).
  patch(value) { return [{ add: "field", model: "Customer", field: "newsletter", type: "bool" }, { add: "section", page: "home", section: "subscribe" }, { add: "menu", page: "subscribers" }]; },
  // Optional: operations on the section, like Smithable's own (they appear in the CLI, MCP and Studio):
  // { name, summary, schema, positional, describe(args, ir), destructive(args, ir), apply(editors, args, ir) }, editing editors.spec (a YamlEditor: get, set, add, remove, renameKey, has) and returning [].
  operations: [],
  // Needed when the section names something in the spec (a model, a field, a page, a landing section, an action or a query), otherwise left out: keeps the value in step when that is renamed or removed elsewhere. See "follow" below.
  follow(value, effect) { return undefined; },
  // Optional: the section in plain language for the Builder, one sentence per item.
  summarize(value) { return ["..."]; },
  // Optional, only for what the spec cannot say: files in src/generated/plugins/${key}/, the same output for the same input.
  // A hooks.ts there exporting "hooks" (type Hooks from #/generated/hooks) is run by the app after src/custom/hooks.ts.
  generate(value, ir) { return [{ path: "src/generated/plugins/${key}/...", content: "..." }]; },
};
// Or, to use OperationError, didYouMean, identifier, kebab or refTo: export default (api) => ({ ... });

follow gets a copy of the section's value and one effect:
- { kind: "rename-model" | "rename-page" | "rename-action" | "rename-query", from, to }
- { kind: "rename-field", model, from, to }
- { kind: "remove-field", model, field }, { kind: "remove-page", page }, { kind: "remove-section", page, section }, { kind: "remove-action", action } or { kind: "remove-query", query }
It returns { value } with the new value (and note, a clause for the confirmation, if there is something to say), { refusal } with why the change cannot be made, or undefined when the effect does not concern the section. It is pure: the same value and effect give the same answer. For a section "loyalty: { model: Customer, level: tier }", which names a model and one of its fields:

  follow(value, effect) {
    if (effect.kind === "rename-model" && effect.from === value.model) return { value: { ...value, model: effect.to } };
    if (effect.model !== value.model) return undefined;
    if (effect.kind === "rename-field" && effect.from === value.level) return { value: { ...value, level: effect.to } };
    if (effect.kind === "remove-field" && effect.field === value.level)
      return { refusal: "Loyalty reads " + value.model + "." + value.level + " to say how fast points are earned; choose another field for it first." };
  },

Rules:
- If the section names something in the spec, write follow for every name it has. Without it, a rename elsewhere is refused, or leaves the old name in the section.
- The models and fields the plugin adds have names of their own, never made from a name in the section's value ("Point", not value.model + "Point"): a rename would otherwise lose their records, so Smithable refuses it.
- Prefer expand: models, fields, pages, access, queries and actions in the spec's own grammar, so Smithable builds the database, pages, forms and access checks itself. Names must not clash with the rest of smithable.yml.
- Make the schema strict (additionalProperties: false) and give defaults in expand for optional values.
- Field types: string, text, int, decimal, money, bool, date, datetime, email, phone, url; choices "a | b | c"; a reference "Customer"; a list of related records "Order[]". Append ! for required, "unique", "= value" for a default.
- Change only files in ${area}/. Smithable declares the plugin, validates it and regenerates the app afterwards.
- You may run "pnpm typecheck" only. Smithable validates the plugin and regenerates the app afterwards, and undoes everything if it fails.

The spec's grammar, by example:
\`\`\`yaml
${REFERENCE["smithable.yml"]}\`\`\`

The app's smithable.yml:
\`\`\`yaml
${specText}\`\`\``;

async function teachLocked(
  dir: string,
  io: Io,
  key: string | undefined,
  coder: Coder | undefined,
): Promise<number> {
  if (loadsNoProjectCode()) {
    io.err(`${NO_PLUGINS_HERE}\n`);
    return 1;
  }
  if (!key || !PLUGIN_NAME.test(key)) {
    io.err(
      `teach needs a section name with letters, numbers, and dashes, like: smithable teach newsletter\n`,
    );
    return 2;
  }
  const specText = readFileSync(join(dir, "smithable.yml"), "utf8");
  const spec = new YamlEditor(specText);
  if (!spec.has([key])) {
    io.err(`There is no ${key}: section in smithable.yml to teach.\n`);
    return 2;
  }
  if (builtInKey(key)) {
    io.err(`"${key}" is built into Smithable.\n`);
    return 1;
  }
  if (declaredPlugins(dir).includes(key)) {
    io.err(`"${key}" already has a plugin: ${pluginPath(dir, key)}.\n`);
    return 1;
  }
  const area = `smithable/plugins/${key}`;
  const section = specText.slice(specText.search(new RegExp(`^${key}:`, "m"))).split(/\n(?=\S)/)[0];
  const prompt = teachPrompt(key, area, section, specText);
  const code = await runCoderLocked(dir, io, coder, {
    parts: [() => ({ prompt })],
    area,
    request: `Teach Smithable "${key}"`,
    subject: `Teach Smithable the ${key} section`,
    // The app as it runs now is without the section, which nothing can generate yet.
    update: {
      prepare: (app) => {
        const without = new YamlEditor(specText);
        without.removeAndPrune([key], 0);
        changeTree([{ path: join(app, "smithable.yml"), data: without.text }]);
      },
    },
    // Smithable's own part: declare the plugin, then check and regenerate the app with it.
    // In the app alone, as the type check: regenerating runs the plugin, which is so run once.
    appOnly: true,
    after: async (_at, writes) => {
      if (!existsSync(pluginPath(dir, key))) {
        io.err(`The coder did not write ${pluginPath(dir, key)}.\n`);
        return 1;
      }
      declare(dir, key, writes);
      return generate(dir, io, {
        tools: true,
        force: false,
        writes,
        migration: { name: `teach_${key}`, renames: [], apply: false },
      });
    },
  });
  if (code !== 0) return code;
  // Committed: now the development database gets the new tables.
  return exec(...tool(dir, "tsx", ["src/db/index.ts"]), dir);
}

/** Adds the plugin to smithable.context.yml, creating the file when there is none. */
function declare(dir: string, key: string, writes: ProjectWrites): void {
  const path = join(dir, "smithable.context.yml");
  if (!existsSync(path)) {
    writes.change([
      {
        path,
        data: `# How the app is built: implementation choices, the only file that may name technologies.\nsmithableContext: 0.1\n\n# Project plugins in smithable/plugins/<name>/plugin.mjs, for sections Smithable does not know.\nplugins: [${key}]\n`,
      },
    ]);
    return;
  }
  const context = new YamlEditor(readFileSync(path, "utf8"));
  if (context.has(["plugins"])) context.set(["plugins"], [...declaredPlugins(dir), key]);
  else context.add([], "plugins", [key]);
  writes.change([{ path, data: context.text }]);
}
