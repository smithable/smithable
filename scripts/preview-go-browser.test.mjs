// The preview opens the page it is asked for, also when the page it leaves is only now saying where
// it is (T4999): Smith's walk said "This is the customers page" over the start page. Studio's own
// preview panel alone, with pages that report themselves as an app's do; no Studio, no app.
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
import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { Preview } from "./src/shared";

// As App.tsx's walk does it: a chip moves the stop, and the stop's effect asks for its page.
function Studio() {
  const [stop, setStop] = useState(0);
  const [go, setGo] = useState();
  useEffect(() => {
    if (stop) setGo({ path: "/page-" + stop, key: stop });
  }, [stop]);
  return (
    <>
      <button type="button" onClick={() => setStop((n) => n + 1)}>Next</button>
      <Preview url={location.origin + "/app"} version={1} addressHost={null} onShowPage={() => {}} go={go} />
    </>
  );
}
createRoot(document.getElementById("root")).render(<Studio />);
`;

/** A page of the app: it says where it is as it loads, and here again and again, so that one of
 * them always comes just as Studio leaves the page. */
const page = `<!doctype html><title>app</title><script>
const say = (type, more) => parent.postMessage({ source: "smithable-preview", type, ...more }, "*");
const here = () => say("navigated", { path: location.pathname.slice(4) || "/", documentId: "d", navigationId: 1, followContext: 0 });
say("ready");
const channel = new MessageChannel();
channel.port1.onmessage = () => { here(); setTimeout(() => channel.port2.postMessage(0), 1); };
channel.port2.postMessage(0);
</script>`;

test("a page's late word of where it is does not take the preview back to it", {
  timeout: 120_000,
}, async () => {
  // Bundled once, in memory: a dev server reloads the page when it finds one more package.
  const id = join(studio, "preview-go-entry.tsx");
  const { output } = await build({
    root: studio,
    configFile: join(studio, "vite.config.ts"),
    logLevel: "error",
    build: { write: false, minify: false, rolldownOptions: { input: id } },
    plugins: [
      {
        name: "preview-go",
        enforce: "pre",
        resolveId: (source) => (source === id ? id : undefined),
        load: (source) => (source === id ? entry : undefined),
      },
    ],
  });
  const files = new Map(output.map((file) => [`/${file.fileName}`, file.code ?? file.source]));
  const main = output.find((file) => file.isEntry).fileName;
  const server = createServer((req, res) => {
    const path = new URL(req.url, "http://x").pathname;
    const send = (type, body) => res.setHeader("content-type", type).end(body);
    if (path.startsWith("/app/")) return send("text/html", page);
    if (path.startsWith("/api/")) return send("application/json", '{"ok":true}');
    if (files.has(path)) return send("text/javascript", files.get(path));
    send(
      "text/html",
      `<!doctype html><div id="root"></div><script type="module" src="/${main}"></script>`,
    );
  });
  let browser;
  try {
    await new Promise((listening) => server.listen(0, "127.0.0.1", listening));
    browser = await chromium.launch();
    const shown = await browser.newPage();
    shown.on("pageerror", (error) => console.error(String(error)));
    await shown.goto(`http://127.0.0.1:${server.address().port}/`);
    // The page the preview has loaded, after its own time to come: never the frame's src.
    const opens = async (path) => {
      let at;
      for (const until = Date.now() + 5000; Date.now() < until; await shown.waitForTimeout(50)) {
        const element = await shown.$('iframe[title="App preview"]');
        const url = (await element?.contentFrame())?.url() ?? "";
        at = url.startsWith("http") ? new URL(url).pathname : undefined;
        if (at === path) return true;
      }
      wrong.push(`${at}, not ${path}`);
    };
    const wrong = [];
    await opens("/app/");
    for (let stop = 1; stop <= 30; stop++) {
      await shown.getByRole("button", { name: "Next", exact: true }).click();
      await opens(`/app/page-${stop}`);
    }
    assert.deepEqual(wrong, []);
  } finally {
    await browser?.close();
    server.closeAllConnections();
    server.close();
  }
});
