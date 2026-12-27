import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PLUGIN_IMPORTS } from "@smithable/core";
import { afterEach, expect, test } from "vitest";
import { loadPlugins } from "./plugins.js";
import { forgetProjectUserForTests } from "./secrets.js";
import { cleanSvg, projectPlugin, type TabPlugin, tabPlugins } from "./studio.js";

afterEach(() => {
  delete process.env.SMITHABLE_PROJECT_UID;
  delete process.env.SMITHABLE_PROJECT_GID;
  forgetProjectUserForTests();
});

test("where Studio loads no project code, the tab is offered no plugin and the route serves none", () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-plugins-"));
  try {
    writeFileSync(join(dir, "smithable.context.yml"), "plugins: [newsletter]\n");
    mkdirSync(join(dir, "smithable/plugins/newsletter"), { recursive: true });
    writeFileSync(join(dir, "smithable/plugins/newsletter/plugin.mjs"), "export default {};\n");
    // On someone's own machine: the tab imports the project's plugin.
    expect(tabPlugins(dir)).toMatchObject([{ name: "newsletter" }]);
    expect(projectPlugin(dir, "newsletter")?.toString()).toBe("export default {};\n");
    // Hosted, the project's code running as its own user: none.
    process.env.SMITHABLE_PROJECT_UID = "4242";
    process.env.SMITHABLE_PROJECT_GID = "4242";
    forgetProjectUserForTests();
    expect(tabPlugins(dir)).toEqual([]);
    expect(projectPlugin(dir, "newsletter")).toBeUndefined();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the tab is handed no plugin file that imports, only the reason", () => {
  const dir = mkdtempSync(join(tmpdir(), "studio-plugins-"));
  try {
    writeFileSync(join(dir, "smithable.context.yml"), "plugins: [reader]\n");
    mkdirSync(join(dir, "smithable/plugins/reader"), { recursive: true });
    writeFileSync(join(dir, "smithable/plugins/reader/plugin.mjs"), 'import "node:fs";\n');
    expect(projectPlugin(dir, "reader")?.toString()).toBe(
      `throw new Error(${JSON.stringify(PLUGIN_IMPORTS)});\n`,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const good = 'export default { key: "own", schema: { type: "string" } };\n';

// Studio's own code, by a path the type check does not follow: it is another program's source.
const TAB = "../../../apps/studio/src/engine.ts";
const { loadPlugins: loadInTab } = (await import(TAB)) as {
  loadPlugins: (declared: TabPlugin[], exported: () => Promise<unknown>) => Promise<unknown>;
};

test.each([
  ["a key that is not its folder's", "[own]", good.replace("own", "other")],
  ["a key built into Smithable", "[models]", good.replace("own", "models")],
  ["an operation without apply", "[own]", good.replace("} }", '}, operations: [{ name: "a" }] }')],
  ["an import", "[own]", `import "node:fs";\n${good}`],
  ["a factory that throws", "[own]", 'export default () => { throw new Error("no luck"); };\n'],
  ["a module that throws", "[own]", 'throw new Error("no luck");\n'],
  ["no file", "[own]", undefined],
  ["a link out of the project", "[own]", "link"],
  ["a plugin declared twice", "[own, own]", good],
  ["a name that is a path", '["../own"]', undefined],
])("%s: the tab gives the reason the CLI gives", async (_, declared, code) => {
  const dir = mkdtempSync(join(tmpdir(), "studio-plugins-"));
  try {
    writeFileSync(join(dir, "smithable.context.yml"), `plugins: ${declared}\n`);
    const folder = join(dir, "smithable/plugins", declared === "[models]" ? "models" : "own");
    mkdirSync(folder, { recursive: true });
    const file = join(folder, "plugin.mjs");
    if (code === "link") {
      writeFileSync(join(dir, "elsewhere.mjs"), good);
      symlinkSync(join(dir, "elsewhere.mjs"), file);
    } else if (code) writeFileSync(file, code);
    let said = "";
    try {
      loadPlugins(dir);
    } catch (error) {
      said = (error as Error).message;
    }
    expect(said).not.toBe("");
    // As the browser does, from the file instead of the route.
    const inTab = await loadInTab(
      tabPlugins(dir),
      async () => (await import(`${pathToFileURL(file).href}?tab`)).default,
    );
    expect(inTab).toEqual({ refused: [said] });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("an SVG cleaned of a script is cleaned again until the pieces left make none", () => {
  // One pass leaves <script>alert(1)</script>; the next takes it.
  expect(cleanSvg("<svg><scr<script>ipt>alert(1)</script><rect/></svg>")).not.toMatch(/<script/i);
  expect(cleanSvg('<svg><a onclick="x()" href="javascript:y">a</a></svg>')).not.toMatch(
    /onclick|javascript/,
  );
  expect(cleanSvg("<svg><circle r='1'/></svg>")).toBe("<svg><circle r='1'/></svg>");
});
