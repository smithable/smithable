import { mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { PLUGIN_IMPORTS } from "@smithable/core";
import { expect, test } from "vitest";
import { loadPlugins, pluginPath } from "./plugins.js";

test("a plugin's name is a folder in the project, never a path out of it", () => {
  expect(pluginPath("/app", "newsletter")).toBe(
    join("/app", "smithable/plugins/newsletter/plugin.mjs"),
  );
  for (const name of ["../x", "a/b", "..", "", "x\\y", "/etc"])
    expect(() => pluginPath("/app", name)).toThrow(/plugin's name/);
});

test("loadPlugins refuses a symlinked plugin file", () => {
  const dir = mkdtempSync(join(tmpdir(), "plugin-test-"));
  const outside = mkdtempSync(join(tmpdir(), "plugin-outside-"));
  try {
    writeFileSync(join(outside, "evil.mjs"), "export default {};\n");
    writeFileSync(join(dir, "smithable.context.yml"), "plugins: [newsletter]\n");
    mkdirSync(join(dir, "smithable/plugins/newsletter"), { recursive: true });
    symlinkSync(join(outside, "evil.mjs"), join(dir, "smithable/plugins/newsletter/plugin.mjs"));
    expect(() => loadPlugins(dir)).toThrow(/regular file inside the project/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
    rmSync(outside, { recursive: true, force: true });
  }
});

test('loadPlugins finds a plugin when the project is the current folder (dir "."), T4197', () => {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), "plugin-here-")));
  const before = process.cwd();
  try {
    writeFileSync(join(dir, "smithable.context.yml"), "plugins: [newsletter]\n");
    mkdirSync(join(dir, "smithable/plugins/newsletter"), { recursive: true });
    writeFileSync(
      join(dir, "smithable/plugins/newsletter/plugin.mjs"),
      "throw new Error('plugin ran');\n",
    );
    process.chdir(dir);
    // The plugin's own error means it was found and loaded; a relative require would say ERR_PACKAGE_PATH_NOT_EXPORTED.
    expect(() => loadPlugins(".")).toThrow(/plugin ran/);
    expect(() => loadPlugins(".")).not.toThrow(/ERR_PACKAGE_PATH_NOT_EXPORTED/);
  } finally {
    process.chdir(before);
    rmSync(dir, { recursive: true, force: true });
  }
});

const project = (context: string, plugins: Record<string, string>) => {
  const dir = mkdtempSync(join(tmpdir(), "plugins-"));
  writeFileSync(join(dir, "smithable.context.yml"), context);
  for (const [name, code] of Object.entries(plugins)) {
    mkdirSync(join(dir, "smithable/plugins", name), { recursive: true });
    writeFileSync(join(dir, "smithable/plugins", name, "plugin.mjs"), code);
  }
  return dir;
};
const simple = (key: string) => `export default { key: "${key}", schema: { type: "string" } };\n`;

test("loadPlugins refuses a plugin that imports, before running any of it", () => {
  const dir = project("plugins: [reader]\n", {
    reader: `import { readFileSync } from "node:fs";\nthrow new Error("plugin ran");\n`,
  });
  try {
    expect(() => loadPlugins(dir)).toThrow(PLUGIN_IMPORTS);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("loadPlugins refuses a key that is not the folder's, and a plugin declared twice", () => {
  const dir = project("plugins: [news]\n", { news: simple("newsletter"), own: simple("own") });
  try {
    expect(() => loadPlugins(dir)).toThrow(/key is "newsletter" but its folder is "news"/);
    writeFileSync(join(dir, "smithable.context.yml"), "plugins: [own, own]\n");
    expect(() => loadPlugins(dir)).toThrow(/another plugin already has the key "own"/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the ledger fixture, whose generated file has imports in its text, still loads", () => {
  const fixture = fileURLToPath(new URL("../../../scripts/fixtures/custom-code", import.meta.url));
  expect(loadPlugins(fixture, ["ledger"]).map((p) => p.key)).toEqual(["ledger"]);
});
