import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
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

// The app's own theme, then the glass one of its home page (data-page, as the kit's landing has it).
export const page = renderToString(
  <>
    {["app", "home"].map((name) => (
      <div key={name} data-kit="landing" data-page={name}>
        <main>
          {${JSON.stringify(BANDS)}.map((band) => (
            <section key={band} data-band={band === "none" ? undefined : band} data-test={band}>
              <div>
                <Card>
                  Words on a card
                  <p data-destructive="card" className="text-destructive">Required</p>
                </Card>
                <p data-destructive="band" className="text-destructive">Required</p>
                <button type="button" data-destructive="button" className="bg-destructive text-destructive-foreground">Delete</button>
                <input aria-invalid data-destructive="line" className="border-2 border-destructive" />
              </div>
            </section>
          ))}
        </main>
      </div>
    ))}
  </>,
);
`;

/**
 * In the page: each card's surface, its line, and its words' contrast on the surface over what is
 * behind; and the destructive colour (words on the band and on a card, a button's words on its
 * fill, an invalid field's line) read the same way.
 */
function measure(name) {
  const context = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const painted = (...colors) => {
    context.clearRect(0, 0, 1, 1);
    for (const color of colors) {
      context.fillStyle = color;
      context.fillRect(0, 0, 1, 1);
    }
    return [...context.getImageData(0, 0, 1, 1).data];
  };
  const luminance = (rgba) => {
    const [r, g, b] = rgba.map((v) =>
      v / 255 <= 0.04045 ? v / 255 / 12.92 : ((v / 255 + 0.055) / 1.055) ** 2.4,
    );
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const root = document.querySelector(`[data-page="${name}"]`);
  // What lies under an element: the page's background, then every ancestor's, the element's own last.
  const under = (el) => {
    const list = [];
    for (let e = el; e && e !== root.parentElement; e = e.parentElement)
      list.unshift(getComputedStyle(e).backgroundColor);
    list.unshift(
      `rgb(${painted(getComputedStyle(root).getPropertyValue("--background")).slice(0, 3)})`,
    );
    return list;
  };
  const contrast = (list, ink) => {
    const [low, high] = [luminance(painted(...list)), luminance(painted(...list, ink))].sort(
      (a, b) => a - b,
    );
    // Rounded down, so a ratio just under the line never passes as on it.
    return Math.floor(((high + 0.05) / (low + 0.05)) * 100) / 100;
  };
  const destructive = (section) => {
    const one = (kind) => section.querySelector(`[data-destructive="${kind}"]`);
    const words = (el) => contrast(under(el), getComputedStyle(el).color);
    const line = one("line");
    return {
      card: words(one("card")),
      band: words(one("band")),
      button: words(one("button")),
      // The invalid field's border against what lies behind it (3:1 is a graphic's bar).
      line: contrast(under(line.parentElement), getComputedStyle(line).borderTopColor),
    };
  };
  return Object.fromEntries(
    [...root.querySelectorAll("[data-test]")].map((section) => {
      const style = getComputedStyle(section.firstElementChild.firstElementChild);
      const under = [root, section].map((el) => getComputedStyle(el).backgroundColor);
      // A page's own background is its theme's, painted by the layout the fixture leaves out.
      under.unshift(
        `rgb(${painted(getComputedStyle(root).getPropertyValue("--background")).slice(0, 3)})`,
      );
      const paper = luminance(painted(...under, style.backgroundColor));
      const ink = luminance(painted(...under, style.backgroundColor, style.color));
      const [low, high] = [paper, ink].sort((a, b) => a - b);
      return [
        section.dataset.test,
        {
          ratio: Math.round(((high + 0.05) / (low + 0.05)) * 100) / 100,
          alpha: painted(style.backgroundColor)[3],
          surface: style.backgroundColor,
          line: style.borderTopColor,
          destructive: destructive(section),
        },
      ];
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
  mkdirSync(join(root, "themes"));
  writeFileSync(
    join(root, "themes/glassy.yml"),
    `smithableTheme: 0.1
name: glassy
fonts: { body: Inter }
surfaces: { cards: glass }
light: { primary: "#2f5d50", background: "#f7f3ec", foreground: "#1f2420" }
dark: { primary: "#9fcbb8", background: "#171a18", foreground: "#ebe7df" }
`,
  );
  writeFileSync(
    join(root, "smithable.ux.yml"),
    "smithableUx: 0.1\npages:\n  home: { theme: { preset: glassy } }\n",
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
    for (const mode of ["light", "dark"])
      for (const name of ["app", "home"]) {
        await page.evaluate((appearance) => {
          document.documentElement.dataset.appearance = appearance;
        }, mode);
        const read = await page.evaluate(measure, name);
        const glass = name === "home";
        t.diagnostic(`${mode}${glass ? ", glass" : ""}: ${JSON.stringify(read)}`);
        assert.deepEqual(Object.keys(read), BANDS);
        for (const [band, { ratio, alpha, destructive }] of Object.entries(read)) {
          assert.ok(ratio >= 4.5, `${band}, ${mode}, ${name}: ${ratio}:1`);
          // Glass stays see-through on a band (not clear, not whole), another card whole.
          assert.ok(
            glass ? alpha > 0 && alpha < 255 : alpha === 255,
            `${band}, ${mode}, ${name}: alpha ${alpha}`,
          );
          // The red reads on the band and on a card, as words and as a button's words; its line is a graphic.
          for (const kind of ["card", "band", "button"])
            assert.ok(
              destructive[kind] >= 4.5,
              `the red as ${kind} on ${band}, ${mode}, ${name}: ${destructive[kind]}:1`,
            );
          assert.ok(
            destructive.line >= 3,
            `an invalid field's line on ${band}, ${mode}, ${name}: ${destructive.line}:1`,
          );
        }
        // The bands are drawn at all: their cards are not the page's.
        for (const band of ["inverse", "primary"]) {
          assert.notEqual(read[band].surface, read.none.surface);
          assert.notEqual(read[band].line, read.none.line);
        }
      }
  } finally {
    await browser?.close();
    await server.close();
  }
});
