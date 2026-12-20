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

test("an ungrouped phone menu closes on a wide viewport and stays closed when turned back", {
  timeout: 240_000,
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smithable-menu-browser-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  writeFileSync(
    join(root, "smithable.yml"),
    "smithable: 0.1\napp: { name: Workshop }\npages:\n  home:\n    route: /\n    landing: { hero: {} }\n",
  );
  writeFileSync(
    join(root, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
  );
  const io = { out: (message) => t.diagnostic(message), err: (message) => t.diagnostic(message) };
  assert.equal(await generate(root, io, { tools: false, force: false }), 0);
  execFileSync("pnpm", ["install", "--ignore-scripts"], { cwd: root, timeout: 120_000 });
  writeFileSync(
    join(root, "menu.html"),
    '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/menu.tsx"></script>',
  );
  writeFileSync(
    join(root, "menu.tsx"),
    `
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { LandingLayout } from "./src/kit/Landing";
import "./src/styles.css";
const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });
createRoot(document.getElementById("root")).render(
  <RouterContextProvider router={router}>
    <LandingLayout appName="Workshop" header={{ position: "sticky" }} site={{ menu: [{ to: "/", label: "Workshop" }] }}>
      <div>Sample content</div>
    </LandingLayout>
  </RouterContextProvider>,
);
`,
  );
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
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/menu.html`);
    const button = page.locator('button[aria-controls="site-menu"]');
    await button.click();
    assert.equal(await button.getAttribute("aria-expanded"), "true");
    assert.equal(await page.locator("#site-menu").count(), 1);
    await page.setViewportSize({ width: 900, height: 844 });
    await page.waitForFunction(
      () =>
        document
          .querySelector('button[aria-controls="site-menu"]')
          ?.getAttribute("aria-expanded") === "false",
    );
    assert.equal(await page.locator("#site-menu").count(), 0);
    await page.setViewportSize({ width: 390, height: 844 });
    await button.waitFor({ state: "visible" });
    assert.equal(await button.getAttribute("aria-expanded"), "false");
    assert.equal(await page.locator("#site-menu").count(), 0);
  } finally {
    await browser?.close();
    await server.close();
  }
});
