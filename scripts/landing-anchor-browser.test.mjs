import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { generate } from "../packages/cli/dist/generate.js";

const fixture = `
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { LandingLayout } from "./src/kit/Landing";

function makePage(mode) {
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });
  const grouped = mode !== "flat";
  const item = { to: "/", label: "Workshop" };
  return (
    <RouterContextProvider router={router}>
      <LandingLayout
        appName={grouped ? "Windmere Maplewood Works" : "The Windmere Community Workshop for Maplewood and Willowbrook"}
        header={{ position: mode === "scrolling" ? "scrolling" : "sticky" }}
        link={{ to: "/sign-in", label: "Sign in" }}
        site={{ menu: grouped ? [{ label: "Learn", items: [item] }] : [item], hidden: mode === "hidden" ? ["bar"] : [] }}
      >
        <a href="#workshop">Jump to workshop</a>
        <div className="h-screen"></div>
        <section id="workshop" className="min-h-screen">Workshop</section>
      </LandingLayout>
    </RouterContextProvider>
  );
}

export function renderPage(mode) {
  return renderToString(makePage(mode));
}

if (typeof document !== "undefined") {
  hydrateRoot(document.getElementById("root"), makePage(new URLSearchParams(location.search).get("mode")));
}
`;

const phone = { width: 320, height: 720 };

function measure(page) {
  return page.locator("#workshop").evaluate((section) => {
    const header = section
      .closest('[data-kit="landing"]')
      .querySelector('header[data-part="header"]');
    const name = header?.querySelector('[data-part="wordmark"]');
    const range = document.createRange();
    if (name) range.selectNodeContents(name);
    return {
      width: innerWidth,
      height: header?.getBoundingClientRect().height ?? null,
      lines: name ? new Set(Array.from(range.getClientRects(), (rect) => rect.bottom)).size : 0,
      margin: Number.parseFloat(getComputedStyle(section).scrollMarginTop),
      edge: header?.getBoundingClientRect().bottom ?? null,
      top: section.getBoundingClientRect().top,
    };
  });
}

function settled(page) {
  return page.evaluate(
    () => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))),
  );
}

// Run after pnpm build. Only browser dependencies are used, so native database scripts are skipped.
test("Landing anchors follow the sticky header's border box", { timeout: 240_000 }, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smithable-anchor-browser-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  writeFileSync(
    join(root, "smithable.yml"),
    `smithable: 0.1
app: { name: Windmere Maplewood Works }
pages:
  home:
    route: /
    landing: { hero: {} }
`,
  );
  writeFileSync(
    join(root, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
  );
  const io = { out: (message) => t.diagnostic(message), err: (message) => t.diagnostic(message) };
  assert.equal(await generate(root, io, { tools: false, force: false }), 0);
  execFileSync("pnpm", ["install", "--ignore-scripts"], {
    cwd: root,
    timeout: 120_000,
  });
  copyFileSync(
    join(root, "node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2"),
    join(root, "public/late-wordmark.woff2"),
  );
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
    // Its dependencies are found before the first page: found while it loads, they are bundled twice,
    // and a page with both copies of React is emptied.
    optimizeDeps: { entries: ["fixture.tsx"] },
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "warn",
  });
  let browser;
  try {
    await server.listen();
    const base = `http://127.0.0.1:${server.httpServer.address().port}`;
    const { renderPage } = await server.ssrLoadModule("/fixture.tsx");
    browser = await chromium.launch();
    const open = async (mode, javaScriptEnabled = true) => {
      const page = await browser.newPage({
        viewport: phone,
        javaScriptEnabled,
        reducedMotion: "reduce",
      });
      await page.route(/\/fixture-page\?/, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
            <link rel="stylesheet" href="/src/styles.css">
            <style>@media (max-width: 767px) { [data-part="wordmark"] { max-width: 8rem; } }</style>
            <div id="root">${renderPage(mode)}</div>
            <script type="module" src="/fixture.tsx"></script>`,
        }),
      );
      await page.goto(`${base}/fixture-page?mode=${mode}`);
      if (javaScriptEnabled) {
        await page.evaluate(() => document.fonts.ready);
        await settled(page);
      }
      return page;
    };
    const closeEnough = (a, b) => Math.abs(a - b) < 1;
    const page = await open("grouped");
    const narrow = await measure(page);
    t.diagnostic(`Phone: ${JSON.stringify(narrow)}`);
    // The grouped header keeps the name on one line, shrunk or cut short (T4057).
    assert.equal(narrow.lines, 1);
    assert.ok(narrow.height > 80);
    await page.getByRole("link", { name: "Jump to workshop" }).click();
    await settled(page);
    const jumped = await measure(page);
    assert.ok(jumped.top >= jumped.edge - 0.5, `Anchor jump: ${JSON.stringify(jumped)}`);
    assert.ok(closeEnough(jumped.margin, jumped.height));

    await page.setViewportSize({ width: 1440, height: phone.height });
    await settled(page);
    const wide = await measure(page);
    t.diagnostic(`Wide: ${JSON.stringify(wide)}`);
    assert.equal(wide.lines, 1);
    assert.ok(wide.height < narrow.height && closeEnough(wide.margin, wide.height));

    const flat = await open("flat");
    const closed = await measure(flat);
    await flat.getByRole("button", { name: "Menu" }).click();
    await flat.locator("#site-menu").waitFor();
    await settled(flat);
    const opened = await measure(flat);
    t.diagnostic(`Menu closed: ${JSON.stringify(closed)}. Menu open: ${JSON.stringify(opened)}`);
    assert.ok(opened.height > closed.height);
    assert.equal(opened.margin, closed.margin);
    assert.ok(closeEnough(closed.margin, closed.height));

    await flat.getByRole("button", { name: "Menu" }).click();
    await flat.locator('[data-part="wordmark"]').evaluate(async (name) => {
      const font = new FontFace("Late wordmark", "url(/late-wordmark.woff2)", {
        sizeAdjust: "180%",
      });
      document.fonts.add(font);
      name.style.fontFamily = `"Late wordmark", ${getComputedStyle(name).fontFamily}`;
      await font.load();
    });
    await settled(flat);
    const lateFont = await measure(flat);
    t.diagnostic(`Late font, same phone width: ${JSON.stringify(lateFont)}`);
    assert.ok(lateFont.height !== closed.height && closeEnough(lateFont.margin, lateFont.height));

    for (const [mode, js, margin] of [
      ["grouped", false, 80],
      ["scrolling", true, 0],
      ["hidden", true, 0],
    ]) {
      const other = await open(mode, js);
      const actual = await measure(other);
      t.diagnostic(`${mode}, JavaScript ${js}: ${JSON.stringify(actual)}`);
      assert.equal(actual.margin, margin);
      assert.equal(actual.height === null, mode === "hidden");
      await other.close();
    }
  } finally {
    await browser?.close();
    await server.close();
  }
});
