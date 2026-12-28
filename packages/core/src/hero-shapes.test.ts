// The hero shapes (look-plugins.ts, plugin hero-shapes; T4144): large calm shapes in the theme's
// own colours behind a plain hero's headline, a field look whose text is the primary's own on it.
import { expect, test } from "vitest";
import { applyOperation, applyOperations } from "./apply.js";
import { contrast, hexOf } from "./color.js";
import {
  fieldEnvelope,
  fieldOnlyOn,
  fieldWashed,
  LOOK_PLUGINS,
  SHAPE_LOOKS,
} from "./look-plugins.js";
import { SECTION_LOOKS } from "./section-looks.js";
import { validateSpec } from "./spec.js";
import {
  builtInThemes,
  themeNamed,
  tokensOf,
  towards,
  washColors,
  washLowContrast,
} from "./theme.js";
import { fieldReads, validateUx } from "./ux.js";

const spec = `smithable: 0.1
app: { name: Site }
models:
  Item: { fields: { name: string! } }
pages:
  home:
    route: /
    landing:
      hero:
      office: { mediaText: true }
      callToAction: { button: items }
      footer:
  items: { crud: Item }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
if (!ir) throw new Error("no ir");
const read = (page: string, theme = "modern", themes?: Parameters<typeof validateUx>[2]) =>
  validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\ntheme: { preset: ${theme} }\npages:\n  home:\n${page}`,
    },
    ir,
    themes,
  );
const errors = (page: string) => read(page).diagnostics.filter((d) => d.severity === "error");

test("the three shapes are one washed field plugin, for a plain hero only, in the registry", () => {
  const plugin = LOOK_PLUGINS.find((p) => p.name === "hero-shapes");
  expect(plugin).toMatchObject({ slot: "field", onlyOn: "hero", fixed: true, washed: true });
  expect(SHAPE_LOOKS).toEqual(["shapes-horizon", "shapes-slopes", "shapes-fan"]);
  expect(Object.keys(plugin?.looks ?? {})).toEqual(SHAPE_LOOKS);
  for (const name of SHAPE_LOOKS) {
    expect(fieldWashed(name)).toBe(true);
    expect(fieldOnlyOn(name)).toBe("hero");
    // The kit knows a washed look by its name.
    expect(name.startsWith("shapes-")).toBe(true);
    expect(SECTION_LOOKS.hero?.field).toContain(name);
    expect(fieldEnvelope(name)).toEqual({ light: 0.02, dark: 0.02 });
  }
  // Nothing else is washed. Every field list is the registry's: the checks, not the list, refuse a section.
  for (const name of ["none", "aurora", "rays-soft", "rays-bold", "soft-pools"])
    expect(fieldWashed(name)).toBe(false);
  expect(SECTION_LOOKS.callToAction?.field).toContain("shapes-fan");
  expect(SECTION_LOOKS.mediaText?.field).toContain("shapes-fan");
});

test("a washed field is the primary with its own text, softer in dark mode", () => {
  const tokens = tokensOf(themeNamed("modern") ?? builtInThemes()[0]!, "light", {});
  expect(washColors(tokens, "light")).toEqual({
    field: hexOf(tokens.primary),
    text: hexOf(tokens["primary-foreground"]),
  });
  const dark = tokensOf(themeNamed("modern") ?? builtInThemes()[0]!, "dark", {});
  expect(washColors(dark, "dark")).toEqual({
    field: towards(dark.background, dark.primary, 0.35),
    text: hexOf(dark.foreground),
  });
  // The check mixes the field towards the text by the share: the pair at that share is what reads.
  const { field, text } = washColors(tokens, "light");
  expect(contrast(text, towards(field, text, 0.02))).toBeLessThan(contrast(text, field));
});

test("every built-in theme reads on the shapes in both modes, but one whose own pair is at the floor", () => {
  const share = fieldEnvelope("shapes-fan")?.light ?? 0;
  const failing: string[] = [];
  for (const theme of builtInThemes())
    for (const mode of ["light", "dark"] as const)
      if (washLowContrast(tokensOf(theme, mode, {}), mode, share).length)
        failing.push(`${theme.name} ${mode}`);
  // Squeeze's dark text pair is 4.51:1 on the softer field: no tint of it fits the 4.5 floor.
  expect(failing).toEqual(["squeeze dark"]);
  // The shapes add nothing to a theme's own pair: at no share they read worse than 4.5 where it does.
  for (const theme of builtInThemes())
    for (const mode of ["light", "dark"] as const) {
      const tokens = tokensOf(theme, mode, {});
      const { field, text } = washColors(tokens, mode);
      if (contrast(text, field) >= 4.55) expect(washLowContrast(tokens, mode, 0.02)).toEqual([]);
    }
});

test("a plain hero takes a shape; another layout, a call to action and a mediaText refuse it", () => {
  for (const name of SHAPE_LOOKS)
    expect(errors(`    sections: { hero: { layout: plain, field: ${name} } }\n`)).toEqual([]);
  expect(errors("    sections: { hero: { layout: centered, field: shapes-fan } }\n")).not.toEqual(
    [],
  );
  expect(errors("    sections: { hero: { field: shapes-fan } }\n")).not.toEqual([]);
  expect(errors("    sections: { callToAction: { field: shapes-fan } }\n")).not.toEqual([]);
  expect(errors("    sections: { office: { band: inverse, field: shapes-fan } }\n")).not.toEqual(
    [],
  );
  // At the page's level the plain hero takes it and no other section does.
  const page = read("    field: shapes-slopes\n    sections: { hero: { layout: plain } }\n");
  expect(page.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const looks = page.ux?.pages.home?.looks ?? {};
  expect(looks.hero?.field).toBe("shapes-slopes");
  expect(looks.office?.field).toBeUndefined();
  expect(looks.callToAction?.field).toBeUndefined();
});

test("a theme whose text does not read on the wash refuses the shapes at generation, in the text's own pair", () => {
  const base = themeNamed("modern") ?? builtInThemes()[0]!;
  const light = tokensOf(base, "light", {});
  const pale = {
    ...base,
    name: "pale",
    light: { ...light, primary: "#7a9a86", "primary-foreground": "#ffffff" },
  };
  const diagnostics = read(
    "    sections: { hero: { layout: plain, field: shapes-horizon } }\n",
    "pale",
    [pale],
  ).diagnostics.filter((d) => d.code === "field-contrast");
  expect(diagnostics).toHaveLength(1);
  expect(diagnostics[0]?.message).toContain("shapes-horizon field");
  expect(diagnostics[0]?.message).toContain("light mode");
  // Aurora's text is the page's own on the page: the same theme leaves it alone.
  expect(
    read("    sections: { hero: { layout: plain, field: aurora } }\n", "pale", [
      pale,
    ]).diagnostics.filter((d) => d.code === "field-contrast"),
  ).toEqual([]);
});

test("a form can ask whether a shape reads on a page's theme, as the check answers", () => {
  const base = themeNamed("modern") ?? builtInThemes()[0]!;
  const pale = {
    ...base,
    name: "pale",
    light: { ...tokensOf(base, "light", {}), primary: "#7a9a86", "primary-foreground": "#ffffff" },
  };
  const uxOf = (preset: string, themes?: Parameters<typeof validateUx>[2]) => {
    const ux = read("    sections: {}\n", preset, themes).ux;
    if (!ux) throw new Error("no ux");
    return ux;
  };
  expect(fieldReads(uxOf("modern"), "home", "shapes-fan")).toBe(true);
  expect(fieldReads(uxOf("pale", [pale]), "home", "shapes-fan", [pale])).toBe(false);
  // A look that is no field's reads: nothing to check.
  expect(fieldReads(uxOf("modern"), "home", "none")).toBe(true);
  // The form's answer is the check's: where it says no, generation refuses.
  expect(
    read("    sections: { hero: { layout: plain, field: shapes-fan } }\n", "pale", [
      pale,
    ]).diagnostics.map((d) => d.code),
  ).toContain("field-contrast");
});

const files = { spec };
const look = (f: Parameters<typeof applyOperation>[0], key: string, value: string) => {
  const r = applyOperation(f, "setSectionLook", { page: "home", section: "hero", key, value });
  if (!r.ok) throw new Error(r.message);
  return r.files;
};

test("a shape is chosen as a plain layout and a field, in one batch, and leaves the picture alone", () => {
  const withPicture = applyOperation(files, "setSectionPicture", {
    page: "home",
    section: "hero",
    src: "images/hero.webp",
    alt: "The harbour",
  });
  if (!withPicture.ok) throw new Error(withPicture.message);
  const batch = applyOperations(withPicture.files, [
    {
      op: "setSectionLook",
      args: { page: "home", section: "hero", key: "layout", value: "plain" },
    },
    {
      op: "setSectionLook",
      args: { page: "home", section: "hero", key: "field", value: "shapes-slopes" },
    },
  ]);
  if (!batch.ok) throw new Error(batch.message);
  expect(batch.files.ux).toContain("layout: plain");
  expect(batch.files.ux).toContain("field: shapes-slopes");
  // The picture is still in the content, whichever look the hero has.
  expect(batch.files.content).toContain("images/hero.webp");
  expect(batch.files.content).toBe(withPicture.files.content);
  // Swapping one shape for another replaces the field; none takes it away, the layout stays plain.
  const fan = look(batch.files, "field", "shapes-fan");
  expect(fan.ux).toContain("field: shapes-fan");
  expect(fan.ux).not.toContain("shapes-slopes");
  const none = look(fan, "field", "none");
  expect(none.ux).not.toContain("shapes-fan");
  // The field before the layout is refused, as for every field: a split hero has none.
  const early = applyOperation(withPicture.files, "setSectionLook", {
    page: "home",
    section: "hero",
    key: "field",
    value: "shapes-fan",
  });
  expect(early.ok).toBe(false);
});

test("a picture layout takes the shape away, and the picture and the layout come back with it", () => {
  const shaped = look(look(files, "layout", "plain"), "field", "shapes-horizon");
  const back = look(shaped, "layout", "cover");
  expect(back.ux).toContain("layout: cover");
  expect(back.ux ?? "").not.toContain("shapes-horizon");
  // The default layout (the key removed) takes it away too.
  const dflt = look(shaped, "layout", "default");
  expect(dflt.ux ?? "").not.toContain("shapes-horizon");
  expect(dflt.ux ?? "").not.toContain("layout:");
});
