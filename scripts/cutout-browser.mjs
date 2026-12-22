// A licensed cut-out in a split hero, in a real browser (picture-providers.md §4): a synthetic
// transparent picture whose subject touches all four edges, drawn on either side, in light and dark,
// at a phone's and a desktop's width. Whole (contain, nothing cropped), unframed (no border, radius,
// shadow or background), corners that show the page's own surface, inside the viewport, stacked above
// the text on a phone and beside it on a wide screen. A heavy job: run it through heavy-job.sh.
//   SESSION=<role> ~/repos/.session-scripts/heavy-job.sh node scripts/cutout-browser.mjs
// Port: CUTOUT_PORT (9150). Pictures and results: CUTOUT_OUTPUT (a temporary folder).
import assert from "node:assert/strict";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { chromium } from "playwright";
import { YamlEditor } from "../packages/core/dist/index.js";
import { cli, newApp, op, run, serveDev } from "./dev-app.mjs";
import { checkPorts } from "./ports.mjs";

const port = Number(process.env.CUTOUT_PORT ?? 9150);
checkPorts("The cut-out check (CUTOUT_PORT)", [port]);
const output = process.env.CUTOUT_OUTPUT ?? join(tmpdir(), `cutout-evidence-${Date.now()}`);
mkdirSync(output, { recursive: true });
const ASSET = "m_aaaaaaaaaaaaaaaaaaaaaaaaaa";
const WIDTH = 1600;
const HEIGHT = 1067; // 3:2, the hero's picture box

/** A transparent WebP whose opaque diamond touches the middle of every edge. */
async function subject(browser) {
  const page = await browser.newPage();
  const data = await page.evaluate(
    ({ w, h }) => {
      const canvas = Object.assign(document.createElement("canvas"), { width: w, height: h });
      const g = canvas.getContext("2d");
      g.fillStyle = "rgb(230, 40, 40)";
      g.beginPath();
      g.moveTo(w / 2, 0);
      g.lineTo(w, h / 2);
      g.lineTo(w / 2, h);
      g.lineTo(0, h / 2);
      g.closePath();
      g.fill();
      return canvas.toDataURL("image/webp", 1).split(",")[1];
    },
    { w: WIDTH, h: HEIGHT },
  );
  await page.close();
  return Buffer.from(data, "base64");
}

/** The RGBA of points in a PNG, read in a page. */
async function pixels(browser, png, points) {
  const page = await browser.newPage();
  const found = await page.evaluate(
    async ({ b64, points }) => {
      const img = new Image();
      img.src = `data:image/png;base64,${b64}`;
      await img.decode();
      const canvas = Object.assign(document.createElement("canvas"), {
        width: img.width,
        height: img.height,
      });
      const g = canvas.getContext("2d");
      g.drawImage(img, 0, 0);
      return points.map(([x, y]) => [...g.getImageData(x, y, 1, 1).data]);
    },
    { b64: png.toString("base64"), points },
  );
  await page.close();
  return found;
}

const dir = newApp("booking", "cutout");
// An operation asks for a clean tree, so the app's own history is kept up to date.
const save = () => {
  const git = (...args) =>
    run(["git", "-c", "user.name=check", "-c", "user.email=check@example.invalid", ...args], dir);
  if (!git("status", "--porcelain").trim()) return;
  git("add", "-A");
  git("commit", "-qm", "step");
};
const browser = await chromium.launch();
const results = [];
let stop;
try {
  mkdirSync(join(dir, "public/media", ASSET), { recursive: true });
  writeFileSync(join(dir, "public/media", ASSET, `w${WIDTH}.webp`), await subject(browser));
  // The starter's hero is an inset one: a cut-out needs the split layout first.
  op(dir, "setSectionLook", "home", "hero", "layout", "split");
  const path = join(dir, "smithable.content.yml");
  const content = new YamlEditor(readFileSync(path, "utf8"));
  content.set(["pages", "home", "hero", "image"], {
    asset: ASSET,
    alt: "A synthetic subject that touches every edge",
    kind: "photograph",
    library: { provider: "example", style: "vessels", subject: "diamond", cutout: true },
    width: WIDTH,
  });
  writeFileSync(path, content.text);
  // The app's own loader accepts it as it is: a hero, split, no film.
  run(["node", cli, "validate", dir]);
  run(["node", cli, "generate"], dir);
  save();
  stop = await serveDev(dir, port);
  for (const side of ["right", "left"]) {
    op(dir, "setSectionLook", "home", "hero", "image", side);
    run(["node", cli, "generate"], dir);
    save();
    for (const scheme of ["light", "dark"]) {
      for (const width of [390, 1280]) {
        const label = `${side}-${scheme}-${width}`;
        const context = await browser.newContext({
          viewport: { width, height: width < 600 ? 844 : 800 },
          colorScheme: scheme,
        });
        const page = await context.newPage();
        await page.goto(`http://localhost:${port}/`);
        await page.waitForLoadState("networkidle");
        const hero = page.locator("[data-hero][data-cutout]");
        assert.equal(await hero.count(), 1, `${label}: the hero draws the cut-out branch`);
        const img = hero.locator("img");
        await img.evaluate((el) => el.decode());
        const state = await page.evaluate(() => {
          const section = document.querySelector("[data-hero][data-cutout]");
          const el = section.querySelector("img");
          const css = getComputedStyle(el);
          const box = el.getBoundingClientRect();
          const text = section.querySelector("h1").getBoundingClientRect();
          return {
            fit: css.objectFit,
            border: css.borderTopWidth,
            radius: css.borderTopLeftRadius,
            shadow: css.boxShadow,
            background: css.backgroundColor,
            box: { x: box.x, y: box.y, width: box.width, height: box.height },
            text: { x: text.x, y: text.y },
            overflow: document.documentElement.scrollWidth - window.innerWidth,
            natural: [el.naturalWidth, el.naturalHeight],
            layout: section.dataset.layout,
          };
        });
        assert.equal(state.layout, "split", label);
        assert.equal(state.fit, "contain", `${label}: object-fit`);
        assert.equal(state.border, "0px", `${label}: no frame`);
        assert.equal(state.radius, "0px", `${label}: no radius`);
        assert.equal(state.shadow, "none", `${label}: no shadow`);
        assert.equal(state.background, "rgba(0, 0, 0, 0)", `${label}: no backdrop`);
        assert.ok(state.overflow <= 0, `${label}: no sideways scroll (${state.overflow})`);
        assert.ok(
          state.box.x >= 0 && state.box.x + state.box.width <= width,
          `${label}: inside the viewport`,
        );
        assert.ok(
          Math.abs(state.box.width / state.box.height - 1.5) < 0.02,
          `${label}: the picture's reserved 3:2 box`,
        );
        if (width < 600)
          assert.ok(state.box.y < state.text.y, `${label}: stacked above the text on a phone`);
        else if (side === "right")
          assert.ok(state.box.x > state.text.x, `${label}: beside the text, on the right`);
        else assert.ok(state.box.x < state.text.x, `${label}: beside the text, on the left`);
        // Pixels: the subject's tips at the middle of every edge are the subject's whole (so nothing
        // is cropped), and the corners show the same surface as just outside the box (so the
        // picture brings no backdrop).
        await page.evaluate(() => window.scrollTo(0, 0));
        await page.evaluate(async () => {
          document
            .querySelector("[data-hero][data-cutout] img")
            .scrollIntoView({ block: "center" });
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        });
        const at = await img.boundingBox();
        const png = await page.screenshot();
        const x = Math.round(at.x);
        const y = Math.round(at.y);
        const w = Math.round(at.width);
        const h = Math.round(at.height);
        const [top, bottom, left, right, corner, outside] = await pixels(browser, png, [
          [x + (w >> 1), y + 2],
          [x + (w >> 1), y + h - 3],
          [x + 2, y + (h >> 1)],
          [x + w - 3, y + (h >> 1)],
          [x + 2, y + 2],
          [x + 2, Math.max(y - 6, 0)],
        ]);
        const red = ([r, g, b]) => r > 180 && g < 90 && b < 90;
        for (const [name, pixel] of Object.entries({ top, bottom, left, right }))
          assert.ok(red(pixel), `${label}: the subject reaches the ${name} edge (${pixel})`);
        assert.ok(
          corner.every((v, i) => Math.abs(v - outside[i]) <= 3),
          `${label}: the corner shows the page's surface (${corner} against ${outside})`,
        );
        await page.screenshot({ path: join(output, `${label}.png`) });
        results.push({ label, state });
        await context.close();
      }
    }
  }
  writeFileSync(join(output, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
  console.log(`cutout-browser: ${results.length} checks passed; pictures in ${output}`);
} finally {
  await browser.close();
  stop?.();
}
