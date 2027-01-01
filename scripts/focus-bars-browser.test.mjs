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

// The kit's landing page, cookie question, bar for chosen rows and search list, and the app's
// other bars as the kit draws them (their data attributes and places; css-hooks.test.ts keeps those).
const fixture = `
import { createMemoryHistory, createRootRoute, createRouter, RouterContextProvider } from "@tanstack/react-router";
import { useRef, useState } from "react";
import { hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { Consent } from "./src/kit/Consent";
import { afterConsent } from "./src/kit/consent";
import { Combobox } from "./src/kit/Combobox";
import { LandingLayout } from "./src/kit/Landing";
import { noticeHeight } from "./src/kit/measure";
import { SelectionBar } from "./src/kit/SelectionBar";

const links = Array.from({ length: 30 }, (_, i) => (
  <p key={i} className="py-2"><a href={"#l" + i}>Link {i}</a></p>
));

// A notice with more than one line of it on a phone.
const notice = "A new booking from the Windmere Community Workshop for Maplewood and Willowbrook, and 3 more since you last looked at this page";

// Enough of them that the bar for chosen rows wraps on a phone.
const actions = ["Confirm", "Move to another day", "Mark as paid", "Cancel"].map((label) => ({
  label,
  applies: 2,
  run: async () => ({ changed: 2, skipped: 0 }),
}));

function App({ navigation, consent = false }) {
  return (
    <div>
      <div ref={noticeHeight} data-kit="live-notice" className="sticky top-0 z-40 bg-primary px-4 py-2 text-sm">{notice}</div>
      <header data-part="header" data-navigation={navigation} className={"sticky top-0 z-30 flex h-18 items-center border-b bg-sidebar " + (navigation === "sidebar" ? "lg:hidden" : "")}>
        <button type="button">Menu</button>
      </header>
      <main className="p-4">
        <SelectionBar count={2} noun={["booking", "bookings"]} actions={actions} deletable={2} onDelete={async () => ({ deleted: 2, skipped: 0 })} titleOf={String} app={{}} onDone={async () => {}} onExport={() => {}} />
        {links}
      </main>
      {consent && <Consent />}
    </div>
  );
}

function Order() {
  return (
    <main className="p-4">
      {links}
      <Combobox id="choice" value="" invalid={false} onChange={() => {}} options={Array.from({ length: 30 }, (_, i) => ({ value: i, label: "Choice " + i }))} />
      <div data-kit="order-total" className="sticky bottom-0 z-20 border-t bg-background p-3">
        <button type="button" className="h-9">Send order</button>
      </div>
      <Consent />
    </main>
  );
}

function Form() {
  return (
    <main className="p-4">
      <div data-kit="model-form">
        {links}
        <div data-part="actions" className="sticky bottom-0 z-10 border-t bg-card py-4">
          <button type="button" className="h-9">Save</button>
        </div>
      </div>
      <Consent />
    </main>
  );
}

function PickerDialog() {
  const dialog = useRef(null);
  const [assignee, setAssignee] = useState("jo");
  return (
    <>
      <button type="button" onClick={() => dialog.current.showModal()}>Open dialog</button>
      <dialog ref={dialog} aria-label="Close case" className="m-auto w-72">
        <form method="dialog" className="space-y-2 p-4">
          <label htmlFor="assignee">Assignee</label>
          <Combobox id="assignee" value={assignee} required invalid={false} onChange={setAssignee} options={[
            { value: "jo", label: "Jo" },
            { value: "sam", label: "Sam" },
          ]} />
          <button type="submit">Close case</button>
        </form>
      </dialog>
    </>
  );
}

function makePage(mode) {
  if (mode === "app-consent") return <App navigation="sidebar" consent />;
  if (mode === "app") return <App navigation="sidebar" />;
  if (mode === "top") return <App navigation="top" />;
  if (mode === "order") return <Order />;
  if (mode === "form") return <Form />;
  if (mode === "picker") return <PickerDialog />;
  const router = createRouter({ routeTree: createRootRoute(), history: createMemoryHistory() });
  return (
    <RouterContextProvider router={router}>
      <LandingLayout appName="Windmere" header={{ position: "sticky" }} site={{ menu: [{ to: "/", label: "Workshop" }] }}>
        <div className="p-4">{links}</div>
      </LandingLayout>
      <Consent />
    </RouterContextProvider>
  );
}

export function renderPage(mode) {
  return renderToString(makePage(mode));
}

if (typeof document !== "undefined") {
  const mode = new URLSearchParams(location.search).get("mode");
  hydrateRoot(document.getElementById("root"), makePage(mode));
  if (mode !== "app" && mode !== "top" && mode !== "picker") afterConsent(() => {});
}
`;

const BARS =
  'header[data-part="header"], [data-kit="selection-bar"], [data-kit="live-notice"], [data-kit="order-total"], [data-part="consent"], [data-kit="model-form"] [data-part="actions"].sticky';

/** The focused control, and whether any bar that does not hold it lies over it. One in a bar that
    stays on the screen is left out; one in a bar that goes with the page is not. */
function focused(page) {
  return page.evaluate((bars) => {
    const el = document.activeElement;
    if (!el || el === document.body) return null;
    const holds = el.closest(bars);
    if (holds && getComputedStyle(holds).position !== "relative") return null;
    const own = el.getBoundingClientRect();
    const over = [...document.querySelectorAll(bars)].filter((bar) => {
      if (bar === holds) return false;
      const r = bar.getBoundingClientRect();
      return r.height && own.top < r.bottom - 0.5 && own.bottom > r.top + 0.5;
    });
    const outside = own.top < -0.5 || own.bottom > innerHeight + 0.5;
    return {
      name: el.textContent.trim().slice(0, 30),
      inBar: !!holds,
      under: [
        ...over.map((bar) => bar.dataset.kit ?? bar.dataset.part),
        ...(outside ? ["window"] : []),
      ],
    };
  }, BARS);
}

/** Every control that had the focus while the key was pressed and lay under a bar. `inBar` is how
    many it must reach in a bar that goes with the page. */
async function walk(page, key, presses, inBar = 0) {
  const covered = [];
  let seen = 0;
  let held = 0;
  for (let i = 0; i < presses; i++) {
    await page.keyboard.press(key);
    const at = await focused(page);
    if (!at) continue;
    seen++;
    if (at.inBar) held++;
    if (at.under.length) covered.push(`${at.name}: ${at.under.join(", ")}`);
  }
  assert.ok(seen > 20, `${key} reached only ${seen} controls`);
  assert.ok(held >= inBar, `${key} reached only ${held} controls in the bar`);
  return covered;
}

// Run after pnpm build. Only browser dependencies are used, so native database scripts are skipped.
test("A bar that stays on the screen never covers what has the focus", {
  timeout: 240_000,
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smithable-focus-bars-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  // An example whose app has a list, a choice of a record and a landing page: the bars' own files.
  cpSync(new URL("../examples/invoicing", import.meta.url), root, { recursive: true });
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
    const open = async (mode, width, height = 640, hasTouch = false) => {
      const page = await browser.newPage({
        viewport: { width, height },
        hasTouch,
        reducedMotion: "reduce",
      });
      await page.route(/\/fixture-page\?/, (route) =>
        route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
            <link rel="stylesheet" href="/src/styles.css">
            <div id="root">${renderPage(mode)}</div>
            <script type="module" src="/fixture.tsx"></script>`,
        }),
      );
      await page.goto(`${base}/fixture-page?mode=${mode}`);
      if (mode !== "app" && mode !== "top" && mode !== "picker") {
        await page.locator('[data-part="consent"]').waitFor();
      }
      await page.evaluate(() => document.fonts.ready);
      return page;
    };
    for (const mode of ["app", "top", "landing", "order", "form"]) {
      for (const width of [375, 1280]) {
        const page = await open(mode, width);
        const forwards = await walk(page, "Tab", 36);
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        const backwards = await walk(page, "Shift+Tab", 36);
        assert.deepEqual(
          { mode, width, forwards, backwards },
          { mode, width, forwards: [], backwards: [] },
        );
        await page.close();
      }
    }
    // On a very short window (a page at 400%, a phone held sideways) the bar for chosen rows goes
    // with the page, and what has the focus has room, in that bar too; from 30rem (480 px at the
    // usual text size) on it stays.
    for (const mode of ["app", "top"]) {
      for (const [width, height] of [
        [1280, 256],
        [320, 256],
        [568, 320],
        [667, 375],
      ]) {
        const page = await open(mode, width, height);
        const forwards = await walk(page, "Tab", 36);
        await page.evaluate(() => scrollTo(0, document.documentElement.scrollHeight));
        const backwards = await walk(page, "Shift+Tab", 40, 4);
        assert.deepEqual(
          { mode, width, height, forwards, backwards },
          { mode, width, height, forwards: [], backwards: [] },
        );
        const stays = async () => {
          await page.evaluate(() => scrollTo(0, 500));
          return page
            .locator('[data-kit="selection-bar"]')
            .evaluate((bar) => bar.getBoundingClientRect().bottom > 0);
        };
        assert.equal(await stays(), false, `the bar stays at ${width} x ${height}`);
        await page.setViewportSize({ width, height: 480 });
        assert.equal(await stays(), true, `the bar goes at ${width} x 480`);
        await page.close();
      }
    }
    // On a short window, a chosen-rows control must scroll above the cookie question too.
    const consentPage = await open("app-consent", 568, 320);
    await consentPage.evaluate(() => scrollTo(0, 500));
    const chosenButton = consentPage.locator('[data-kit="selection-bar"] button').first();
    await chosenButton.evaluate((el) => el.focus());
    const clearance = await chosenButton.evaluate((el) => ({
      bottom: el.getBoundingClientRect().bottom,
      consentTop: document.querySelector('[data-part="consent"]').getBoundingClientRect().top,
    }));
    assert.ok(clearance.bottom <= clearance.consentTop + 0.5, JSON.stringify(clearance));
    await consentPage.close();
    // A control in a bar takes the focus where it stands, clear of the other bars, and the page
    // does not move.
    for (const width of [375, 1280]) {
      for (const [mode, name] of [
        ["app", "Menu"],
        ["app", "Confirm (2)"],
        ["top", "Menu"],
        ["top", "Confirm (2)"],
        ["order", "Send order"],
        ["form", "Save"],
      ]) {
        if (mode === "app" && name === "Menu" && width === 1280) continue;
        const page = await open(mode, width);
        await page.evaluate(() => scrollTo(0, 500));
        const button = page.getByRole("button", { name });
        await button.evaluate((el) => el.focus({ focusVisible: true }));
        const at = await button.evaluate((el, bars) => {
          const own = el.getBoundingClientRect();
          const holds = el.closest(bars);
          return {
            moved: scrollY - 500,
            // The point in the control's middle and near its edges is the control's own.
            covered: [own.top + 1, own.top + own.height / 2, own.bottom - 1].filter(
              (y) => !holds?.contains(document.elementFromPoint(own.left + own.width / 2, y)),
            ).length,
          };
        }, BARS);
        assert.deepEqual({ mode, name, width, ...at }, { mode, name, width, moved: 0, covered: 0 });
        await page.close();
      }
    }
    // A notice that grows over what already has the focus: the page moves it clear.
    const told = await open("app", 375);
    await told.evaluate(() => scrollTo(0, 500));
    await told.getByRole("link", { name: "Link 15", exact: true }).evaluate((el) => {
      el.scrollIntoView({ block: "start" });
      el.focus({ preventScroll: true });
    });
    assert.deepEqual((await focused(told)).under, []);
    await told.locator('[data-kit="live-notice"]').evaluate((el) => {
      el.append(" And more has come in since, from the other rooms of the workshop.".repeat(3));
    });
    await told.waitForTimeout(200);
    assert.deepEqual((await focused(told)).under, []);
    await told.close();
    // Nor out of the window's foot, when the notice pushes the page down.
    const pushed = await open("app", 375);
    await pushed.evaluate(() => {
      const low = [...document.querySelectorAll("main a")].findLast(
        (a) => a.getBoundingClientRect().bottom <= innerHeight,
      );
      low.focus({ preventScroll: true });
    });
    assert.deepEqual((await focused(pushed)).under, []);
    await pushed.locator('[data-kit="live-notice"]').evaluate((el) => {
      el.append(" And more has come in since, from the other rooms of the workshop.".repeat(3));
    });
    await pushed.waitForTimeout(200);
    assert.deepEqual((await focused(pushed)).under, []);
    await pushed.close();
    // A list that scrolls by itself keeps its marked row in view.
    const page = await open("order", 375);
    await page.locator("#choice").focus();
    for (let i = 0; i < 12; i++) await page.keyboard.press("ArrowDown");
    const row = await page
      .getByRole("option", { name: "Choice 11", exact: true })
      .evaluate((el) => {
        const own = el.getBoundingClientRect();
        const list = el.parentElement.parentElement.getBoundingClientRect();
        return { above: own.top < list.top - 1, below: own.bottom > list.bottom + 1 };
      });
    assert.deepEqual(row, { above: false, below: false });
    await page.close();

    await t.test("A dialog's first picker stays closed until used", async () => {
      const desktop = await open("picker", 1280);
      const dialog = desktop.getByRole("dialog", { name: "Close case" });
      const picker = dialog.getByRole("combobox", { name: "Assignee" });
      const close = dialog.getByRole("button", { name: "Close case" });
      const trigger = desktop.getByRole("button", { name: "Open dialog" });
      await desktop.locator("#assignee[readonly]").waitFor({ state: "detached" });
      await trigger.click();
      assert.equal(await picker.evaluate((el) => el === document.activeElement), true);
      assert.equal(await picker.getAttribute("aria-expanded"), "false");
      assert.equal(await picker.inputValue(), "Jo");
      await close.click({ timeout: 2000 });
      await dialog.waitFor({ state: "hidden" });

      await trigger.click();
      await desktop.keyboard.press("ArrowDown");
      await dialog.getByRole("listbox").waitFor();
      await desktop.keyboard.press("Tab");
      await dialog.getByRole("listbox").waitFor({ state: "hidden" });
      assert.equal(await close.evaluate((el) => el === document.activeElement), true);
      assert.equal(await picker.inputValue(), "Jo");
      await desktop.keyboard.press("Shift+Tab");
      assert.equal(await picker.getAttribute("aria-expanded"), "false");
      await picker.fill("Sa");
      await dialog.getByRole("option", { name: "Sam" }).waitFor();
      await desktop.keyboard.press("Escape");
      await dialog.getByRole("listbox").waitFor({ state: "hidden" });
      assert.equal(await dialog.isVisible(), true);
      assert.equal(await picker.inputValue(), "Jo");
      await desktop.keyboard.press("Escape");
      await dialog.waitFor({ state: "hidden" });
      await desktop.close();

      const phone = await open("picker", 375, 640, true);
      const phonePicker = phone.getByRole("combobox", { name: "Assignee" });
      await phone.locator("#assignee[readonly]").waitFor({ state: "detached" });
      await phone.getByRole("button", { name: "Open dialog" }).tap();
      assert.equal(await phonePicker.getAttribute("aria-expanded"), "false");
      await phonePicker.tap();
      await phone.getByRole("listbox").waitFor();
      await phone.close();
    });
  } finally {
    await browser?.close();
    await server.close();
  }
});
