// Smith's walk through the preview after "Show me the app" (T3184), in the Studio walk, on the
// CRM example as a new app: scripts/test-studio.mjs, or scripts/first-look-browser.mjs alone.
import assert from "node:assert/strict";
import { asNewApp } from "./first-look-checks.mjs";

const PREVIEW = 'iframe[title="App preview"]';

/** From a new app's overlay to the walk's first stop: its card in Smith's thread. */
async function startWalk(browser, base, P) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  await asNewApp(page);
  await page.goto(base);
  const overlay = page.getByRole("dialog", { name: /^Smith presents / });
  await overlay.locator('[data-part="app"]').waitFor({ timeout: 30000 * P });
  await overlay
    .getByRole("button", { name: "Show me the app", exact: true })
    .click({ timeout: 60000 * P });
  await overlay.waitFor({ state: "detached" });
  await page.locator('[data-walk-card="0"]').waitFor({ timeout: 30000 * P });
  return page;
}

/** The page the preview has loaded, after any redirect of the app's: never the frame's src. */
async function previewOn(page, path, P) {
  const until = Date.now() + 10000 * P;
  let at;
  do {
    const frame = await (await page.locator(PREVIEW).first().elementHandle())?.contentFrame();
    at = frame?.url().startsWith("http") ? new URL(frame.url()).pathname : undefined;
    if (at === path) return;
    await page.waitForTimeout(100);
  } while (Date.now() < until);
  throw new Error(`the preview has loaded ${at}, not ${path}`);
}

/** The walk is over: the look picker first, then the guide, which starts in Behavior. */
async function guideInBehavior(page, P) {
  await page.locator("[data-walk-card]").waitFor({ state: "detached", timeout: 5000 * P });
  await page
    .getByRole("dialog", { name: "Choose a look", exact: true })
    .getByRole("button", { name: "Cancel", exact: true })
    .click({ timeout: 20000 * P });
  await page
    .locator("[data-guide-card]")
    .first()
    .waitFor({ timeout: 20000 * P });
  await page.getByRole("tab", { name: "Behavior", selected: true }).waitFor();
  assert.equal(await page.locator("[data-walk-card]").count(), 0, "the walk came back");
}

/** To the last stop by its chips; gives the card there, whose chip is Open Behavior. */
async function toLastStop(page) {
  const card = page.locator("[data-walk-card]");
  const count = Number(/of (\d+)/.exec(await card.innerText())?.[1]);
  assert.ok(count > 1, "a walk of one stop checks nothing");
  for (;;) {
    const at = Number(await card.getAttribute("data-walk-card"));
    if (at === count - 1) return card;
    // The walk may go on by itself just as its chip is pressed: then that chip is gone.
    await page
      .locator(`[data-walk-card="${at}"]`)
      .getByRole("button", { name: /^See / })
      .click({ timeout: 2000 })
      .catch(() => {});
    await page.waitForFunction(
      (was) => document.querySelector("[data-walk-card]")?.getAttribute("data-walk-card") !== was,
      String(at),
    );
  }
}

async function onPage(browser, base, P, failed, check) {
  const page = await startWalk(browser, base, P);
  try {
    await check(page);
  } catch (error) {
    await failed?.(page).catch(() => {});
    throw error;
  } finally {
    await page.close();
  }
}

export async function checkSmithWalk(browser, base, { P = 1, failed } = {}) {
  // A line at each stop, with a chip for the next page; a click inside the preview stops it.
  await onPage(browser, base, P, failed, async (page) => {
    const stop = page.locator("[data-walk-card]");
    await stop.getByText(/^This is .+\.$/).waitFor();
    // The CRM's way in is its overview at "/", then the menu's customers.
    await previewOn(page, "/", P);
    assert.equal(
      await page.getByRole("dialog", { name: "Choose a look", exact: true }).count(),
      0,
      "the look picker opened during the walk",
    );
    assert.equal(
      await page.locator("[data-guide-card]").count(),
      0,
      "the guide started during the walk",
    );
    const next = stop.getByRole("button", { name: /^See / });
    const name = (await next.textContent())?.replace(/^See /, "") ?? "";
    await next.click();
    await page.locator('[data-walk-card="1"]').waitFor();
    await stop.getByText(`This is ${name}`, { exact: false }).waitFor();
    await previewOn(page, "/customers", P);
    // The address alone could be one on its way to sign-in: the page itself is there.
    await page.frameLocator(PREVIEW).locator('[data-page="customers"]').waitFor();
    // Still at that stop when the preview is clicked: the click is what stops it.
    await page.locator('[data-walk-card="1"]').waitFor();
    await page
      .frameLocator(PREVIEW)
      .locator("main")
      .first()
      .click({ position: { x: 4, y: 4 } });
    await guideInBehavior(page, P);
  });
  // Left alone it goes on by itself, and from its last stop it ends by itself.
  await onPage(browser, base, P, failed, async (page) => {
    await page.locator('[data-walk-card="1"]').waitFor({ timeout: 30000 * P });
    const last = await toLastStop(page);
    await last.waitFor({ state: "detached", timeout: 30000 * P });
    await guideInBehavior(page, P);
  });
  // The last stop's chip ends it too.
  await onPage(browser, base, P, failed, async (page) => {
    const last = await toLastStop(page);
    await last.getByRole("button", { name: "Open Behavior", exact: true }).click();
    await guideInBehavior(page, P);
  });
  await checkWayOn(browser, base, P, failed);
}

/**
 * A preview whose script cannot start (its route file answers 500 for longer than Studio's tries,
 * a hosted app of 2026-12-25) leaves the owner a way on: Smith offers Studio without it, Studio
 * says so at the preview, and the preview comes by itself once the file does (T5409).
 */
async function checkWayOn(browser, base, P, failed) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await asNewApp(page);
    let held = true;
    await page.route("**/src/routeTree.gen.ts*", (route) =>
      held ? route.fulfill({ status: 500, body: "" }) : route.continue(),
    );
    await page.goto(base);
    const overlay = page.getByRole("dialog", { name: /^Smith presents / });
    // Four loads, eight seconds each.
    await overlay
      .getByRole("button", { name: "Go on to Studio", exact: true })
      .click({ timeout: 90000 * P });
    await overlay.waitFor({ state: "detached" });
    assert.equal(await page.locator("[data-walk-card]").count(), 0, "a walk with no preview");
    const silent = page.locator("[data-preview-silent]");
    await silent.waitFor({ timeout: 60000 * P });
    held = false;
    await silent.waitFor({ state: "detached", timeout: 90000 * P });
    await page.frameLocator(PREVIEW).locator("main").first().waitFor();
  } catch (error) {
    await failed?.(page).catch(() => {});
    throw error;
  } finally {
    await page.close();
  }
}
