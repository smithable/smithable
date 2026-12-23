// T3984: separate controls make no name; a real name is still found. Made-up sites and people.
import { parse } from "node-html-parser";
import { expect, test } from "vitest";
import { extractImageContexts } from "./image-context.js";
import { visibleSourceText } from "./site-bundle.js";
import { extractSiteFacts, siteFactsResult } from "./site-facts.js";
import { projectSitePersonal } from "./site-personal.js";
import { separateControls } from "./site-text-boundaries.js";
import { digest } from "./website-input.js";

const address = "https://business.example/";
const page = (body: string) =>
  `<meta property="og:site_name" content="Harbour"><script type="application/ld+json">{"@type":"LocalBusiness","name":"Harbour","url":"${address}"}</script>${body}`;

/** The names held, read as a website's build reads a page. */
function names(body: string): string[] {
  const html = page(body);
  const text = visibleSourceText(html);
  const { personalMap } = projectSitePersonal({
    facts: extractSiteFacts(html, address),
    images: extractImageContexts(html, address, "p1"),
    sourceCorpus: { version: 1, pages: [{ id: "p1", text, sha256: digest(text) }] },
    pages: [{ id: "p1", url: address, html }],
  });
  return personalMap.entries.filter((e) => e.kind === "name").map((e) => e.original);
}

const controls = [
  '<div class="team"><button>Close</button><a href="/more">Show more</a></div>',
  '<div class="team"><h2>Anna</h2><a href="/q">The quickest way</a></div>',
  '<nav class="team"><ul><li><a href="/a">Close</a></li>\n<li><a href="/b">Show more</a></li></ul></nav>',
  "<p>Contact our team</p>\n<button>Close</button>\n<button>Show more</button>",
];

test("separate buttons, links and headings make no name", () => {
  for (const body of controls) expect(names(body), body).toEqual([]);
  expect(JSON.stringify(siteFactsResult(page(controls[0] as string), address))).not.toContain(
    "(sample",
  );
});

test("a name is still found in one element, across inline formatting and beside a control", () => {
  for (const body of [
    "<p>Our owner Anna Berglund.</p>",
    "<p>Our owner <b>Anna</b> <i>Berglund</i>.</p>",
    '<p>Our owner <a href="/anna">Anna</a> Berglund.</p>',
    '<h3><a href="/anna">Anna</a> Berglund</h3><p class="team">owner</p>',
    '<div class="team"><a href="/anna"><span>Anna</span> <span>Berglund</span></a></div>',
    '<div class="team"><div>Anna</div><div>Berglund</div></div>',
  ])
    expect(names(body), body).toContain("Anna Berglund");
});

test("an address and a number are still held", () => {
  const html = page(
    '<a href="mailto:anna@example.test">anna@example.test</a><a href="tel:+3581812345">+358 18 123 45</a>',
  );
  const text = visibleSourceText(html);
  expect(text).toContain("anna@example.test · +358 18 123 45");
  const found = names(
    '<a href="mailto:anna@example.test">anna@example.test</a><button>Close</button>',
  );
  expect(found).toEqual([]);
});

test("only a change of control is marked", () => {
  const text = separateControls(
    parse("<a>One <b>two</b></a> plain <button>three</button><h2>four</h2>"),
  ).structuredText;
  expect(text.replace(/\s+/g, " ")).toBe("One two plain three · four");
});
