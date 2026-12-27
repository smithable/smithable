// The lines between the items of a list are the theme's surfaces.dividers (T5748).
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

const kit = (file: string) => TEMPLATES[`src/kit/${file}`] ?? "";

describe("list dividers", () => {
  it("colours every divided list with the divider", () => {
    const lists = Object.entries(TEMPLATES).filter(([path]) => path.endsWith(".tsx"));
    expect(lists.some(([, source]) => source.includes("divide-y divide-divider"))).toBe(true);
    for (const [path, source] of lists) {
      expect(source, path).not.toMatch(/\bdivide-y\b(?! divide-divider)/);
      expect(source, path).not.toContain("divide-border");
    }
  });

  it("colours the ledger's and the edited rows' lines with it", () => {
    expect(kit("Landing.tsx")).toContain("border-b border-divider py-4 last:border-border");
    expect(kit("InlineRows.tsx")).toContain('<TableBody className="[&>tr]:border-divider">');
  });

  it("falls back to the border where a theme sets none", () => {
    expect(TEMPLATES["src/styles.css"]).toContain(
      "--color-divider: var(--divider, var(--border));",
    );
  });
});
