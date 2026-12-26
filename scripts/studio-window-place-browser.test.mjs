import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

// A Studio window that was dragged opens where it was left, from the first frame it is seen in
// (T5857). Only the window itself on an empty page: its place on every frame is written down, so
// the answer does not hang on how fast the machine is.
const repo = resolve(import.meta.dirname, "..");
const studio = createRequire(join(repo, "apps/studio/package.json"));
const { build } = await import(pathToFileURL(studio.resolve("vite")).href);

const probe = `
import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { StudioOverlay } from ${JSON.stringify(join(repo, "apps/studio/src/StudioOverlay.tsx"))};

function Page() {
  const [open, setOpen] = useState(false);
  return createElement("main", null,
    createElement("button", { type: "button", onClick: () => setOpen(true) }, "Open"),
    open && createElement(StudioOverlay, { name: "probe", title: "Probe", narrow: false, onClose: () => setOpen(false) },
      createElement("div", { style: { width: 300, height: 200 } }, "What the window holds")));
}
window.places = [];
const watch = () => {
  const window_ = document.querySelector("dialog");
  if (window_?.open) {
    const { left, top } = window_.getBoundingClientRect();
    window.places.push([Math.round(left), Math.round(top)]);
  }
  requestAnimationFrame(watch);
};
requestAnimationFrame(watch);
createRoot(document.getElementById("root")).render(createElement(Page));
`;

test("a window opens where it was left, on its first frame", { timeout: 120_000 }, async () => {
  const root = mkdtempSync(join(tmpdir(), "smithable-window-place-"));
  let browser, server;
  try {
    const entry = join(root, "probe.jsx");
    writeFileSync(entry, probe);
    const built = await build({
      configFile: false,
      root,
      logLevel: "error",
      define: { "process.env.NODE_ENV": '"production"' },
      resolve: {
        alias: Object.fromEntries(
          ["react-dom/client", "react/jsx-runtime", "react-dom", "react"].map((name) => [
            name,
            studio.resolve(name),
          ]),
        ),
      },
      build: { write: false, minify: false, lib: { entry, formats: ["iife"], name: "probe" } },
    });
    const script = [built].flat()[0].output[0].code;
    // Only what the window's classes say of its place; the rest of the look is left out.
    const page_ =
      "<!doctype html><style>dialog{position:fixed;margin:0;right:16px;left:auto;top:96px;bottom:auto}</style><div id=root></div><script src=/probe.js></script>";
    server = createServer((req, res) => {
      const js = req.url === "/probe.js";
      res.writeHead(200, { "content-type": js ? "text/javascript" : "text/html" });
      res.end(js ? script : page_);
    });
    await new Promise((done) => server.listen(0, "127.0.0.1", done));
    browser = await chromium.launch();
    const page = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    const errors = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    const seen = async () => {
      await page.evaluate(() => {
        window.places = [];
      });
      await page.getByRole("button", { name: "Open", exact: true }).click();
      await page.waitForFunction(() => window.places.length > 10);
      const places = await page.evaluate(() => window.places);
      await page.getByRole("button", { name: "Close", exact: true }).click();
      return [...new Set(places.map((place) => place.join()))];
    };
    const [untouched, ...moved] = await seen();
    assert.deepEqual(moved, [], "a window nobody moved stands still");
    assert.equal(untouched.split(",")[1], "96");
    const keep = (place) =>
      page.evaluate(
        (value) => localStorage.setItem("smithable:overlay:probe", JSON.stringify(value)),
        place,
      );
    await keep({ left: 420, top: 310 });
    assert.deepEqual(await seen(), ["420,310"]);
    // One left where the page no longer reaches is brought inside, on its first frame too.
    await keep({ left: 5000, top: 5000 });
    const inside = await seen();
    assert.equal(inside.length, 1, inside.join(" then "));
    const [left, top] = inside[0].split(",").map(Number);
    assert.ok(left > 420 && left < 1200 && top > 310 && top < 800, inside[0]);
    assert.deepEqual(errors, []);
  } finally {
    await browser?.close();
    server?.close();
    rmSync(root, { recursive: true, force: true });
  }
});
