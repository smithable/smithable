import { expect, test } from "vitest";

// A heading given focus when its dialog opens (screen readers announce it) is not a control:
// it keeps the focus but shows no outline (T2345, the white box around "Choose a look").
const sources = import.meta.glob<string>("./**/*.tsx", {
  query: "?raw",
  import: "default",
  eager: true,
});

/** A JSX opening tag from `<` to its own `>`, past arrows and braces inside attributes. */
const openingTags = (text: string, name: RegExp) => {
  const tags: string[] = [];
  for (const start of text.matchAll(name)) {
    let depth = 0;
    let quote = "";
    for (let i = start.index; i < text.length; i++) {
      const c = text[i];
      // A backslash escapes in an expression's string only; in a plain attribute it is a character.
      if (quote && depth > 0 && c === "\\") i++;
      else if (quote) quote = c === quote ? "" : quote;
      else if (c === '"' || c === "'" || c === "`") quote = c;
      else if (c === "{") depth++;
      else if (c === "}") depth--;
      else if (c === ">" && depth === 0) {
        tags.push(text.slice(start.index, i + 1));
        break;
      }
    }
  }
  return tags;
};

test("a heading Studio focuses draws no focus outline", () => {
  const focused = Object.entries(sources).flatMap(([file, text]) =>
    openingTags(text, /<h[1-6]\b/g)
      .filter((tag) => /\btabIndex=\{-1\}/.test(tag))
      .map((tag) => ({ file, tag })),
  );
  expect(focused.length).toBeGreaterThan(0);
  // The plain class itself, not a variant such as hover:outline-none.
  const plain = (tag: string) =>
    /className="([^"]*)"/.exec(tag)?.[1]?.split(/\s+/).includes("outline-none") ?? false;
  expect(focused.filter(({ tag }) => !plain(tag))).toEqual([]);
  expect(openingTags('<h2 ref={(el) => save(el)} tabIndex={-1} className="a">', /<h2/g)).toEqual([
    '<h2 ref={(el) => save(el)} tabIndex={-1} className="a">',
  ]);
  for (const tag of [
    String.raw`<h2 title={'It\'s > "here"'} tabIndex={-1}>`,
    String.raw`<h2 title={"a \\"} tabIndex={-1}>`,
    String.raw`<h2 title="C:\" tabIndex={-1}>`,
  ])
    expect(openingTags(`${tag}It's</h2><p>`, /<h2/g)).toEqual([tag]);
  expect(plain('<h2 className="hover:outline-none">')).toBe(false);
});
