import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { generate } from "../packages/cli/dist/generate.js";

// What a contrast theme (forced colours) leaves of the focus and of what is chosen (T5573): it takes
// shadows and fills away, so only an outline, a border or a system colour is seen.
const fixture = `
import { createRoot } from "react-dom/client";
import { Button } from "./src/components/ui/button";
import { Checkbox, Input } from "./src/components/ui/input";
import { Combobox } from "./src/kit/Combobox";

createRoot(document.getElementById("root")).render(
  <main className="space-y-4 p-4">
    <Button>Save</Button>
    <Input aria-label="Name" />
    <Checkbox aria-label="Done" />
    <Button variant="destructive">Remove</Button>
    <Button variant="secondary">Later</Button>
    <button type="button" aria-pressed="true">Chosen day</button>
    <button type="button" aria-pressed="false">Other day</button>
    <ul className="flex w-40 snap-x gap-2 overflow-x-auto">
      {[true, false, false, false, false].map((chosen, i) => (
        <li key={i} className="shrink-0 snap-start">
          <button type="button" aria-pressed={chosen} aria-label={chosen ? "Chosen picture" : "Picture " + i} className="block">
            <img alt="" className="size-16" src="data:image/gif;base64,R0lGODlhAQABAIAAAP///wAAACwAAAAAAQABAAACAkQBADs=" />
          </button>
        </li>
      ))}
    </ul>
    <nav>
      <a href="#here" aria-current="page">Here</a>
      <a href="#there">There</a>
    </nav>
    <label data-on className="relative">
      <input type="radio" defaultChecked aria-label="Chip" className="absolute inset-0 appearance-none focus-visible:outline-hidden" />
      Chosen chip
    </label>
    <label>Other chip</label>
    <Combobox id="who" value="" required={false} invalid={false} onChange={() => {}}
      options={[{ value: 1, label: "Ada" }, { value: 2, label: "Bo" }]} />
  </main>,
);
`;

const look = (locator) =>
  locator.evaluate((el) => {
    const s = getComputedStyle(el);
    return {
      outline: s.outlineStyle === "none" ? 0 : Number.parseFloat(s.outlineWidth),
      fill: s.backgroundColor,
      text: s.color,
      line: s.outlineColor,
      bar: Number.parseFloat(s.borderInlineStartWidth),
    };
  });

// Run after pnpm build. Only browser dependencies are used, so native database scripts are skipped.
test("the focus and what is chosen are seen in a contrast theme", {
  timeout: 420_000,
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smithable-kit-forced-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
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
    browser = await chromium.launch();
    const page = await browser.newPage({ forcedColors: "active", reducedMotion: "reduce" });
    // The first page has the dev server make everything: long on a busy machine.
    page.setDefaultTimeout(180_000);
    await page.route(/\/fixture-page$/, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/src/styles.css">
          <div id="root"></div><script type="module" src="/fixture.tsx"></script>`,
      }),
    );
    await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/fixture-page`);
    const save = page.getByRole("button", { name: "Save" });
    await save.waitFor();

    // The focus: nothing before, an outline with it, on each in turn as the keyboard moves.
    for (const [name, locator] of [
      ["the button", save],
      ["the field", page.getByRole("textbox", { name: "Name" })],
      ["the checkbox", page.getByRole("checkbox", { name: "Done" })],
    ]) {
      assert.equal((await look(locator)).outline, 0, `${name} without the focus`);
      await page.keyboard.press("Tab");
      assert.ok((await look(locator)).outline >= 2, `${name} with the focus`);
    }

    // A filled button has an edge: its fill is gone.
    for (const name of ["Save", "Remove", "Later"]) {
      const edge = await page.getByRole("button", { name }).evaluate((e) => {
        const s = getComputedStyle(e);
        return `${s.borderTopWidth} ${s.borderTopStyle}`;
      });
      assert.equal(edge, "1px solid", `the edge of ${name}`);
    }

    // What is chosen does not look like what is not.
    for (const [chosen, other] of [
      [page.getByText("Chosen day"), page.getByText("Other day")],
      [
        page.getByRole("link", { name: "Here", exact: true }),
        page.getByRole("link", { name: "There" }),
      ],
      [page.getByText("Chosen chip"), page.getByText("Other chip")],
    ])
      assert.notEqual(
        (await look(chosen)).fill,
        (await look(other)).fill,
        await chosen.innerText(),
      );

    // What is chosen keeps its own colours, and still shows the focus.
    await save.focus();
    for (const [name, control, ringed] of [
      ["the chosen day", page.getByRole("button", { name: "Chosen day" })],
      ["the current link", page.getByRole("link", { name: "Here", exact: true })],
      ["the chosen chip", page.getByRole("radio", { name: "Chip" }), page.getByText("Chosen chip")],
    ]) {
      // the keyboard's focus, not a script's: Tab until it is there
      for (let n = 0; n < 20 && !(await control.evaluate((e) => e === document.activeElement)); n++)
        await page.keyboard.press("Tab");
      const seen = await look(ringed ?? control);
      assert.ok(seen.outline >= 2, `${name} with the focus`);
      assert.doesNotMatch(seen.line, /rgba\([^)]*, 0\)|transparent/, `${name}: ${seen.line}`);
    }

    // A chosen picture keeps its frame while it has the focus.
    const picture = page.getByRole("button", { name: "Chosen picture" });
    await save.focus();
    for (let n = 0; n < 20 && !(await picture.evaluate((e) => e === document.activeElement)); n++)
      await page.keyboard.press("Tab");
    assert.ok((await look(picture)).outline >= 2, "the picture with the focus");
    assert.ok(
      (await picture
        .locator("img")
        .evaluate((e) => Number.parseFloat(getComputedStyle(e).borderTopWidth))) >= 3,
      "the chosen picture's frame",
    );
    // the strip it scrolls in has room for the whole outline
    const room = await picture.evaluate((e) => {
      const s = getComputedStyle(e);
      return (
        e.getBoundingClientRect().top -
        e.closest("ul").getBoundingClientRect().top -
        Number.parseFloat(s.outlineWidth) -
        Number.parseFloat(s.outlineOffset)
      );
    });
    assert.ok(room >= 0, `the outline is cut by ${-room}px`);
    assert.ok(
      (await picture.evaluate((e) => Number.parseFloat(getComputedStyle(e).outlineOffset))) >= 0,
      "the outline is drawn over the photo",
    );

    // a thumbnail snapped to the strip's edge keeps the side of its outline
    const side = await page.getByRole("button", { name: "Picture 2" }).evaluate((e) => {
      e.focus();
      e.closest("li").scrollIntoView({ inline: "start", block: "nearest" });
      const s = getComputedStyle(e);
      return (
        e.getBoundingClientRect().left -
        e.closest("ul").getBoundingClientRect().left -
        Number.parseFloat(s.outlineWidth) -
        Number.parseFloat(s.outlineOffset)
      );
    });
    assert.ok(side >= -0.5, `the outline's side is cut by ${-side}px`);

    // The option Enter would choose has a bar at its start; the others have none.
    await page.getByRole("combobox").focus();
    await page.keyboard.press("ArrowDown");
    const options = page.getByRole("option");
    await options.first().waitFor();
    const bars = [];
    for (const option of await options.all()) bars.push((await look(option)).bar);
    const marked = bars.filter((bar) => bar >= 3);
    assert.equal(marked.length, 1, `bars: ${bars}`);
    if (process.env.KIT_SHOTS) {
      mkdirSync(process.env.KIT_SHOTS, { recursive: true });
      await page.screenshot({ path: join(process.env.KIT_SHOTS, "forced-colors.png") });
    }
  } finally {
    await browser?.close();
    await server.close();
  }
});
