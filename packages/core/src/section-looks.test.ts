import { expect, test } from "vitest";
import { applyOperation } from "./apply.js";
import { contrast, gamutMap, hexToRgb, rgbToOklch } from "./color.js";
import type { SpecIR } from "./ir.js";
import { fieldEnvelope, fieldTurns, LOOK_PLUGINS } from "./look-plugins.js";
import { MEDIA_LOOKS, pictureBehind, SECTION_LOOKS } from "./section-looks.js";
import { validateSpec } from "./spec.js";
import { builtInThemes, fieldLowContrast, themeNamed, tokensOf, towards } from "./theme.js";
import { validateUx } from "./ux.js";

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
      items: { records: Item }
      faq:
      gallery:
      footer:
  items: { crud: Item }
`;
const ir = validateSpec({ path: "smithable.yml", text: spec }).ir;
if (!ir) throw new Error("no ir");
const ux = (sections: string) =>
  validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\npages:\n  home:\n    sections: ${sections}\n`,
    },
    ir,
  );

test("each section kind takes its own looks, checked by name and value", () => {
  const read = ux(
    "{ hero: { layout: split, image: left }, features: { columns: 6 }, items: { layout: grid, columns: 5 }, faq: { layout: list, columns: 2 }, gallery: { columns: 4 } }",
  );
  expect(read.diagnostics).toEqual([]);
  expect(read.ux?.pages.home?.looks).toEqual({
    hero: { layout: "split", image: "left" },
    features: { columns: 6 },
    items: { layout: "grid", columns: 5 },
    faq: { layout: "list", columns: 2 },
    gallery: { columns: 4 },
  });
  expect(ux("{ items: { columns: 7 } }").diagnostics.map((d) => d.message)).toContain(
    '"columns" of the look of items on page "home" is one of 3, 2, 4, 5, 6.',
  );
  expect(ux("{ faq: { columns: 3 } }").diagnostics.map((d) => d.message)).toContain(
    '"columns" of the look of faq on page "home" is one of 1, 2, 4.',
  );
  // An FAQ's columns are its list's: with the accordion they are a warning, not an error.
  const accordion = ux("{ faq: { columns: 2 } }").diagnostics;
  expect(accordion.map((d) => [d.severity, d.message])).toEqual([
    [
      "warning",
      '"columns" of the look of faq on page "home" is for the list layout; the accordion is one column.',
    ],
  ]);
  expect(ux("{ items: { layout: list, columns: 4 } }").diagnostics.map((d) => d.severity)).toEqual([
    "warning",
  ]);
  const messages = ux(
    "{ hero: { layout: wavy }, footer: { layout: list }, nope: {} }",
  ).diagnostics.map((d) => d.message);
  expect(messages).toContain(
    '"layout" of the look of hero on page "home" is one of split, centered, plain, cover, photo, inset, stage, tiles.',
  );
  expect(messages).toContain(
    '"layout" of the look of footer on page "home" is one of standard, contactBand.',
  );
  expect(messages).toContain('home has no section named "nope".');
  const notLanding = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  items: { sections: { hero: {} } }\n",
    },
    ir,
  ).diagnostics[0]?.message;
  expect(notLanding).toBe('"sections" are looks of a page\'s sections; items has none.');
});

test("setSectionLook writes a look, default removes it, a wrong value is refused; a removed section's look goes too", () => {
  const set = applyOperation({ spec }, "setSectionLook", {
    page: "home",
    section: "features",
    key: "columns",
    value: "2",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toContain("columns: 2");
  const back = applyOperation(set.files, "setSectionLook", {
    page: "home",
    section: "features",
    key: "columns",
    value: "default",
  });
  expect(back.ok && back.files.ux).not.toContain("columns");
  expect(
    applyOperation({ spec }, "setSectionLook", {
      page: "home",
      section: "faq",
      key: "layout",
      value: "grid",
    }),
  ).toMatchObject({ ok: false });
  const faq = applyOperation({ spec }, "setSectionLook", {
    page: "home",
    section: "faq",
    key: "layout",
    value: "list",
  });
  if (!faq.ok) throw new Error(faq.message);
  const removed = applyOperation(faq.files, "removeSection", { page: "home", section: "faq" });
  expect(removed.ok && removed.files.ux).not.toContain("faq");
});

test("a landing page may have a theme of its own, set with setTheme --page; other pages may not", () => {
  const read = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\ntheme: { preset: corporate }\npages:\n  home: { theme: { preset: playful, brand: { font: Nunito Sans } } }\n",
    },
    ir,
  );
  expect(read.diagnostics).toEqual([]);
  // A preset brings its own density and motion unless the file sets them: corporate is
  // compact, playful lively.
  expect(read.ux?.pages.home?.theme).toEqual({
    preset: "playful",
    font: "Nunito Sans",
    density: "comfortable",
    motion: "lively",
  });
  expect(read.ux?.theme.preset).toBe("corporate");
  expect(read.ux?.theme.density).toBe("compact");
  expect(read.ux?.theme.motion).toBe("subtle");
  const crud = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  items: { theme: { preset: playful } }\n",
    },
    ir,
  ).diagnostics[0]?.message;
  expect(crud).toBe("A theme of its own is for a landing page; items is not one.");
  const set = applyOperation({ spec }, "setTheme", { page: "home", preset: "playful" });
  if (!set.ok) throw new Error(set.message);
  expect(set.description).toBe("Use the Playful theme on the home page");
  expect(set.files.ux).toContain("home:\n    theme:\n      preset: playful");
  const back = applyOperation(set.files, "setTheme", { page: "home", preset: "none" });
  expect(back.ok && back.files.ux).not.toContain("playful");
  // A page's density likewise: a third value, and "none" returns it to the app's.
  const dense = applyOperation({ spec }, "setTheme", { page: "home", density: "standard" });
  expect(dense.ok && dense.files.ux).toContain("home:\n    theme:\n      density: standard");
  const undense = applyOperation(dense.ok ? dense.files : { spec }, "setTheme", {
    page: "home",
    density: "none",
  });
  expect(undense.ok && undense.files.ux).not.toContain("density");
  expect(applyOperation({ spec }, "setTheme", { density: "none" })).toMatchObject({
    ok: false,
    message: expect.stringContaining("comfortable, standard or compact"),
  });
  expect(applyOperation({ spec }, "setTheme", { page: "items", preset: "playful" })).toMatchObject({
    ok: false,
  });
});

test("motion is a theme value: the preset's own, the ux file's over it, set with setTheme --motion", () => {
  const read = (text: string) =>
    validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\n${text}` }, ir).ux?.theme
      .motion;
  expect(read("theme: { preset: modern }\n")).toBe("subtle");
  expect(read("theme: { preset: playful }\n")).toBe("lively");
  expect(read("theme: { preset: playful, motion: none }\n")).toBe("none");
  const set = applyOperation({ spec }, "setTheme", { motion: "lively" });
  if (!set.ok) throw new Error(set.message);
  expect(set.description).toBe("Set the look: lively motion");
  const still = applyOperation({ spec }, "setTheme", { motion: "none" });
  expect(still).toMatchObject({ ok: true, description: "Set the look: no motion" });
  expect(set.files.ux).toContain("motion: lively");
});

test("a section's band is none, muted, inverse or primary, on every kind but the hero and the footer", () => {
  const read = ux(
    "{ hero: { layout: photo }, features: { band: muted }, items: { band: inverse }, faq: { band: primary }, gallery: { band: none } }",
  );
  expect(read.diagnostics).toEqual([]);
  expect(read.ux?.pages.home?.looks).toEqual({
    hero: { layout: "photo" },
    features: { band: "muted" },
    items: { band: "inverse" },
    faq: { band: "primary" },
    gallery: { band: "none" },
  });
  const messages = ux("{ hero: { band: muted }, footer: { band: muted }, faq: { band: dark } }")
    .diagnostics.map((d) => d.message)
    .join("\n");
  expect(messages).toContain('Unknown key "band" in the look of hero');
  expect(messages).toContain('Unknown key "band" in the look of footer');
  expect(messages).toContain(
    '"band" of the look of faq on page "home" is one of none, muted, inverse, primary.',
  );
  const set = applyOperation({ spec }, "setSectionLook", {
    page: "home",
    section: "faq",
    key: "band",
    value: "inverse",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toContain("band: inverse");
});

test("only band-capable sections take named edges, independently of band colour", () => {
  for (const [kind, looks] of Object.entries(SECTION_LOOKS))
    expect(looks?.edge, kind).toEqual(looks?.band ? ["straight", "curve", "slant"] : undefined);
  const read = ux("{ features: { band: primary, edge: curve }, faq: { edge: slant } }");
  expect(read.diagnostics).toEqual([]);
  expect(read.ux?.pages.home?.looks).toEqual({
    features: { band: "primary", edge: "curve" },
    faq: { edge: "slant" },
  });
  const errors = ux('{ hero: { edge: curve }, faq: { edge: "polygon(0 0)" } }').diagnostics;
  expect(errors.map((d) => d.code)).toEqual(["unknown-key", "invalid-value"]);
  const choice = { page: "home", section: "features", key: "edge" };
  const set = applyOperation({ spec }, "setSectionLook", { ...choice, value: "slant" });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toContain("edge: slant");
  const reset = applyOperation(set.files, "setSectionLook", { ...choice, value: "inherit" });
  if (!reset.ok) throw new Error(reset.message);
  expect(reset.files.ux ?? "").not.toContain("edge:");
});

test("a band whose text would not read on its surface is a warning, in the mode it fails in", () => {
  const modern = themeNamed("modern");
  if (!modern) throw new Error("no modern");
  // A project's theme whose muted surface is nearly as dark as its text in light mode.
  const murky = { ...modern, name: "murky", light: { ...modern.light, muted: "#3a3a3a" } };
  const read = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\ntheme: { preset: murky }\npages:\n  home:\n    sections: { features: { band: muted }, faq: { band: primary } }\n",
    },
    ir,
    [murky],
  );
  expect(read.ux).toBeDefined();
  // One plain warning per band and mode, however many of its pairs fail.
  expect(read.diagnostics.map((d) => [d.severity, d.code])).toEqual([["warning", "band-contrast"]]);
  expect(read.diagnostics[0]?.message).toMatch(
    /^On the muted band of features \(page "home"\), in light mode, the text may be hard to read\.$/,
  );
  // The primary as text on the muted band (eyebrows, links): said by what fails, not "the text".
  const faint = {
    ...modern,
    name: "faint",
    light: { ...modern.light, primary: "#a8482a", muted: "#e2e1db" },
  };
  const eyebrows = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\ntheme: { preset: faint }\npages:\n  home:\n    sections: { features: { band: muted } }\n",
    },
    ir,
    [faint],
  );
  expect(eyebrows.diagnostics.map((d) => d.message)).toEqual([
    'On the muted band of features (page "home"), in light mode, its eyebrows and links may be hard to read.',
  ]);
  // The built-in themes' bands all read.
  expect(
    ux("{ features: { band: muted }, items: { band: inverse }, faq: { band: primary } }")
      .diagnostics,
  ).toEqual([]);
});

test("a landing page's header stays or scrolls: header position, set with setSectionLook home header", () => {
  const read = (text: string) =>
    validateUx({ path: "smithable.ux.yml", text: `smithableUx: 0.1\npages:\n${text}` }, ir);
  // Nothing said is the header's own look, the first value: sticky (the kit's default).
  expect(read("  home: { icon: home }\n").ux?.pages.home?.header).toBeUndefined();
  const scrolling = read("  home: { header: { position: scrolling } }\n");
  expect(scrolling.diagnostics).toEqual([]);
  expect(scrolling.ux?.pages.home?.header).toEqual({ position: "scrolling" });
  expect(
    read("  home: { header: { position: fixed } }\n").diagnostics.map((d) => d.message),
  ).toEqual(['"position" of the header of page "home" is one of sticky, scrolling.']);
  expect(read("  home: { header: { size: big } }\n").diagnostics[0]?.message).toContain(
    'Unknown key "size" in the header of page "home"',
  );
  expect(read("  items: { header: { position: sticky } }\n").diagnostics[0]?.message).toBe(
    "A header's look is for a landing page; items is not one.",
  );
  const set = applyOperation({ spec }, "setSectionLook", {
    page: "home",
    section: "header",
    key: "position",
    value: "scrolling",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toContain("home:\n    header:\n      position: scrolling");
  const back = applyOperation(set.files, "setSectionLook", {
    page: "home",
    section: "header",
    key: "position",
    value: "default",
  });
  expect(back.ok && back.files.ux).not.toContain("header");
  expect(
    applyOperation({ spec }, "setSectionLook", {
      page: "home",
      section: "header",
      key: "position",
      value: "fixed",
    }),
  ).toMatchObject({ ok: false, message: '"position" of a header is one of sticky, scrolling.' });
  expect(
    applyOperation({ spec }, "setSectionLook", {
      page: "items",
      section: "header",
      key: "position",
      value: "sticky",
    }),
  ).toMatchObject({ ok: false });
});

test("a records section may be a ledger: ruled rows with the amount as a figure column (look-breadth §3)", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Service: { fields: { name: string!, price: money } }\npages:\n  home:\n    route: /\n    landing:\n      prices: { records: Service }\n  services: { crud: Service }\n",
  }).ir as SpecIR;
  const read = (look: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  home:\n    sections:\n      prices: ${look}\n`,
      },
      spec,
    );
  expect(read("{ layout: ledger }").ux?.pages.home?.looks?.prices).toEqual({ layout: "ledger" });
  expect(read("{ layout: ledger, figure: false }").ux?.pages.home?.looks?.prices?.figure).toBe(
    false,
  );
  expect(read("{ layout: ledger, figure: none }").ux?.pages.home?.looks?.prices?.figure).toBe(
    "none",
  );
  expect(read("{ layout: list, figure: min }").diagnostics[0]?.code).toBe("invalid-key");
  expect(read("{ layout: ledger, figure: true }").diagnostics[0]?.code).toBe("invalid-value");
  // One row per record: columns are a warning, as for a list.
  expect(read("{ layout: ledger, columns: 3 }").diagnostics.map((d) => d.severity)).toEqual([
    "warning",
  ]);
});

test("setSectionLook sets a ledger's unit, hides the figure and clears it when leaving the ledger", () => {
  const files = {
    spec: "smithable: 0.1\napp: { name: Classes }\nmodels:\n  Class: { fields: { name: string!, minutes: int } }\npages:\n  home:\n    route: /\n    landing:\n      classes: { records: Class }\n",
    ux: "smithableUx: 0.1\npages: { home: { sections: { classes: { layout: ledger } } } }\n",
  };
  const section = { page: "home", section: "classes" };
  const unit = applyOperation(files, "setSectionLook", { ...section, key: "figure", value: "min" });
  expect(unit.ok).toBe(true);
  if (!unit.ok) return;
  expect(unit.files.ux).toContain("figure: min");
  const hidden = applyOperation(unit.files, "setSectionLook", {
    ...section,
    key: "figure",
    value: "false",
  });
  expect(hidden.ok).toBe(true);
  if (!hidden.ok) return;
  expect(hidden.files.ux).toContain("figure: false");
  const list = applyOperation(hidden.files, "setSectionLook", {
    ...section,
    key: "layout",
    value: "list",
  });
  expect(list.ok).toBe(true);
  if (!list.ok) return;
  expect(list.files.ux).toContain("layout: list");
  expect(list.files.ux).not.toContain("figure:");
});

test("a band is checked with the brand's colours when the ux file names a brand colour", () => {
  const modern = themeNamed("modern");
  if (!modern) throw new Error("no modern");
  // The preset's own primary is too faint for eyebrows on its muted band, but the brand colour
  // the app will have is not: the app's colours are checked, not the preset's (kiosk, 2026-11-01).
  const faint = { ...modern, name: "faint", light: { ...modern.light, primary: "#9aa3b8" } };
  const ux = (brand: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\ntheme: { preset: faint${brand} }\npages:\n  home:\n    sections: { features: { band: muted } }\n`,
      },
      ir,
      [faint],
    );
  expect(ux("").diagnostics.map((d) => d.code)).toEqual(["band-contrast"]);
  expect(ux(', brand: { primary: "#1f3a2e" }').diagnostics).toEqual([]);
});

test("the shared media looks never take a key a section sets itself (the hero's image side)", () => {
  // The hero and mediaText spread MEDIA_LOOKS beside their own keys; one key in both would let the
  // later one win without a word.
  for (const looks of [SECTION_LOOKS.hero, SECTION_LOOKS.mediaText])
    expect(looks?.image).toEqual(expect.arrayContaining(["left", "right"]));
  expect(Object.keys(MEDIA_LOOKS)).not.toContain("image");
});

test("a field is aurora on a plain hero, an inverse mediaText band or a call to action without a band", () => {
  const fieldSpec = `smithable: 0.1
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
  const fir = validateSpec({ path: "smithable.yml", text: fieldSpec }).ir;
  if (!fir) throw new Error("no ir");
  const read = (sections: string, header = "") =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  home:\n${header}    sections: ${sections}\n`,
      },
      fir,
    ).diagnostics.filter((d) => d.severity === "error");
  expect(read("{ hero: { layout: plain, field: aurora } }")).toEqual([]);
  expect(read("{ hero: { layout: centered, field: aurora } }")).not.toEqual([]);
  expect(read("{ hero: { layout: split, field: aurora } }")).not.toEqual([]);
  expect(read("{ office: { band: inverse, field: aurora } }")).toEqual([]);
  expect(read("{ office: { field: aurora } }")).not.toEqual([]);
  expect(read("{ callToAction: { field: aurora } }")).toEqual([]);
  expect(read("{ callToAction: { band: muted, field: aurora } }")).not.toEqual([]);
  expect(read("{ hero: { field: glow } }")).not.toEqual([]);
  expect(
    read(
      "{ hero: { layout: plain, field: aurora } }",
      "    header: { over: hero, compact: scroll }\n",
    ),
  ).toEqual([]);
  expect(read("{}", "    header: { compact: shrink }\n")).not.toEqual([]);
});

test("soft-pools is for a plain hero only: refused on another section, skipped where inherited", () => {
  const fieldSpec = `smithable: 0.1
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
  const fir = validateSpec({ path: "smithable.yml", text: fieldSpec }).ir;
  if (!fir) throw new Error("no ir");
  const run = (page: string) =>
    validateUx(
      { path: "smithable.ux.yml", text: `smithableUx: 0.1\npages:\n  home:\n${page}` },
      fir,
    );
  const errors = (page: string) => run(page).diagnostics.filter((d) => d.severity === "error");
  expect(errors("    sections: { hero: { layout: plain, field: soft-pools } }\n")).toEqual([]);
  expect(errors("    sections: { hero: { layout: centered, field: soft-pools } }\n")).not.toEqual(
    [],
  );
  expect(errors("    sections: { office: { band: inverse, field: soft-pools } }\n")).not.toEqual(
    [],
  );
  expect(errors("    sections: { callToAction: { field: soft-pools } }\n")).not.toEqual([]);
  // At the page's level the field is the one top treatment: the plain hero takes it, no other section.
  const page = run("    field: soft-pools\n    sections: { hero: { layout: plain } }\n");
  expect(page.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const looks = page.ux?.pages.home?.looks ?? {};
  expect(looks.hero?.field).toBe("soft-pools");
  expect(looks.office?.field).toBeUndefined();
  expect(looks.callToAction?.field).toBeUndefined();
  // Aurora at the page's level still reaches every section that takes a field.
  const aurora = run(
    "    field: aurora\n    sections: { hero: { layout: plain }, callToAction: {} }\n",
  );
  expect(aurora.ux?.pages.home?.looks?.callToAction?.field).toBe("aurora");
});

test("a hero layout that takes no field drops it; a field whose text would not read warns", () => {
  const plain = applyOperation({ spec }, "setSectionLook", {
    page: "home",
    section: "hero",
    key: "layout",
    value: "plain",
  });
  if (!plain.ok) throw new Error(plain.message);
  const set = applyOperation(plain.files, "setSectionLook", {
    page: "home",
    section: "hero",
    key: "field",
    value: "aurora",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toContain("field: aurora");
  const split = applyOperation(set.files, "setSectionLook", {
    page: "home",
    section: "hero",
    key: "layout",
    value: "split",
  });
  expect(split.ok && split.files.ux).not.toContain("field");
  // A reset leaves no field the layout that results may not take (the default is split).
  const reset = applyOperation(set.files, "setSectionLook", {
    page: "home",
    section: "hero",
    key: "layout",
    value: "default",
  });
  if (!reset.ok) throw new Error(reset.message);
  expect(reset.files.ux).not.toContain("field");
  const modern = themeNamed("modern");
  if (!modern) throw new Error("no modern");
  const pale = { ...modern, name: "pale", light: { ...modern.light, foreground: "#9aa3b8" } };
  const read = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\ntheme: { preset: pale }\npages:\n  home:\n    sections: { hero: { layout: plain, field: aurora } }\n",
    },
    ir,
    [pale],
  );
  expect(read.diagnostics.map((d) => d.code)).toContain("field-contrast");
});

test("a call to action's band left to the theme drops its field, as any band does", () => {
  const ctaSpec = `smithable: 0.1
app: { name: Site }
models:
  Item: { fields: { name: string! } }
pages:
  home:
    route: /
    landing:
      hero:
      callToAction: { button: items }
  items: { crud: Item }
`;
  const set = applyOperation({ spec: ctaSpec }, "setSectionLook", {
    page: "home",
    section: "callToAction",
    key: "field",
    value: "aurora",
  });
  if (!set.ok) throw new Error(set.message);
  for (const value of ["inherit", "muted"]) {
    const banded = applyOperation(set.files, "setSectionLook", {
      page: "home",
      section: "callToAction",
      key: "band",
      value,
    });
    if (!banded.ok) throw new Error(banded.message);
    expect(banded.files.ux).not.toContain("field");
  }
});

const fieldsSpec = `smithable: 0.1
app: { name: Site }
models:
  Item: { fields: { name: string! } }
pages:
  home:
    route: /
    landing:
      hero:
      office: { mediaText: true }
      faq:
      callToAction: { button: items }
      footer:
  items: { crud: Item }
`;
const fieldsIr = validateSpec({ path: "smithable.yml", text: fieldsSpec }).ir;
const readFields = (page: string, themes?: Parameters<typeof validateUx>[2]) => {
  if (!fieldsIr) throw new Error("no ir");
  return validateUx(
    {
      path: "smithable.ux.yml",
      text: `smithableUx: 0.1\ntheme: { preset: ${themes?.[0]?.name ?? "modern"} }\npages:\n  home:\n${page}`,
    },
    fieldsIr,
    themes,
  );
};

test("the field looks come from the registry, each name once, none no look's", () => {
  const names = LOOK_PLUGINS.flatMap((p) => Object.keys(p.looks));
  expect(new Set(names).size).toBe(names.length);
  expect(names).not.toContain("none");
  expect(SECTION_LOOKS.hero?.field).toEqual([
    "none",
    "aurora",
    "rays-soft",
    "rays-bold",
    "soft-pools",
    "shapes-horizon",
    "shapes-slopes",
    "shapes-fan",
  ]);
  for (const name of (SECTION_LOOKS.hero?.field ?? []).slice(1) as string[]) {
    const envelope = fieldEnvelope(name as string);
    expect(envelope && envelope.light > 0 && envelope.light <= envelope.dark).toBe(true);
  }
});

test("a page's field goes to each section that takes one; a section's own wins, none stops it", () => {
  const read = readFields(
    "    field: rays-soft\n    sections: { hero: { layout: plain }, office: { band: inverse }, callToAction: { field: none } }\n",
  );
  expect(read.diagnostics).toEqual([]);
  const looks = read.ux?.pages.home?.looks;
  expect(looks?.hero?.field).toBe("rays-soft");
  expect(looks?.office?.field).toBe("rays-soft");
  // A section's own none wins; an FAQ takes no field and skips it, silently.
  expect(looks?.callToAction?.field).toBe("none");
  expect(looks?.faq?.field).toBeUndefined();
  // A split hero (the default) takes no field where it stands: skipped, no error.
  const split = readFields("    field: aurora\n");
  expect(split.diagnostics).toEqual([]);
  expect(split.ux?.pages.home?.looks?.hero?.field).toBeUndefined();
  expect(split.ux?.pages.home?.looks?.callToAction?.field).toBe("aurora");
  // Named on a kind with no field, or an unknown name: refused.
  expect(readFields("    sections: { faq: { field: aurora } }\n").diagnostics).not.toEqual([]);
  expect(readFields("    field: glow\n").diagnostics.map((d) => d.code)).toEqual(["invalid-value"]);
});

test("a page's field masks the theme's, and none on the page stops it", () => {
  const read = (page: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\ntheme: { preset: editorial }\npages:\n  home:\n${page}    sections: { hero: { layout: plain } }\n`,
      },
      fieldsIr as SpecIR,
    );
  expect(read("").ux?.pages.home?.looks?.hero?.field).toBe("rays-soft");
  expect(read("    field: rays-bold\n").ux?.pages.home?.looks?.hero?.field).toBe("rays-bold");
  const off = read("    field: none\n");
  expect(off.diagnostics).toEqual([]);
  expect(off.ux?.pages.home?.looks?.hero?.field).toBeUndefined();
  expect(off.ux?.inherited?.masked.map((f) => f.path.at(-1))).toEqual(["field"]);
});

test("contrast is checked as stacked: a band and a field that read apart are refused together", () => {
  const modern = themeNamed("modern");
  if (!modern) throw new Error("no modern");
  // A pale primary: an inverse band's text reads on its dark surface, and with rays-soft's 30% of
  // the primary in it, but not with rays-bold's 45%.
  const pale = {
    ...modern,
    name: "pale",
    light: { ...modern.light, primary: "#d8d8d8", foreground: "#334155" },
  };
  const band = readFields("    sections: { office: { band: inverse } }\n", [pale]);
  expect(band.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const soft = readFields("    sections: { office: { band: inverse, field: rays-soft } }\n", [
    pale,
  ]);
  expect(soft.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const bold = readFields("    sections: { office: { band: inverse, field: rays-bold } }\n", [
    pale,
  ]);
  const refused = bold.diagnostics.filter((d) => d.severity === "error");
  expect(refused.map((d) => d.code)).toEqual(["field-contrast"]);
  // The place and the pair: the section, its page, the mode, the look and the band under it.
  expect(refused[0]?.message).toBe(
    'On office (page "home"), in light mode, the text would be hard to read on the rays-bold field over its inverse band where it is strongest.',
  );
  // The same field given by the page is refused at the page's line.
  const byPage = readFields("    field: rays-bold\n    sections: { office: { band: inverse } }\n", [
    pale,
  ]);
  expect(byPage.diagnostics.filter((d) => d.severity === "error").map((d) => d.line)).toEqual([5]);
});

test("setSectionLook sets a page's field, and refuses what a page or a section does not take", () => {
  if (!fieldsIr) throw new Error("no ir");
  const set = applyOperation({ spec: fieldsSpec }, "setSectionLook", {
    page: "home",
    section: "page",
    key: "field",
    value: "rays-soft",
  });
  if (!set.ok) throw new Error(set.message);
  expect(set.files.ux).toContain("field: rays-soft");
  const back = applyOperation(set.files, "setSectionLook", {
    page: "home",
    section: "page",
    key: "field",
    value: "default",
  });
  expect(back.ok && back.files.ux).not.toContain("field");
  for (const args of [
    { page: "home", section: "page", key: "field", value: "glow" },
    { page: "home", section: "page", key: "band", value: "muted" },
    { page: "items", section: "page", key: "field", value: "aurora" },
    { page: "home", section: "faq", key: "field", value: "aurora" },
  ])
    expect(applyOperation({ spec: fieldsSpec }, "setSectionLook", args).ok).toBe(false);
});

test("every built-in theme reads on every field look, in both tones and modes", () => {
  for (const theme of builtInThemes())
    for (const mode of ["light", "dark"] as const)
      for (const name of (SECTION_LOOKS.hero?.field ?? []).slice(1) as string[])
        for (const tone of ["light", "dark"] as const)
          for (const envelope of [fieldEnvelope(name)])
            expect(
              fieldLowContrast(
                tokensOf(theme, mode, {}),
                tone,
                envelope?.[tone] ?? 1,
                fieldTurns(name),
              ),
              `${theme.name} ${mode} ${name} ${tone}`,
            ).toEqual([]);
});

test("a section's own field wins over the page's and the theme's; the page masks a skipped one", () => {
  const read = (page: string, hero: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\ntheme: { preset: editorial }\npages:\n  home:\n${page}    sections: { hero: ${hero} }\n`,
      },
      fieldsIr as SpecIR,
    );
  const own = read("    field: aurora\n", "{ layout: plain, field: rays-bold }");
  expect(own.diagnostics).toEqual([]);
  expect(own.ux?.pages.home?.looks?.hero?.field).toBe("rays-bold");
  // A split hero skips the theme's field; the page's skips it too, and the theme's is masked.
  const split = read("    field: aurora\n", "{ layout: split }");
  expect(split.diagnostics).toEqual([]);
  expect(split.ux?.pages.home?.looks?.hero?.field).toBeUndefined();
  expect(split.ux?.inherited?.skipped ?? []).toEqual([]);
  expect(split.ux?.inherited?.masked.map((f) => f.path.join("."))).toEqual([
    "pages.home.sections.hero.field",
  ]);
});

test("a call to action checks its field again when its background picture is removed", () => {
  const modern = themeNamed("modern");
  if (!modern) throw new Error("no modern");
  const themes = [{ ...modern, name: "pale", light: { ...modern.light, foreground: "#9aa3b8" } }];
  const target = { page: "home", section: "callToAction" };
  for (const section of ["callToAction", "page"]) {
    const files = { spec: fieldsSpec, themes, ux: "smithableUx: 0.1\ntheme: { preset: pale }\n" };
    const look = { page: "home", section, key: "field", value: "aurora" };
    const plain = applyOperation(files, "setSectionLook", look);
    expect(!plain.ok && plain.diagnostics.map((d) => d.code)).toContain("field-contrast");
    const picture = applyOperation(files, "setSectionPicture", {
      ...target,
      src: "images/hall.webp",
      alt: "Hall",
    });
    if (!picture.ok) throw new Error(picture.message);
    const set = applyOperation({ ...picture.files, themes }, "setSectionLook", look);
    if (!set.ok) throw new Error(set.message + JSON.stringify(set.diagnostics));
    const removed = applyOperation({ ...set.files, themes }, "setSectionPicture", target);
    expect(!removed.ok && removed.diagnostics.map((d) => d.code)).toContain("field-contrast");
  }
});

test("aurora checks its dark streaks only in the site frame", () => {
  const modern = themeNamed("modern");
  if (!modern) throw new Error("no modern");
  const pale = {
    ...modern,
    name: "pale",
    light: { ...modern.light, primary: "#d8d8d8", foreground: "#334155" },
  };
  const mixed = validateSpec({
    path: "smithable.yml",
    text: fieldsSpec.replace("    landing:", "    sections:"),
  }).ir;
  if (!mixed) throw new Error("no mixed page");
  const read = (frame: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1
theme: { preset: pale }
pages:
  home:
    ${frame ? `frame: ${frame}` : ""}
    sections: { office: { band: inverse, field: aurora } }
`,
      },
      mixed,
      [pale],
    ).diagnostics.map((d) => d.code);
  expect(read("")).toEqual([]);
  expect(read("app")).toEqual([]);
  expect(read("none")).toEqual([]);
  expect(read("site")).toEqual(["field-contrast"]);
  expect(
    readFields("    sections: { office: { band: inverse, field: aurora } }\n", [
      pale,
    ]).diagnostics.map((d) => d.code),
  ).toContain("field-contrast");
});

test("soft-pools checks every turned tint and their overlaps, to the 4.5 floor", () => {
  expect(fieldTurns("soft-pools")).toEqual([55, -55]);
  expect(fieldTurns("aurora")).toEqual([]);
  const share = fieldEnvelope("soft-pools")?.light ?? 0;
  // Grey text on white with a blue primary: the primary's own pool passes (4.527:1), the pool
  // turned 55 degrees does not (4.486:1), so the field is refused for this theme, as aurora is not.
  const tokens = {
    ...tokensOf(themeNamed("modern") ?? builtInThemes()[0]!, "light", {}),
    background: "#ffffff",
    foreground: "#666666",
    primary: "#2255aa",
  };
  expect(fieldLowContrast(tokens, "light", share)).toEqual([]);
  const low = fieldLowContrast(tokens, "light", share, fieldTurns("soft-pools"));
  expect(low.map((l) => l.text)).toEqual(["foreground"]);
  expect(low[0]?.got).toBeLessThan(4.5);
  expect(low[0]?.got).toBeGreaterThan(4.3);
  // A text that reads on every pool passes.
  expect(fieldLowContrast({ ...tokens, foreground: "#444444" }, "light", share, [55, -55])).toEqual(
    [],
  );
  // And at generation: the same colours in a theme refuse the field on a plain hero.
  const gray = {
    ...(themeNamed("modern") ?? builtInThemes()[0]!),
    name: "gray",
    light: { ...tokens },
  };
  const read = (field: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\ntheme: { preset: gray }\npages:\n  home:\n    sections: { hero: { layout: plain, field: ${field} } }\n`,
      },
      ir,
      [gray],
    ).diagnostics.filter((d) => d.code === "field-contrast");
  expect(read("aurora")).toEqual([]);
  expect(read("soft-pools")).not.toEqual([]);
});

test("soft-pools is set, replaced and removed through setSectionLook, and a split layout refuses it", () => {
  const look = (files: Parameters<typeof applyOperation>[0], key: string, value: string) => {
    const r = applyOperation(files, "setSectionLook", {
      page: "home",
      section: "hero",
      key,
      value,
    });
    if (!r.ok) throw new Error(r.message);
    return r.files;
  };
  const plain = look({ spec }, "layout", "plain");
  const pools = look(plain, "field", "soft-pools");
  expect(pools.ux).toContain("field: soft-pools");
  const swapped = look(pools, "field", "aurora");
  expect(swapped.ux).toContain("field: aurora");
  expect(swapped.ux).not.toContain("soft-pools");
  const removed = look(pools, "field", "none");
  expect(removed.ux ?? "").not.toContain("soft-pools");
  const split = applyOperation(pools, "setSectionLook", {
    page: "home",
    section: "hero",
    key: "layout",
    value: "split",
  });
  expect(split.ok ? (split.files.ux ?? "") : "").not.toContain("field: soft-pools");
});

test("records, a text and an FAQ may have their heading beside the content, no other section", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Service: { fields: { name: string! } }\npages:\n  home:\n    route: /\n    landing:\n      prices: { records: Service }\n      story: { text: }\n      faq:\n      gallery:\n",
  }).ir as SpecIR;
  const read = (section: string, heading: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\npages:\n  home:\n    sections:\n      ${section}: { heading: ${heading} }\n`,
      },
      spec,
    );
  for (const section of ["prices", "story", "faq"])
    for (const heading of ["aside", "above"]) {
      const { ux, diagnostics } = read(section, heading);
      expect(diagnostics, section).toEqual([]);
      expect(ux?.pages.home?.looks?.[section]).toEqual({ heading });
    }
  expect(read("faq", "left").diagnostics.map((d) => d.message)).toEqual([
    '"heading" of the look of faq on page "home" is one of above, aside.',
  ]);
  expect(read("gallery", "aside").diagnostics.map((d) => d.severity)).toEqual(["error"]);
  // Two thirds of the width: more than three side by side is said, and drawn as three.
  expect(read("prices", "aside, columns: 5").diagnostics.map((d) => d.message)).toEqual([
    '"columns" of the look of prices on page "home" is 3 at most beside its heading, which leaves two thirds of the width.',
  ]);
  for (const look of ["aside, columns: 3", "above, columns: 5"])
    expect(read("prices", look).diagnostics, look).toEqual([]);
  // Two of an FAQ's questions, whose texts are longer than a card's.
  expect(read("faq", "aside, layout: list, columns: 4").diagnostics.map((d) => d.message)).toEqual([
    '"columns" of the look of faq on page "home" is 2 at most beside its heading, which leaves two thirds of the width.',
  ]);
  for (const look of ["aside, layout: list, columns: 2", "above, layout: list, columns: 4"])
    expect(read("faq", look).diagnostics, look).toEqual([]);
});

test("columns beside a heading are told when a theme gives the one and the owner the other", () => {
  const spec = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\nmodels:\n  Service: { fields: { name: string! } }\npages:\n  home:\n    route: /\n    landing:\n      prices: { records: Service }\n",
  }).ir as SpecIR;
  const base = builtInThemes()[0];
  if (!base) throw new Error("missing theme");
  const read = (records: Record<string, string | number>, own?: string) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\ntheme: { preset: direction }\n${own ? `pages:\n  home:\n    sections:\n      prices: ${own}\n` : ""}`,
      },
      spec,
      [{ ...base, name: "direction", source: "project", defaults: { sections: { records } } }],
    );
  const said =
    '"columns" of the look of prices on page "home" is 3 at most beside its heading, which leaves two thirds of the width.';
  const heading = read({ columns: 5 }, "{ heading: aside }");
  expect(heading.diagnostics).toMatchObject([
    { severity: "warning", line: 6, column: 26, message: said },
  ]);
  expect(heading.ux?.pages.home?.looks?.prices).toEqual({ heading: "aside" });
  const columns = read({ heading: "aside" }, "{ columns: 5 }");
  expect(columns.diagnostics).toMatchObject([{ line: 6, column: 26, message: said }]);
  // The theme's both: no line in the file to say it on.
  for (const own of [undefined, "{ layout: grid }"])
    expect(read({ columns: 5, heading: "aside" }, own).diagnostics, own).toEqual([]);
});

test("an FAQ's rows are one question wide, and a call to action says what stands beside its words", () => {
  const files = {
    spec: "smithable: 0.1\napp: { name: Shop }\npages:\n  home:\n    route: /\n    landing:\n      faq:\n      callToAction:\n",
  };
  const set = (section: string, key: string, value: string) =>
    applyOperation(files, "setSectionLook", { page: "home", section, key, value });
  const rows = set("faq", "layout", "rows");
  expect(rows.ok && rows.files.ux).toContain("layout: rows");
  for (const value of ["standard", "picture", "contact"]) {
    const done = set("callToAction", "layout", value);
    expect(done.ok && done.files.ux, value).toContain(`layout: ${value}`);
  }
  const other = set("callToAction", "layout", "split");
  expect(other.ok ? "" : other.message).toContain("standard, picture, contact");
  const ir = validateSpec({ path: "smithable.yml", text: files.spec }).ir as SpecIR;
  const wide = validateUx(
    {
      path: "smithable.ux.yml",
      text: "smithableUx: 0.1\npages:\n  home:\n    sections:\n      faq: { layout: rows, columns: 2 }\n",
    },
    ir,
  );
  expect(wide.diagnostics.map((d) => [d.severity, d.message])).toEqual([
    [
      "warning",
      '"columns" of the look of faq on page "home" is for the list layout; rows have one question each.',
    ],
  ]);
});

test("only a picture behind a call to action's words covers its field", () => {
  expect(pictureBehind("callToAction")).toBe(true);
  expect(pictureBehind("callToAction", { layout: "contact" })).toBe(true);
  expect(pictureBehind("callToAction", { layout: "picture" })).toBe(false);
  for (const kind of ["text", "features"]) expect(pictureBehind(kind), kind).toBe(true);
  for (const kind of ["hero", "mediaText", "gallery"])
    expect(pictureBehind(kind), kind).toBe(false);
  // The field check: text that does not read on the field is let through only where the picture hides it.
  const ir = validateSpec({
    path: "smithable.yml",
    text: "smithable: 0.1\napp: { name: Shop }\npages:\n  home:\n    route: /\n    landing:\n      callToAction:\n",
  }).ir as SpecIR;
  const modern = themeNamed("modern");
  if (!modern) throw new Error("no modern");
  // A grey text over a dark primary's rays, where they are strongest.
  const grey = {
    ...modern,
    name: "grey",
    light: { ...modern.light, primary: "#111827", foreground: "#5b6472" },
  };
  const codes = (layout: string, images: Record<string, string[]>) =>
    validateUx(
      {
        path: "smithable.ux.yml",
        text: `smithableUx: 0.1\ntheme: { preset: grey }\npages:\n  home:\n    sections:\n      callToAction: { field: rays-bold, layout: ${layout} }\n`,
      },
      ir,
      [grey],
      undefined,
      images,
    ).diagnostics.map((d) => d.code);
  const pictured = { home: ["callToAction"] };
  expect(codes("standard", {})).toContain("field-contrast");
  expect(codes("standard", pictured)).not.toContain("field-contrast");
  expect(codes("picture", pictured)).toContain("field-contrast");
});
