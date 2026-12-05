import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vitest";

// A heading given focus when its dialog opens (screen readers announce it) is not a control:
// it keeps the focus but shows no outline (T2345, the white box around "Choose a look").
test("a heading Studio focuses draws no focus outline", () => {
  const files = readdirSync(__dirname, { recursive: true })
    .map(String)
    .filter((f) => f.endsWith(".tsx"));
  const focused: string[] = [];
  for (const file of files)
    for (const tag of readFileSync(join(__dirname, file), "utf8").match(/<h[1-6]\b[^>]*>/g) ?? [])
      if (tag.includes("tabIndex={-1}")) focused.push(`${file}: ${tag}`);
  expect(focused.length).toBeGreaterThan(0);
  expect(focused.filter((tag) => !/\boutline-none\b/.test(tag))).toEqual([]);
});
