// The block and phone samples of site-look.ts on made-up pages in Chromium: the kinds and looks of
// blocks, the space between them, and what does not fit a phone.
// Run after pnpm build: node --test scripts/site-look-browser.test.mjs
import assert from "node:assert/strict";
import { createServer } from "node:http";
import test from "node:test";
import { chromium } from "playwright";
import { readLooks } from "../packages/cli/dist/site-look.js";

const PIXEL = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";
const section = (title, style, pad, extra = "") =>
  `<section style="padding:${pad}px 20px;${style}"><h2>${title}</h2><p>Some words that go on for a while.</p>${extra}</section>`;
const cards = (style) =>
  `<div style="display:flex;flex-wrap:wrap;gap:20px">${`<div style="width:220px;height:120px;${style}"><h3>Card</h3><p>Text</p></div>`.repeat(3)}</div>`;
const links = (words, style = "") =>
  words
    .map(
      (w) =>
        `<a href="/x" style="display:block;flex:none;width:150px;height:48px;${style}">${w}</a>`,
    )
    .join("");
const main = "<main><h1>T</h1><p>Words that go on for a while here.</p></main>";
const DARK = "background:#112;color:#fff";

const PAGES = {
  "/looks": `<main><section style="position:relative;height:500px;color:#fff"><img src="${PIXEL}" style="position:absolute;inset:0;width:100%;height:100%"><h1 style="position:relative">Hero</h1><p style="position:relative">Words</p></section>${section("A", DARK, 90)}${section("B", "", 20, cards("box-shadow:0 2px 8px #0005"))}${section("C", DARK, 20, cards("border:1px solid #fff"))}</main>`,
  "/even": `<main><h1>Title</h1>${["A", "B", "C", "D"].map((t) => section(t, "", 30)).join("")}</main>`,
  "/large": `<main><h1>Title</h1>${section("A", "", 30)}${"<i></i>".repeat(9000)}</main>`,
  // Text in a drawing, many and deep: the drawing is one element, drawn between two blocks.
  "/drawing": `<main><h1>Title</h1>${section("A", "", 30)}<svg width="300" height="100">${"<g>".repeat(300)}${'<text y="20">x</text>'.repeat(9000)}${"</g>".repeat(300)}</svg>${section("B", "", 30)}${section("C", "", 30)}</main>`,
  // HTML in a drawing: its dark title and its cards are not the block's.
  "/drawn-html": `<main><h1>Title</h1><section style="padding:30px 20px"><svg width="900" height="200"><foreignObject width="900" height="200"><div style="${DARK}"><h3>Drawn</h3>${cards("box-shadow:0 2px 8px #0005")}</div></foreignObject></svg><h2>A</h2><p>Some words that go on for a while.</p></section></main>`,
  "/drawn-main": `<svg width="300" height="100"><foreignObject width="300" height="100"><main><h1>Drawn</h1></main></foreignObject></svg><main><h1>Title</h1>${section("A", "", 30)}${section("B", "", 30)}</main>`,
  "/deep": `<main><h1>Title</h1>${"<div>".repeat(300)}${section("A", "", 30)}${"</div>".repeat(300)}</main>`,
  "/most": `<main><h1>Title</h1>${section("A", "", 30, cards("box-shadow:0 2px 8px #0005")).repeat(600)}</main>`,
  "/fits": `<header><nav style="display:flex">${links(["One", "Two"])}</nav></header>${main}<button style="width:120px;height:48px">Go</button>`,
  "/right": `<header><nav style="display:flex">${links(["One", "Two", "Three"])}</nav></header>${main}`,
  "/left": `<header><nav style="display:flex;margin-left:-40px">${links(["One", "Two"])}</nav></header>${main}`,
  // Cut off by the page: the third link is outside it whole.
  "/cut": `<style>body{overflow-x:hidden}</style><header><nav style="display:flex">${links(["One", "Two", "Three"], "width:195px")}</nav></header>${main}`,
  // The same with each link in a wrapper of its own.
  "/cut-wrapped": `<style>body{overflow-x:hidden}</style><header><nav style="display:flex">${["One", "Two", "Three"].map((w) => `<div style="flex:none">${links([w], "width:195px")}</div>`).join("")}</nav></header>${main}`,
  // Closed drawers, put outside the page: by place, and by a transform.
  "/drawer": `<style>body{overflow-x:hidden}</style><header><button style="width:48px;height:48px">=</button><nav style="position:fixed;top:0;left:100%;width:300px">${links(["One", "Two"])}</nav></header>${main}`,
  "/slid": `<style>body{overflow-x:hidden}</style><header><button style="width:48px;height:48px">=</button><div style="position:absolute;top:0;left:0;width:300px;transform:translateX(-100%)">${links(["One", "Two"])}</div></header>${main}`,
  // Neither the box nor its label is large both ways; then a label that is.
  "/small": `${main}<label for="a" style="display:block;width:44px;height:20px">A</label><input id="a" style="box-sizing:border-box;width:20px;height:44px;padding:0">`,
  "/label": `${main}<label style="display:block;width:200px;height:48px"><input type="checkbox">A</label>`,
};

test("blocks and phones are read as they are drawn", async (t) => {
  const server = createServer((request, response) => {
    const body = PAGES[request.url];
    response.writeHead(body ? 200 : 404, { "content-type": "text/html" });
    response.end(
      `<!doctype html><html><head><meta name="viewport" content="width=device-width,initial-scale=1"></head><body style="margin:0;font:16px sans-serif">${body ?? ""}</body></html>`,
    );
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  const browser = await chromium.launch();
  t.after(async () => {
    await browser.close();
    server.close();
  });
  const { looks, failed } = await readLooks(
    browser,
    `http://127.0.0.1:${server.address().port}`,
    Object.keys(PAGES).map((path) => ({ path, address: path })),
    false,
  );
  assert.deepEqual(failed, []);
  const of = Object.fromEntries(looks.map((look) => [look.path, look]));
  assert.deepEqual(
    of["/looks"].blocks.map(
      (b) => `${b.kind} ${b.dark ? "dark" : "light"} ${b.picture ? "picture" : "plain"} ${b.edge}`,
    ),
    [
      "hero dark picture none",
      "prose dark plain none",
      "cards light plain shadow",
      "cards dark plain border",
    ],
  );
  // Not the one at the hero; whole pixels, so one may round the other way.
  const { gaps } = of["/even"];
  assert.equal(gaps.length, 3);
  assert.ok(Math.max(...gaps) - Math.min(...gaps) <= 1, gaps.join(", "));
  // More than the host should read: the rest of the page's look stands.
  assert.equal(of["/large"].blocks, undefined);
  assert.equal(of["/large"].light.background, "#ffffff");
  assert.equal(of["/drawing"].blocks.length, 4);
  assert.equal(of["/drawing"].gaps.length, 1);
  const drawn = of["/drawn-html"].blocks[1];
  assert.deepEqual([drawn.dark, drawn.edge], [false, "none"]);
  assert.equal(of["/drawn-main"].blocks.length, 3);
  assert.equal(of["/deep"].blocks, undefined);
  assert.equal(of["/deep"].light.background, "#ffffff");
  // Nearly as many as it reads, within the page's time.
  assert.equal(of["/most"].blocks[1].kind, "cards");

  const phone = (path) => of[path].phone;
  assert.deepEqual(phone("/fits"), { sideways: 0, targets: 0, text: 16, menuOver: false });
  assert.equal(phone("/right").menuOver, true);
  assert.equal(phone("/right").sideways, 60);
  assert.equal(phone("/left").menuOver, true);
  assert.equal(phone("/cut").menuOver, true);
  assert.equal(phone("/cut").sideways, 0);
  assert.equal(phone("/cut-wrapped").menuOver, true);
  assert.equal(phone("/drawer").menuOver, false);
  assert.equal(phone("/slid").menuOver, false);
  assert.equal(phone("/small").targets, 1);
  assert.equal(phone("/label").targets, 0);
});
