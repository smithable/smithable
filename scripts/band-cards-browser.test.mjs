import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { generate } from "../packages/cli/dist/generate.js";

const BANDS = ["none", "muted", "inverse", "primary"];
const fixture = `
import { renderToString } from "react-dom/server";
import { Card } from "./src/components/ui/card";

export const page = renderToString(
  <div data-kit="landing">
    <main>
      {${JSON.stringify(BANDS)}.map((band) => (
        <section key={band} data-band={band === "none" ? undefined : band} data-test={band}>
          <div>
            <Card>Words on a card</Card>
          </div>
        </section>
      ))}
    </main>
  </div>,
);
`;

/** In the page: each card's contrast between its words and its surface, over its section's. */
function measure() {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const painted = (...colors) => {
    context.clearRect(0, 0, 1, 1);
    for (const color of colors) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    }
    const [x, y, z] = [...context.getImageData(0, 0, 1, 1).data].map((v) =>
      v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * x + 0.7152 * y + 0.0722 * z;
  };
  return Object.fromEntries(
    [...document.querySelectorAll("[data-test]")].map((section) => {
      const card = section.firstElementChild.firstElementChild;
      const style = getComputedStyle(card);
      const page = getComputedStyle(document.body).backgroundColor;
      const under = [page, getComputedStyle(section).backgroundColor];
      const paper = painted(...under, style.backgroundColor);
      const ink = painted(...under, style.backgroundColor, style.color);
      const [high, low] = [paper, ink].sort((a, b) => b - a);
      return [section.dataset.test, (high + 0.05) / (low + 0.05)];
    }),
  );
}

// Run after pnpm build. Only browser dependencies are used, so native database scripts are skipped.
test("a card's words can be read on every band", { timeout: 240_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smithable-band-cards-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  writeFileSync(
    join(root, "smithable.yml"),
    "smithable: 0.1\napp: { name: Made up }\npages:\n  home: { route: /, landing: { hero: {} } }\n",
  );
  writeFileSync(
    join(root, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
  );
  const io = { out: (message) => t.diagnostic(message), err: (message) => t.diagnostic(message) };
  assert.equal(await generate(root, io, { tools: false, force: false }), 0);
  execFileSync("pnpm", ["install", "--ignore-scripts"], { cwd: root, timeout: 120_000 });
  writeFileSync(join(root, "fixture.tsx"), fixture);
  const require = createRequire(join(root, "package.json"));
  const { createServer } = await import(pathToFileURL(require.resolve("vite")).href);
  const { default: tailwind } = await import(
    pathToFileURL(require.resolve("@tailwindcss/vite")).href
  );
  const server = await createServer({
    root,
    configFile: false,
    resolve: { tsconfigPaths: true },
    plugins: [tailwind()],
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "warn",
  });
  let browser;
  try {
    await server.listen();
    const { page: html } = await server.ssrLoadModule("/fixture.tsx");
    browser = await chromium.launch();
    const page = await browser.newPage({ reducedMotion: "reduce" });
    await page.route(/\/fixture-page$/, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><link rel="stylesheet" href="/src/styles.css"><body>${html}`,
      }),
    );
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/fixture-page`);
    // The app's theme, then a glass one's card (themes.ts): the page's card, part see-through.
    for (const glass of [false, true])
      for (const mode of ["light", "dark"]) {
        await page.evaluate(
          ([glass, mode]) => {
            const { dataset, style } = document.documentElement;
            dataset.appearance = mode;
            if (glass)
              style.setProperty(
                "--card-surface",
                "color-mix(in oklab, var(--card) 65%, transparent)",
              );
          },
          [glass, mode],
        );
        const read = await page.evaluate(measure);
        t.diagnostic(`${mode}${glass ? ", glass" : ""}: ${JSON.stringify(read)}`);
        assert.deepEqual(Object.keys(read), BANDS);
        for (const [band, ratio] of Object.entries(read))
          assert.ok(ratio >= 4.5, `${band}, ${mode}: ${ratio.toFixed(2)}:1`);
      }
  } finally {
    await browser?.close();
    await server.close();
  }
});
