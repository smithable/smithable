import { P } from "./patience.mjs";

/** An entry of the No code form by its name in the files; its heading says the name in words. */
export const formEntry = (scope, name) => scope.locator(`details[data-path$='"${name}"]']`);

export async function openFormEntry(scope, name) {
  const entry = formEntry(scope, name).first();
  if (!(await entry.evaluate((details) => details.open)))
    await entry.locator(":scope > summary").click();
  return entry;
}

// The inner page can show its Select cursor before Studio accepts input from the frame.
export const livePreview = (page) => page.frameLocator('iframe[title="App preview"]:not([inert])');

export async function openPreviewAddress(page) {
  const pageName = page.locator("[data-preview-page]");
  await pageName.waitFor();
  if ((await pageName.getAttribute("aria-expanded")) !== "true") await pageName.click();
  return page.getByRole("combobox", { name: "Preview address", exact: true });
}

/**
 * Leaves the field being typed in, by moving to the toolbar's Look. Look is off while an earlier
 * change is still being saved, and a button that is off takes no focus: the field would never be
 * left, and what was typed never written (T5297).
 */
export async function leaveField(page) {
  const look = page.getByRole("button", { name: "Look", exact: true });
  await look.and(page.locator(":enabled")).focus();
}

/**
 * Waits until focus is back on a control after what it opened has closed. Studio gives it back just
 * after the panel has left the page, so one look at that moment can find it nowhere (T6297).
 */
export async function focusReturned(control, message) {
  const button = await control.elementHandle();
  await control
    .page()
    .waitForFunction((node) => document.activeElement === node, button, { timeout: 5000 * P })
    .catch((cause) => {
      throw new Error(message, { cause });
    });
}

export async function toolbarAction(page, name) {
  const header = page.locator("[data-studio-header]");
  await header.waitFor();
  const action = header.getByRole("button", { name, exact: true });
  if (!(await action.isVisible())) {
    const more = header.getByRole("button", { name: "More", exact: true });
    if ((await more.getAttribute("aria-expanded")) !== "true") await more.click();
  }
  return action;
}

export async function openSettings(page) {
  const settings = await toolbarAction(page, "All settings");
  if ((await settings.getAttribute("aria-pressed")) !== "true") await settings.click();
}

/** All settings open with Code mode on: the switch, off at first, is kept per person (T2072). */
export async function codeModeOn(page) {
  await openSettings(page);
  const toggle = page.locator("[data-part=code-mode]");
  if (!(await toggle.isChecked())) await toggle.check();
}

export async function openStudioGuide(page) {
  await (await toolbarAction(page, "Help")).click();
  await page.getByRole("button", { name: "Tour Studio", exact: true }).click();
}

export async function checkAppOwnsPhoneSwipe(page) {
  const frame = 'iframe[title="App preview"]';
  const arrow = (name) => page.getByRole("button", { name, exact: true });
  const showApp = arrow("Show the app");
  if (await showApp.isVisible()) await showApp.click();
  await page.waitForFunction((selector) => {
    const box = document.querySelector(selector)?.getBoundingClientRect();
    return box && Math.abs(box.left) < 2;
  }, frame);
  await page.evaluate((selector) => {
    delete document.documentElement.dataset.previewSwipeFixture;
    // The frame's window at the message, not now: the preview may reload in between (T1994).
    const receive = (event) => {
      const previewWindow = document.querySelector(selector)?.contentWindow;
      if (event.source !== previewWindow || event.data?.type !== "swipe") return;
      document.documentElement.dataset.previewSwipeFixture = "seen";
      window.removeEventListener("message", receive);
    };
    window.addEventListener("message", receive);
  }, frame);
  // Deliver the app's legacy swipe message from the frame without relying on its editor state.
  const studioOrigin = new URL(page.url()).origin;
  // In the settled preview: a reload under the step detaches the frame it evaluated in (T1994),
  // so a detached frame is taken again once, after the new page has hydrated.
  const post = async () => {
    const body = page.frameLocator(frame).locator("body[data-hydrated=true]");
    await body.waitFor({ timeout: 60000 });
    await body.evaluate((_, origin) => {
      parent.postMessage({ source: "smithable-preview", type: "swipe", direction: 1 }, origin);
    }, studioOrigin);
  };
  await post().catch((error) => {
    if (!/detached/i.test(String(error))) throw error;
    return post();
  });
  await page.locator('html[data-preview-swipe-fixture="seen"]').waitFor({ state: "attached" });
  await page.locator("main").evaluate(async (row) => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    await Promise.all(row.getAnimations().map((animation) => animation.finished.catch(() => {})));
  });
  const appBounds = await page.locator(frame).boundingBox();
  if (
    !appBounds ||
    Math.abs(appBounds.x) > 2 ||
    !(await arrow("Show settings").isVisible()) ||
    !(await arrow("Show Smith").isVisible())
  )
    throw new Error("a swipe inside the app switched Studio away from its preview");
}

export async function openSmith(page) {
  const face = page
    .locator("[data-studio-header]")
    .locator('button[aria-label="Smith"], button[aria-label="Smith, a question is waiting"]');
  await face.waitFor({ state: "attached" });
  if ((await face.getAttribute("aria-pressed")) === "false") await face.click();
  return face;
}
