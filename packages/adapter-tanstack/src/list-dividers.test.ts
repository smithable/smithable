// The lines between the items of a list are the theme's surfaces.dividers (T5748).
import { readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const read = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");
const lists = [
  ...readdirSync(new URL("../templates/src/kit/", import.meta.url))
    .filter((f) => f.endsWith(".tsx"))
    .map((f) => `../templates/src/kit/${f}`),
  "./pages/data.ts",
];

describe("list dividers", () => {
  it("colours every divided list with the divider", () => {
    for (const path of lists) {
      const source = read(path);
      expect(source, path).not.toMatch(/\bdivide-y\b(?! divide-divider)/);
      expect(source, path).not.toContain("divide-border");
    }
  });

  it("colours the ledger's and the edited rows' lines with it", () => {
    expect(read("../templates/src/kit/Landing.tsx")).toContain("border-b border-divider py-4");
    expect(read("../templates/src/kit/InlineRows.tsx")).toContain('<TableBody className="[&>tr]:border-divider">');
  });

  it("falls back to the border where a theme sets none", () => {
    expect(read("../templates/src/styles.css")).toContain(
      "--color-divider: var(--divider, var(--border));",
    );
  });
});
