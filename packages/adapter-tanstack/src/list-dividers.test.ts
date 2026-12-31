// The lines between the items of a list are the theme's surfaces.dividers (T5748).

import { emptyUx } from "@smithable/core";
import { describe, expect, it } from "vitest";
import { TEMPLATES } from "./templates.gen.js";
import { themeCss } from "./themes.js";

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
    expect(kit("LandingRecordCards.tsx")).toContain(
      "border-b border-divider py-4 last:border-border",
    );
    expect(kit("InlineRows.tsx")).toContain('<TableBody className="[&>tr]:border-divider">');
  });

  it("draws no line where the theme's dividers are none", () => {
    // cafe is a built-in theme with `dividers: none`.
    const css = themeCss({ ...emptyUx(), theme: { ...emptyUx().theme, preset: "cafe" as never } });
    expect(css).toContain("--divider: transparent;");
  });

  it("falls back to the border where no divider is set", () => {
    expect(TEMPLATES["src/styles.css"]).toContain(
      "--color-divider: var(--divider, var(--border));",
    );
  });
});
