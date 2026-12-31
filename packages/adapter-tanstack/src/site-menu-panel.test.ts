import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

const landing = () => {
  const text = TEMPLATES["src/kit/LandingLayout.tsx"];
  if (!text) throw new Error("no template src/kit/LandingLayout.tsx");
  return text;
};

// T4207: an open top-menu list stands below the bar with room, not over its foot; an open group
// has no frame, and the keyboard's place on it is a thicker underline; the phone sheet is inset.
test("a group's or More's list opens below the bar, its top worked out from the bar as it opens", () => {
  const text = landing();
  // The stylesheet's own offset (the bar's usual height) holds before the script runs.
  expect(text).toContain("absolute top-[calc(100%+1.375rem)] z-30");
  // The script's: the bar's bottom edge and 0.5rem, reset when the list closes.
  expect(text).toContain('list.style.top = "";');
  expect(text).toContain(
    "bar.getBoundingClientRect().bottom - e.currentTarget.getBoundingClientRect().top + 8",
  );
  // Both a group and More: the same handler.
  expect(text.match(/onToggle=\{keepInside\}/g)).toHaveLength(2);
});

test("an open group has no frame round its button and a thicker underline where the keyboard is", () => {
  const text = landing();
  expect(text).toContain("group-open:outline-hidden");
  expect(text).toContain("group-open:after:bg-current");
  expect(text).toContain("group-open:focus-visible:after:h-1");
  // The frame stays for focus on a closed button.
  expect(text).toContain("-outline-offset-2");
});

test("the phone menu's sheet stands under the bar with room, inset and rounded all round", () => {
  const text = landing();
  expect(text).toContain(
    '"absolute inset-x-3 top-[calc(100%+0.5rem)] overflow-y-auto overscroll-contain rounded-xl border bg-card text-card-foreground shadow-lg"',
  );
  expect(text).not.toContain("rounded-b-xl border border-t-0");
});

// T7021: the measuring allows half a pixel, so the row itself must never wrap once it is measured.
test("the menu's row wraps only until it is measured", () => {
  const text = landing();
  expect(text).toContain('"flex h-11 content-start gap-x-6"');
  expect(text).toMatch(/fits === undefined &&\s*"-mx-1 flex-wrap overflow-hidden/);
});

test("the filled button keeps its own colours where the bar over a hero takes its own surface", () => {
  const css = TEMPLATES["src/styles.css"] ?? "";
  expect(css).toMatch(
    /:is\(a, button\):not\(\[data-part="site-button"\]\) \{\s*border-color: var\(--input\) !important;\s*color: inherit !important;/,
  );
  expect(css).toMatch(
    /& \[data-part="site-button"\] \{\s*background-color: var\(--primary\) !important;\s*color: var\(--primary-foreground\) !important;/,
  );
});
