// The app's looks for every landing page (docs/design/look-plugins.md §5): app, then page, then
// section, the nearest winning; none stops it.
import { expect, test } from "vitest";
import { applyOperation, parseOperationArgs } from "./apply.js";
import { YamlEditor } from "./edit.js";
import { setAppLook, setSectionLook } from "./sections/ux-operations/landing.js";
import { validateSpec } from "./spec.js";
import { builtInThemes, type ThemeIR } from "./theme.js";
import { validateUx } from "./ux.js";
import { uxChoiceProblem } from "./ux-capabilities.js";

const spec = `smithable: 0.1
app: { name: Site }
models:
  Item: { fields: { name: string! } }
pages:
  home:
    route: /
    landing:
      hero:
      features:
      testimonials:
      callToAction: { button: items }
      footer:
  about:
    route: /about
    landing:
      hero:
      features:
      callToAction: { button: items }
      footer:
  items: { crud: Item }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
const read = (text: string) => {
  if (!ir) throw new Error("no ir");
  return validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${text}` }, ir);
};
const errors = (r: ReturnType<typeof read>) => r.diagnostics.filter((d) => d.severity === "error");

test("the app's looks reach every landing page; a page's own is nearer, a section's nearer still", () => {
  const r = read(
    [
      "field: rays-soft",
      "cards: glass-clear",
      "header: { look: translucent }",
      "pages:",
      "  home:",
      "    field: none",
      "    cards: glass-frosted",
      "    header: { look: none }",
      "    sections: { features: { cards: none } }",
      "",
    ].join("\n"),
  );
  expect(errors(r)).toEqual([]);
  expect(r.ux?.field).toBe("rays-soft");
  expect(r.ux?.cards).toBe("glass-clear");
  expect(r.ux?.header).toEqual({ look: "translucent" });
  const home = r.ux?.pages.home;
  // The page's none stops the app's field; the page's cards win over the app's, the section's
  // none over the page's; the page's header look none over the app's.
  expect(home?.looks?.callToAction?.field).toBeUndefined();
  expect(home?.looks?.testimonials?.cards).toBe("glass-frosted");
  expect(home?.looks?.features?.cards).toBe("none");
  expect(home?.header?.look).toBe("none");
  // A page the file does not name takes the app's looks as they are.
  const about = r.ux?.pages.about;
  expect(about?.looks?.callToAction?.field).toBe("rays-soft");
  expect(about?.looks?.features?.cards).toBe("glass-clear");
  expect(about?.header?.look).toBe("translucent");
  // A split hero draws no cards and takes no field: it skips both, silently.
  expect(about?.looks?.hero).toBeUndefined();
  // Only landing pages.
  expect(r.ux?.pages.items).toBeUndefined();
});

test("nothing said at app level leaves the pages as they were", () => {
  const r = read("pages:\n  home:\n    cards: glass-clear\n");
  expect(errors(r)).toEqual([]);
  expect(r.ux?.pages.about).toBeUndefined();
  expect(r.ux?.pages.home?.header).toBeUndefined();
});

test("the app's header look is refused on a page whose header does not go with it, at the page's line", () => {
  const r = read(
    "header: { look: translucent }\npages:\n  home:\n    header: { position: scrolling }\n",
  );
  expect(errors(r).map((d) => [d.message, d.line])).toEqual([
    [
      `The app's header look translucent does not go with position: scrolling, which leaves nothing under it to show through, on page "home".`,
      5,
    ],
  ]);
});

test("the app's looks are checked: a look the slot does not have is refused", () => {
  expect(errors(read("cards: rays-soft\n")).map((d) => d.message)).toEqual([
    '"cards" is one of none, glass-frosted, glass-clear.',
  ]);
  expect(errors(read("header: { look: glass-clear }\n")).map((d) => d.code)).toEqual([
    "invalid-value",
  ]);
  expect(errors(read("header: { position: scrolling }\n")).map((d) => d.code)).toEqual([
    "unknown-key",
  ]);
});

test("setAppLook writes the app's looks and takes them away with default", () => {
  const field = applyOperation({ spec }, "setAppLook", { slot: "field", look: "rays-soft" });
  if (!field.ok) throw new Error(field.message);
  expect(field.files.ux).toContain("field: rays-soft");
  const header = applyOperation(field.files, "setAppLook", {
    slot: "header",
    look: "floating-glass",
  });
  if (!header.ok) throw new Error(header.message);
  expect(header.files.ux).toContain("look: floating-glass");
  const back = applyOperation(header.files, "setAppLook", { slot: "field", look: "default" });
  if (!back.ok) throw new Error(back.message);
  expect(back.files.ux).not.toContain("field:");
  const wrong = applyOperation({ spec }, "setAppLook", { slot: "cards", look: "rays-soft" });
  expect(wrong.ok).toBe(false);
});

test("field maps take the same precedence as names and keep an explicit none across a theme change", () => {
  const text = `theme: { preset: minimal }
field: { look: rays-soft }
pages:
  home:
    field: { look: aurora }
    sections:
      hero: { layout: plain, field: { look: none } }
`;
  const initial = read(text);
  expect(errors(initial)).toEqual([]);
  expect(initial.ux?.pages.home?.looks?.hero?.field).toBe("none");
  expect(initial.ux?.pages.home?.looks?.callToAction?.field).toBe("aurora");
  expect(initial.ux?.pages.about?.looks?.callToAction?.field).toBe("rays-soft");

  const themed = applyOperation({ spec, ux: `smithableUx: 0.1\n${text}` }, "setTheme", {
    preset: "modern",
  });
  if (!themed.ok) throw new Error(themed.message);
  expect(themed.files.ux).toContain("field: { look: none }");
  expect(themed.files.ux).toContain("field: { look: aurora }");
  expect(themed.files.ux).toContain("field: { look: rays-soft }");
});

test("field maps refuse unknown looks and options their looks do not use", () => {
  expect(errors(read("field: { look: paper }\n"))[0]?.message).toContain("is one of");
  expect(errors(read("field: { strength: 0.6 }\n"))[0]?.message).toContain('"look"');
  for (const [text, message] of [
    ["field: { look: aurora, strength: 0.6 }\n", 'does not use "strength"'],
    ["pages: { home: { field: { look: rays-soft, variant: 0 } } }\n", 'does not use "variant"'],
    [
      "pages: { home: { sections: { hero: { layout: plain, field: { look: none, strength: 0 } } } } }\n",
      'does not use "strength"',
    ],
    ["field: { look: aurora, strength: 1.1 }\n", "between 0 and 1"],
    ["field: { look: aurora, variant: 1.5 }\n", "a whole number between 0 and 999"],
  ] as const) {
    expect(errors(read(text))[0]?.message).toContain(message);
  }
});

test("look operations write the long form at app, page and section scope", () => {
  const app = applyOperation(
    { spec },
    "setAppLook",
    parseOperationArgs(setAppLook, ["field", "--look", '{"look":"rays-soft"}']),
  );
  if (!app.ok) throw new Error(app.message);
  expect(new YamlEditor(app.files.ux ?? "").get(["field"])).toEqual({ look: "rays-soft" });
  const page = applyOperation(
    app.files,
    "setSectionLook",
    parseOperationArgs(setSectionLook, ["home", "page", "field", "--value", '{"look":"aurora"}']),
  );
  if (!page.ok) throw new Error(page.message);
  expect(new YamlEditor(page.files.ux ?? "").get(["pages", "home", "field"])).toEqual({
    look: "aurora",
  });
  const sectionArgs = { page: "home", section: "callToAction", key: "field" };
  const section = applyOperation(page.files, "setSectionLook", {
    ...sectionArgs,
    value: { look: "none" },
  });
  if (!section.ok) throw new Error(section.message);
  expect(
    new YamlEditor(section.files.ux ?? "").get([
      "pages",
      "home",
      "sections",
      "callToAction",
      "field",
    ]),
  ).toEqual({ look: "none" });
  const refused = applyOperation(section.files, "setSectionLook", {
    ...sectionArgs,
    value: { look: "aurora", strength: 0.4 },
  });
  expect(refused.ok).toBe(false);
  if (!refused.ok) expect(refused.diagnostics[0]?.message).toContain('does not use "strength"');
});

test("the app's floating header is refused at the page's compact, also beside a scrolling position", () => {
  const r = read(
    "header: { look: floating-glass }\npages:\n  home:\n    header: { position: scrolling, compact: scroll }\n",
  );
  expect(errors(r).map((d) => [d.message.split(",")[0], d.column])).toEqual([
    // Column 45: the value of compact, not of position (25).
    ["The app's header look floating-glass does not go with compact: scroll", 45],
  ]);
});

test("a mixed page's records as a list draw no cards: their cards are left out there too", () => {
  const mixed = validateSpec({
    path: "smithable.yml",
    text: spec.replace(
      "  items: { crud: Item }\n",
      "  items:\n    crud: Item\n    sections:\n      more: { records: Item }\n",
    ),
  }).ir;
  if (!mixed) throw new Error("no ir");
  const r = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  items:\n    sections: { more: { layout: list, cards: glass-clear } }\n",
    },
    mixed,
  );
  expect(r.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(r.ux?.pages.items?.looks?.more?.layout).toBe("list");
  expect(r.ux?.pages.items?.looks?.more?.cards).toBeUndefined();
});

test("the app's header look is nearer than a theme's default one, which shows as masked", () => {
  if (!ir) throw new Error("no ir");
  const base = builtInThemes()[0];
  if (!base) throw new Error("no theme");
  const theme: ThemeIR = {
    ...base,
    name: "barred",
    source: "project",
    defaults: { kinds: { landing: { header: { look: "translucent" } } } },
  };
  const r = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\ntheme: { preset: barred }\nheader: { look: floating-glass }\npages:\n  home:\n    cards: glass-clear\n",
    },
    ir,
    [theme],
  );
  expect(errors(r)).toEqual([]);
  // A page the file names and one it does not: both take the app's look over the theme's.
  expect(r.ux?.pages.home?.header?.look).toBe("floating-glass");
  expect(r.ux?.pages.about?.header?.look).toBe("floating-glass");
  // What --explain shows: the theme's look, masked on both pages, used on none.
  const masked = (r.ux?.inherited?.masked ?? []).map((f) => f.path.join("."));
  expect(masked).toEqual(
    expect.arrayContaining(["pages.home.header.look", "pages.about.header.look"]),
  );
  expect((r.ux?.inherited?.used ?? []).map((f) => f.path.join("."))).not.toContain(
    "pages.home.header.look",
  );
  // Without the app's look, the theme's stands.
  const plain = validateUx(
    { path: "smithable.ux.yml", text: "smithableUx: 0.1\ntheme: { preset: barred }\n" },
    ir,
    [theme],
  );
  expect(plain.ux?.pages.home?.header?.look).toBe("translucent");
});

test("a theme's header style is the default; the app's explicit choice, plain included, survives a theme change (T4211)", () => {
  if (!ir) throw new Error("no ir");
  const base = builtInThemes()[0];
  if (!base) throw new Error("no theme");
  const themed = (name: string, look?: string): ThemeIR => ({
    ...base,
    name,
    source: "project",
    ...(look ? { defaults: { kinds: { landing: { header: { look } } } } } : {}),
  });
  const themes = [themed("quiet", "flat-tint"), themed("loud", "own-design"), themed("bare")];
  const lookOf = (text: string) =>
    validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${text}` }, ir, themes).ux
      ?.pages.home?.header?.look;
  // Saying nothing follows the theme, and a theme change moves it.
  expect(lookOf("theme: { preset: quiet }\n")).toBe("flat-tint");
  expect(lookOf("theme: { preset: loud }\n")).toBe("own-design");
  // A theme that declares none leaves the header as it was drawn before.
  expect(lookOf("theme: { preset: bare }\n")).toBeUndefined();
  // An explicit choice stays through a theme change; plain is a choice, not the theme's own.
  expect(lookOf("theme: { preset: quiet }\nheader: { look: seamless-line }\n")).toBe(
    "seamless-line",
  );
  expect(lookOf("theme: { preset: loud }\nheader: { look: seamless-line }\n")).toBe(
    "seamless-line",
  );
  expect(lookOf("theme: { preset: loud }\nheader: { look: none }\n")).toBe("none");
  // Reset to the theme: setAppLook default removes the app's choice and the theme's stands again.
  const set = applyOperation({ spec }, "setAppLook", { slot: "header", look: "flat-contrast" });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toContain("look: flat-contrast");
  const reset = applyOperation(set.files, "setAppLook", { slot: "header", look: "default" });
  if (!reset.ok) throw new Error(reset.message);
  expect(reset.files.ux ?? "").not.toContain("flat-contrast");
});

test("only the header's own choices trip the header pairs", () => {
  // capacityLook's key is "look" too: it is not the header's, so it never trips them.
  expect(
    uxChoiceProblem("capacityLook", "translucent", {
      kind: "calendar",
      header: { position: "scrolling" },
    }),
  ).toBeUndefined();
  expect(
    uxChoiceProblem("headerLook", "translucent", {
      kind: "landing",
      header: { position: "scrolling" },
    }),
  ).toBe("A translucent header shows the page scrolling under it: keep it sticky.");
});

test("what a page or the app says wins over a theme's default header: the default that clashes is skipped", () => {
  if (!ir) throw new Error("no ir");
  const base = builtInThemes()[0];
  if (!base) throw new Error("no theme");
  const themed = (header: Record<string, string>, text: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\ntheme: { preset: headed }\n${text}`,
      },
      ir,
      [
        {
          ...base,
          name: "headed",
          source: "project",
          defaults: { kinds: { landing: { header } } },
        },
      ],
    );
  const skipped = (r: ReturnType<typeof themed>) =>
    (r.ux?.inherited?.skipped ?? []).map((f) => f.path.join("."));
  // The theme's translucent look against the page's own scrolling position: the look is skipped.
  const look = themed(
    { look: "translucent" },
    "pages:\n  home:\n    header: { position: scrolling }\n",
  );
  expect(errors(look)).toEqual([]);
  expect(look.ux?.pages.home?.header).toEqual({ position: "scrolling" });
  expect(skipped(look)).toContain("pages.home.header.look");
  // The theme's scrolling position against the page's own translucent look: the position is.
  const position = themed(
    { position: "scrolling" },
    "pages:\n  home:\n    header: { look: translucent }\n",
  );
  expect(errors(position)).toEqual([]);
  expect(position.ux?.pages.home?.header).toEqual({ look: "translucent" });
  expect(skipped(position)).toContain("pages.home.header.position");
  // The app's look against the theme's position, on a page the file does not name: the same.
  const app = themed({ position: "scrolling" }, "header: { look: translucent }\n");
  expect(errors(app)).toEqual([]);
  expect(app.ux?.pages.about?.header).toEqual({ look: "translucent" });
  expect(skipped(app)).toContain("pages.about.header.position");
  // Both from the theme: its look is skipped, its position stands.
  const both = themed({ position: "scrolling", look: "translucent" }, "");
  expect(errors(both)).toEqual([]);
  expect(both.ux?.pages.home?.header).toEqual({ position: "scrolling" });
  expect(skipped(both)).toContain("pages.home.header.look");
});
