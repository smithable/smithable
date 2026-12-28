// T3984: separate controls make no name; a real name is still found. Made-up sites and people.
import { parse } from "node-html-parser";
import { expect, test } from "vitest";
import { extractImageContexts } from "./image-context.js";
import { visibleSourceText } from "./site-bundle.js";
import { extractSiteFacts } from "./site-facts.js";
import { projectSitePersonal, replaceSitePersonalText } from "./site-personal.js";
import { MARK, separatedText, unmarked } from "./site-text-boundaries.js";
import { digest } from "./website-input.js";

const address = "https://business.example/";
const page = (body: string) =>
  `<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"LocalBusiness","name":"Harbour","url":"${address}"}</script>${body}`;

/** What is held, read as a website's build reads a page. */
function personal(body: string) {
  const html = page(body);
  const text = visibleSourceText(html);
  const { personalMap } = projectSitePersonal({
    facts: extractSiteFacts(html, address),
    images: extractImageContexts(html, address, "p1"),
    sourceCorpus: { version: 1, pages: [{ id: "p1", text, sha256: digest(text) }] },
    pages: [{ id: "p1", url: address, html }],
  });
  return personalMap;
}

const names = (body: string) =>
  personal(body)
    .entries.filter((e) => e.kind === "name")
    .map((e) => e.original);

const controls = [
  '<div class="team"><button>Close</button><a href="/more">Show more</a></div>',
  '<div class="team"><h2>Anna</h2><a href="/q">The quickest way</a></div>',
  '<nav class="team"><ul><li><a href="/a">Close</a></li>\n<li><a href="/b">Show more</a></li></ul></nav>',
  "<p>Contact our team</p>\n<button>Close</button>\n<button>Show more</button>",
];

// Names held before the marks, which must stay held.
const held = [
  "<p>Our owner Anna Berglund.</p>",
  // Labels and descriptions are read as before.
  '<p>Our owner Anna</p><img src="/a.jpg" alt="Berglund has run it">',
  "<p>Our owner <b>Anna</b> <i>Berglund</i>.</p>",
  '<p>Our owner <a href="/anna">Anna</a> Berglund.</p>',
  '<h3><a href="/anna">Anna</a> Berglund</h3><p class="team">owner</p>',
  '<div class="team"><a href="/anna"><span>Anna</span> <span>Berglund</span></a></div>',
  '<div class="team"><div>Anna</div><div>Berglund</div></div>',
  "<h2>Our Team</h2><h3>Anna Berglund</h3>",
  "<h2>Meet the owner</h2><h3>Anna Berglund</h3>",
  '<a href="/o">Owner</a> <a href="/a">Anna Berglund</a>',
  '<button aria-label="Owner">x</button><button aria-label="Anna Berglund">y</button>',
  '<div class="team"><h3>Anna</h3><h4>Berglund</h4></div>',
  '<div class="team"><a href="/anna">Anna</a> <a href="/anna">Berglund</a></div>',
  '<div class="team"><h2>Anna</h2>Berglund</div>',
  '<div class="team"><a href="/anna"><h3>Anna</h3> Berglund has run it</a></div>',
  '<div class="team"><h3><a href="/anna">Anna</a> Berglund has run it</h3></div>',
  '<div class="team"><h3>Anna</h3><p>Berglund has run it since 2010.</p></div>',
];

test("separate buttons, links, headings and captions make no name", () => {
  for (const body of [
    ...controls,
    '<div class="team"><h3><a href="/a">Close</a> <a href="/b">Show more</a></h3></div>',
    '<div class="team"><a href="/q"><h3>Anna</h3><h4>The quickest way</h4></a></div>',
    '<div class="team"><a href="/a">Close</a>&nbsp;<a href="/b">Show more</a></div>',
    '<figure><img src="/a.jpg" alt=""><figcaption><a href="/a">Close</a> <a href="/b">Show more</a></figcaption></figure>',
    '<nav><a href="/1">Driver Instructor</a> <a href="/2">Motorway Lessons</a> <a href="/3">Prices</a> <a href="/4">Booking Line</a></nav>',
  ])
    expect(names(body), body).toEqual([]);
});

test("two labels only a screen reader says make no name (T5341)", () => {
  const close = '<button aria-label="Close"><svg></svg></button>';
  for (const body of [
    `<p>Our team</p><img src="/a.jpg" alt="Photo">${close}<a aria-label="Show more" href="/b"></a>`,
    `<dialog aria-label="Photo">${close}<img src="/a.jpg" alt=""></dialog><a aria-label="Show more" href="/b"></a>`,
  ])
    expect(names(body), body).toEqual([]);
  // What is no label is read as before, and so is a label after any other attribute.
  for (const body of [
    '<button aria-label="Owner">x</button><button aria-label="Anna Berglund">y</button>',
    '<button aria-label="Owner Anna">x</button><button aria-label="Berglund">y</button>',
    '<img src="/a.jpg" alt="Owner Anna"><button aria-label="Berglund has run it">y</button>',
  ])
    expect(names(body), body).toContainEqual(expect.stringContaining("Anna Berglund"));
  // A page that writes a mark itself is read as before.
  const own = page(`<img alt="${MARK} x">${close}<a aria-label="Show more"></a>`);
  expect(visibleSourceText(own)).toContain("Close Show more");
});

test("a name held before is still held", () => {
  for (const body of held)
    expect(names(body), body).toContainEqual(expect.stringContaining("Anna Berglund"));
});

test("an address, a mail address and a number are still held", () => {
  const entries = (body: string) => personal(body).entries.map((e) => `${e.kind}:${e.original}`);
  expect(
    entries(
      '<a href="mailto:anna@example.test">anna@example.test</a><a href="tel:+3581812345">+358 18 123 45</a>',
    ),
  ).toEqual(
    expect.arrayContaining(["email:anna@example.test", expect.stringMatching(/^phone:\+?358/)]),
  );
  expect(entries('<div class="staff"><h4><address>Storgatan 12</address></h4></div>')).toContain(
    "address:Storgatan 12",
  );
});

test("only a label is marked, and the page is left as it was", () => {
  const root = parse(
    "<a>One <b>two</b></a> plain <button>Three</button><button>Four</button><h2>Five more</h2>six",
  );
  const before = root.toString();
  expect(separatedText(root).replace(/\s+/g, " ")).toBe(
    `One two plain ThreeFour ${MARK} Five more six`,
  );
  expect(root.toString()).toBe(before);
});

test("without its marks the page reads exactly as before", () => {
  for (const body of [
    ...held,
    ...controls,
    "<h2>Five</h2> <a>Six</a>&nbsp;<a>Seven more</a>\n  <button> Eight more </button>",
    '<a href="/a">info@studio.</a><a href="/b">Design enquiries</a>',
    "<p>anna@example.test¦ next</p>",
  ]) {
    const root = parse(body);
    expect(unmarked(separatedText(root)), body).toBe(root.structuredText);
    expect(unmarked(separatedText(root, (element) => element.text)), body).toBe(root.text);
  }
});

test("an address written across two links is held, and replaced across a mark", () => {
  const map = personal('<a href="/a">info@studio.</a><a href="/b">Design enquiries</a>');
  expect(map.entries.map((e) => e.original)).toContain("info@studio.Design");
  const spaced = personal('<a href="/a">Storgatan</a> <a href="/b">12 info@example.test</a>');
  const held = spaced.entries.map((e) => e.original);
  expect(held).toContain("Storgatan 12");
  expect(replaceSitePersonalText(`Storgatan ${MARK} 12`, spaced)).not.toContain("Storgatan");
  const caption =
    '<figure><img src="/a.jpg" alt=""><figcaption><div>anna@</div><div>example.test</div></figcaption></figure>';
  expect(personal(caption).entries.map((e) => e.original)).toContain("anna@example.test");
});

test("a page that writes a mark itself is read as before, and a model is given none", () => {
  const own = parse("<p>Storgatan 12&#x10FFFC;kg</p><a>One</a> <a>Show more</a>");
  expect(separatedText(own)).toBe(own.structuredText);
  const glued = personal(`<p>Storgatan 12${MARK} kg</p>`);
  expect(glued.entries.map((e) => e.original)).toContain("Storgatan 12");
  const html = page('<a href="/a">Close</a> <a href="/b">Show more</a>');
  const text = visibleSourceText(html);
  expect(text).toContain(MARK);
  const { model } = projectSitePersonal({
    facts: extractSiteFacts(html, address),
    images: [],
    sourceCorpus: { version: 1, pages: [{ id: "p1", text, sha256: digest(text) }] },
    pages: [{ id: "p1", url: address, html }],
  });
  expect(JSON.stringify(model)).not.toContain(MARK);
});

// The known limit, accepted with the change: a surname that opens a sentence in its own heading or
// link reads like a label, so it is parted from a first name in another. Widen this knowingly.
test("a surname that opens a sentence in its own heading is not joined to the first name", () => {
  const body = '<div class="team"><h3>Anna</h3><h4>Berglund has run it</h4></div>';
  expect(names(body)).not.toContain("Anna Berglund");
});
