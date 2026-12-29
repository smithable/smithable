import { readFileSync } from "node:fs";
import { expect, test } from "vitest";

// An app's .mcp.json runs a plain `smithable`, which a run without installing leaves off the path:
// each page that shows that way, and the app's own AGENTS.md, says what agent tools need.
test.each([
  "README.md",
  "docs/site/start-local.md",
  "packages/cli/README.md",
  "packages/create-smithable/README.md",
  "packages/adapter-tanstack/templates/AGENTS.md",
])("%s says agent tools need the install", (file) => {
  const text = readFileSync(new URL(`../../../${file}`, import.meta.url), "utf8");
  expect(text).toMatch(/agent tools need Smithable installed: `npm install -g smithable`/i);
});
