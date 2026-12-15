import assert from "node:assert/strict";
import { join } from "node:path";
import { P } from "./patience.mjs";
import { toolbarAction } from "./studio-form-checks.mjs";

/**
 * Waits until the preview there is now has signed in. Its sign-in page is hydrated too, and its
 * address moves on before the app has asked who is signed in: Sign out shows once it knows.
 */
async function previewSignedIn(page) {
  await page
    .frameLocator('iframe[title="App preview"]')
    .locator('body[data-hydrated="true"] [data-part="sign-out"]')
    .first()
    .waitFor({ state: "attached", timeout: 60_000 * P });
}

/** A fresh app session redirects a protected preview before returning through the client router. */
export async function checkStudioLookNavigation(browser, base, label = "Customers", pictures) {
  const context = await browser.newContext({
    viewport: { width: 960, height: 540 },
    deviceScaleFactor: 2,
    colorScheme: "dark",
  });
  const page = await context.newPage();
  try {
    await page.goto(`${base}/?guide=off`);
    const launch = await toolbarAction(page, "Look");
    await launch.waitFor();
    // Finish the ordinary preview's initial load, then exercise a new app session in the editor.
    await previewSignedIn(page);
    const redirected = new Set();
    page.on("framenavigated", (frame) => {
      if (new URL(frame.url()).pathname === "/sign-in") redirected.add(frame);
    });
    await launch.click();
    // Look opens its panel, which may reload the preview (signing it in again). The session ends as
    // the editor's own frame asks for its first page, so that frame is the one that meets sign-in:
    // ended before, the preview may have signed in again by then (T3621).
    const more = page.getByRole("button", { name: "Customize", exact: true });
    await more.waitFor();
    await previewSignedIn(page);
    let ended = false;
    await page.route(
      (url) => url.searchParams.has("__sm_look"),
      async (route) => {
        if (!ended && route.request().isNavigationRequest()) {
          ended = true;
          await context.clearCookies();
        }
        await route.continue();
      },
    );
    await more.click();
    const dialog = page.getByRole("dialog", { name: "Look", exact: true });
    await dialog.getByRole("tab", { name: "Customize", exact: true }).click();
    await dialog.getByRole("button", { name: label, exact: true }).click();
    const element = await dialog.locator("iframe[data-frame]").first().elementHandle();
    const frame = await element.contentFrame();
    await frame.locator("#sm-theme").waitFor({ state: "attached", timeout: 60000 });
    await frame.waitForFunction(() => document.documentElement.dataset.appearance === "light");
    await dialog.getByRole("status").filter({ hasText: "Draft preview ready" }).waitFor();
    assert.ok(redirected.has(frame), "the test did not exercise the sign-in redirect");
    assert.ok(new URL(frame.url()).searchParams.has("__sm_look"));
    await dialog.getByRole("button", { name: "Dark", exact: true }).click();
    await frame.waitForFunction(() => document.documentElement.dataset.appearance === "dark");
    await dialog.getByRole("button", { name: "Light", exact: true }).click();
    await frame.waitForFunction(() => document.documentElement.dataset.appearance === "light");
    if (pictures) await page.screenshot({ path: join(pictures, "look-after-sign-in.png") });
    console.log("  ✓ Look connects after a sign-in return and follows Light/Dark");
  } catch (error) {
    if (pictures)
      await page
        .screenshot({ path: join(pictures, "look-navigation-failure.png") })
        .catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}
