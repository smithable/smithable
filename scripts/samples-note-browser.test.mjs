// The note that the preview's records are samples lies over the preview and takes no room from it:
// shown, closed by its button or by time, and after a reload (T6888). Studio's own preview panel
// alone, with Studio's styles.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { join, resolve } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";

const studio = resolve(import.meta.dirname, "../apps/studio");
// Vite is Studio's own, not the repository's.
const { build } = await import(
  pathToFileURL(createRequire(join(studio, "package.json")).resolve("vite"))
);

const entry = `
import { createRoot } from "react-dom/client";
import "./src/styles.css";
import { Preview } from "./src/shared";

createRoot(document.getElementById("root")).render(
  <div style={{ height: "100dvh", display: "flex", flexDirection: "column" }}>
    <Preview url={location.origin + "/app"} version={1} addressHost={null} onShowPage={() => {}} />
  </div>,
);
`;

const page = `<!doctype html><title>app</title><body style="margin:0;height:100vh"><script>
addEventListener("click", (e) => { document.title = "clicked " + Math.round(e.clientY); });
// As a real app's page does: Studio lets no one click in the preview before this answer.
addEventListener("message", (e) => {
  if (e.data?.type !== "smithable:select-mode") return;
  parent.postMessage({ source: "smithable-preview", type: "select-mode-applied", request: e.data.request }, "*");
});
parent.postMessage({ source: "smithable-preview", type: "ready" }, "*");
</script>`;

test("the samples note takes no room from the preview", {
  timeout: 120_000,
}, async () => {
  const id = join(studio, "samples-note-entry.tsx");
  const { output } = await build({
    root: studio,
    configFile: join(studio, "vite.config.ts"),
    logLevel: "error",
    build: { write: false, minify: false, rolldownOptions: { input: id } },
    plugins: [
      {
        name: "samples-note",
        enforce: "pre",
        resolveId: (source) => (source === id ? id : undefined),
        load: (source) => (source === id ? entry : undefined),
      },
    ],
  });
  const files = new Map(output.map((file) => [`/${file.fileName}`, file.code ?? file.source]));
  const main = output.find((file) => file.isEntry).fileName;
  const style = output.find((file) => file.fileName.endsWith(".css")).fileName;
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    const send = (type, body) => res.setHeader("content-type", type).end(body);
    if (path.startsWith("/app/")) return send("text/html", page);
    if (path.startsWith("/api/")) return send("application/json", '{"ok":true}');
    if (files.has(path))
      return send(path.endsWith(".css") ? "text/css" : "text/javascript", files.get(path));
    send(
      "text/html",
      `<!doctype html><meta name="viewport" content="width=device-width"><link rel="stylesheet" href="/${style}"><div id="root"></div><script type="module" src="/${main}"></script>`,
    );
  });
  let browser;
  try {
    await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
    browser = await chromium.launch();
    for (const viewport of [
      { width: 1440, height: 900 },
      { width: 1024, height: 768 },
      { width: 390, height: 844 },
    ]) {
      for (const by of ["button", "time"]) {
        const context = await browser.newContext({ viewport });
        const shown = await context.newPage();
        await shown.clock.install();
        await shown.goto(`http://127.0.0.1:${server.address().port}/`);
        const frame = shown.locator('iframe[title="App preview"]');
        await frame.waitFor();
        const note = shown.getByRole("note");
        await note.waitFor();
        const during = await frame.boundingBox();
        const over = await note.boundingBox();
        assert.equal(over.y, during.y, "over the preview's top edge");
        if (viewport.width < 640) {
          const text = note.locator("p:visible");
          const lines = await text.evaluate(
            (p) =>
              p.getBoundingClientRect().height / Number.parseFloat(getComputedStyle(p).lineHeight),
          );
          assert.ok(lines <= 2, `${lines} lines on a phone`);
        }
        // A click in the preview just under the note reaches the app.
        const under = Math.round(over.height) + 10;
        await shown.locator('iframe[title="App preview"]:not([inert])').waitFor();
        await shown.mouse.click(during.x + 40, during.y + under);
        await shown.frameLocator('iframe[title="App preview"]').locator("body").waitFor();
        await shown.waitForFunction(
          (title) =>
            document.querySelector('iframe[title="App preview"]').contentDocument.title === title,
          `clicked ${under}`,
        );
        if (by === "button")
          await note.getByRole("button", { name: "Dismiss", exact: true }).click();
        else await shown.clock.fastForward(16_000);
        // Nothing is left for the eye, the keyboard or a screen reader.
        await note.waitFor({ state: "detached" });
        assert.equal(await shown.getByRole("button", { name: "Dismiss" }).count(), 0);
        const after = await frame.boundingBox();
        assert.deepEqual(after, during, `${viewport.width} wide, closed by ${by}`);
        await shown.reload();
        await frame.waitFor();
        assert.deepEqual(
          await frame.boundingBox(),
          during,
          `${viewport.width} wide, after a reload`,
        );
        assert.equal(await shown.locator('[role="note"]').count(), 0);
        await context.close();
      }
    }
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});
