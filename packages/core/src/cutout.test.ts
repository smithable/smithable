// A licensed cut-out in a split hero (picture-providers.md §4): synthetic ids and
// texts only; the service's record is what the host fills, so the operation is given it as the host would.
import { expect, test } from "vitest";
import { applyOperation, type ProjectFiles } from "./apply.js";
import { validateContent } from "./content.js";
import { cutoutFindings } from "./cutout.js";
import type { SpecIR } from "./ir.js";
import { validateSpec } from "./spec.js";
import { builtInThemes, type ThemeIR } from "./theme.js";
import { validateUx } from "./ux.js";

const CUT = "m_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const PHOTO = "m_bbbbbbbbbbbbbbbbbbbbbbbbbb";
const spec = `smithable: 0.1
app: { name: Pots }
pages:
  home:
    route: /
    landing:
      hero: {}
      about: { text: }
`;
const base: ProjectFiles = {
  spec,
  content: `smithableContent: 0.1
pages:
  home:
    hero:
      title: Pots
      image: { src: images/hero.webp, alt: A shelf }
    about: { title: About }
`,
};
const record = { width: 1600, widths: [480] };
const library = { provider: "example", style: "vessels", subject: "pottery" };

const ok = (files: ProjectFiles, name: string, args: Record<string, unknown>) => {
  const result = applyOperation(files, name, { page: "home", ...args });
  if (!result.ok) throw new Error(result.message);
  return result.files;
};
const refused = (files: ProjectFiles, name: string, args: Record<string, unknown>) => {
  const result = applyOperation(files, name, { page: "home", ...args });
  if (result.ok) throw new Error("expected a refusal");
  return result.message;
};
const cut = (files: ProjectFiles = base, args: Record<string, unknown> = {}) =>
  ok(files, "setSectionPicture", {
    section: "hero",
    asset: CUT,
    alt: "A blue jug",
    rendition: record,
    library: { ...library, cutout: true },
    was: "images/hero.webp",
    ...args,
  });

test("a cut-out is written with its library triple in one operation, in a split hero", () => {
  const files = cut();
  expect(files.content).toContain(`asset: ${CUT}`);
  expect(files.content).toMatch(/kind: photograph/);
  expect(files.content).toMatch(/cutout: true/);
  const parsed = validateContent(
    { path: "c.yml", text: files.content as string },
    validateSpec({ path: "s", text: spec }).ir as SpecIR,
  );
  expect(parsed.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(parsed.content?.pages.home?.sections?.hero?.image?.library).toEqual({
    ...library,
    cutout: true,
  });
});

test("a cut-out replaces only the picture the owner saw, and a stale one is refused", () => {
  expect(
    refused(base, "setSectionPicture", {
      section: "hero",
      asset: CUT,
      alt: "A jug",
      rendition: record,
      library: { ...library, cutout: true },
    }),
  ).toMatch(/was/);
  expect(
    refused(base, "setSectionPicture", {
      section: "hero",
      asset: CUT,
      alt: "A jug",
      rendition: record,
      library: { ...library, cutout: true },
      was: "images/other.webp",
    }),
  ).toMatch(/no longer/);
  // An empty place is "", and the empty string means nothing there.
  const bare = ok(base, "setSectionPicture", { section: "hero" });
  expect(cut(bare, { was: "" }).content).toMatch(/cutout: true/);
});

test("replacing or removing a cut-out clears the marker with the picture", () => {
  const placed = cut();
  const photo = ok(placed, "setSectionPicture", {
    section: "hero",
    asset: PHOTO,
    alt: "A shelf",
    rendition: record,
    library,
  });
  expect(photo.content).not.toMatch(/cutout/);
  expect(photo.content).toMatch(/subject: pottery/);
  const none = ok(placed, "setSectionPicture", { section: "hero" });
  expect(none.content).not.toMatch(/cutout/);
  // The same file with new words keeps what the record said.
  const words = ok(placed, "setSectionPicture", { section: "hero", asset: CUT, alt: "A jug" });
  expect(words.content).toMatch(/cutout: true/);
});

test("a cut-out is refused outside a split hero's own picture", () => {
  expect(
    refused(base, "setSectionPicture", {
      section: "about",
      asset: CUT,
      alt: "A jug",
      rendition: record,
      library: { ...library, cutout: true },
      was: "",
    }),
  ).toMatch(/hero/);
  expect(
    refused(base, "setSectionPicture", {
      section: "hero",
      item: 0,
      asset: CUT,
      alt: "A jug",
      rendition: record,
      library: { ...library, cutout: true },
      was: "",
    }),
  ).toBeTruthy();
  for (const layout of ["cover", "photo", "centered", "inset", "plain"]) {
    const files = ok(base, "setSectionLook", { section: "hero", key: "layout", value: layout });
    expect(
      refused(files, "setSectionPicture", {
        section: "hero",
        asset: CUT,
        alt: "A jug",
        rendition: record,
        library: { ...library, cutout: true },
        was: "images/hero.webp",
      }),
      layout,
    ).toMatch(/split/);
  }
  expect(
    cut(ok(base, "setSectionLook", { section: "hero", key: "layout", value: "split" })).content,
  ).toMatch(/cutout: true/);
});

test("a hero with a cut-out keeps its layout until the picture is replaced or removed", () => {
  const placed = cut();
  expect(
    refused(placed, "setSectionLook", { section: "hero", key: "layout", value: "cover" }),
  ).toMatch(/cut-out/);
  expect(
    ok(placed, "setSectionLook", { section: "hero", key: "layout", value: "split" }).ux,
  ).toBeDefined();
  const photo = ok(placed, "setSectionPicture", { section: "hero" });
  expect(
    ok(photo, "setSectionLook", { section: "hero", key: "layout", value: "cover" }).ux,
  ).toMatch(/cover/);
});

test("a film is refused over a cut-out, and a cut-out over a film", () => {
  const placed = cut();
  expect(refused(placed, "setSectionFilm", { section: "hero", src: "images/hero.mp4" })).toMatch(
    /cut-out/,
  );
  const filmed = ok(base, "setSectionFilm", { section: "hero", src: "images/hero.mp4" });
  // A new picture drops the film, as for any other; the same stored file would keep it.
  expect(cut(filmed).content).not.toMatch(/film/);
});

test("a hand-edited content or ux file cannot turn a cut-out into a backdrop or a card's picture", () => {
  const placed = cut();
  const edit = (file: "content" | "ux", text: string) =>
    applyOperation(placed, "editSpec", { file: `smithable.${file}.yml`, text });
  const content = placed.content as string;
  const ux = "smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: { layout: cover }\n";
  const covered = edit("ux", ux);
  expect(covered.ok ? "" : covered.message).toMatch(/cut-out/);
  const moved = edit(
    "content",
    content.replace(
      "about: { title: About }",
      `about: { title: About, image: { asset: ${CUT}, alt: x, kind: photograph, width: 1600, library: { provider: example, style: vessels, subject: pottery, cutout: true } } }`,
    ),
  );
  expect(moved.ok ? "" : moved.message).toMatch(/invalid/);
  const filmed = edit(
    "content",
    content.replace("kind: photograph", "kind: photograph\n        film: { src: images/hero.mp4 }"),
  );
  expect(filmed.ok ? "" : filmed.message).toMatch(/invalid/);
  const off = edit("content", content.replace("cutout: true", "cutout: false"));
  expect(off.ok ? "" : off.message).toMatch(/invalid/);
});

test("cutoutFindings reads the two files together", () => {
  const ir = validateSpec({ path: "s", text: spec }).ir as SpecIR;
  const content = validateContent({ path: "c", text: cut().content as string }, ir).content;
  const look = (layout: string) =>
    validateUx(
      {
        path: "u",
        text: `smithableUx: 0.1\npages:\n  home:\n    sections:\n      hero: { layout: ${layout} }\n`,
      },
      ir,
    ).ux;
  expect(cutoutFindings(ir, content, look("split"), "c")).toEqual([]);
  expect(cutoutFindings(ir, content, undefined, "c")).toEqual([]);
  expect(cutoutFindings(ir, content, look("photo"), "c")[0]?.message).toMatch(/split hero/);
});

test("the layout is the one the page gets: a theme's default for the hero counts", () => {
  const base = builtInThemes()[0] as ThemeIR;
  const covering = {
    ...base,
    name: "covering",
    source: "project",
    defaults: { sections: { hero: { layout: "cover" } } },
  } as ThemeIR;
  const themed: ProjectFiles = {
    ...base_files(),
    ux: "smithableUx: 0.1\ntheme: { preset: covering }\n",
    themes: [covering],
  };
  // The key says nothing, the theme says cover: the operation refuses, as validation would.
  const result = applyOperation(themed, "setSectionPicture", {
    page: "home",
    section: "hero",
    asset: CUT,
    alt: "A jug",
    rendition: record,
    library: { ...library, cutout: true },
    was: "images/hero.webp",
  });
  expect(result.ok ? "" : result.message).toMatch(/cut-out/);
  // An explicit split masks the theme's default.
  const split: ProjectFiles = {
    ...themed,
    ux: "smithableUx: 0.1\ntheme: { preset: covering }\npages:\n  home:\n    sections:\n      hero: { layout: split }\n",
  };
  expect(cut(split).content).toMatch(/cutout: true/);
  // A theme that would cover a hero that holds a cut-out is refused as well.
  const placed = cut();
  const applied = applyOperation({ ...placed, themes: [covering] }, "setTheme", {
    preset: "covering",
  });
  expect(applied.ok ? "" : applied.message).toMatch(/cut-out/);
});

function base_files(): ProjectFiles {
  return { ...base };
}
