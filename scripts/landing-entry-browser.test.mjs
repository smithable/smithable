import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { chromium } from "playwright";

const kitCss = readFileSync(
  new URL("../packages/adapter-tanstack/templates/src/styles.css", import.meta.url),
  "utf8",
).replace(/^@import .*;$/gm, "");

const fixture = `
<style>
  :root {
    --landing-motion: kit-enter;
    --landing-draw: kit-draw;
    --landing-finish: kit-finish-entry;
  }
  @media (prefers-reduced-motion: reduce) {
    :root {
      --landing-motion: none;
      --landing-draw: none;
      --landing-finish: none;
    }
  }
  body { margin: 0; }
  [data-kit="section"] { height: 300px; }
  p { margin: 0; line-height: 24px; }
  hr { margin: 0; border: 0; height: 1px; background: black; }
  footer { height: 84px; }
</style>
<div data-kit="landing">
  <main>
    <div style="height: 1100px"></div>
    <section data-kit="section">
      <p id="early-text">A single line</p>
      <hr id="early-rule">
    </section>
    <section data-kit="section">
      <p>First line</p>
      <p>Second line</p>
      <p>Third line</p>
      <p id="late-text">A late single line</p>
      <hr id="late-rule">
    </section>
  </main>
  <footer></footer>
</div>`;

async function measure(page, scrollY) {
  return page.evaluate(async (top) => {
    window.scrollTo(0, top);
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    const paragraph = (id) => {
      const { transform, opacity } = getComputedStyle(document.getElementById(id));
      const matrix = new DOMMatrixReadOnly(transform === "none" ? undefined : transform);
      return { rise: matrix.m42, tilt: matrix.m23, opacity: Number(opacity) };
    };
    const rule = (id) => {
      const { scale } = getComputedStyle(document.getElementById(id));
      return scale === "none" ? 1 : Number.parseFloat(scale);
    };
    return {
      earlyText: paragraph("early-text"),
      lateText: paragraph("late-text"),
      earlyRule: rule("early-rule"),
      lateRule: rule("late-rule"),
    };
  }, scrollY);
}

function assertFlat(state) {
  assert.ok(Math.abs(state.lateText.rise) < 0.001, "Late text sits in its final position");
  assert.ok(Math.abs(state.lateText.tilt) < 0.001, "Late text has no tilt");
  assert.equal(state.lateText.opacity, 1);
  assert.equal(state.lateRule, 1, "The late rule is fully drawn");
}

test("landing entries settle at the end and stay scroll-linked", async () => {
  const browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    await page.setContent(fixture);
    await page.addStyleTag({ content: kitCss });

    // A one-line item and a 1px rule still take time to enter well before the footer.
    for (const pos of [350, 425]) {
      const early = await measure(page, pos);
      assert.ok(early.earlyText.rise > 0 && early.earlyText.tilt > 0);
      assert.ok(early.earlyRule > 0 && early.earlyRule < 1);
    }

    assertFlat(await measure(page, 10000));
    const max = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
    const reverse = await measure(page, max - 100);
    assert.ok(reverse.lateText.rise > 0 && reverse.lateText.tilt > 0);
    assert.ok(reverse.lateRule > 0 && reverse.lateRule < 1);
    assertFlat(await measure(page, 10000));

    await page.setViewportSize({ width: 390, height: 680 });
    assertFlat(await measure(page, 10000));
    const phoneMax = await page.evaluate(
      () => document.scrollingElement.scrollHeight - innerHeight,
    );
    const phoneReverse = await measure(page, phoneMax - 140);
    assert.ok(phoneReverse.lateText.rise > 0 && phoneReverse.lateText.tilt > 0);

    await page.emulateMedia({ reducedMotion: "reduce" });
    assertFlat(await measure(page, phoneMax - 140));

    await page.emulateMedia({ media: "print", reducedMotion: "no-preference" });
    assertFlat(await measure(page, phoneMax - 140));

    await page.emulateMedia({ media: "screen" });
    await page.setViewportSize({ width: 390, height: 2000 });
    assert.equal(await page.evaluate(() => document.scrollingElement.scrollHeight), 2000);
    assertFlat(await measure(page, 0));
  } finally {
    await browser.close();
  }
});
