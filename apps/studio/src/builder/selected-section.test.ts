import { applyOperation, applyOperations, validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import type { Spec } from "../engine";
import { LookSession } from "../first-look";
import type { Selection } from "../preview";
import { heroLayoutOps } from "./hero-layout";
import { beside, pictureValue, selectedSection, withCaption } from "./SelectedSection";

const screen = { width: 1440, height: 900, top: 64 };

test("a section's form goes to the right of its box, else left, below, above, else inside its visible foot", () => {
  const box = (left: number, right: number, top: number, bottom: number) => ({
    left,
    right,
    top,
    bottom,
  });
  expect(beside(box(100, 500, 200, 500), screen, 320, 260)).toEqual({ left: 512, top: 200 });
  expect(beside(box(900, 1300, 200, 500), screen, 320, 260)).toEqual({ left: 568, top: 200 });
  // Across the width: below when there is room, above when not.
  expect(beside(box(0, 1440, 100, 400), screen, 320, 260)).toEqual({ left: 560, top: 412 });
  expect(beside(box(0, 1440, 500, 800), screen, 320, 260)).toEqual({ left: 560, top: 228 });
  // A hero filling the window: inside it, at the foot of what shows, never off the screen.
  expect(beside(box(0, 1440, 60, 1400), screen, 320, 260)).toEqual({ left: 1108, top: 628 });
  // Placed by its measured height (T1179): a taller form (a hero's three rows) stays wholly on
  // the screen, its foot above the window's, inside a full-window hero as beside a small box.
  for (const height of [260, 420, 640]) {
    const inside = beside(box(0, 1440, 60, 1400), screen, 320, height);
    expect(inside.top + height).toBeLessThanOrEqual(screen.height - 12);
    expect(inside.top).toBeGreaterThanOrEqual(screen.top);
    const right = beside(box(100, 500, 700, 860), screen, 320, height);
    expect(right.top + height).toBeLessThanOrEqual(screen.height - 12);
  }
  expect(beside(box(0, 1440, 60, 1400), screen, 320, 420)).toEqual({ left: 1108, top: 468 });
  // Never under Studio's bar, however high the box sits.
  expect(beside(box(100, 500, -300, 120), screen, 320, 260).top).toBe(64);
});

const spec = {
  ir: {
    navigation: [],
    pages: [
      {
        id: "home",
        sections: [
          { name: "hero", kind: "hero" },
          { name: "classes", kind: "records" },
          { name: "story", kind: "custom" },
        ],
      },
    ],
  },
  ux: { pages: { home: { looks: { classes: { layout: "list" } } } } },
} as unknown as Spec;
const picked = (concept: string, label = "") => ({ type: "select", concept, label }) as Selection;

test("a drawn section offers its ordinary look, and says why its drawing is not drawn", () => {
  const drawn = (undrawn?: string) =>
    selectedSection({ ...picked("section:home.classes"), undrawn }, {
      ...spec,
      ux: { pages: { home: { looks: { classes: { drawing: "pinned-cards-v1" } } } } },
    } as unknown as Spec);
  expect(drawn()?.choices[0]).toEqual({
    key: "drawing",
    values: ["pinned-cards-v1", "default"],
    current: "pinned-cards-v1",
  });
  expect(drawn()?.undrawn).toBeUndefined();
  // What the drawing decides is offered only where the ordinary section is the one shown.
  const offered = (undrawn?: string) => drawn(undrawn)?.choices.map((choice) => choice.key);
  expect(offered()).toEqual(["drawing", "band"]);
  expect(offered("It shows 1 of at least 3 records.")).toEqual(
    expect.arrayContaining(["drawing", "layout", "columns", "cards", "band"]),
  );
  expect(drawn('"Lamp" has no picture.')?.undrawn).toBe('"Lamp" has no picture.');
  // A section without one has neither the choice nor the reason.
  const plain = selectedSection(
    { ...picked("section:home.classes"), undrawn: "It shows 1 of at least 3 records." },
    spec,
  );
  expect(plain?.choices.map((choice) => choice.key)).not.toContain("drawing");
  expect(plain?.undrawn).toBeUndefined();
});

test("a picked section offers the looks that arrange it, each with its current value", () => {
  const hero = selectedSection(picked("section:home.hero", "Find your calm"), spec);
  expect(hero?.label).toBe("Find your calm");
  expect(hero?.choices.map((choice) => [choice.key, choice.current])).toEqual([
    ["layout", "split"],
    ["image", "right"],
    ["height", "default"],
  ]);
  expect(hero?.choices[0]?.values).toContain("photo");
  const classes = selectedSection(picked("section:home.classes"), spec);
  expect(classes?.label).toBe("Classes");
  expect(classes?.choices.map((choice) => [choice.key, choice.current])).toEqual([
    ["layout", "list"],
    ["columns", "3"],
    ["band", "none"],
  ]);
  expect(selectedSection(picked("section:home.story"), spec)?.choices).toEqual([]);
  // A section that draws cards offers their look; a hero only as a stage, records only as cards.
  const cards = selectedSection(picked("section:home.classes"), {
    ...spec,
    ux: {
      ...spec.ux,
      pages: {
        home: {
          looks: {
            classes: { layout: "cards", cards: "glass-clear", band: "primary", edge: "curve" },
          },
        },
      },
    },
  } as typeof spec);
  expect(cards?.choices.find((choice) => choice.key === "edge")).toMatchObject({
    current: "curve",
    values: ["straight", "curve", "slant"],
  });
  expect(cards?.choices.find((choice) => choice.key === "cards")).toMatchObject({
    current: "glass-clear",
    values: ["none", "glass-frosted", "glass-clear"],
  });
  expect(selectedSection(picked("section:home.missing"), spec)).toBeUndefined();
  expect(selectedSection(picked("text:pages.home.hero.title"), spec)).toBeUndefined();
});

test("a list of records takes a picture, and offers its place once it has one; a table offers neither", () => {
  const list = (section: object, image?: object) =>
    selectedSection(picked("section:home.classes"), {
      ir: {
        navigation: [],
        pages: [{ id: "home", sections: [{ name: "classes", kind: "records", ...section }] }],
      },
      ux: { pages: { home: { looks: { classes: { layout: "list" } } } } },
      content: { pages: { home: { sections: { classes: { image } } } } },
    } as unknown as Spec);
  const image = { src: "images/room.webp", alt: "The room" };
  const place = (found: ReturnType<typeof list>) => found?.choices.find((c) => c.key === "image");
  expect(place(list({}))).toBeUndefined();
  expect(list({})?.picture).toEqual({ image: undefined, caption: undefined });
  expect(place(list({}, image))).toEqual({
    key: "image",
    values: ["right", "left", "behind"],
    current: "right",
  });
  expect(list({ view: "table" })?.picture).toBeUndefined();
  // One given to a table before can still be taken away; it has no place to choose.
  expect(list({ view: "table" }, image)?.picture?.image).toEqual(image);
  expect(place(list({ view: "table" }, image))).toBeUndefined();
});

test("a hero offers only the layouts it can take: tiles with two or three shortcuts, a stage with a list everyone sees", () => {
  const layouts = (hero: object, pages: object[] = [], current?: string) =>
    selectedSection(picked("section:home.hero"), {
      ir: {
        navigation: [{ pages: pages.map((p) => (p as { id: string }).id) }],
        pages: [{ id: "home", sections: [{ name: "hero", kind: "hero", ...hero }] }, ...pages],
      },
      ux: { pages: { home: { looks: current ? { hero: { layout: current } } : {} } } },
    } as unknown as Spec)?.choices[0]?.values;
  const list = { id: "classes", pattern: { kind: "crud" } };
  expect(layouts({})).not.toContain("tiles");
  expect(layouts({})).not.toContain("stage");
  expect(layouts({})).toContain("photo");
  expect(layouts({ shortcuts: ["a", "b"] })).toContain("tiles");
  expect(layouts({ shortcuts: ["a", "b", "c", "d"] })).not.toContain("tiles");
  expect(layouts({}, [list])).toContain("stage");
  // A list of the viewer's own records is no stage.
  expect(layouts({}, [{ ...list, mine: true }])).not.toContain("stage");
  // The layout it has is always there, so the form shows it chosen.
  expect(layouts({}, [], "tiles")).toContain("tiles");
});

test("a chart section offers the views core draws it as, each one accepted by setChart", () => {
  const text = `smithable: 0.1
app: { name: Kiln }
models:
  Firing:
    fields:
      firedOn: date
      glaze: matte | gloss | raw
      kiln: gas | wood
      hours: decimal
pages:
  firings: { crud: Firing }
  log:
    route: /log
    sections:
      weekly: { chart: { count: Firing, by: firedOn, view: line } }
      glazes: { chart: { sum: Firing.hours, by: glaze } }
      mean: { chart: { average: Firing.hours, by: glaze } }
      split: { chart: { count: Firing, by: firedOn, view: stackedBar, series: kiln } }
      meanSplit: { chart: { average: Firing.hours, by: glaze, view: groupedBar, series: kiln } }
`;
  const checked = validateSpec({ path: "smithable.yml", text });
  expect(checked.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const views = (name: string) => {
    const chosen = selectedSection(picked(`section:log.${name}`), { ir: checked.ir } as Spec);
    const choice = chosen?.choices.find((c) => c.key === "view");
    return choice && [choice.current, choice.values];
  };
  expect(views("weekly")).toEqual(["line", ["bar", "line"]]);
  expect(views("glazes")).toEqual(["bar", ["bar", "pie", "donut"]]);
  expect(views("mean")).toEqual(["bar", ["bar"]]);
  expect(views("split")).toEqual(["stackedBar", ["groupedBar", "stackedBar"]]);
  expect(views("meanSplit")).toEqual(["groupedBar", ["groupedBar"]]);
  for (const name of ["weekly", "glazes", "mean", "split", "meanSplit"])
    for (const view of views(name)?.[1] ?? []) {
      const result = applyOperation({ spec: text }, "setChart", { page: "log", chart: name, view });
      expect(result.ok, `${name} as ${view}`).toBe(true);
    }
});

// The shapes behind a text-only hero's headline (T4144): beside the layouts, one change each.
test("a hero offers the shapes after Text only, chosen when its plain layout has one, never one its theme cannot read", async () => {
  const { builtInThemes, tokensOf } = await import("@smithable/core");
  const hero = (looks: object) =>
    selectedSection(picked("section:home.hero"), {
      ir: { navigation: [], pages: [{ id: "home", sections: [{ name: "hero", kind: "hero" }] }] },
      ux: { theme: { preset: "modern" }, pages: { home: { looks: { hero: looks } } } },
    } as unknown as Spec)?.choices.find((c) => c.key === "layout");
  const none = hero({});
  expect(none?.values.slice(0, 6)).toEqual([
    "split",
    "centered",
    "plain",
    "shapes-horizon",
    "shapes-slopes",
    "shapes-fan",
  ]);
  expect(none?.current).toBe("split");
  // Plain with no field is Text only; plain with a shape has the shape chosen; a field that is not
  // a shape leaves Text only chosen.
  expect(hero({ layout: "plain" })?.current).toBe("plain");
  expect(hero({ layout: "plain", field: "shapes-slopes" })?.current).toBe("shapes-slopes");
  expect(hero({ layout: "plain", field: "aurora" })?.current).toBe("plain");
  // A field the layout does not take (an inherited one, a layout of a picture) shows no shape chosen.
  expect(hero({ layout: "cover", field: "shapes-fan" })?.current).toBe("cover");
  // A theme whose text would not read on the wash is not offered the shapes, but the one it has stays.
  const base = builtInThemes().find((t) => t.name === "modern") ?? builtInThemes()[0]!;
  const pale = {
    ...base,
    name: "pale",
    light: { ...tokensOf(base, "light", {}), primary: "#7a9a86", "primary-foreground": "#ffffff" },
  };
  const themed = (looks: object) =>
    selectedSection(
      picked("section:home.hero"),
      {
        ir: { navigation: [], pages: [{ id: "home", sections: [{ name: "hero", kind: "hero" }] }] },
        ux: { theme: { preset: "pale" }, pages: { home: { looks: { hero: looks } } } },
      } as unknown as Spec,
      [pale],
    )?.choices.find((c) => c.key === "layout");
  expect(themed({})?.values).not.toContain("shapes-fan");
  expect(themed({})?.values).toContain("plain");
  expect(themed({ layout: "plain", field: "shapes-fan" })?.values).toContain("shapes-fan");
  expect(themed({ layout: "plain", field: "shapes-fan" })?.values).not.toContain("shapes-slopes");
});

test("a shape is a plain layout and a field in one change, Text only after one only the field's removal, a picture layout one", () => {
  expect(heroLayoutOps("home", "hero", "shapes-fan", "split")).toEqual([
    {
      op: "setSectionLook",
      args: { page: "home", section: "hero", key: "layout", value: "plain" },
    },
    {
      op: "setSectionLook",
      args: { page: "home", section: "hero", key: "field", value: "shapes-fan" },
    },
  ]);
  // From a shape to another: the same two, so one undo returns to the first.
  expect(heroLayoutOps("home", "hero", "shapes-slopes", "shapes-fan")).toHaveLength(2);
  expect(heroLayoutOps("home", "hero", "plain", "shapes-fan")).toEqual([
    { op: "setSectionLook", args: { page: "home", section: "hero", key: "field", value: "none" } },
  ]);
  expect(heroLayoutOps("home", "hero", "plain", "split")).toEqual([
    {
      op: "setSectionLook",
      args: { page: "home", section: "hero", key: "layout", value: "plain" },
    },
  ]);
  expect(heroLayoutOps("home", "hero", "cover", "shapes-fan")).toEqual([
    {
      op: "setSectionLook",
      args: { page: "home", section: "hero", key: "layout", value: "cover" },
    },
  ]);
});

test("each choice the form makes of a shape is accepted by core, keeps the hero's picture, and a picture layout brings it back", () => {
  const text =
    "smithable: 0.1\napp: { name: Site }\npages:\n  home:\n    route: /\n    landing:\n      hero:\n      footer:\n";
  const base = { spec: text };
  const pictured = applyOperation(base, "setSectionPicture", {
    page: "home",
    section: "hero",
    src: "images/harbour.webp",
    alt: "The harbour",
  });
  if (!pictured.ok) throw new Error(pictured.message);
  let files = pictured.files;
  let shown = "split";
  const choose = (value: string) => {
    const done = applyOperations(files, heroLayoutOps("home", "hero", value, shown));
    if (!done.ok) throw new Error(done.message);
    files = done.files;
    shown = value;
  };
  for (const value of ["shapes-horizon", "shapes-slopes", "shapes-fan"]) {
    choose(value);
    expect(files.ux).toContain(`field: ${value}`);
    expect(files.ux).toContain("layout: plain");
    expect(files.content).toBe(pictured.files.content);
  }
  choose("plain");
  expect(files.ux ?? "").not.toContain("shapes-");
  expect(files.ux).toContain("layout: plain");
  choose("shapes-fan");
  choose("cover");
  expect(files.ux ?? "").not.toContain("shapes-");
  expect(files.ux).toContain("layout: cover");
  expect(files.content).toBe(pictured.files.content);
});

test("§4 a cut-out is offered for a split hero without a film, and holds that layout", () => {
  const hero = (looks: object, image?: object) =>
    selectedSection(picked("section:home.hero"), {
      ir: { navigation: [], pages: [{ id: "home", sections: [{ name: "hero", kind: "hero" }] }] },
      ux: { theme: { preset: "modern" }, pages: { home: { looks: { hero: looks } } } },
      content: { pages: { home: { sections: { hero: { ...(image ? { image } : {}) } } } } },
    } as unknown as Spec);
  const photo = { asset: "m_01hz8k3q4r5s6t7v8w9x0y1z2a", alt: "A jug" };
  const split = hero({}, photo);
  expect(split?.cutoutSurfaces).toHaveLength(2);
  expect(hero({ layout: "split" })?.cutoutSurfaces).toHaveLength(2);
  expect(hero({ layout: "centered" }, photo)?.cutoutSurfaces).toBeUndefined();
  expect(hero({}, { ...photo, film: { src: "films/a.mp4" } })?.cutoutSurfaces).toBeUndefined();
  const layouts = (s: ReturnType<typeof hero>) =>
    s?.choices.find((c) => c.key === "layout")?.values;
  expect(layouts(split)?.length).toBeGreaterThan(1);
  const held = hero({}, { ...photo, library: { cutout: true, subject: "pottery" } });
  expect(layouts(held)).toEqual(["split"]);
  expect(held?.cutoutSurfaces).toHaveLength(2);
  // Another section's picture takes none.
  expect(selectedSection(picked("section:home.classes"), spec)?.cutoutSurfaces).toBeUndefined();
});

test("pictures tried one after another keep the caption each was given, and Cancel brings the first back (T4795)", async () => {
  const image = "image: { src: images/a.webp, alt: A }";
  for (const [kind, item, body] of [
    ["mediaText", undefined, `{ caption: Old, ${image} }`],
    ["gallery", 0, `{ items: [{ ${image}, caption: Old }] }`],
  ] as const) {
    const start = {
      spec: `smithable: 0.1\napp: { name: Site }\npages:\n  home:\n    route: /\n    landing:\n      story: { ${kind}: }\n      footer:\n`,
      content: `smithableContent: 0.1\npages: { home: { story: ${body} } }\n`,
    };
    const history: { content?: string }[] = [start];
    const now = () => history.at(-1)?.content ?? "";
    const revision = () => String(history.length);
    const session = new LookSession(
      {
        values: { picture: pictureValue({ src: "images/a.webp", alt: "A" }, "Old") },
        revision: "1",
      },
      async () => {
        history.pop();
        return { ok: true, output: "", revision: revision() };
      },
    );
    // As the form does it: the change, and the caption shown in the form when it was made.
    const choose = (given: { src: string; alt: string; caption?: string }, shown: string) => {
      const args = withCaption(given, shown);
      return session.set("picture", pictureValue(args, args.caption), async () => {
        const made = applyOperation({ ...start, content: now() }, "setSectionPicture", {
          page: "home",
          section: "story",
          ...args,
          ...(item === undefined ? {} : { item }),
        });
        if (!made.ok) throw new Error(made.message);
        history.push(made.files);
        return { ok: true, output: "", change: revision(), revision: revision() };
      });
    };
    await choose({ src: "images/b.webp", alt: "B", caption: "" }, "Old");
    expect(now()).not.toContain("caption");
    // The next has no caption to ask about: the first one's does not come back under it.
    await choose({ src: "images/c.webp", alt: "C" }, "");
    expect(now()).toContain("c.webp");
    expect(now()).not.toContain("caption");
    // New words for the same file, then only another caption.
    await choose({ src: "images/c.webp", alt: "C again" }, "");
    expect(now()).toContain("C again");
    expect(now()).not.toContain("caption");
    await choose({ src: "images/c.webp", alt: "C again", caption: "New" }, "");
    expect(now()).toContain("caption: New");
    expect(history).toHaveLength(2);
    await session.finish(false);
    expect(now()).toBe(start.content);
  }
  // A place without captions is never given one, nor is a removal.
  expect(withCaption({ src: "images/b.webp" }, undefined)).toEqual({ src: "images/b.webp" });
  expect(withCaption({}, "Old")).toEqual({});
});

test("a call to action is offered a picture or contact details beside it only when it has them", () => {
  const offered = (texts: Record<string, unknown>, layout?: string) => {
    const pages = [
      {
        id: "home",
        pattern: { kind: "landing" },
        sections: [
          { name: "contact", kind: "contact" },
          { name: "close", kind: "callToAction" },
        ],
      },
    ];
    const shown = selectedSection(picked("section:home.close"), {
      ir: { navigation: [], pages },
      ux: { pages: { home: { looks: { close: layout ? { layout } : {} } } } },
      content: { pages: { home: { sections: texts } } },
    } as unknown as Spec);
    return {
      layouts: shown?.choices.find((c) => c.key === "layout")?.values,
      behind: shown?.behind,
    };
  };
  const image = { src: "images/a.webp", alt: "A" };
  expect(offered({}).layouts).toBeUndefined();
  expect(offered({ close: { image } }).layouts).toEqual(["standard", "picture"]);
  expect(offered({ contact: { phone: "+358 18 1" } }).layouts).toEqual(["standard", "contact"]);
  expect(offered({}, "contact").layouts).toEqual(["standard", "contact"]);
  // Its picture is a background until it stands beside the words.
  expect(offered({ close: { image } }).behind).toBe(true);
  expect(offered({ close: { image } }, "picture").behind).toBe(false);
});
