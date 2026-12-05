import { expect, test } from "vitest";

// A heading given focus when its dialog opens (screen readers announce it) is not a control:
// it keeps the focus but shows no outline (T2345, the white box around "Choose a look").
const sources = import.meta.glob<string>("./**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});

test("a heading Studio focuses draws no focus outline", () => {
  const focused = Object.entries(sources).flatMap(([file, text]) =>
    (text.match(/<h[1-6]\b[^>]*>/g) ?? [])
      .filter((tag) => tag.includes("tabIndex={-1}"))
      .map((tag) => `${file}: ${tag}`),
  );
  expect(focused.length).toBeGreaterThan(0);
  expect(focused.filter((tag) => !/\boutline-none\b/.test(tag))).toEqual([]);
});
