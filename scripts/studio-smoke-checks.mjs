import assert from "node:assert/strict";
import { join } from "node:path";
import { stubPictureCatalogue } from "./first-look-checks.mjs";
import { write } from "./studio-fixture.mjs";
import {
  checkAppOwnsPhoneSwipe,
  codeModeOn,
  focusReturned,
  livePreview,
  openFormEntry,
  openPreviewAddress,
  openSettings,
  openSmith,
  openStudioGuide,
  toolbarAction,
} from "./studio-form-checks.mjs";
import { checkStudioGuideSpeech } from "./studio-guide-speech-checks.mjs";
import { checkStudioHistory } from "./studio-history-checks.mjs";

export async function checkWindowDismissal(page) {
  const outbox = page.getByRole("dialog", { name: "Outbox", exact: true });
  const edit = outbox.getByRole("button", { name: /^Edit mail template for / }).first();
  const template = page.getByRole("dialog", { name: /^Edit mail template for / });
  const subject = template.getByRole("textbox", { name: "Subject", exact: true });
  const question = template.getByRole("dialog", { name: "Discard mail template draft?" });
  const close = template.getByRole("button", { name: "Close template", exact: true });
  await (await toolbarAction(page, "Outbox")).click();
  await edit.click();
  const original = await subject.inputValue();
  const draft = `${original} (draft)`;
  await subject.fill(draft);
  await subject.press("Escape");
  await question.waitFor();
  await question.getByRole("button", { name: "Keep editing", exact: true }).press("Escape");
  await question.waitFor({ state: "hidden" });
  await focusReturned(subject, "Escape from the discard question did not return to Subject");
  assert.equal(await subject.inputValue(), draft);
  await close.click();
  await question.getByRole("button", { name: "Keep editing", exact: true }).click();
  await question.waitFor({ state: "hidden" });
  await focusReturned(subject, "Keeping the draft did not return to Subject");
  assert.equal(await subject.inputValue(), draft);
  await template.getByRole("button", { name: "Back to Mail", exact: true }).click();
  await question.getByRole("button", { name: "Discard changes", exact: true }).click();
  await template.waitFor({ state: "detached" });
  await focusReturned(edit, "Closing the template did not return to Outbox");
  await edit.click();
  assert.equal(await subject.inputValue(), original);
  await close.click();
  await template.waitFor({ state: "detached" });
  await outbox.getByRole("button", { name: "Close", exact: true }).click();
  await outbox.waitFor({ state: "detached" });

  const assets = Array.from({ length: 60 }, (_, index) => ({
    id: `m_${String(index).padStart(26, "0")}`,
    kind: "image",
    state: "ready",
    name: `Fixture image ${index}`,
  }));
  const mediaRoute = /\/_smithable\/media(\/|\?|$)/;
  let deletes = 0;
  await page.route(mediaRoute, (route) => {
    if (route.request().method() === "DELETE") deletes += 1;
    return new URL(route.request().url()).pathname === "/_smithable/media"
      ? route.fulfill({ json: { assets } })
      : route.fulfill({ status: 404 });
  });
  try {
    const library = page.getByRole("dialog", { name: "Media library", exact: true });
    const closeLibrary = library.getByRole("button", { name: "Close", exact: true });
    await (await toolbarAction(page, "Media library")).click();
    const tile = library.getByRole("button", { name: "Picture: Fixture image 0", exact: true });
    await tile.click();
    const remove = library.getByRole("button", { name: "Delete", exact: true }).first();
    const deleteQuestion = library.getByRole("alertdialog", { name: "Delete this file" });
    await remove.click();
    await deleteQuestion.getByRole("button", { name: "Keep it", exact: true }).press("Escape");
    await deleteQuestion.waitFor({ state: "detached" });
    await focusReturned(remove, "Escape from Delete did not restore its opener");
    assert.equal(await tile.getAttribute("aria-pressed"), "true");
    await library.evaluate((node) => {
      node.scrollTop = node.scrollHeight;
    });
    assert.ok(await library.evaluate((node) => node.scrollTop > 0));
    assert.ok(
      await closeLibrary.evaluate((node) => {
        const { x, y, width, height } = node.getBoundingClientRect();
        return node.contains(document.elementFromPoint(x + width / 2, y + height / 2));
      }),
      "The media library's Close must stay reachable when its contents scroll",
    );
    await closeLibrary.click();
    await library.waitFor({ state: "detached" });
    assert.equal(deletes, 0);
  } finally {
    await page.unroute(mediaRoute);
  }
}

async function checkBuilder(page, phone) {
  const tab = (name) => page.getByRole("tab", { name, exact: true });
  const hint = (name) => page.getByRole("button", { name, exact: true });
  const look = page.getByRole("complementary", { name: "Look", exact: true });
  await (await toolbarAction(page, "Look")).click();
  await look.getByRole("button", { name: "Apply and close Look", exact: true }).click();
  await look.waitFor({ state: "detached" });

  const showPreview = async () => {
    if (phone) {
      const edge = page.getByRole("button", { name: "Show the app", exact: true });
      if (await edge.isVisible()) await edge.click();
    }
  };
  const showEditor = () => openSettings(page);
  const preview = async (name) => {
    await showPreview();
    await page
      .frameLocator('iframe[title="App preview"]')
      .getByRole("heading", { name, level: 1, exact: true })
      .waitFor({ timeout: 30000 });
  };
  const undo = async () => (await toolbarAction(page, "Undo")).click();

  await preview("Overview");
  await page.locator("[data-review-launch]").click();
  const review = page.getByRole("dialog", { name: "Review", exact: true });
  await review.getByRole("tab", { name: "Summary", exact: true }).click();
  await review.getByRole("region", { name: "Summary", exact: true }).waitFor();
  await review.getByRole("button", { name: "Close Review", exact: true }).click();
  await review.waitFor({ state: "detached" });

  const address = await openPreviewAddress(page);
  await address.fill("/customers/new");
  await address.press("Enter");
  const frame = livePreview(page);
  const select = page.getByRole("button", { name: "Select", exact: true });
  await select.click();
  await frame.locator("html[data-sm-selecting]").waitFor({ state: "attached" });
  await frame.locator('[data-sm-concept="field:Customer.email"]').click();
  const selectionHint = hint("All settings shows more for what you selected.");
  await selectionHint.waitFor();
  await select.click();
  await showEditor();
  const settingsHint = hint("Here you change the app, part by part.");
  await selectionHint.waitFor({ state: "detached" });
  await settingsHint.click();
  await settingsHint.waitFor({ state: "detached" });
  // Without Code mode the No code view is the only one, with no tab of its own (T2072).
  await tab("Content").click();
  const pages = page
    .getByRole("region", { name: "The texts" })
    .locator('details[data-key="pages"]')
    .first();
  if (!(await pages.evaluate((details) => details.open)))
    await pages.locator("summary").first().click();
  const start = await openFormEntry(pages, "start");
  // The page's own title, listed before its sections' (whose heroes have a title too, T2472).
  const title = start.getByRole("textbox", { name: "Title", exact: true }).first();
  await title.fill("Edited in No code");
  await title.press("Tab");
  const undoHint = hint("Undo in the top bar puts the app back.");
  await undoHint.click();
  await showPreview();
  const overview = await openPreviewAddress(page);
  await overview.fill("/");
  await overview.press("Enter");
  await preview("Edited in No code");
  await undo();
  await preview("Overview");

  await codeModeOn(page);
  await tab("Code").click();
  const file = "smithable.content.yml";
  await page.getByLabel("File", { exact: true }).selectOption(file);
  const editor = page.getByLabel(file, { exact: true });
  const original = await editor.evaluate((element) => element.value);
  const edited = original.replace("title: Overview", "title: Edited in Code");
  assert.notEqual(edited, original, "Could not find the Overview title in the Code editor");
  await editor.evaluate((element, value) => {
    element.value = value;
  }, edited);
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await preview("Edited in Code");
  assert.equal(await undoHint.count(), 0);
  await undo();
  await preview("Overview");
  await page.getByRole("button", { name: "Publish", exact: true }).click();
  const publishHint = page.getByRole("dialog").getByRole("button", {
    name: "Check what has changed before you publish.",
    exact: true,
  });
  await publishHint.click();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
}

async function checkPreviewRange(page) {
  const address = await openPreviewAddress(page);
  await address.fill("/customers");
  await address.press("Enter");
  const iframe = page.locator('iframe[title="App preview"]');
  const preview = iframe.contentFrame();
  const rows = preview.locator('tbody input[data-part="select"]').filter({ visible: true });
  await preview.locator("body[data-hydrated=true]").waitFor({ timeout: 60000 });
  await rows.nth(2).waitFor({ timeout: 60000 });
  await rows.nth(0).click();
  const label = rows.nth(2).locator("xpath=..");
  // Target the label itself, just as a pointer landing on its padding would. Chromium still
  // performs the label's native checkbox activation, regardless of the current table layout.
  await label.dispatchEvent("click", { shiftKey: true });
  assert.ok(await rows.nth(1).isChecked(), "Shift+click on label padding selected the middle row");
  assert.ok(await rows.nth(2).isChecked(), "Shift+click on label padding selected the last row");
  assert.equal(await preview.locator("[data-sm-selected]").count(), 0);
  const passedArrow = await preview.locator("body").evaluate((body) =>
    body.dispatchEvent(
      new KeyboardEvent("keydown", {
        key: "ArrowRight",
        shiftKey: true,
        bubbles: true,
        cancelable: true,
      }),
    ),
  );
  assert.ok(passedArrow, "Shift+Arrow is available to the app outside explicit Select mode");
}

async function checkMobileAsk(page) {
  const iframe = page.locator('iframe[title="App preview"]');
  const src = await iframe.getAttribute("src");
  assert.ok(src, "The CRM preview needs an address");
  const customers = new URL("/customers", new URL(src, page.url()));
  const customerPage = await page.context().newPage();
  try {
    await customerPage.setViewportSize({ width: 390, height: 844 });
    await customerPage.goto(customers.href);
    const launcher = customerPage.getByRole("button", { name: "Ask", exact: true });
    await launcher.waitFor();
    await customerPage.locator("body[data-hydrated=true]").waitFor();
    const mobileAsk = await launcher.evaluate((button) => {
      window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "instant" });
      const box = button.getBoundingClientRect();
      const list = document.querySelector('[data-kit="model-table"]');
      const walker = list && document.createTreeWalker(list, NodeFilter.SHOW_TEXT);
      const range = document.createRange();
      let lines = 0;
      const overlaps = [];
      while (walker?.nextNode()) {
        const node = walker.currentNode;
        if (!node.textContent?.trim()) continue;
        range.selectNodeContents(node);
        for (const text of range.getClientRects()) {
          if (!text.width || !text.height || text.bottom <= 0 || text.top >= innerHeight) continue;
          lines++;
          if (
            text.left < box.right &&
            text.right > box.left &&
            text.top < box.bottom &&
            text.bottom > box.top
          )
            overlaps.push(node.textContent.trim());
        }
      }
      const hint = button.parentElement?.querySelector('[data-chat="hint"]');
      return {
        round: box.width > 0 && box.width === box.height,
        hintVisible: !!hint?.getClientRects().length,
        lines,
        overlaps,
      };
    });
    if (!mobileAsk.round || mobileAsk.hintVisible || !mobileAsk.lines || mobileAsk.overlaps.length)
      throw new Error(`Ask at the end of the phone's Customers list: ${JSON.stringify(mobileAsk)}`);
    console.log("  ✓ The round Ask button leaves customer text clear at 390px");
  } finally {
    await customerPage.close();
  }
}

async function checkChatReload(page, base) {
  const post = (path, data) => write(`${base}${path}`, { body: JSON.stringify(data) });
  const kept = await post("/api/said", {
    request: "What is here?",
    reply: "Your conversation is still here.",
  });
  assert.ok(kept.ok);
  const asked = await post("/api/ask", { request: "Add a date" });
  const { kind, id } = await asked.json();
  assert.equal(kind, "question");
  const question = page.getByText("A date on what?", { exact: true });
  for (let turn = 0; turn < 2; turn++) {
    await page.reload();
    await openSmith(page);
    await page.getByText("Your conversation is still here.", { exact: true }).waitFor();
    await page.getByText("Add a date", { exact: true }).waitFor();
    await question.waitFor();
    await page.getByRole("button", { name: "Orders", exact: true }).waitFor();
  }
  const followUp = page.waitForRequest(
    (request) => new URL(request.url()).pathname === "/api/ask" && request.method() === "POST",
  );
  await page.getByRole("button", { name: "Orders", exact: true }).click();
  const sent = (await followUp).postDataJSON();
  assert.equal(sent.request, "Add a date (Orders)");
  // The option goes back with the id of the question it answers, after a reload too (T3291).
  assert.deepEqual(sent.answer, { id, option: "Orders" });
}

export async function checkStudioSmoke(browser, base, evidence, asMade) {
  for (const [phone, choice] of [
    [false, "Keep this look"],
    [true, "Cancel"],
  ]) {
    // The wide run's Keep changed the app, so the phone run needs it as made again.
    if (phone) asMade();
    const context = await browser.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
    });
    await stubPictureCatalogue(context);
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const look = page.getByRole("dialog", { name: "Choose a look", exact: true });
    const presentation = page.getByRole("dialog", { name: /^Smith presents / });
    const layout = phone ? "phone" : "wide";
    try {
      console.log(`  ${layout}: fresh browser, ${choice}`);
      await page.goto(base);
      await page.getByRole("heading", { name: "Hi, I’m Smith.", exact: true }).waitFor();
      await page.getByRole("button", { name: "Continue", exact: true }).click();
      await look.waitFor();
      assert.equal(await presentation.count(), 0, "Smith presented before the look was chosen");
      const readUx = () =>
        page.evaluate(async () => (await (await fetch("/api/project")).json()).files.ux);
      const openingUx = await readUx();
      const alternative = look.locator('button[aria-pressed="false"]').first();
      const theme = await alternative.getAttribute("aria-label");
      assert.ok(theme, "The alternate theme needs an accessible name");
      await alternative.click();
      await look.getByRole("button", { name: theme, exact: true, pressed: true }).waitFor();
      // A tried theme is only in the preview (T1164): Keep saves it, Cancel leaves the app as it was.
      assert.equal(await readUx(), openingUx, "A tried theme reached the project");
      await look.getByRole("button", { name: choice, exact: true }).click();
      await look.waitFor({ state: "detached" });
      const savedUx = await readUx();
      if (choice === "Cancel") assert.equal(savedUx, openingUx, "Cancel saved a theme");
      else assert.notEqual(savedUx, openingUx, "Keep did not save the chosen theme");
      await presentation.getByRole("button", { name: "Skip", exact: true }).click();
      await presentation.waitFor({ state: "detached" });
      const lookHint = page.getByRole("button", {
        name: "Look opens this again when you want another theme.",
        exact: true,
      });
      // On a cold runner the guide waits for the preview or its own 20-second fallback.
      await page.locator("[data-guide-card]").waitFor({ timeout: 45000 });
      if (phone) {
        const hidden = await page.addStyleTag({
          content: '[data-guide="preview"] { display: none; }',
        });
        await page.locator("[data-guide-card]").waitFor({ state: "detached" });
        assert.equal(
          await page.evaluate(() =>
            Object.keys(localStorage).some((key) => key.startsWith("guideDone:")),
          ),
          false,
          "losing the target should leave the guide unfinished",
        );
        await hidden.evaluate((style) => style.remove());
        await openStudioGuide(page);
        const guide = page.locator('[data-guide-card="preview"]:visible');
        await guide.getByRole("button", { name: "Skip guide", exact: true }).click();
        await page.locator("[data-guide-card]").waitFor({ state: "detached" });
      } else {
        await openSmith(page);
        await page.getByRole("button", { name: "Skip the guide", exact: true }).click();
        await page.locator("[data-guide-card]").waitFor({ state: "detached" });
      }
      if (choice === "Keep this look") await lookHint.click();
      else assert.equal(await lookHint.count(), 0);
      // Skipping the guide after its fallback can still precede a cold preview's startup.
      await page
        .locator('iframe[title="App preview"]')
        .waitFor({ timeout: 60000 })
        .catch(async (e) => {
          // Seen once on CI (T1960): say what the pane showed instead (Starting…, the stuck
          // notice, only the previous page), with a picture, so a second sighting has a cause.
          // Each read is guarded, so a closed page never hides the timeout itself.
          const safe = (p, fallback) => p.catch(() => fallback);
          const pane = page.locator("[data-preview-width]").first();
          const panes = await safe(pane.count(), "?");
          const previous = await safe(
            page.locator('iframe[title="Previous preview"]').count(),
            "?",
          );
          // The pane's text, else the main area's: one read at a time, each guarded at once.
          const text =
            (panes ? await safe(pane.innerText({ timeout: 2000 }), undefined) : undefined) ??
            (await safe(page.locator("main").first().innerText({ timeout: 2000 }), "?"));
          const shown = text.replace(/\s+/g, " ").slice(0, 400);
          console.log(
            `  ${layout}: no App preview after Skip guide; pane: ${panes}, previous preview: ${previous}, shows: ${shown}`,
          );
          await safe(
            page.screenshot({ path: join(evidence, `${layout}-no-preview.png`), timeout: 3000 }),
          );
          throw e;
        });

      console.log(`  ${layout}: returning browser, Look, Summary, No code, Code and preview`);
      await page.reload();
      // The top-bar click in checkBuilder must succeed without another picker or presentation.
      await checkWindowDismissal(page);
      await checkBuilder(page, phone);
      assert.equal(await look.count(), 0);
      assert.equal(await presentation.count(), 0);
      assert.equal(await page.locator("[data-guide-card]").count(), 0);
      await checkStudioHistory(page, phone, evidence);
      if (phone) {
        await checkMobileAsk(page);
        await checkAppOwnsPhoneSwipe(page);
      } else {
        await codeModeOn(page);
        await page.getByRole("tab", { name: "Code", exact: true }).click();
        await page.getByRole("region", { name: "Code", exact: true }).waitFor();
        await openStudioGuide(page);
        const guide = page.locator('[data-guide-card="files"]');
        await guide.waitFor();
        await page.evaluate(() => document.activeElement?.blur());
        await page.keyboard.press("Escape");
        await guide.waitFor({ state: "detached" });
        // Range selection lives in the preview's table layout, which needs the full width.
        for (const side of ["left", "right"]) {
          const hide = page.getByRole("button", {
            name: `Hide the window on the ${side}`,
            exact: true,
          });
          if (await hide.isVisible()) await hide.click();
        }
        await checkPreviewRange(page);
        await checkChatReload(page, base);
      }
    } catch (error) {
      await page
        .screenshot({ path: join(evidence, `${layout}.png`), timeout: 3000 })
        .catch(() => {});
      throw error;
    } finally {
      await context.close();
    }
  }
  await checkStudioGuideSpeech(browser, base);
  console.log("  ✓ Studio smoke: first run and returning, wide and phone, with preview and undo");
}
