// The note that the preview's records are samples closes without moving or resizing the preview,
// by its button and by time (T6888). Studio's own preview panel alone, with Studio's styles.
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

const page = `<!doctype html><title>app</title><script>
parent.postMessage({ source: "smithable-preview", type: "ready" }, "*");
</script>`;

test("closing the samples note leaves the preview where it was, at its size", {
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
        const before = await frame.boundingBox();
        if (by === "button")
          await note.getByRole("button", { name: "Dismiss", exact: true }).click();
        else await shown.clock.fastForward(16_000);
        // Gone to the eye, to the keyboard and to a screen reader.
        await note.waitFor({ state: "hidden" });
        assert.equal(await shown.getByRole("button", { name: "Dismiss" }).count(), 0);
        assert.deepEqual(
          await frame.boundingBox(),
          before,
          `${viewport.width} wide, closed by ${by}`,
        );
        // Closed before, it keeps no room: the preview has the whole pane from the start.
        await shown.reload();
        await frame.waitFor();
        assert.ok((await frame.boundingBox()).height > before.height);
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
