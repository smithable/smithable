// The hint beside the folded Smith (T3980): due when Smith is folded and the guide and look are
// over, spent only by the person's own opening, kept across a reload, and kept for the page's life
// when the browser refuses storage. Run from test-studio-look.mjs on its own fixture.
import assert from "node:assert/strict";
import { toolbarAction } from "./studio-form-checks.mjs";
import { fakeDetector } from "./studio-speech-checks.mjs";
import { fakeSpeech } from "./studio-voice-welcome-checks.mjs";

const TEXT = "Need a hand? Ask Smith";
const KEY = "smithable:smith-hint:";

async function open(browser, base, name, { viewport, denied, prepare }) {
  const context = await browser.newContext({ viewport });
  await context.addInitScript(
    ([project, refuse, prefix]) => {
      localStorage.setItem(`presented:${project}`, "1");
      localStorage.setItem(`guideDone:${project}`, "1");
      if (!refuse) return;
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function (key, value) {
        if (String(key).startsWith(prefix)) throw new DOMException("denied", "SecurityError");
        return set.call(this, key, value);
      };
    },
    [name, denied === true, KEY],
  );
  const page = await context.newPage();
  await prepare?.(page);
  await page.goto(`${base}/?guide=off`);
  await page
    .frameLocator('iframe[title="App preview"]')
    .locator("body[data-hydrated=true]")
    .waitFor({ timeout: 90000 });
  return { context, page };
}

const face = (page) => page.locator("button.smith-chip[aria-pressed]");
const hint = (page) => page.getByRole("button", { name: TEXT, exact: true });
const stored = (page) =>
  page.evaluate((prefix) => Object.keys(localStorage).filter((k) => k.startsWith(prefix)), KEY);

// The title is read again until he has stayed folded for a second: a Smith that opens just after
// one read is folded too. One click for each time he is seen open, however slowly the title follows.
async function fold(page) {
  await page.waitForFunction(
    () => {
      const chip = document.querySelector("button.smith-chip[aria-pressed]");
      window.folding ??= { clicked: false, held: 0 };
      const state = window.folding;
      if (chip?.title === "Hide Smith") {
        const close = [...document.querySelectorAll('button[aria-label="Close Smith"]')].find(
          (button) => button.getClientRects().length,
        );
        if (!state.clicked && close) {
          close.click();
          state.clicked = true;
        }
        state.held = 0;
        return false;
      }
      const folded = chip?.title === "Show Smith";
      if (folded) state.clicked = false;
      state.held = folded ? state.held + 1 : 0;
      if (state.held < 5) return false;
      delete window.folding;
      return true;
    },
    null,
    { polling: 250 },
  );
}

/**
 * Folds Smith where the pointer to bring him back is due, and puts it away: it comes first, in the
 * hint's own place, and the hint in the moment it goes. So once it has gone, a hint that is due is
 * there (T5235).
 */
async function foldPastPointer(page) {
  await fold(page);
  const pointer = page.getByRole("button", {
    name: "Tap or click Smith to bring him back.",
    exact: true,
  });
  await pointer.click({ timeout: 30000 });
  await pointer.waitFor({ state: "detached" });
}

async function inWindow(page, locator) {
  const box = await locator.boundingBox();
  const size = page.viewportSize();
  assert.ok(box, "the hint has a box");
  assert.ok(box.x >= 0 && box.y >= 0, "the hint starts in the window");
  assert.ok(box.x + box.width <= size.width, "the hint ends inside the window's width");
  assert.ok(box.y + box.height <= size.height, "the hint ends inside the window's height");
}

/** T4747: the hint gives way to a header menu and to a dialog, and comes back unspent. */
async function givesWay(page, label, phone) {
  const back = async () => {
    await hint(page).waitFor();
    assert.deepEqual(await stored(page), [], `${label}: giving way spends nothing`);
  };
  const more = page.getByRole("button", { name: "More", exact: true });
  await more.click();
  const item = page.getByRole("button", { name: /^Sample users/ });
  await item.waitFor();
  assert.ok(
    await item.evaluate((button) => {
      const box = button.getBoundingClientRect();
      const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2);
      return button.contains(top);
    }),
    `${label}: nothing lies over the More menu's first control`,
  );
  await hint(page).waitFor({ state: "hidden" });
  await page.keyboard.press("Escape");
  await back();

  // T4754: a dialog that stays mounted but hidden hides nothing.
  await page.evaluate(() => {
    const kept = document.createElement("div");
    kept.hidden = true;
    kept.dataset.keptDialog = "";
    kept.innerHTML = '<div role="dialog"></div><div data-studio-overlay></div>';
    document.body.append(kept);
  });
  await back();
  await page.evaluate(() => document.querySelector("[data-kept-dialog]").remove());

  const address = page.locator("[data-preview-page]");
  await address.click();
  await hint(page).waitFor({ state: "hidden" });
  await address.click();
  await back();

  if (phone) await more.click();
  await page.getByRole("button", { name: "Media library", exact: true }).click();
  const library = page.getByRole("dialog");
  await library.waitFor();
  await hint(page).waitFor({ state: "hidden" });
  await library.getByRole("button", { name: "Close", exact: true }).click();
  await library.waitFor({ state: "detached" });
  await back();
}

/**
 * T4754: a call under the folded Smith shares the hint's place and stays. An open More menu lies
 * over it where the two meet, and after Escape End call can be pressed (T5054).
 */
async function callUnderMenu(browser, base, name, label, viewport) {
  const { context, page } = await open(browser, base, name, {
    viewport,
    prepare: async (page) => {
      await fakeSpeech(page, { allowCall: true });
      await fakeDetector(page);
      await page.route("**/api/project", async (route) => {
        const response = await route.fetch({ maxRetries: 1 });
        const json = { ...(await response.json()), speech: [{ name: "browser" }] };
        await route.fulfill({ response, json });
      });
    },
  });
  // A phone starts with Smith folded, and a call is started from his panel.
  if ((await face(page).getAttribute("title")) === "Show Smith") await face(page).click();
  await page.getByRole("button", { name: "Start call", exact: true }).click();
  await page.getByRole("button", { name: "End call", exact: true }).waitFor();
  await fold(page);
  const end = page
    .locator("[data-studio-header]")
    .getByRole("button", { name: "End call", exact: true });
  await end.waitFor();
  await page.getByRole("button", { name: "More", exact: true }).click();
  const menu = page.getByRole("group", { name: "More Studio controls" });
  await menu.waitFor();
  const over = await menu.boundingBox();
  const under = await end.locator("..").boundingBox();
  const left = Math.max(over.x, under.x);
  const right = Math.min(over.x + over.width, under.x + under.width);
  const top = Math.max(over.y, under.y);
  const bottom = Math.min(over.y + over.height, under.y + under.height);
  assert.ok(left < right && top < bottom, `${label}: the open menu and the call overlap`);
  assert.ok(
    await menu.evaluate(
      (node, [x, y]) => node.contains(document.elementFromPoint(x, y)),
      [(left + right) / 2, (top + bottom) / 2],
    ),
    `${label}: where they overlap, the menu lies over the call`,
  );
  await page.keyboard.press("Escape");
  await menu.waitFor({ state: "hidden" });
  // A click waits until nothing else would take it, and fails when something stays over the button.
  await end.click({ timeout: 10000 });
  await end.waitFor({ state: "detached" });
  await page.unrouteAll({ behavior: "ignoreErrors" });
  await context.close();
}

export async function checkSmithHint(browser, base, name) {
  for (const [label, viewport] of [
    ["desktop", { width: 1920, height: 1000 }],
    ["phone", { width: 390, height: 844 }],
  ]) {
    const { context, page } = await open(browser, base, name, { viewport });
    // Smith is on screen on a desktop: no hint. A phone starts with him folded.
    if (label === "desktop")
      assert.equal(await hint(page).count(), 0, `${label}: no hint while Smith is shown`);
    await fold(page);
    // After the pointer to bring him back has gone (it comes first and fades), the hint is there.
    await hint(page).waitFor({ timeout: 30000 });
    await inWindow(page, hint(page));
    assert.deepEqual(await stored(page), [], `${label}: showing the hint spends nothing`);
    // The menus are checked at 1440 on a desktop, where the hint lay over them.
    if (label === "desktop") await page.setViewportSize({ width: 1440, height: 900 });
    await givesWay(page, label, label === "phone");
    await page.setViewportSize(viewport);
    // Tab from the face reaches the hint, and Enter opens Smith: the person's own opening.
    await face(page).focus();
    await page.keyboard.press("Tab");
    assert.equal(
      await page.evaluate(() => document.activeElement?.textContent),
      TEXT,
      `${label}: the hint is next to the face in the tab order`,
    );
    await page.keyboard.press("Enter");
    await page.waitForFunction(() =>
      document.querySelector('button.smith-chip[aria-pressed][title="Hide Smith"]'),
    );
    assert.equal(await hint(page).count(), 0, `${label}: the hint goes once Smith opens`);
    assert.equal((await stored(page)).length, 1, `${label}: the opening is remembered`);
    // Folded again, and after a reload: it does not come back. The pointer is made due each time.
    await (await toolbarAction(page, "Help")).click();
    await page.getByRole("button", { name: "Show hints again", exact: true }).click();
    await foldPastPointer(page);
    assert.equal(await hint(page).count(), 0, `${label}: spent, it stays gone`);
    await page.evaluate(() => localStorage.removeItem("smithable:seen-hint:smith-hidden"));
    await page.reload();
    await page
      .frameLocator('iframe[title="App preview"]')
      .locator("body[data-hydrated=true]")
      .waitFor({ timeout: 90000 });
    // A phone starts with him folded, and opening him there would spend the hint anew: he is
    // folded in the wide window, where he is on screen.
    await page.setViewportSize({ width: 1920, height: 1000 });
    await foldPastPointer(page);
    await page.setViewportSize(viewport);
    await page.waitForFunction((width) => innerWidth === width, viewport.width);
    assert.equal(await hint(page).count(), 0, `${label}: spent, it stays gone after a reload`);
    await context.close();
    await callUnderMenu(
      browser,
      base,
      name,
      label,
      label === "desktop" ? { width: 1440, height: 900 } : viewport,
    );
  }

  // A browser that refuses storage: the hint goes for the life of the page, and is back after a
  // reload, which is all that can be said without a place to keep it.
  const { context, page } = await open(browser, base, name, {
    viewport: { width: 1920, height: 1000 },
    denied: true,
  });
  await fold(page);
  await hint(page).waitFor({ timeout: 30000 });
  await hint(page).click();
  await page.waitForFunction(() =>
    document.querySelector('button.smith-chip[aria-pressed][title="Hide Smith"]'),
  );
  await fold(page);
  await page.waitForTimeout(1200);
  assert.equal(await hint(page).count(), 0, "denied storage: gone for this page after its opening");
  assert.deepEqual(await stored(page), [], "denied storage: nothing was written");
  await context.close();
  console.log("ok   the hint beside the folded Smith");
}
