import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { PLUGIN_IMPORTS } from "@smithable/core";
import { afterEach, expect, test } from "vitest";
import { forgetProjectUserForTests } from "./secrets.js";
import { cleanSvg, projectPlugin, tabPlugins } from "./studio.js";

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
    expect(tabPlugins(dir).map((p) => p.name)).toEqual(["newsletter"]);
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

test("an SVG cleaned of a script is cleaned again until the pieces left make none", () => {
  // One pass leaves <script>alert(1)</script>; the next takes it.
  expect(cleanSvg("<svg><scr<script>ipt>alert(1)</script><rect/></svg>")).not.toMatch(/<script/i);
  expect(cleanSvg('<svg><a onclick="x()" href="javascript:y">a</a></svg>')).not.toMatch(
    /onclick|javascript/,
  );
  expect(cleanSvg("<svg><circle r='1'/></svg>")).toBe("<svg><circle r='1'/></svg>");
});
