import { expect, test } from "vitest";
import reference from "../../../docs/spec/v0.1.md?raw";
import { UX_SCHEMA } from "./companion-ux-schema.js";
import { SECTION_KINDS } from "./ir.js";
import { PATTERN_KINDS } from "./patterns.js";
import { buildJsonSchema } from "./schema.js";
import { validateSpec } from "./spec.js";
import { DISPLAY_FONTS, FONTS } from "./theme-style.js";
import { THEME_PRESETS, validateUx } from "./ux.js";

// The reference's lists are where a reader looks: a new key, kind or preset goes into its own.

/** The lines under a heading, up to the next one. */
const under = (heading: string) =>
  reference
    .split(`\n${heading}\n`)[1]
    ?.split(/\n##+ /)[0]
    ?.split("\n") ?? [];
const line = (heading: string, start: string) =>
  under(heading).find((l) => l.startsWith(start)) ?? "";
/** The names not written as code in the text. */
const missing = (names: readonly string[], text: string) =>
  names.filter((name) => !text.includes(`\`${name}\``));
/** The first cell of each row of a heading's tables. */
const rows = (heading: string) =>
  under(heading)
    .filter((l) => l.startsWith("|"))
    .map((l) => l.split("|")[1])
    .join("\n");

test("the reference's lists name every top-level key, page kind, section kind and preset", () => {
  const keys = Object.keys(buildJsonSchema().properties as object);
  expect(missing(keys, rows("## Top level"))).toEqual([]);

  // A page of sections alone has no kind: `sections` has its own row.
  const kinds = PATTERN_KINDS.filter((k) => k !== "sections");
  expect(missing(kinds, rows("## `pages`"))).toEqual([]);
  const list = under("## `pages`").filter((l) => l.startsWith("- **"));
  expect(
    kinds.filter((k) => !list.some((l) => new RegExp(`^- \\*\\*\\[?${k}\\b`).test(l))),
  ).toEqual([]);

  expect(missing(SECTION_KINDS, line("### Sections", "- The section kinds"))).toEqual([]);
  expect(missing(THEME_PRESETS, rows("### Themes"))).toEqual([]);
});

test("the reference lists the hosted fonts and the display faces, and brand.font takes them all", () => {
  const fonts = line("### Themes", "- The **hosted fonts**");
  const names = (list: RegExp) => list.exec(fonts)?.[1]?.split(", ");
  expect(names(/ is called\): ([^.]+)\./)).toEqual([...FONTS]);
  expect(names(/The display faces \(([^)]+)\)/)).toEqual([...DISPLAY_FONTS]);

  const { ir } = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Fonts }\nmodels: { Note: { fields: { title: string! } } }\npages: { notes: { crud: Note } }\n",
  });
  const refused = FONTS.filter((font) => {
    const text = `smithableUx: 0.1\ntheme: { brand: { font: ${font} } }\n`;
    const read = validateUx({ path: "smithable.ux.yml", text }, ir as NonNullable<typeof ir>);
    return read.diagnostics.length > 0 || read.ux?.theme.font !== font;
  });
  expect(refused).toEqual([]);
});

test("no ux description says the first value is the default, which a theme may change", () => {
  expect(JSON.stringify(UX_SCHEMA)).not.toContain("the first is the default");
});
