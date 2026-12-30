import assert from "node:assert/strict";
import { receipt } from "./receipt.mjs";
import { toolbarAction } from "./studio-form-checks.mjs";

export function stubPictureCatalogue(context) {
  // This check exercises the theme-only/offline path; picture sets have their own real-library fixture.
  return context.route("**/api/picture-styles?*", (route) =>
    route.fulfill({
      json: { project: new URL(route.request().url()).searchParams.get("project"), styles: [] },
    }),
  );
}

/** The operations a page sends, by name. */
function operations(page) {
  const sent = [];
  page.on("request", (request) => {
    if (new URL(request.url()).pathname === "/api/op" && request.method() === "POST")
      sent.push(JSON.parse(request.postData() ?? "{}").name);
  });
  return sent;
}

/** These cases exercise the presentation-first order for browsers that completed welcome. */
export async function skipVoiceWelcome(target) {
  await target.addInitScript(() => localStorage.setItem("smithable:voice-welcome", "previous app"));
}

/**
 * The app as made, whatever ran on it before (T1163): Studio reads it from the project, so the
 * picker opens as for a new app. For checks on a project that earlier checks have changed.
 */
export async function asNewApp(target) {
  await skipVoiceWelcome(target);
  await target.route("**/api/project", async (route) => {
    // A request still in flight when Studio stops (the checks' end) is reset: that page is done
    // with, and an uncaught rejection here would end the whole check. The page then sees only
    // "Failed to fetch", so the reason is said here: mid-check it is the failure's cause (T1609).
    // Only its first line: Playwright's call log after it can list the request's headers.
    // One retry of a reset: Playwright's Node side keeps sockets alive with no idle limit, and a
    // loaded driver can reuse one just as Studio's server closes it for idling (Node's 5 s and
    // its 1 s buffer); Chrome resends such a GET itself, so only the test's requests need it
    // (T1660; every GET the Studio checks make from Node passes the same). A route sees every
    // method, and a write is never sent twice.
    let step = "fetch";
    try {
      const response = await route.fetch({
        maxRetries: route.request().method() === "GET" ? 1 : 0,
      });
      step = "parse";
      const json = { ...(await response.json()), asMade: true };
      step = "fulfill";
      await route.fulfill({ response, json });
    } catch (error) {
      console.log(
        `    (asNewApp: /api/project failed at ${step}, ${new Date().toISOString()}: ${String(error?.message ?? error).split("\n")[0]})`,
      );
      await route.abort().catch(() => {});
    }
  });
}

/**
 * A new app opens on Smith's overlay, and the first look picker comes once it is closed
 * (T2465). For a check about the picker alone: skip the overlay when it comes first.
 */
export async function pastOverlay(page) {
  const overlay = page.getByRole("dialog", { name: /^Smith presents / });
  const picker = page.getByRole("dialog", { name: "Choose a look", exact: true });
  await overlay.or(picker).first().waitFor();
  if (await overlay.count()) {
    assert.equal(await picker.count(), 0, "the look picker opened over Smith's overlay");
    await overlay.getByRole("button", { name: "Skip", exact: true }).click();
    await overlay.waitFor({ state: "detached" });
  }
}

/**
 * While the picker is open only the preview and the picker show; closing brings back the rest.
 * A theme card is only tried on in the preview (T1164): no operation, and Cancel takes it off.
 */
async function checkPickerAlone(browser, base, shot, phone = false) {
  // Docked Smith, and No code as a third window.
  const viewport = phone ? { width: 390, height: 700 } : { width: 1366, height: 900 };
  const context = await browser.newContext({ viewport });
  await stubPictureCatalogue(context);
  await asNewApp(context);
  await context.addInitScript(() =>
    localStorage.setItem(
      "smithable:windows",
      JSON.stringify({ layout: "three", slots: ["smith", "preview", "manual"], manual: "nocode" }),
    ),
  );
  const page = await context.newPage();
  const windows = () =>
    page.locator("[data-window]:visible").evaluateAll((all) => all.map((w) => w.dataset.window));
  try {
    await page.goto(base);
    await pastOverlay(page);
    const picker = page.getByRole("dialog", { name: "Choose a look", exact: true });
    await picker.waitFor();
    // The preview is its own box, not a [data-window]: beside the picker it is all that shows.
    await page.locator("[data-guide-view]").waitFor();
    if (phone) {
      // The swipe row keeps the other windows mounted offscreen. Wait for the preview's slot
      // and rule out any visible pixels from another window.
      await page.waitForFunction(() => {
        const preview = document.querySelector("[data-guide-view]");
        if (!preview) return false;
        const windows = document.querySelectorAll("[data-window]");
        return new Promise((resolve) => {
          const observer = new IntersectionObserver((entries) => {
            observer.disconnect();
            // Use the browser's clipped rectangle and compare on the device pixel grid.
            // The translated row can leave a floating-point sliver at the viewport edge.
            const pixel = (coordinate) => Math.round(coordinate * window.devicePixelRatio);
            const visible = entries.filter(
              ({ intersectionRect: box }) =>
                pixel(box.right) > pixel(box.left) && pixel(box.bottom) > pixel(box.top),
            );
            resolve(visible.length === 1 && visible[0].target === preview);
          });
          observer.observe(preview);
          for (const panel of windows) observer.observe(panel);
        });
      });
    } else {
      assert.deepEqual(await windows(), [], "windows beside the open picker");
    }
    const sent = operations(page);
    const tried = page.frameLocator('iframe[title="App preview"]').locator("#sm-theme");
    // By its name: a locator on aria-pressed="false" would move to another card after the click.
    const name = await picker
      .locator('button[aria-pressed="false"]')
      .first()
      .getAttribute("aria-label");
    assert.ok(name, "a theme card needs an accessible name");
    const other = picker.getByRole("button", { name, exact: true });
    await other.click();
    assert.equal(await other.getAttribute("aria-pressed"), "true", "the card shows chosen at once");
    await tried.waitFor({ state: "attached" });
    if (phone) await picker.getByRole("button", { name: "Close first look", exact: true }).click();
    else await page.keyboard.press("Escape");
    await picker.waitFor({ state: "detached" });
    await tried.waitFor({ state: "detached" });
    assert.deepEqual(sent, [], "a tried or cancelled theme wrote something");
    if (phone) return;
    await page.locator("[data-window='manual']").waitFor();
    assert.deepEqual((await windows()).sort(), ["manual", "smith"], "windows after the picker");
    // A change of the look with nothing named opens Look with Smith's line, by rule and with no
    // model, never "This changes nothing" (T2347).
    // The guide off: a guide that has started takes no typing.
    await page.goto(`${base}/?guide=off`);
    const box = page.getByRole("textbox", { name: "Describe a change, or ask a question" });
    await box.fill("Change the font");
    await box.press("Enter");
    // Smith's line first: it says the request was read as one for the look.
    await page
      .getByText("Here is the look: pick a font under Font, or tell me which one.")
      .first()
      .waitFor()
      .catch(async (error) => {
        const said = await page
          .locator('[data-window="smith"]')
          .innerText()
          .catch(() => "");
        throw new Error(
          `no look line after "Change the font"; Smith's window ends: ${said.slice(-400)}`,
          { cause: error },
        );
      });
    // Look opens: its panel, or the look editor for an app without a look file of its own.
    await page.locator(".look-panel, dialog.look-editor-dialog[open]").first().waitFor();
    assert.deepEqual(sent, [], "a look request wrote something");
  } catch (error) {
    if (shot) await page.screenshot({ path: shot }).catch(() => {});
    throw error;
  } finally {
    await context.close();
  }
}

/** `shot`: where a failure's picture goes (CI keeps the Studio check's failure.png). */
export async function checkFirstLook(browser, base, shot) {
  await checkPickerAlone(browser, base, shot);
  await checkPickerAlone(browser, base, shot, true);
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  await skipVoiceWelcome(context);
  const page = await context.newPage();
  await stubPictureCatalogue(context);
  const project = () =>
    page.evaluate(() => fetch("/api/project").then((response) => response.json()));
  const write = (name, args) =>
    page.evaluate(
      async ({ name, args }) => {
        const response = await fetch("/api/op", {
          method: "POST",
          headers: { "content-type": "application/json", "x-smithable": "1" },
          body: JSON.stringify({ name, args }),
        });
        return response.json();
      },
      { name, args },
    );
  const picker = page.getByRole("dialog", { name: "Choose a look", exact: true });
  const panel = page.getByRole("complementary", { name: "Look", exact: true });
  // Only the choice's own operation, not another one Studio sends meanwhile.
  const waitChoice = async (button, settled = ".first-look", name = "setTheme") => {
    const { body: result } = await receipt(
      page,
      "/api/op",
      () => button.click(),
      (sent) => sent?.name === name,
    );
    assert.ok(result.ok, result.output);
    assert.match(result.change, /^[a-f0-9]{40}$/);
    assert.match(result.revision, /^[a-f0-9]{64}$/);
    await button.waitFor();
    await page.waitForFunction(
      (settled) => document.querySelector(`${settled}[aria-busy="false"]`),
      settled,
    );
    return result;
  };
  const tried = page.frameLocator('iframe[title="App preview"]').locator("#sm-theme");
  // A Look card only tries its theme on in the preview; Apply makes the one setTheme.
  const applyCard = async (name) => {
    const before = (await project()).files.ux;
    await panel.getByRole("button", { name, exact: true }).click();
    await panel.getByRole("button", { name, pressed: true }).waitFor();
    await tried.waitFor({ state: "attached" });
    assert.equal((await project()).files.ux, before, "a tried Look card wrote something");
    // The tried card says so; "In use" stays with the app's theme until Apply.
    await panel.getByText("· Trying on", { exact: true }).waitFor();
    assert.equal(await panel.getByText("· In use", { exact: true }).count(), 1);
    // Its Apply comes up in the panel's foot, right of Customize (T1195), on a phone's sheet too.
    const apply = panel.getByRole("button", { name: "Apply", exact: true });
    const [applyAt, customizeAt] = await Promise.all([
      apply.boundingBox(),
      panel.getByRole("button", { name: "Customize", exact: true }).boundingBox(),
    ]);
    assert.ok(
      applyAt && customizeAt && applyAt.x > customizeAt.x && applyAt.y >= customizeAt.y - 1,
      "Apply is not right of Customize in the panel's foot",
    );
    return waitChoice(apply, ".look-panel");
  };
  try {
    await page.goto(base);
    if (!(await project()).asMade) {
      // An app changed since it was made opens without the picker (T1163); as made, it opens.
      await page.getByRole("button", { name: "Look", exact: true }).waitFor();
      await page.waitForTimeout(1000);
      assert.equal(await picker.count(), 0, "the picker opened on a changed app");
      await asNewApp(context);
      await page.goto(base);
    }
    // Smith presents the new app first; the picker waits until the overlay is closed (T2465).
    const overlay = page.getByRole("dialog", { name: /^Smith presents / });
    await overlay.waitFor();
    const openedOn = (await project()).revision;
    assert.equal(await picker.count(), 0, "the look picker opened over Smith's overlay");
    // While Smith presents there is nothing to type or say: no box, mic or call; they come with
    // the app (T2347).
    assert.equal(
      await page.getByRole("textbox", { name: "Describe a change, or ask a question" }).count(),
      0,
      "the box shows while Smith presents",
    );
    assert.equal(
      await page.getByRole("button", { name: /^(Start call|Mic: )/ }).count(),
      0,
      "the mic or the call shows while Smith presents",
    );
    await overlay.getByRole("button", { name: "Skip", exact: true }).click();
    await overlay.waitFor({ state: "detached" });
    await picker.waitFor();
    // A change while the picker is open (as the build's own later writes, pictures and starter
    // content, made in T2465's case) moves the revision the page opened on.
    // Studio reads the project again on the change's event, as it does for any change.
    // Only the answer that carries the moved revision counts: an earlier read can still be on
    // its way (T2488).
    let tell;
    const movedTo = new Promise((resolve) => {
      tell = resolve;
    });
    const reread = page.waitForResponse(async (r) => {
      if (new URL(r.url()).pathname !== "/api/project" || r.request().method() !== "GET")
        return false;
      const body = await r.json().catch(() => undefined);
      return body !== undefined && body.revision === (await movedTo);
    });
    const moved = await write("setApp", { timezone: "Europe/Mariehamn" });
    assert.ok(moved.ok, moved.output);
    // Asked outside the page, so that this read is not the one waited for.
    const asked = await page.request.get(`${base}/api/project`, { maxRetries: 1 });
    tell((await asked.json()).revision);
    await reread;
    await picker.getByText("Hi, I’m Smith. Let’s give your app a look.", { exact: true }).waitFor();
    await picker.getByRole("heading", { name: "Which look feels right?", exact: true }).waitFor();
    assert.equal(await page.getByRole("dialog", { name: /^Smith presents / }).count(), 0);
    assert.equal(await page.getByRole("button", { name: "Pictures", exact: true }).count(), 0);
    const current = await picker.getByRole("button", { pressed: true }).getAttribute("aria-label");
    const first = picker.getByRole("list", { name: "Themes", exact: true }).getByRole("button");
    assert.equal(
      await first.first().getAttribute("aria-label"),
      current,
      "the app's theme is not first",
    );
    // Filter buttons themselves (rather than descendants).
    const alternativeName = await picker
      .locator('button[aria-pressed="false"]')
      .first()
      .getAttribute("aria-label");
    // By its name, as above: the app's own theme is the first unpressed card once another is tried.
    const alternative = picker.getByRole("button", { name: alternativeName, exact: true });
    // Trying two themes on writes nothing; Keep makes the one change.
    const sent = operations(page);
    await picker.locator('button[aria-pressed="false"]').last().click();
    await alternative.click();
    await picker.getByRole("button", { name: alternativeName, pressed: true }).waitFor();
    assert.deepEqual(sent, [], "a tried theme wrote something");
    // The app changed while the picker waited, so the revision moved: Keep
    // sends the moved one, never the one the page opened on, and is accepted (T2465's 409).
    const now = (await project()).revision;
    assert.notEqual(now, openedOn, "the change did not move the revision: nothing is proved");
    await tried.waitFor({ state: "attached" });
    await page.evaluate(() => {
      const current = document.querySelector('iframe[title="App preview"]');
      const status = "Updating the preview…";
      window.keepPreview = { current, dimmed: false, updating: false };
      const observer = new MutationObserver(() => {
        const previous = document.querySelector('iframe[title="Previous preview"]');
        const updating = [...document.querySelectorAll('[role="status"]')].some(
          (node) => node.textContent === status,
        );
        window.keepPreview.dimmed ||= previous?.classList.contains("opacity-60") === true;
        window.keepPreview.updating ||= updating;
      });
      observer.observe(document.querySelector('[data-guide="preview"]'), {
        childList: true,
        subtree: true,
        attributes: true,
      });
    });
    let keptRevision;
    const { status: keptStatus, body: keptResult } = await receipt(
      page,
      "/api/op",
      () => picker.getByRole("button", { name: "Keep this look", exact: true }).click(),
      (body) => {
        if (body?.name !== "setTheme") return false;
        keptRevision = body.expectedRevision;
        return true;
      },
    );
    assert.equal(keptRevision, now, "Keep sent a revision older than the app's");
    assert.equal(keptStatus, 200, `Keep was refused: ${JSON.stringify(keptResult).slice(0, 200)}`);
    assert.ok(keptResult.ok, keptResult.output);
    await picker.waitFor({ state: "detached" });
    await page.waitForFunction(
      () => {
        const current = document.querySelector('iframe[title="App preview"]');
        return (
          current &&
          current !== window.keepPreview.current &&
          !document.querySelector('iframe[title="Previous preview"]')
        );
      },
      undefined,
      { timeout: 45000 },
    );
    assert.deepEqual(
      await page.evaluate(() => {
        const { dimmed, updating } = window.keepPreview;
        return { dimmed, updating };
      }),
      { dimmed: false, updating: false },
      "Keep dimmed the preview or displayed a second waiting state",
    );
    assert.deepEqual(sent, ["setTheme"], "Keep made other changes than one setTheme");
    const kept = await project();
    // Keep applied (one setTheme, accepted above): the overlay does not come back after it.
    assert.equal(await overlay.count(), 0, "Smith's overlay came back after the picker");
    // Look in the toolbar opens the panel beside the preview, independent of the presentation.
    await page.goto(`${base}/?guide=off`);
    const look = page.getByRole("button", { name: "Look", exact: true });
    await look.click();
    assert.equal(await look.getAttribute("aria-pressed"), "true");
    await panel.getByRole("button", { name: alternativeName, pressed: true }).waitFor();
    // The theme in use leads the list; the rest are a scroll away, and the list says so.
    const cards = panel.getByRole("list", { name: "Themes", exact: true }).getByRole("button");
    assert.equal(await cards.first().getAttribute("aria-label"), alternativeName);
    assert.ok((await cards.count()) > 8, "Look lists only a few themes");
    await panel.locator("[data-more-themes]").waitFor();
    const opened = await panel.boundingBox();
    const preview = await page.locator("[data-guide-view]").boundingBox();
    assert.ok(
      opened &&
        preview &&
        (preview.x >= opened.x + opened.width - 1 || preview.x + preview.width <= opened.x + 1),
      "the Look panel covers the preview",
    );
    await applyCard(current);
    // A density and a font are only tried on, as a theme is (T4161): nothing is sent or written
    // until Apply, which keeps both in one setTheme (a batch when a setting is put back to the theme's own), one Undo step.
    const settingOps = operations(page);
    const beforeSettings = (await project()).files.ux;
    await panel.getByLabel("Density", { exact: true }).selectOption("compact");
    const fontSelect = panel.getByLabel("Font", { exact: true });
    const fontChoice = await fontSelect.locator("option").nth(1).getAttribute("value");
    assert.ok(fontChoice, "Look lists no font to try");
    // Each font is named in its own font (T4174), from the app's own packages: none is linked
    // before the list is used.
    const fontLinks = page.locator('link[href^="/api/fonts/"]');
    assert.equal(await fontLinks.count(), 0, "Look linked fonts before the list was used");
    await fontSelect.click();
    await page.waitForFunction(() => {
      const links = [...document.querySelectorAll('link[href^="/api/fonts/"]')];
      return links.length > 0 && links.every((link) => link.sheet);
    });
    const unshown = await fontSelect.evaluate(async (select) => {
      const missing = [];
      for (const option of [...select.options].slice(1)) {
        const family = option.style.fontFamily;
        const faces = family ? await document.fonts.load(`16px ${family}`).catch(() => []) : [];
        if (!faces.length) missing.push(option.value);
      }
      return missing;
    });
    assert.deepEqual(unshown, [], "fonts in the list whose face did not load");
    assert.equal(
      await fontSelect.evaluate((select) => getComputedStyle(select).appearance),
      "base-select",
    );
    // Escape closes the open list and no more: closing Look would apply the density tried above,
    // which the check below that nothing is written would see.
    const listOpen = () => fontSelect.evaluate((select) => select.matches(":open"));
    assert.equal(await listOpen(), true, "a click did not open the font list");
    await page.keyboard.press("Escape");
    assert.equal(await listOpen(), false, "Escape left the font list open");
    // The restyled button is one line, as tall as the selects beside it.
    const height = async (control) => (await control.boundingBox())?.height;
    assert.equal(
      await height(fontSelect),
      await height(panel.getByLabel("Density", { exact: true })),
    );
    assert.equal(
      await fontSelect.evaluate((select) => select.scrollHeight <= select.clientHeight),
      true,
      "the font list's button wraps",
    );
    await fontSelect.selectOption(fontChoice);
    await tried.waitFor({ state: "attached" });
    await panel.getByText(/^Only the preview shows .*font.*density/).waitFor();
    assert.equal(
      (await project()).files.ux,
      beforeSettings,
      "a tried density or font wrote something",
    );
    assert.deepEqual(settingOps, [], "a tried density or font sent an operation");
    // A color picked and Apply pressed at once still keeps the color (the draft takes it at once).
    await panel.getByLabel("Brand color", { exact: true }).fill("#336699");
    await panel.getByRole("button", { name: "Apply", exact: true }).click();
    await page.waitForFunction(() => document.querySelector('.look-panel[aria-busy="false"]'));
    const appliedSettings = (await project()).files.ux;
    assert.match(appliedSettings, /#336699/i, "Apply pressed at once dropped the color");
    assert.match(appliedSettings, /density: compact/);
    assert.ok(appliedSettings.includes(fontChoice), "Apply did not keep the font tried on");
    assert.deepEqual(
      settingOps,
      ["setTheme"],
      "Apply of a density and a font was not one setTheme",
    );
    // Cancel undoes both, newest first, back to the exact opening bytes.
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    await panel.waitFor({ state: "detached" });
    assert.equal(
      (await project()).files.ux,
      kept.files.ux,
      "Cancel did not restore the opening bytes",
    );
    // The X closes and keeps.
    await look.click();
    await applyCard(current);
    const chosen = await project();
    await panel.getByRole("button", { name: "Apply and close Look", exact: true }).click();
    await panel.waitFor({ state: "detached" });
    assert.equal((await project()).files.ux, chosen.files.ux, "Close did not keep the change");
    // A theme only tried on is applied by Close, one setTheme (one Undo away), and comes off.
    await look.click();
    await panel.getByRole("button", { name: alternativeName, exact: true }).click();
    await tried.waitFor({ state: "attached" });
    const closing = operations(page);
    await panel.getByText("Closing keeps changes.", { exact: true }).waitFor();
    await panel.getByRole("button", { name: "Apply and close Look", exact: true }).click();
    await panel.waitFor({ state: "detached" });
    await tried.waitFor({ state: "detached" });
    assert.deepEqual(closing, ["setTheme"], "Close made other changes than one setTheme");
    const closedWith = await project();
    assert.notEqual(closedWith.files.ux, chosen.files.ux, "Close did not apply the tried theme");
    // Cancel takes a theme only tried on off, and writes nothing.
    await look.click();
    await panel.getByRole("button", { name: current, exact: true }).click();
    await tried.waitFor({ state: "attached" });
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    await panel.waitFor({ state: "detached" });
    await tried.waitFor({ state: "detached" });
    assert.equal((await project()).files.ux, closedWith.files.ux, "Cancel kept a tried theme");
    await look.click();
    await applyCard(current);
    // A second writer's operation runs through the daemon, as another browser or CLI would.
    const other = await write("setTheme", { density: "compact" });
    assert.ok(other.ok, other.output);
    const external = await project();
    await panel.getByRole("button", { name: "Cancel", exact: true }).click();
    await panel.waitFor({ state: "detached" });
    assert.equal(
      (await project()).files.ux,
      external.files.ux,
      "Cancel changed the intervening writer's bytes",
    );
    await page.getByText(/Cancel could not restore the opening look/).waitFor();
    await page.goto(base);
    await page.getByRole("button", { name: "Look", exact: true }).waitFor();
    assert.equal(await picker.count(), 0, "seen picker returned after reload");
    assert.equal(
      await page.getByRole("complementary", { name: "Smith", exact: true }).isVisible(),
      false,
    );
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(`${base}/?guide=off`);
    await (await toolbarAction(page, "Look")).click();
    const sheet = page.locator('[data-look-panel="sheet"]');
    await sheet.waitFor();
    const box = await sheet.boundingBox();
    assert.ok(box && box.y > 250 && box.height < 550, "phone Look is not a lower sheet");
    // Customize starts the lab from the tried theme and settings, written by nothing until Save; Cancel there undoes Look's changes too.
    const beforeCustomize = await project();
    const labOps = operations(page);
    await panel.getByLabel("Density", { exact: true }).selectOption("comfortable");
    await tried.waitFor({ state: "attached" });
    assert.equal(
      (await project()).files.ux,
      beforeCustomize.files.ux,
      "a tried density wrote something",
    );
    await panel
      .getByRole("list", { name: "Themes", exact: true })
      .locator('button[aria-pressed="false"]')
      .first()
      .click();
    await tried.waitFor({ state: "attached" });
    await panel.getByRole("button", { name: "Apply", exact: true }).waitFor();
    await panel.getByRole("button", { name: "Customize", exact: true }).click();
    const lab = page.getByRole("dialog", { name: "Look", exact: true });
    await lab.getByRole("button", { name: "Back to Look", exact: true }).waitFor();
    // Customize writes nothing: the density tried on waits in the lab as "not saved yet", with the
    // theme, and the lab's one Apply keeps both as one operation.
    await lab.getByText(/^Not saved yet: .*density/).waitFor();
    assert.equal(
      (await project()).files.ux,
      beforeCustomize.files.ux,
      "Customize wrote the density tried on",
    );
    assert.equal(
      (await project()).revision,
      beforeCustomize.revision,
      "Customize moved the revision",
    );
    assert.deepEqual(labOps, [], "Customize sent an operation");
    assert.equal(await lab.getByRole("button", { name: "Save them", exact: true }).count(), 0);
    await lab.getByRole("button", { name: "Apply look", exact: true }).click();
    await lab.getByText(/^Not saved yet/).waitFor({ state: "detached" });
    assert.deepEqual(labOps, ["applyTheme"], "the lab's Apply was not one operation");
    assert.match((await project()).files.ux, /density: comfortable/, "Apply dropped the density");
    assert.equal(await page.getByRole("dialog", { name: /^Smith presents / }).count(), 0);
    await lab.getByRole("button", { name: "Cancel", exact: true }).click();
    await lab.waitFor({ state: "detached" });
    assert.equal(
      (await project()).files.ux,
      beforeCustomize.files.ux,
      "the lab's Cancel did not undo Look's changes",
    );
    console.log(
      "  ✓ first look and Look panel: a tried theme writes nothing (picker and Look cards), Apply at the foot one setTheme, in-use first and more by scrolling, Close applies a tried one, Cancel takes it off, Keep one setTheme before presentation, Cancel exact own changes, Close keeps, refuse intervening change, phone sheet, Customize from the tried theme and its Cancel undoes all",
    );
  } finally {
    await context.close();
  }
}
