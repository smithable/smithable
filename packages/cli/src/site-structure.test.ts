import { validateSpec } from "@smithable/core";
import { expect, test } from "vitest";
import type { SiteReadPage } from "./site-bundle.js";
import {
  appStructure,
  blockLooks,
  normalPath,
  pageMap,
  sourceStructure,
} from "./site-structure.js";

const page = (url: string, html: string): SiteReadPage => ({
  id: url,
  url,
  html,
  depth: 0,
  fetchedAt: "2026-01-01T00:00:00.000Z",
  bytes: Buffer.byteLength(html),
});

test("reads each page's blocks and where its buttons lead, and none of its words", () => {
  const home = `<body><nav><h2>Menu</h2><a href="/about">About</a></nav><main>
    <section><h1>Made-up Joinery</h1><p>Doors and stairs.</p>
      <a href="/quote/">Ask for a quote</a> <a href="tel:+000">Call</a></section>
    <section><h2>What we make</h2><ul>
      <li><h3>Doors</h3><p>a</p></li><li><h3>Stairs</h3><p>b</p></li><li><h3>Windows</h3><p>c</p></li>
    </ul></section>
    <section><img src="/w.webp" alt=""><h2>Our workshop</h2><p>Since long ago.</p>
      <a href="mailto:a@example.test">Write</a> <a href="https://elsewhere.example/">Out</a></section>
  </main><footer><h2>Contact</h2></footer></body>`;
  const quote = `<main><h1>A quote</h1><form action="/send"><input name="x"></form></main>`;
  const [first, second] = sourceStructure([
    page("https://joinery.example/", home),
    page("https://joinery.example/quote/", quote),
    page("https://joinery.example/index.html", home),
  ]);
  expect(first).toEqual({
    path: "/",
    headings: 6,
    form: false,
    blocks: ["hero", "cards", "pictureProse"],
    buttons: [{ kind: "page", path: "/quote" }, { kind: "phone" }, { kind: "mail" }],
  });
  expect(second).toEqual({
    path: "/quote",
    headings: 1,
    form: true,
    blocks: ["form"],
    buttons: [{ kind: "page", path: "/send" }],
  });
  expect(JSON.stringify(first)).not.toMatch(/Joinery|workshop|Doors/);
});

test("a path without its slash or index file; the case is kept", () => {
  expect(normalPath("/")).toBe("/");
  expect(normalPath("/Services/")).toBe("/Services");
  expect(normalPath("/a/index.html")).toBe("/a");
});

test("the app's landing pages as the same words, and each source page mapped once", () => {
  const ir = validateSpec({
    path: "smithable.yml",
    text: `smithable: 0.1
app: { name: Joinery }
models:
  Message:
    fields: { text: text }
pages:
  home:
    route: /
    landing:
      hero: { button: services }
      features: {}
      contact: { form: Message }
  services:
    route: /services
    landing: { hero: {}, story: { mediaText: true } }
  messages: { crud: Message }
`,
  }).ir;
  if (!ir) throw new Error("the spec did not validate");
  const app = appStructure(ir);
  expect(app).toEqual([
    {
      path: "/",
      headings: 3,
      form: true,
      blocks: ["hero", "cards", "form"],
      buttons: [{ kind: "page", path: "/services" }],
    },
    { path: "/services", headings: 2, form: false, blocks: ["hero", "pictureProse"], buttons: [] },
  ]);
  const at = (path: string) => ({ path, headings: 1, form: false, blocks: [], buttons: [] });
  expect(pageMap([at("/"), at("/our-services"), at("/careers"), at("/Services")], app)).toEqual([
    { source: "/", app: "/" },
    { source: "/our-services", app: "/services" },
    { source: "/careers", app: null },
    { source: "/Services", app: null },
  ]);
});

test("pages that differ by their query stay apart, and match the app page by their path", () => {
  const pages = sourceStructure([
    page("https://site.example/page?id=1", "<main><h1>One</h1></main>"),
    page("https://site.example/page?id=2", "<main><h1>Two</h1></main>"),
  ]);
  expect(pages.map((p) => p.path)).toEqual(["/page?id=1", "/page?id=2"]);
  const app = [{ path: "/page", headings: 1, form: false, blocks: [], buttons: [] }];
  expect(pageMap(pages, app)).toEqual([
    { source: "/page?id=1", app: "/page" },
    { source: "/page?id=2", app: null },
  ]);
});

test("a page on the app page's own path keeps it before one with a similar word", () => {
  const at = (path: string) => ({ path, headings: 1, form: false, blocks: [], buttons: [] });
  // An app that opens on its catalog: the home is its one landing page, unless another page is.
  const homes = (source: string[], made: string[]) =>
    pageMap(source.map(at), made.map(at)).map((entry) => entry.app);
  expect(homes(["/", "/about"], ["/welcome"])).toEqual(["/welcome", null]);
  expect(homes(["/", "/about"], ["/about"])).toEqual([null, "/about"]);
  expect(homes(["/", "/about"], ["/where", "/catering"])).toEqual([null, null]);
  // "/" that only leads to a language's home; a crawl begun on another page has no home.
  const page = { id: "a", html: "<h1>A</h1>", fetchedAt: "", bytes: 10, depth: 0 };
  const led = (start: string) =>
    pageMap(sourceStructure([{ ...page, url: "https://site.example/en" }], start), [at("/")])[0]
      ?.app;
  expect(led("https://site.example/")).toBe("/");
  expect(led("https://site.example/en")).toBeNull();
  expect(pageMap([at("/our-services"), at("/services")], [at("/services")])).toEqual([
    { source: "/our-services", app: null },
    { source: "/services", app: "/services" },
  ]);
});

test("a button keeps its query", () => {
  const [first] = sourceStructure([
    page("https://site.example/", '<main><h1>A</h1><a href="/page?id=2">Two</a></main>'),
  ]);
  expect(first?.buttons).toEqual([{ kind: "page", path: "/page?id=2" }]);
});

test("a very long page is read to a cap of blocks, its headings all counted", () => {
  const sections = Array.from({ length: 1000 }, (_, i) => `<section><h2>T${i}</h2></section>`);
  const [read] = sourceStructure([
    {
      url: "https://site.example.test/",
      html: `<body><main>${sections.join("")}</main></body>`,
    } as Parameters<typeof sourceStructure>[0][number],
  ]);
  expect(read?.headings).toBe(1000);
  expect(read?.blocks).toHaveLength(200);
});

test("a wrapper around the page's sections is not one block, and its form is only its section's", () => {
  const cards = "<div><h3>A</h3></div><div><h3>B</h3></div><div><h3>C</h3></div>";
  const form = '<form action="/send"><input name="x"></form>';
  const blocks = (html: string) =>
    sourceStructure([page("https://site.example/", html)])[0]?.blocks;
  for (const tag of ["section", "div"])
    expect(
      blocks(`<main><div>
        <${tag}><h1>Title</h1><p>x</p></${tag}>
        <${tag}><h2>What</h2><div>${cards}</div></${tag}>
        <${tag}><h2>Write</h2>${form}</${tag}>
      </div></main>`),
      tag,
    ).toEqual(["hero", "cards", "form"]);
  // Sections one level down from the title's are sections still.
  expect(
    blocks(`<main><div><section><h1>Title</h1></section><section><h3>Write</h3>${form}</section>
      </div></main>`),
  ).toEqual(["hero", "form"]);
  // Cards beside their title, with no wrapper of their own.
  const beside = cards.replace(/div>/gu, "article>");
  for (const tag of ["section", "div"])
    expect(
      blocks(`<main><h1>Title</h1><${tag}><h2>What</h2>${beside}</${tag}>
        <${tag}><h2>Write</h2>${form}</${tag}></main>`),
      tag,
    ).toEqual(["hero", "cards", "form"]);
  // A plain document, its headings side by side, is one block.
  expect(blocks("<main><h1>Terms</h1><h2>A</h2><p>a</p><h2>B</h2><p>b</p></main>")).toHaveLength(1);
  // A title over its own cards, in one section, is one block.
  expect(
    blocks(
      `<main><section><h1>Title</h1><div>${cards.replace(/h3/gu, "h2")}</div></section></main>`,
    ),
  ).toEqual(["hero"]);
});

test("a page's relative links follow its base address", () => {
  const read = (base: string) =>
    sourceStructure([
      page(
        "https://site.example/",
        `<html><head><base href="${base}"></head><body><main><h1>A</h1><a href="contact">C</a></main></body></html>`,
      ),
    ])[0]?.buttons;
  expect(read("/shop/")).toEqual([{ kind: "page", path: "/shop/contact" }]);
  expect(read("https://elsewhere.example/")).toEqual([]);
  expect(read("http://")).toEqual([{ kind: "page", path: "/contact" }]);
});

test("pictures side by side are a gallery, and a fragment under another base is a page", () => {
  const read = (html: string) => sourceStructure([page("https://site.example/about", html)])[0];
  const pictures = '<img src="/a.webp"><img src="/b.webp"><img src="/c.webp">';
  expect(read(`<main><section><h2>Work</h2>${pictures}</section></main>`)?.blocks).toEqual([
    "gallery",
  ]);
  expect(read(`<main><section><h2>Work</h2><p>x</p>${pictures}</section></main>`)?.blocks).toEqual([
    "pictureProse",
  ]);
  const link = '<main><h1>A</h1><a href="#offers">O</a></main>';
  expect(read(link)?.buttons).toEqual([{ kind: "anchor" }]);
  expect(
    read(`<head><base href="https://elsewhere.example/about"></head><body>${link}</body>`)?.buttons,
  ).toEqual([]);
  expect(read(`<head><base href="/shop/"></head><body>${link}</body>`)?.buttons).toEqual([
    { kind: "page", path: "/shop" },
  ]);
});

test("a form or a row of pictures with no heading is a block, in its place, and once", () => {
  const blocks = (html: string) =>
    sourceStructure([page("https://site.example/", html)])[0]?.blocks;
  const form = '<form action="/send"><input name="x"></form>';
  const pictures = '<img src="/a.webp"><img src="/b.webp"><img src="/c.webp">';
  expect(
    blocks(`<main><section><h1>A</h1></section><section>${pictures}</section>
      <section><h2>B</h2><p>x</p></section><section>${form}</section><section><p>y</p></section>
    </main>`),
  ).toEqual(["hero", "gallery", "prose", "form"]);
  for (const row of [
    pictures,
    pictures.replace(/<img[^>]*>/gu, "<figure>$&</figure>"),
    `<ul>${pictures.replace(/<img[^>]*>/gu, '<li><figure><a href="/big"><picture>$&</picture></a></figure></li>')}</ul>`,
  ])
    expect(
      blocks(`<main><section><h1>A</h1></section><div>${row}</div><section><h2>B</h2></section>
        <footer><div>${row}</div></footer></main>`),
    ).toEqual(["hero", "gallery", "prose"]);
  // Right in the page with no heading at all, and one linked or not beside the others.
  const linked = pictures.replace(/<img[^>]*>/u, '<a href="/big">$&</a>');
  expect(blocks(`<main>${linked}</main>`)).toEqual(["gallery"]);
  expect(blocks(`<main><h1>A</h1><section><h2>B</h2>${linked}</section></main>`)).toEqual([
    "hero",
    "gallery",
  ]);
  // A newsletter form in the footer is not the page's.
  const footer = sourceStructure([
    page("https://site.example/", `<body><h1>A</h1><footer>${form}</footer></body>`),
  ])[0];
  expect(footer).toMatchObject({ form: false, blocks: ["hero"] });
  // A form in a heading's own block, before or after the heading, is that block's.
  expect(
    blocks(`<main><h1>A</h1><section><div>${form}</div><h2>Write</h2></section></main>`),
  ).toEqual(["hero", "form"]);
});

test("the blocks of a page marked in a browser, and the space between them", () => {
  const block = (look: string, title: string, inside = "<p>x</p>") =>
    `<section data-smithable-look="${look}"><h2 data-smithable-look="${look}">${title}</h2>${inside}</section>`;
  const html = `<main><section data-smithable-look="0 400 1 1 none"><h1>T</h1></section>
    ${block("500 600 0 0 none", "A")}
    ${block("680 800 1 0 none", "B")}
    <img data-smithable-look="850 900 0 0 none">
    ${block("1000 1100 0 0 none", "C")}
    ${block("1180 1300 0 0 shadow", "D", "<div><div><h3>a</h3></div><div><h3>b</h3></div><div><h3>c</h3></div></div>")}
    <section><h2>Not shown</h2></section></main>`;
  const { blocks, gaps } = blockLooks(html);
  expect(blocks.map((b) => `${b.kind} ${b.dark} ${b.picture} ${b.edge}`)).toEqual([
    "hero true true none",
    "prose false false none",
    "prose true false none",
    "prose false false none",
    "cards false false shadow",
  ]);
  // Not at the hero, where the ground changes, nor where a picture stands between.
  expect(gaps).toEqual([80]);
});
