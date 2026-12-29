import { emptyUx } from "@smithable/core";
import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";
import { themeCss } from "./themes.js";

// Each <img and <video of the kit, up to the end of its tag (no attribute holds a "/>").
const pictures = Object.entries(TEMPLATES)
  .filter(([file]) => file.endsWith(".tsx"))
  .flatMap(([file, source]) =>
    [...source.matchAll(/^[^\n*/]*<(?:img|video)\b(?=\s)[\s\S]*?\/>/gm)].map(([tag]) => ({
      file: file.replace(/^.*\//, ""),
      tag,
    })),
  );

const marked = (value: string) =>
  pictures.filter((p) => p.tag.includes(`data-photo="${value}"`)).map((p) => p.file);

test("every picture and film of the kit says what the theme does to it (data-photo)", () => {
  expect(pictures.length).toBeGreaterThan(30);
  const unmarked = pictures.filter((p) => !p.tag.includes("data-photo="));
  expect(unmarked).toEqual([]);
  // The exceptions, by name: logos, a licensed cut-out, and a picture being uploaded or checked.
  expect(marked("plain").sort()).toEqual([
    "AppShell.tsx",
    "Landing.tsx",
    "Landing.tsx",
    "Landing.tsx",
    "PictureInput.tsx",
    "PictureInput.tsx",
    "Review.tsx",
  ]);
});

test("no fixed corner class overrides the theme's corners on a full photograph", () => {
  const fixed = pictures.filter(
    (p) =>
      p.tag.includes('data-photo="full"') &&
      /\brounded-(?!\[(?:inherit|var\(--picture))/.test(p.tag),
  );
  expect(fixed).toEqual([]);
});

test("Ask's colours are worked out again on a page with its own theme", () => {
  expect(TEMPLATES["src/styles.css"]).toMatch(
    /:root,\n:where\(\[data-page\]\) \{\n {2}--chat-accent: var\(--primary\);/,
  );
  const css = themeCss({ ...emptyUx(), pages: { home: { theme: { preset: "midnight" } } } });
  expect(css).toContain('[data-page="home"] {');
});
