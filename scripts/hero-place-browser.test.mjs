// Where a photo or cover hero's words stand, in a real app and a real browser (the kit's
// HeroPlace.tsx): over the picture within the bounds, or above it on the page, from the first paint.
import assert from "node:assert/strict";
import { copyFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { newApp, repo, serveDev } from "./dev-app.mjs";
import { heroUnreadable } from "./hero-contrast.mjs";

const port = Number(process.env.HERO_PLACE_PORT ?? 9320);
/** One black picture of 16 by 8. */
const BLACK = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAABAAAAAICAIAAAB/FOjAAAAACXBIWXMAAAABAAAAAQBPJcTWAAAADklEQVR4nGNgGAWDAQAAAYgAAfJhrFEAAAAASUVORK5CYII=",
  "base64",
);
const base = `http://localhost:${port}`;

// The start page draws the hero its address asks for, /?c=photo-over-long, and then what
// window.show is given.
const page = `
import { createFileRoute } from "@tanstack/react-router";
import { Star } from "lucide-react";
import { useEffect, useState } from "react";
import { Film } from "#/kit/Film";
import { Hero, LandingLayout } from "#/kit/Landing";
export const Route = createFileRoute("/")({ component: Case });
const long = "Buchhaltung, Lohnabrechnung und Jahresabschluss für inhabergeführte Unternehmen im gesamten Donaudampfschifffahrtsgebiet";
const image = { src: "/images/hero/conference-room-p.webp?v=2815c2869815d216", alt: "A room", kind: "photograph", generated: true } as const;
function Case() {
  const [shown, show] = useState(String((Route.useSearch() as { c?: string }).c ?? "photo"));
  useEffect(() => void Object.assign(window, { show }), []);
  const parts = shown.split("-");
  const has = (part: string) => parts.includes(part);
  const layout = (["photo", "cover", "centered"] as const).find(has) ?? "photo";
  const overlay = (["brand", "dark", "paper"] as const).find(has);
  const over = overlay ?? (layout === "cover" ? "brand" : "dark");
  const position = has("scrolling") ? ("scrolling" as const) : undefined;
  const appName = has("wordy") ? Array(6).fill("Northbay Bookkeeping and Annual Accounts").join(" ") : "Northbay";
  const shortcuts = [{ to: "/" as const, label: "Rooms", icon: Star }, { to: "/sign-in" as const, label: "People", icon: Star }];
  return (
    <LandingLayout appName={appName} link={{ to: "/sign-in", label: "Sign in" }} {...(has("over") ? { header: { over, position } } : {})}>
      <Hero
        layout={layout}
        overlay={overlay}
        height={(["full", "auto"] as const).find(has)}
        focal={has("left") ? "left" : undefined}
        eyebrow={has("eyebrow") ? "For small companies" : undefined}
        title={has("long") ? long : has("short") ? "Rooms" : "Your numbers in order, every month"}
        logoMark={has("logo") ? "/images/slow-logo.svg" : undefined}
        film={has("film") ? (framed) => <Film src="/films/test.webm" framed={framed} generated={has("made")} /> : undefined}
        subtitle={has("short") ? undefined : has("long") ? long + ". " + long : "Bookkeeping, payroll and annual accounts for owner-run companies, with advice when a decision depends on the numbers."}
        link={{ to: "/", hash: "a", label: "Contact us" }}
        secondLink={{ to: "/", hash: "b", label: "Our people" }}
        image={has("none") ? undefined : has("missing") ? { ...image, src: "/images/missing.webp" } : image}
        more={!has("still")}
        shortcuts={has("icons") ? shortcuts : undefined}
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
  for (const file of ["Film.tsx", "Movement.tsx"])
    copyFileSync(
      join(repo, "packages/adapter-tanstack/templates/src/kit", file),
      join(dir, "src/kit", file),
    );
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
});

test("without scripts the words stand above a picture within its bounds, at every width", async (t) => {
  for (const name of ["photo-over", "cover-over", "photo-long-over", "cover-long"])
    for (const width of [390, 1024, 1440]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        javaScriptEnabled: false,
      });
      t.after(() => context.close());
      const tab = await context.newPage();
      await tab.goto(`${base}/?c=${name}`);
      const at = await tab.evaluate(read);
      check(`${name} at ${width}, no scripts`, at, { width, height: 900, above: true });
      // The header is on a surface of its own, with nothing of the hero's under its words.
      const header = await tab.evaluate(() => {
        const bar = document.querySelector("[data-part='header']");
        const card = document.body.appendChild(document.createElement("div"));
        card.style.cssText = "background: var(--card); color: var(--card-foreground)";
        const colors = (e) => [getComputedStyle(e).backgroundColor, getComputedStyle(e).color];
        const strip = bar.querySelector(":scope > [aria-hidden]");
        return { bar: colors(bar), card: colors(card), strip: !!strip?.checkVisibility() };
      });
      assert.equal(header.strip, false, name);
      assert.equal(header.bar[0], header.card[0], name);
      if (name.includes("over")) assert.equal(header.bar[1], header.card[1], name);
    }
});

test("a header of many lines never covers the words, and scrolling moves nothing", async (t) => {
  for (const name of ["photo-over-wordy", "cover-over-wordy", "photo-over-wordy-scrolling"])
    for (const width of [390, 1024])
      for (const javaScriptEnabled of [true, false]) {
        const tab = await open(t, name, width, 768, { javaScriptEnabled });
        if (javaScriptEnabled) await tab.waitForLoadState("networkidle");
        const at = `${name} at ${width}, ${javaScriptEnabled ? "with" : "without"} scripts`;
        const before = await tab.evaluate(read);
        const lines = await tab.locator("[data-part='wordmark']").evaluate((e) => {
          return e.offsetHeight / Number.parseFloat(getComputedStyle(e).lineHeight);
        });
        assert.ok(lines >= 2, `${at}: the name takes ${lines} lines`);
        assert.ok(
          before.words.y >= before.bar,
          `${at}: words at ${before.words.y}, under ${before.bar}`,
        );
        // A little, past the whole hero, and back.
        for (const top of [200, 100_000, 0]) {
          await tab.evaluate((y) => window.scrollTo({ top: y, behavior: "instant" }), top);
          // The header changes its colors once the hero has gone under it, never its place.
          if (javaScriptEnabled)
            await tab.waitForFunction(
              () =>
                document.querySelector("[data-part='header']").hasAttribute("data-over") ===
                document.querySelector("[data-hero]").getBoundingClientRect().bottom > 72,
            );
          const now = await tab.evaluate(read);
          assert.deepEqual([now.words, now.hero], [before.words, before.hero], `${at}, at ${top}`);
        }
        await tab.close();
      }
});

test("shortcuts or the arrow added and taken away place the words as on a new page", async (t) => {
  const tab = await open(t, "photo-over", 1440, 900);
  await tab.waitForLoadState("networkidle");
  await tab.evaluate(() => {
    window.first = document.querySelector("[data-hero]");
  });
  const placed = () => {
    const hero = document.querySelector("[data-hero]");
    return [hero.hasAttribute("data-above"), hero.style.getPropertyValue("--hero-top")];
  };
  // Shortcuts alone, then the arrow alone, each added or taken away.
  for (const name of ["photo-over-icons", "photo-over", "photo-over-still", "photo-over"]) {
    await tab.evaluate((c) => window.show(c), name);
    await tab.evaluate(
      () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
    );
    assert.ok(await tab.evaluate(() => window.first === document.querySelector("[data-hero]")));
    const fresh = await open(t, name, 1440, 900);
    await fresh.waitForLoadState("networkidle");
    const [changed, made] = await Promise.all([tab.evaluate(placed), fresh.evaluate(placed)]);
    assert.deepEqual(changed, made, name);
    await fresh.close();
  }
});

test("a logo for a title has its room before it loads, so nothing moves when it does", async (t) => {
  // Wide, tall and small; the second window has room for the words only without the logo.
  for (const [w, h] of [
    [600, 300],
    [200, 400],
    [48, 48],
  ])
    for (const [width, height] of [
      [1440, 900],
      [1440, 640],
      [390, 844],
    ]) {
      const context = await browser.newContext({ viewport: { width, height } });
      t.after(() => context.close());
      const tab = await context.newPage();
      const { promise: held, resolve: release } = Promise.withResolvers();
      await tab.route("**/images/slow-logo.svg", async (route) => {
        await held;
        await route.fulfill({
          contentType: "image/svg+xml",
          body: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}"><rect width="${w}" height="${h}"/></svg>`,
        });
      });
      await tab.goto(`${base}/?c=photo-logo-over`, { waitUntil: "commit" });
      await tab.waitForFunction(() => window.show);
      await tab.evaluate(() => document.fonts.ready);
      const logo = tab.locator("h1 img");
      assert.equal(await logo.evaluate((e) => e.naturalWidth), 0, "the logo is still held back");
      const before = await tab.evaluate(read);
      release();
      await logo.evaluate((e) => e.decode());
      await tab.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      const after = await tab.evaluate(read);
      const name = `a logo of ${w} by ${h} at ${width}x${height}`;
      for (const part of ["above", "hero", "words", "picture"])
        assert.deepEqual(after[part], before[part], `${name}: ${part}`);
      check(name, after, { width, height, above: height !== 900 });
    }
});

test("a hero given a height keeps nothing of its place, and photo to cover is placed anew", async (t) => {
  const left = () => {
    const hero = document.querySelector("[data-hero]");
    return [hero.dataset.layout, hero.hasAttribute("data-above"), hero.style.cssText];
  };
  for (const [width, height] of [
    [1440, 900],
    [1440, 560],
    [390, 844],
  ]) {
    const tab = await open(t, "photo-over", width, height);
    await tab.waitForLoadState("networkidle");
    // In the same section all along: a new one would have nothing to leave behind.
    await tab.evaluate(() => {
      window.first = document.querySelector("[data-hero]");
    });
    const show = async (name) => {
      await tab.evaluate((c) => window.show(c), name);
      await tab.evaluate(
        () => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))),
      );
      assert.ok(await tab.evaluate(() => window.first === document.querySelector("[data-hero]")));
    };
    for (const name of ["cover-over", "photo-over", "photo-full-over", "cover-over"]) {
      await show(name);
      if (name.includes("full"))
        assert.deepEqual(await tab.evaluate(left), ["photo", false, ""], `${width}x${height}`);
      const fresh = await open(t, name, width, height);
      const [changed, made] = await Promise.all([tab.evaluate(read), fresh.evaluate(read)]);
      assert.deepEqual(changed, made, `${name} at ${width}x${height}`);
    }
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

/** A second of film, made by the browser itself. */
async function film() {
  const tab = await browser.newPage();
  const bytes = await tab.evaluate(async () => {
    const canvas = Object.assign(document.createElement("canvas"), { width: 64, height: 32 });
    const draw = canvas.getContext("2d");
    const recorder = new MediaRecorder(canvas.captureStream(25), { mimeType: "video/webm" });
    const chunks = [];
    recorder.ondataavailable = (e) => chunks.push(e.data);
    const stopped = new Promise((done) => {
      recorder.onstop = done;
    });
    recorder.start();
    for (let i = 0; i < 25; i++) {
      draw.fillStyle = `rgb(0 0 ${i * 10})`;
      draw.fillRect(0, 0, 64, 32);
      await new Promise((done) => setTimeout(done, 40));
    }
    recorder.stop();
    await stopped;
    return [...new Uint8Array(await new Blob(chunks).arrayBuffer())];
  });
  await tab.close();
  return Buffer.from(bytes);
}

test("a film's pause button comes after the hero's own for the keyboard, down the page", async (t) => {
  const body = await film();
  for (const name of ["photo-over-film", "cover-over-film"])
    for (const [width, height] of [
      [1440, 900],
      [1440, 560],
      [390, 844],
    ]) {
      const context = await browser.newContext({ viewport: { width, height } });
      t.after(() => context.close());
      const tab = await context.newPage();
      await tab.route("**/films/test.webm", (route) =>
        route.fulfill({ contentType: "video/webm", body }),
      );
      await tab.goto(`${base}/?c=${name}`, { waitUntil: "networkidle" });
      const pause = tab.locator("[data-part='film-pause']");
      // It plays only in view: under the words on a small window.
      await tab.locator("[data-part='film']").scrollIntoViewIfNeeded();
      await pause.waitFor();
      // The film is over the picture and under the wash and the words.
      const layers = await tab.evaluate(() =>
        ["img.object-cover", "video", "[data-wash]"].map((s) => {
          const e = document.querySelector(`[data-hero] ${s}`);
          return e && Number(getComputedStyle(e).zIndex);
        }),
      );
      assert.ok(layers[0] < layers[1] && layers[1] < (layers[2] ?? 0), `${name}: ${layers}`);
      await tab.locator("[data-part='hero-text'] a").first().focus();
      const found = [];
      for (let i = 0; i < 4; i++) {
        found.push(
          await tab.evaluate(() => {
            const e = document.activeElement;
            const { top } = e.getBoundingClientRect();
            return { name: e.getAttribute("aria-label") ?? e.textContent.trim(), y: top + scrollY };
          }),
        );
        await tab.keyboard.press("Tab");
      }
      const at = `${name} at ${width}x${height}`;
      const label = await pause.getAttribute("aria-label");
      const upTo = found.slice(0, found.findIndex((f) => f.name === label) + 1);
      assert.deepEqual(
        upTo.map((f) => f.name).filter((n) => n !== "More below"),
        ["Contact us", "Our people", label],
        at,
      );
      for (const [i, { y }] of upTo.entries())
        assert.ok(i === 0 || y >= upTo[i - 1].y - 1, `${at}: ${upTo[i].name} jumps up`);
    }
});

test("the film stops at a third and stays paused after a trip down the page", async (t) => {
  const body = await film();
  for (const width of [1440, 320]) {
    const tab = await browser.newPage({ viewport: { width, height: 900 } });
    t.after(() => tab.close());
    await tab.route("**/films/test.webm", (route) =>
      route.fulfill({ contentType: "video/webm", body }),
    );
    await tab.goto(`${base}/?c=photo-over-film`, { waitUntil: "networkidle" });
    const video = tab.locator("[data-part='film']");
    const button = tab.locator("[data-part='film-pause']");
    await video.scrollIntoViewIfNeeded();
    await button.waitFor();
    const scroll = async (fraction) => {
      await video.evaluate((v, fraction) => {
        const { bottom, height } = v.getBoundingClientRect();
        window.scrollBy({ top: bottom - height * fraction, behavior: "instant" });
      }, fraction);
    };
    const paused = (value) =>
      tab.waitForFunction((value) => document.querySelector("video")?.paused === value, value, {
        timeout: 5000,
      });
    await scroll(0.32);
    await paused(true);
    await scroll(0.34);
    await paused(false);
    await video.scrollIntoViewIfNeeded();
    await button.click();
    await paused(true);
    assert.equal(await button.getAttribute("aria-label"), "Play the film");
    await scroll(0);
    await video.scrollIntoViewIfNeeded();
    await tab.waitForTimeout(250);
    assert.ok(await video.evaluate((v) => v.paused));
    await button.click();
    await paused(false);
  }
});

test("a click or tap on the film stops and starts it, and its button shows for the keyboard alone", async (t) => {
  const body = await film();
  for (const [width, hasTouch] of [
    [1440, false],
    [320, true],
  ]) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, hasTouch });
    t.after(() => context.close());
    const tab = await context.newPage();
    await tab.route("**/films/test.webm", (route) =>
      route.fulfill({ contentType: "video/webm", body }),
    );
    await tab.goto(`${base}/?c=photo-over-film`, { waitUntil: "networkidle" });
    const video = tab.locator("[data-part='film']");
    const button = tab.locator("[data-part='film-pause']");
    await video.scrollIntoViewIfNeeded();
    await button.waitFor();
    const paused = (value) =>
      tab.waitForFunction((value) => document.querySelector("video")?.paused === value, value, {
        timeout: 5000,
      });
    const holds = async (value, why) => {
      await tab.waitForTimeout(200);
      assert.equal(await video.evaluate((v) => v.paused), value, `${why} at ${width}`);
    };
    const unseen = async () =>
      assert.equal(await button.evaluate((b) => getComputedStyle(b).opacity), "0", `${width}`);
    const box = await video.boundingBox();
    // Clear of the words, which stand to the left over a wide picture.
    const at = [box.x + box.width * 0.8, box.y + box.height * 0.6];
    const press = () => (hasTouch ? tab.touchscreen.tap(...at) : tab.mouse.click(...at));
    await paused(false);
    await unseen();
    await press();
    await paused(true);
    await unseen();
    await press();
    await paused(false);
    if (hasTouch) {
      // A swipe that begins on the film scrolls the page.
      const from = await tab.evaluate(() => scrollY);
      const session = await context.newCDPSession(tab);
      const touch = (type, ...touchPoints) =>
        session.send("Input.dispatchTouchEvent", { type, touchPoints });
      const [x, y] = at;
      await touch("touchStart", { x, y });
      for (let up = 20; up <= 200; up += 20) await touch("touchMove", { x, y: y - up });
      await touch("touchEnd");
      await tab.waitForFunction((from) => scrollY > from + 100, from, { timeout: 5000 });
      await holds(false, "a swipe");
    } else {
      await tab.locator("[data-part='hero-text'] a").first().click();
      await tab.waitForURL(/#a$/);
      await holds(false, "a link over the film");
      // Marking the title, and the click that takes the marking away.
      const title = await tab.locator("h1").boundingBox();
      await tab.mouse.move(title.x + 4, title.y + 20);
      await tab.mouse.down();
      await tab.mouse.move(title.x + 200, title.y + 20, { steps: 5 });
      await tab.mouse.up();
      assert.notEqual(await tab.evaluate(() => String(getSelection())), "");
      await holds(false, "marking the title");
      await press();
      await holds(false, "taking the marking away");
      await press();
      await paused(true);
      await press();
      await paused(false);
    }
    await tab.locator("[data-part='hero-text'] a").last().focus();
    for (let i = 0; i < 4 && !(await button.evaluate((b) => b === document.activeElement)); i++)
      await tab.keyboard.press("Tab");
    assert.equal(await button.evaluate((b) => getComputedStyle(b).opacity), "1", `${width}`);
    const { width: wide, height: high } = await button.boundingBox();
    assert.ok(wide >= 24 && high >= 24, `a button of ${wide} by ${high}`);
    if (process.env.HERO_SHOTS)
      await tab.screenshot({ path: `${process.env.HERO_SHOTS}/focus-${width}.png` });
    await tab.keyboard.press("Enter");
    await paused(true);
    await tab.keyboard.press("Enter");
    await paused(false);
    if (process.env.HERO_SHOTS) {
      await button.evaluate((b) => b.blur());
      await tab.screenshot({ path: `${process.env.HERO_SHOTS}/plays-${width}.png` });
    }
  }
});

test("a film's AI mark stands in the corner, and its button beside it, never on it", async (t) => {
  const body = await film();
  for (const name of ["photo-over-film-made", "cover-over-film-made"])
    for (const width of [1440, 320]) {
      const context = await browser.newContext({ viewport: { width, height: 900 } });
      t.after(() => context.close());
      const tab = await context.newPage();
      await tab.route("**/films/test.webm", (route) =>
        route.fulfill({ contentType: "video/webm", body }),
      );
      await tab.goto(`${base}/?c=${name}`, { waitUntil: "networkidle" });
      await tab.locator("[data-part='film']").scrollIntoViewIfNeeded();
      const button = tab.locator("[data-part='film-pause']");
      await button.waitFor();
      const mark = tab.locator("[data-part='ai-mark']:visible");
      for (const state of ["plays", "stopped"]) {
        assert.equal(await mark.count(), 1, `${name} at ${width}, ${state}`);
        const [at, by] = [await mark.boundingBox(), await button.boundingBox()];
        assert.equal(Math.round(width - at.x - at.width), 8, `${name} at ${width}, ${state}`);
        const apart =
          by.x + by.width + 4 <= at.x || by.y >= at.y + at.height || by.y + by.height <= at.y;
        assert.ok(apart, `${name} at ${width}, ${state}: ${JSON.stringify([at, by])}`);
        // Nor on the hero's links, the one down the page among them; its ring is 4 px.
        const under = await button.evaluate((e) => {
          const b = e.getBoundingClientRect();
          return [...e.closest("[data-hero]").querySelectorAll("a")]
            .filter((a) => {
              const r = a.getBoundingClientRect();
              const beside = r.right <= b.left - 4 || r.left >= b.right + 4;
              return r.width && !beside && r.bottom > b.top - 4 && r.top < b.bottom + 4;
            })
            .map((a) => a.getAttribute("aria-label") ?? a.textContent);
        });
        assert.deepEqual(under, [], `${name} at ${width}, ${state}`);
        await button.focus();
        if (process.env.HERO_SHOTS)
          await tab.screenshot({
            path: `${process.env.HERO_SHOTS}/mark-${name}-${width}-${state}.png`,
          });
        await tab.keyboard.press("Enter");
        await tab.waitForFunction(
          (stopped) => document.querySelector("video")?.paused === stopped,
          state === "plays",
        );
      }
    }
});
