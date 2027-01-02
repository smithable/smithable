import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { generate } from "../packages/cli/dist/generate.js";

// What only a browser can measure of the kit's look (T5485): an action's dialog opened from a row
// of a list and the room in its form, a chart's bars beside each other, and the cells of a record's document.
const fixture = `
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { createRoot } from "react-dom/client";
import { z } from "zod";
import { ActionButton } from "./src/kit/ActionButton";
import { BarChart } from "./src/kit/Dashboard";
import { RecordDocument } from "./src/kit/Document";
import { ModelTable } from "./src/kit/ModelTable";

const app = { name: "Windmere", locale: "en", currency: "EUR", timeZone: "UTC" };
const field = (name, label, kind) => ({ name, label, kind, required: false, get: (row) => row[name] });
const ui = {
  model: "Line", label: "Line", pluralLabel: "Lines", titleField: "text", columns: ["count", "text", "size", "price"],
  fields: [field("count", "Pieces", "int"), field("text", "What it is", "string"), field("size", "Size", "int"), field("price", "Price each", "money")],
};
const rows = [
  { id: 1, count: 2, text: "Oak boards for the long table in the hall, planed on both sides", size: 3, price: 1234567 },
  { id: 2, count: 1, text: "Third delivery", size: 12, price: 98000 },
];
const asked = { ...ui, fields: [field("price", "What was paid in the end, with everything that came on top", "money"), field("text", "A word on how it went, for whoever takes the next one", "string")] };

function Page() {
  return (
    <main className="space-y-6 p-4">
      <ModelTable
        ui={ui}
        app={app}
        rows={rows}
        rowActions={() => (
          <ActionButton
            label="Receive"
            help="Writes down what came and what was paid for it, and tells the one who ordered it that it is here."
            onRun={async () => {}}
            confirm={{ text: "Has everything on this line come, and has somebody looked through it for faults before it is put away?" }}
            ask={{ ui: asked, app, initial: {}, schema: z.object({ price: z.number().nullish(), text: z.string().nullish() }) }}
          />
        )}
      />
      <BarChart label="Lines by state" kind="int" app={app} labels={{ a: "Good", b: "Worn", c: "Broken", d: "Lost" }}
        bars={[{ key: "a", value: 250 }, { key: "b", value: 242 }, { key: "c", value: 201 }, { key: "d", value: null }]} />
      <RecordDocument app={app} title="Invoice" record={{ ui, row: rows[0], show: ["text"] }} lines={{ ui, rows, show: ui.fields.map((f) => f.name) }} />
    </main>
  );
}

const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });
createRoot(document.getElementById("root")).render(<RouterContextProvider router={router}><Page /></RouterContextProvider>);
`;

/** How far the open dialog's content reaches over its box, and what in it is cut. */
const overflow = (dialog) =>
  dialog.evaluate((el) => {
    const box = el.getBoundingClientRect();
    return [...el.querySelectorAll("*")]
      .flatMap((e) => {
        // The words apart from their box: they can run out of one that fits.
        const words = document.createRange();
        words.selectNodeContents(e);
        const own = e.getBoundingClientRect();
        return own.width > 1 ? [own, words.getBoundingClientRect()].map((r) => [e.tagName, r]) : [];
      })
      .filter(([, r]) => r.width && (r.left < box.left - 0.5 || r.right > box.right + 0.5))
      .map(([tag, r]) => `${tag} ${Math.round(r.width)} in ${Math.round(box.width)}`);
  });

// Run after pnpm build. Only browser dependencies are used, so native database scripts are skipped.
test("the kit's dialogs keep their width in a row, bars their scale, a document's cells their space", {
  timeout: 420_000,
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smithable-kit-look-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  // An example with actions, a dashboard and a document: the three files are its own.
  cpSync(new URL("../examples/invoicing", import.meta.url), root, { recursive: true });
  const io = { out: (message) => t.diagnostic(message), err: (message) => t.diagnostic(message) };
  assert.equal(await generate(root, io, { tools: false, force: false }), 0);
  execFileSync("pnpm", ["install", "--ignore-scripts"], { cwd: root, timeout: 240_000 });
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
    optimizeDeps: { entries: ["fixture.tsx"] },
    server: { host: "127.0.0.1", port: 0 },
    logLevel: "warn",
  });
  let browser;
  try {
    await server.listen();
    const base = `http://127.0.0.1:${server.httpServer.address().port}`;
    browser = await chromium.launch();
    for (const width of [1280, 390]) {
      const page = await browser.newPage({
        viewport: { width, height: 900 },
        reducedMotion: "reduce",
      });
      // The first page has the dev server make everything: long on a busy machine.
      page.setDefaultTimeout(180_000);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      await page.route(/\/fixture-page$/, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
            <link rel="stylesheet" href="/src/styles.css"><div id="root"></div>
            <script type="module" src="/fixture.tsx"></script>`,
        }),
      );
      await page.goto(`${base}/fixture-page`);
      await page.locator('[data-kit="document"]').waitFor();
      await page.evaluate(() => document.fonts.ready);

      // The question first, then the form: neither reaches over its box.
      await page.getByRole("button", { name: "Receive" }).first().click();
      const dialog = page.locator("dialog[open]");
      await dialog.getByText("Has everything on this line come").waitFor();
      assert.deepEqual(await overflow(dialog), [], `the question at ${width}`);
      await dialog.getByRole("button", { name: "Receive", exact: true }).click();
      await dialog.getByText("What was paid in the end").waitFor();
      assert.deepEqual(await overflow(dialog), [], `the form at ${width}`);
      // A label stands 8 pixels over its field, the room the form asks for (T5992).
      const room = await dialog.locator('[data-kit="field"]').evaluateAll((all) =>
        all.map((el) => {
          const label = el.querySelector("label").getBoundingClientRect();
          const field = el.querySelector("input, textarea").getBoundingClientRect();
          return Math.round(field.top - label.bottom);
        }),
      );
      assert.deepEqual(room, [8, 8], `the room under a label at ${width}`);
      await page.keyboard.press("Escape");

      // Each bar is as high as its number says, and the numbers stay inside the chart.
      const bars = await page.locator("ol .bg-chart-1").evaluateAll((all) =>
        all.map((el) => ({
          height: el.getBoundingClientRect().height,
          number: el.closest("li").querySelector(".tabular-nums").getBoundingClientRect().top,
          top: el.closest("ol").getBoundingClientRect().top,
        })),
      );
      for (const [i, value] of [250, 242, 201, 0].entries())
        assert.ok(
          Math.abs(bars[i].height - (bars[0].height * value) / 250) <= 1,
          `${value} is ${bars[i].height} high where 250 is ${bars[0].height}, at ${width}`,
        );
      assert.ok(bars[0].height > 120 && bars.every((b) => b.number >= b.top - 0.5));

      // The words of two cells beside each other never touch, and the page is no wider than the window.
      for (const [media, dir] of [
        ["screen", "ltr"],
        ["screen", "rtl"],
        ["print", "ltr"],
      ]) {
        await page.emulateMedia({ media });
        await page.evaluate((d) => {
          document.documentElement.dir = d;
        }, dir);
        const how = `at ${width}, ${media}, ${dir}`;
        const gaps = await page.locator('[data-kit="document"] tr').evaluateAll((all) =>
          all.flatMap((tr) => {
            const words = [...tr.cells]
              .map((cell) => {
                const range = document.createRange();
                range.selectNodeContents(cell);
                return range.getBoundingClientRect();
              })
              .sort((a, b) => a.left - b.left);
            return words.slice(1).map((r, i) => Math.round(r.left - words[i].right));
          }),
        );
        assert.equal(gaps.length, 9);
        assert.ok(Math.min(...gaps) >= 8, `between the cells ${how}: ${gaps.join(", ")}`);
        const sheet = await page
          .locator('[data-kit="document"]')
          .evaluate((el) => el.scrollWidth - el.clientWidth);
        assert.ok(sheet <= 0, `the document is ${sheet} wider than its page ${how}`);
      }
      assert.deepEqual(errors, []);
      await page.close();
    }
  } finally {
    await browser?.close();
    await server.close();
  }
});
