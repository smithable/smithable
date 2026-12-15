import { validateAuth, validateContent, validateSpec, YamlEditor } from "@smithable/core";
import { expect, test } from "vitest";
import { STARTERS } from "./starters.gen.js";
import { placeWebsitePages, websitePages } from "./website-sections.js";

const draft = {
  "smithable.yml":
    "smithable: 0.1\napp: { name: Workshop }\npages:\n  home:\n    route: /\n    landing: { hero: { button: info, secondButton: info }, footer: {} }\n  info:\n    route: /info\n    landing: { hero: {}, footer: {} }\n",
  "smithable.auth.yml": "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home, info] }\n",
  "smithable.content.yml":
    "smithableContent: 0.1\npages:\n  home:\n    hero: { title: Sample, secondButton: Another }\n",
};
const page = (path: string, html: string) => ({
  id: "p",
  url: `https://studio.example${path}`,
  html,
  depth: 0,
  fetchedAt: "2026-01-01T00:00:00.000Z",
  bytes: html.length,
});
const source = [
  page(
    "/",
    '<header><a href="/visit">Arrange a visit</a></header><main><h1>Small batch furniture</h1><p>We work in oak.</p><h2>Our process</h2><p>Made by hand.</p></main>',
  ),
  page(
    "/visit",
    '<main><h1>At the workshop</h1><h2>Choose a time</h2><form><input name="name"></form><h2>What to bring</h2><ul><li>Sketches</li><li>Plans</li></ul><h2 hidden>Private</h2></main>',
  ),
] as const;
function place(full: boolean) {
  const ir = validateSpec({ path: "smithable.yml", text: draft["smithable.yml"] }).ir;
  if (!ir) throw new Error("Missing draft");
  const pages = websitePages([...source], full);
  const files = placeWebsitePages(draft, ir, pages, full);
  const result = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" });
  expect(result.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const made = result.ir;
  if (!made) throw new Error("Missing draft");
  const content = validateContent(
    { path: "smithable.content.yml", text: files["smithable.content.yml"] ?? "" },
    made,
  );
  expect(content.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  const access = validateAuth(
    { path: "smithable.auth.yml", text: files["smithable.auth.yml"] ?? "" },
    made,
  );
  expect(access.diagnostics.filter((d) => d.severity === "error")).toEqual([]);
  expect(access.auth?.public.create).toEqual(["WebsiteEnquiry"]);
  expect(access.auth?.public.read).toEqual([]);
  const visit = made.pages.find((p) => p.route === (full ? "/visit" : "/website2"));
  expect(visit?.sections.map((s) => s.kind)).toEqual(["hero", "contact", "features", "footer"]);
  const hero = made.pages[0]?.sections[0];
  expect(hero?.button).toBe(visit?.id);
  expect(hero?.secondButton).toBeUndefined();
  expect(
    new YamlEditor(files["smithable.content.yml"] ?? "").has([
      "pages",
      "home",
      "hero",
      "secondButton",
    ]),
  ).toBe(false);
  return JSON.stringify(files);
}
test("a sample keeps the landing structure but no source words", () => {
  expect(place(false)).not.toMatch(/hand|oak|furniture|Arrange a visit|Sketches|Private/);
});
test("a full import keeps headings, paragraphs and ordered list items", () => {
  const value = place(true);
  expect(value).toContain("Small batch furniture");
  expect(value).toContain("Made by hand.");
  expect(value).toContain("Sketches");
  expect(value).not.toContain("Private");
});

test("the most repeated leading action wins, with ties in home order and unrelated links ignored", () => {
  const html =
    '<header><a href="/booking">Booking</a><a href="/visit">Visit</a></header><main><h1>Home</h1></main>';
  const pages = websitePages(
    [
      page("/", html),
      source[1],
      page("/booking", '<header><a href="/visit">Visit</a></header><h1>Book</h1>'),
    ],
    true,
  );
  const ir = validateSpec({ path: "smithable.yml", text: draft["smithable.yml"] }).ir;
  if (!ir) throw new Error("Missing draft");
  const button = () =>
    new YamlEditor(placeWebsitePages(draft, ir, pages, true)["smithable.yml"] ?? "").get([
      "pages",
      "home",
      "landing",
      "hero",
      "button",
    ]);
  expect(button()).toBe("website2");
  if (!pages[2]) throw new Error("Missing booking page");
  pages[2].actions = [];
  expect(button()).toBe("website3");
});

test("sample cards and illustrated prose retain their kind without names or copy", () => {
  const html =
    "<main><header><h1>Oak</h1></header><h2>Work</h2><article><h3>Table</h3><p>Wide</p></article><article><h3>Chair</h3></article><h2>Workshop</h2><p>Story</p><img><img><img></main>";
  const [a, b] = websitePages([page("/?p=1", html), page("/?p=2", html)], false);
  expect(a?.path).not.toBe(b?.path);
  expect(a?.blocks.map((x) => [x.lead, x.items.length, x.prose])).toEqual([
    [true, 0, false],
    [false, 2, false],
    [false, 0, true],
  ]);
  expect(JSON.stringify(a)).not.toMatch(/Oak|Work|Table|Chair|Story/);
});

const intro = "<h1>Workshop</h1><p>Oak tables</p>";
for (const full of [true, false]) {
  test.each(Object.entries(STARTERS))(
    `places a phone action, a simple home and a heading block on %s (${full ? "full" : "sample"})`,
    (_, files) => {
      const ir = validateSpec({ path: "smithable.yml", text: files["smithable.yml"] ?? "" }).ir;
      if (!ir) throw new Error("Missing starter");
      const placeHome = (html: string) => {
        const placed = placeWebsitePages(files, ir, websitePages([page("/", html)], full), full);
        const made = validateSpec({
          path: "smithable.yml",
          text: placed["smithable.yml"] ?? "",
        }).ir;
        if (!made) throw new Error("Invalid imported pages");
        return made.pages;
      };
      const phone = placeHome(`${intro}<a href="tel:+15550123">Call</a>`);
      const contact = phone.find((p) => p.route === "/website-contact");
      expect(contact?.sections.some((s) => s.kind === "contact")).toBe(true);
      expect(
        phone.some((p) => p.sections[0]?.kind === "hero" && p.sections[0].button === contact?.id),
      ).toBe(true);
      expect(placeHome(intro).some((p) => p.sections[0]?.kind === "hero")).toBe(true);
      const blocks = placeHome(`${intro}<h2>Services</h2><p>Repairs</p>`);
      expect(
        blocks.some((p) => p.sections[0]?.kind === "hero" && p.sections[1]?.kind === "text"),
      ).toBe(true);
    },
  );
}

test("a failed placement names the refused operation and reason", () => {
  const ir = validateSpec({ path: "smithable.yml", text: draft["smithable.yml"] }).ir;
  if (!ir) throw new Error("Missing draft");
  const pages = websitePages([page("/", intro)], true);
  expect(() => placeWebsitePages({ ...draft, "smithable.yml": "" }, ir, pages, true)).toThrow(
    /setHeroButtons.*: .+/,
  );
});
