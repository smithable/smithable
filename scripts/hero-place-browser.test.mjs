// Where a photo or cover hero's words stand, in a real app and a real browser (the kit's
// HeroPlace.tsx): over the picture within the bounds, or above it on the page, from the first paint.
import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { newApp, serveDev } from "./dev-app.mjs";
import { heroUnreadable } from "./hero-contrast.mjs";

const port = Number(process.env.HERO_PLACE_PORT ?? 9320);
/** One black picture of 16 by 8. */
const BLACK = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAIAAAB/FOjAAAAACXBIWXMAAAABAAAAAQBPJcTWAAAADklEQVR4nGNgGAWDAQAAAYgAAfJhrFEAAAAASUVORK5CYII=",
  "base64",
);
const base = `http://localhost:${port}`;

// The start page draws the hero its address asks for: /?c=photo-over-long.
const page = `
import { createFileRoute } from "@tanstack/react-router";
import { Hero, LandingLayout } from "#/kit/Landing";
export const Route = createFileRoute("/")({ component: Case });
const long = "Buchhaltung, Lohnabrechnung und Jahresabschluss für inhabergeführte Unternehmen im gesamten Donaudampfschifffahrtsgebiet";
const image = { src: "/images/hero/conference-room-p.webp?v=2815c2869815d216", alt: "A room", kind: "photograph", generated: true } as const;
function Case() {
  const parts = String((Route.useSearch() as { c?: string }).c ?? "photo").split("-");
  const has = (part: string) => parts.includes(part);
  const layout = (["photo", "cover", "centered"] as const).find(has) ?? "photo";
  const overlay = (["brand", "dark", "paper"] as const).find(has);
  const over = overlay ?? (layout === "cover" ? "brand" : "dark");
  return (
    <LandingLayout appName="Northbay" link={{ to: "/sign-in", label: "Sign in" }} {...(has("over") ? { header: { over } } : {})}>
      <Hero
        layout={layout}
        overlay={overlay}
        height={(["full", "auto"] as const).find(has)}
        focal={has("left") ? "left" : undefined}
        eyebrow={has("eyebrow") ? "For small companies" : undefined}
        title={has("long") ? long : has("short") ? "Rooms" : "Your numbers in order, every month"}
        subtitle={has("short") ? undefined : has("long") ? long + ". " + long : "Bookkeeping, payroll and annual accounts for owner-run companies, with advice when a decision depends on the numbers."}
        link={{ to: "/", hash: "a", label: "Contact us" }}
        secondLink={{ to: "/", hash: "b", label: "Our people" }}
        image={has("none") ? undefined : has("missing") ? { ...image, src: "/images/missing.webp" } : image}
        more
      />
      <div style={{ height: 900 }} />
    </LandingLayout>
  );
}
`;

/** In the page: where the hero, its picture and its words are. */
function read() {
  const hero = document.querySelector("[data-hero]");
  const box = (e) => {
    const { x, y, width, height } = e.getBoundingClientRect();
    return { x, y: y + scrollY, width, height, right: x + width, bottom: y + scrollY + height };
  };
  const [h1, words] = ["h1", "[data-part='hero-text']"].map((e) => hero.querySelector(e));
  const picture = hero.querySelector("img.object-cover");
  const header = document.querySelector("[data-part='header']");
  return {
    above: hero.hasAttribute("data-above"),
    hero: box(hero),
    words: box(words),
    title: { ...box(h1), line: Number.parseFloat(getComputedStyle(h1).lineHeight) },
    font: getComputedStyle(h1).fontSize,
    color: getComputedStyle(h1).color,
    ink: getComputedStyle(document.body).color,
    picture: picture && box(picture),
    focal: picture && getComputedStyle(picture).objectPosition,
    bar: document.querySelector("[data-header='over']") ? box(header).height : 0,
    // Whatever is cut: words wider or higher than what holds them.
    cut: [...hero.querySelectorAll("h1, p, a")].some(
      (e) => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).display !== "inline",
    ),
    wide: document.documentElement.scrollWidth > innerWidth,
    marks: [...hero.querySelectorAll("[data-part='cue'] a, [data-ai-mark], [data-kit='ai-mark']")]
      .filter((e) => e.checkVisibility())
      .map(box),
  };
}

const most = (width, height) => Math.min(0.56 * width, 0.8 * (height - 72));

/** Over the picture and within the bounds, or above it; whole either way. */
function check(name, at, { width, height, above }) {
  assert.equal(at.above, above, `${name}: above`);
  assert.ok(!at.cut && !at.wide, `${name}: something is cut or wider than the window`);
  const { hero, words, title, picture, bar } = at;
  assert.ok(Math.abs(picture.width - width) < 1, `${name}: the picture runs across the window`);
  assert.ok(picture.height <= most(width, height) + 1, `${name}: a picture ${picture.height} high`);
  if (above) {
    assert.ok(words.bottom <= picture.y, `${name}: the words end above the picture`);
    assert.equal(at.color, at.ink, `${name}: the page's own color`);
    assert.ok(words.y >= bar + 32, `${name}: the words are clear of the header`);
    return;
  }
  const top = hero.y + bar;
  const seen = hero.bottom - top;
  const [from, to] = [title.y - top, title.y + title.line - top].map((v) => v / seen);
  assert.ok(from >= 0.099 && to <= 0.401, `${name}: the first line at ${from} to ${to}`);
  assert.ok(words.bottom <= hero.bottom - 63, `${name}: room under the words`);
  for (const mark of at.marks)
    assert.ok(words.bottom <= mark.y || words.right <= mark.x, `${name}: clear of the marks`);
}

let stop;
let browser;
test.before(async () => {
  const dir = newApp("business", "hero-place");
  writeFileSync(join(dir, "src/routes/index.tsx"), page);
  stop = await serveDev(dir, port);
  browser = await chromium.launch();
  // The server's first answer builds the page.
  const first = await browser.newPage();
  await first.goto(base, { waitUntil: "networkidle" });
  await first.close();
});
test.after(async () => {
  await browser?.close();
  stop?.();
});

async function open(t, name, width, height, options = {}) {
  const context = await browser.newContext({
    viewport: { width, height },
    reducedMotion: "reduce",
    ...options,
  });
  t.after(() => context.close());
  const tab = await context.newPage();
  await tab.goto(`${base}/?c=${name}`, { waitUntil: "load" });
  await tab.evaluate(() => document.fonts.ready);
  return tab;
}

// [the hero, the window, whether its words stand above the picture]
const CASES = [
  ...["photo", "cover", "photo-over", "cover-over", "photo-paper"].flatMap((name) => [
    [name, 390, 844, true],
    [name, 1023, 768, true],
    [name, 1024, 768, false],
    [name, 1440, 900, false],
    [name, 1440, 560, true],
    // 1440 by 900 at 200%, and a large window at it.
    [name, 720, 450, true],
    [name, 1280, 720, false],
  ]),
  ["photo-short-eyebrow", 1440, 900, false],
  ["photo-short", 1440, 560, false],
  ["cover-short-over", 1440, 900, false],
  ...["photo-long", "cover-long-over"].flatMap((name) => [
    [name, 390, 844, true],
    [name, 1024, 768, true],
    [name, 1440, 900, true],
  ]),
  ["photo-missing", 390, 844, true],
  ["photo-missing", 1440, 900, false],
  ["photo-left", 1440, 900, false],
];

test("words stand within the bounds over the picture, or whole above it", async (t) => {
  await Promise.all(
    [0, 1, 2, 3].map(async (part) => {
      for (const [name, width, height, above] of CASES.filter((_, i) => i % 4 === part)) {
        const tab = await open(t, name, width, height);
        const at = await tab.evaluate(read);
        t.diagnostic(
          `${name} ${width}x${height}: ${above ? "above" : "over"}, picture ${Math.round(at.picture.height)}`,
        );
        check(`${name} at ${width}x${height}`, at, { width, height, above });
        // The type keeps its size, however long the words are.
        assert.equal(at.font, width < 640 ? "36px" : width < 1024 ? "48px" : "60px");
        if (name === "photo-left") assert.equal(at.focal, "0% 50%");
        await tab.close();
      }
    }),
  );
});

test("the words have their place before the app's code runs, and nothing moves after", async (t) => {
  for (const [name, width, height, above] of [
    ["photo-over", 1440, 900, false],
    ["cover-over", 1440, 560, true],
    ["photo", 390, 844, true],
  ]) {
    const bare = await open(t, name, width, height);
    await bare.route(
      (url) => url.pathname !== "/" && !/\.(css|webp|woff2)/.test(url.pathname),
      (r) => r.abort(),
    );
    await bare.goto(`${base}/?c=${name}`, { waitUntil: "load" });
    const before = await bare.evaluate(read);
    check(`${name}, before the code`, before, { width, height, above });
    const tab = await open(t, name, width, height);
    const errors = [];
    tab.on("console", (m) => m.type() === "error" && errors.push(m.text()));
    await tab.reload({ waitUntil: "networkidle" });
    const after = await tab.evaluate(read);
    assert.deepEqual([after.words, after.hero], [before.words, before.hero], name);
    assert.deepEqual(
      errors.filter((e) => /hydrat|did not match/i.test(e)),
      [],
    );
  }
  // Without any script the words are over the picture on a wide window and never cut.
  for (const [name, width] of [
    ["photo", 1440],
    ["photo-long", 1440],
    ["photo-long", 390],
  ]) {
    const none = await browser.newContext({
      viewport: { width, height: 700 },
      javaScriptEnabled: false,
    });
    t.after(() => none.close());
    const tab = await none.newPage();
    await tab.goto(`${base}/?c=${name}`);
    const [hero, words] = await Promise.all(
      ["[data-hero]", "[data-part='hero-text']"].map((s) => tab.locator(s).boundingBox()),
    );
    assert.ok(words.y >= hero.y && words.y + words.height <= hero.y + hero.height, name);
  }
});

test("a window made another size gives what a new page of that size has, there and back", async (t) => {
  const tab = await open(t, "photo-over", 1440, 900);
  await tab.waitForLoadState("networkidle");
  for (const [width, height] of [
    [1023, 768],
    [1024, 768],
    [1440, 560],
    [390, 844],
    [1440, 900],
  ]) {
    await tab.setViewportSize({ width, height });
    await tab.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    const fresh = await open(t, "photo-over", width, height);
    const [moved, made] = await Promise.all([tab.evaluate(read), fresh.evaluate(read)]);
    assert.deepEqual(moved, made, `${width}x${height}`);
  }
});

test("the shade is whole when the words come back over the picture", async (t) => {
  const tab = await open(t, "photo-over", 1440, 900);
  await tab.waitForLoadState("networkidle");
  // Where a picture needs none: words back over it could stand a moment on a lighter one bare.
  await tab.route("**/images/dark/*", (route) =>
    route.fulfill({ contentType: "image/png", body: BLACK }),
  );
  await tab.evaluate(async () => {
    const picture = document.querySelector("[data-hero] img.object-cover");
    picture.removeAttribute("srcset");
    picture.src = "/images/dark/black.png?v=0123456789abcdef";
    await picture.decode();
  });
  const shade = tab.locator("[data-part='word-shade']");
  const dark = (value) =>
    tab.waitForFunction(
      (v) => document.querySelector("[data-part='word-shade']").style.opacity === v,
      value,
    );
  await dark("0");
  await tab.setViewportSize({ width: 900, height: 900 });
  await dark("0.58");
  assert.equal(await shade.isVisible(), false);
  await tab.setViewportSize({ width: 1440, height: 900 });
  await dark("0");
});

test("a height the look gives is kept, and so are the other layouts", async (t) => {
  for (const [name, width, height, high] of [
    ["photo-full", 1440, 900, 828],
    ["photo-full-over", 1440, 900, 900],
    ["cover-full", 390, 844, 772],
  ]) {
    const tab = await open(t, name, width, height);
    const { hero, picture, above } = await tab.evaluate(read);
    assert.deepEqual([above, Math.round(hero.height)], [false, high], name);
    assert.equal(picture.height, hero.height, name);
  }
  for (const name of ["photo-auto", "centered", "photo-none"]) {
    const tab = await open(t, name, 1440, 900);
    assert.equal(await tab.locator("[data-placed]").count(), 0, name);
  }
});

test("the words read at 4.5 to 1 on any picture, in light and dark mode", async (t) => {
  await Promise.all(
    ["photo-over", "cover-over", "photo-paper", "cover-dark"].map(async (name) => {
      for (const colorScheme of ["light", "dark"])
        for (const [width, height] of [
          [390, 844],
          [1440, 900],
          [1440, 560],
        ]) {
          const tab = await open(t, name, width, height, { colorScheme });
          await tab.waitForLoadState("networkidle");
          const low = await heroUnreadable(tab);
          assert.deepEqual([...low], [], `${name} at ${width}x${height}, ${colorScheme}`);
          await tab.close();
        }
    }),
  );
});

test("the keyboard goes from the header through the buttons as they stand, each in view", async (t) => {
  for (const [width, height] of [
    [1440, 900],
    [1440, 560],
    [390, 844],
  ]) {
    const tab = await open(t, "photo-over", width, height);
    await tab.waitForLoadState("networkidle");
    const found = [];
    for (let i = 0; i < 12 && found.at(-1)?.name !== "Our people"; i++) {
      await tab.keyboard.press("Tab");
      found.push(
        await tab.evaluate(() => {
          const e = document.activeElement;
          const { left, top, right, bottom } = e.getBoundingClientRect();
          const inside = document.elementFromPoint((left + right) / 2, (top + bottom) / 2);
          return { name: e.textContent.trim(), top, seen: e === inside || e.contains(inside) };
        }),
      );
    }
    const names = found.map(({ name }) => name);
    assert.deepEqual(names.slice(-3), ["Sign in", "Contact us", "Our people"], `${width}`);
    for (const { name, seen } of found.slice(-3)) assert.ok(seen, `${name} at ${width}x${height}`);
    assert.ok(found.at(-2).top > found.at(-3).top);
  }
});
