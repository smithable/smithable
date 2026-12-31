import assert from "node:assert/strict";
import { failureNotes } from "./failure-notes.mjs";
import { heldRoute } from "./held-route.mjs";
import { livePreview, openSmith } from "./studio-form-checks.mjs";

// Studio's answers to changes, kept in the page: each POST to /api/op or /api/undo, numbered as it
// is sent, with its request and a copy of its body. Read back from the browser after the fact, a
// response's body can be gone ("Request content was evicted from inspector cache", T3283); a route
// that takes the request over to keep its body changed how the page's requests ran, and lost some.
const keepAnswers = () => {
  const kept = { document: Math.random(), sent: 0, answers: [] };
  window.__smithableAnswers = kept;
  const send = window.fetch;
  window.fetch = async (input, init) => {
    const path = new URL(typeof input === "string" ? input : input.url, location.href).pathname;
    const counted = init?.method === "POST" && (path === "/api/op" || path === "/api/undo");
    // Numbered when sent: an earlier request answered late is not taken for a later one.
    const number = counted ? ++kept.sent : 0;
    const response = await send(input, init);
    if (counted) {
      let request = null;
      try {
        request = JSON.parse(init.body);
      } catch {}
      response
        .clone()
        .text()
        .then(
          (body) => kept.answers.push({ number, path, request, body }),
          () => {},
        );
    }
    return response;
  };
};

// The answer to the next POST to `url` (the operation `name` when given), as kept by keepAnswers:
// { answer } resolves to { request(), json() }, like a response. As long a wait as
// waitForResponse's (the page's default).
const answerTo = async (page, url, name) => {
  const path = new URL(url).pathname;
  const { document, sent } = await page.evaluate(() => {
    const { document, sent } = window.__smithableAnswers;
    return { document, sent };
  });
  const answer = page
    .waitForFunction(
      ({ document, sent, path, name }) => {
        const kept = window.__smithableAnswers;
        // A Studio loaded again numbers its requests from the start.
        const after = kept.document === document ? sent : 0;
        return kept.answers.find(
          (answer) =>
            answer.number > after &&
            answer.path === path &&
            (!name || answer.request?.name === name),
        );
      },
      { document, sent, path, name },
    )
    .then((handle) => handle.jsonValue())
    .then(({ request, body }) => ({
      request: () => ({ postDataJSON: () => request }),
      json: async () => JSON.parse(body),
    }));
  return { answer };
};

// In the page: the element's top a third of the way down the view.
const toThird = (node) => {
  const view = node.ownerDocument.defaultView;
  const top = node.getBoundingClientRect().top + view.scrollY;
  view.scrollTo(0, Math.max(0, top - view.innerHeight / 3));
};

/** A plain hero changes before its write returns, including during a refused replacement. */
export async function checkBackgroundPreview(page, frame, form) {
  const shape = (name) => frame.locator(`[data-hero] [data-field-layer="shapes-${name}"]`);
  const choice = (name) => form.getByRole("button", { name: `Shapes: ${name}`, exact: true });
  const document = frame.locator("html");
  // The change before this one may still load the page again, which would take the mark with it
  // (T4741): the preview has been done with it for half a second.
  await page.evaluate(async () => {
    const until = Date.now() + 60000;
    for (let still = 0; still < 10; still++) {
      if (window.document.querySelector('section[aria-busy="true"]')) still = -1;
      if (Date.now() > until) throw new Error("the preview was still updating after a minute");
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  });
  await document.evaluate((root) => {
    root.dataset.backgroundTest = "same";
  });
  const first = Promise.withResolvers();
  const second = Promise.withResolvers();
  const sent = [];
  const fieldValue = (request) => {
    if (request.method() !== "POST") return undefined;
    const { name, args } = request.postDataJSON();
    return name === "batch"
      ? args.operations.find(({ args }) => args.key === "field")?.args.value
      : undefined;
  };
  const intercept = heldRoute(async (route) => {
    const value = fieldValue(route.request());
    if (value !== "shapes-slopes" && value !== "shapes-fan") return route.continue();
    sent.push(value);
    if (value === "shapes-fan") {
      await second.promise;
      return route.fulfill({ json: { ok: false, output: "Background test refusal" } });
    }
    await first.promise;
    return route.continue();
  });
  await page.route("**/api/op", intercept);
  try {
    const firstStarted = performance.now();
    await choice("Slopes").click();
    await shape("slopes").waitFor();
    const firstPaintMs = Math.round(performance.now() - firstStarted);
    const secondStarted = performance.now();
    await choice("Fan").click();
    await shape("fan").waitFor();
    const secondPaintMs = Math.round(performance.now() - secondStarted);
    assert.equal(sent.includes("shapes-fan"), false, "the newer choice paints while queued");
    assert.equal(await document.getAttribute("data-background-test"), "same");
    const fanSent = page.waitForRequest(
      (request) => request.url().endsWith("/api/op") && fieldValue(request) === "shapes-fan",
    );
    first.resolve();
    await fanSent;
    await document.evaluate((root) => {
      root.ownerDocument.defaultView.parent.postMessage(
        { source: "smithable-preview", type: "selection-cleared" },
        "*",
      );
    });
    const header = frame.locator('[data-sm-concept="navigation:landing.home"]').first();
    await header.click({ position: { x: 4, y: 4 } });
    await frame.locator("[data-hero][data-sm-selected]").waitFor();
    assert.equal(await form.isVisible(), true, "a different pick closed an in-flight section");
    // The first save finishing must not overwrite the newer field while its write is in flight.
    assert.equal(await shape("fan").isVisible(), true);
    second.resolve();
    await form.getByText("Background test refusal", { exact: true }).waitFor();
    await shape("slopes").waitFor();
    assert.equal(await shape("fan").count(), 0, "a refusal restores the last confirmed field");
    assert.deepEqual(sent.slice(0, 2), ["shapes-slopes", "shapes-fan"]);
    assert.equal(await document.getAttribute("data-background-test"), "same");
    return { firstPaintMs, secondPaintMs };
  } finally {
    first.resolve();
    second.resolve();
    await intercept.remove(page, "**/api/op");
  }
}

/** `shot`: where a failure's picture goes (CI keeps the Studio check's failure.png). */
export async function checkStudioSelection(browser, base, shot) {
  // The first open waits long: on a loaded runner the preview's first build takes minutes (T1491).
  let opened = false;
  const open = async (phone = false) => {
    const wait = opened ? 60000 : 240000;
    opened = true;
    const context = await browser.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
      hasTouch: phone,
    });
    await context.addInitScript(keepAnswers);
    const page = await context.newPage();
    page.setDefaultTimeout(20000);
    await page.goto(`${base}/?guide=off`, { timeout: wait });
    const frame = page.frameLocator('iframe[title="App preview"]');
    await frame.locator("body[data-hydrated=true]").waitFor({ timeout: wait });
    const hero = frame.locator("[data-hero]");
    const link = hero.getByRole("link", { name: "See the schedule", exact: true });
    const select = page
      .locator("[data-studio-header]")
      .getByRole("button", { name: "Select", exact: true });
    const smith = page.locator('[data-studio-header] button[aria-label="Smith"]');
    const form = page.getByRole("form", { name: "See the schedule", exact: true });
    return { context, page, frame, hero, link, select, smith, form };
  };
  const wide = await open();
  try {
    const { page, frame, hero, link, select, smith, form } = wide;
    // A change that loads the preview again is waited for by its new frame: the old page stays up,
    // and can answer a locator, until the daemon has seen the app render, well over 20 s on a busy
    // machine (T6382). The same wait as for the reload after a click.
    const loadedAnew = async (change) => {
      await page
        .locator('iframe[title="App preview"]')
        .evaluate((node) => node.setAttribute("data-walk-before", ""));
      await change();
      await page
        .locator('iframe[title="App preview"]:not([data-walk-before])')
        .waitFor({ timeout: 60000 });
      await frame.locator("body[data-hydrated=true]").waitFor({ timeout: 60000 });
    };
    const originalHref = await link.getAttribute("href");
    assert.equal(originalHref, "/schedule");
    if ((await smith.getAttribute("aria-pressed")) === "true")
      await page.getByRole("button", { name: "Close Smith", exact: true }).click();
    // Select stays on after a part's form closes (only Escape or Select again end it, T1684):
    // turned on only where it is off.
    const selectOn = async () => {
      if ((await select.getAttribute("aria-pressed")) !== "true") await select.click();
    };
    // The target's element in a page that is in select mode as it is marked. A page that has just
    // loaded is told of select mode a moment after it shows; one marked before that takes a click it
    // ignores and then never counts as new, so nothing opens and no new page comes (T3244). The
    // wait and the mark are therefore one look at one document, tried again after a reload between,
    // inside the one wait a reload gets. For a second click the page must also be unmarked, and
    // the form showing (`unless`) ends the wait with nothing: no page is marked for a click that
    // will not come.
    const SELECTING = "html[data-sm-selecting]";
    const UNCLICKED = `${SELECTING}:not([data-sm-clicked])`;
    const markSelecting = async (target, root = SELECTING, unless) => {
      const until = Date.now() + 60000;
      const left = () => {
        const ms = until - Date.now();
        assert.ok(ms > 0, `No page in select mode stayed to be clicked: ${target}`);
        return ms;
      };
      const or = (wait, ms) =>
        unless
          ? Promise.race([
              wait,
              unless.waitFor({ timeout: ms }).then(
                () => null,
                () => wait,
              ),
            ])
          : wait;
      for (;;) {
        // Each wait takes what is left of the one deadline, read once.
        let ms = left();
        const there = livePreview(page).locator(root).waitFor({ timeout: ms });
        if (
          !(await or(
            there.then(() => true),
            ms,
          ))
        )
          return null;
        ms = left();
        const element = await or(target.elementHandle({ timeout: ms }), ms);
        if (!element || (await unless?.isVisible())) return null;
        const marked = await element
          .ownerFrame()
          .then(async (owner) => {
            // The locator may have resolved in a different frame since the wait.
            const iframe = await owner?.frameElement();
            if (!iframe || !(await iframe.evaluate((node) => node.isConnected && !node.inert)))
              return false;
            return element.evaluate((node, selector) => {
              const html = node.ownerDocument.documentElement;
              if (!node.isConnected || !html.matches(selector)) return false;
              html.setAttribute("data-sm-clicked", "");
              return true;
            }, root);
          })
          // Gone with its page: the next page is looked at.
          .catch(() => false);
        if (marked) return element;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
    };
    // The click lands near the target's top. On a page scrolled down (a reload puts its place back,
    // a change is brought into view), the hero's top sits under the app's sticky header, and
    // Playwright, the hero being partly in view, scrolls no further: every try hit the header
    // (T3283). The target's top is brought a third of the way down the view, and again after a try
    // the header took, since the page can scroll back after it loads (its place, a change shown).
    // A try is tried again only when its log shows the target never got the click: nothing is clicked
    // twice. "performing click action" alone does not say it did (T3462): Playwright looks again at
    // what is under the pointer as the click goes out, and when the page moved in between it blocks
    // the click and logs "intercepts pointer events" after it. A click that went through logs
    // "click action done". The form showing (`unless`) ends the
    // tries. Six tries of 5 s; the error of the last, or nothing when the click was made.
    const clickBelowHeader = async (element, options, unless) => {
      let failed;
      for (let tries = 1; tries <= 6; tries++) {
        await element.evaluate(toThird).catch(() => {});
        failed = await element.click({ ...options, timeout: 5000 }).then(
          () => undefined,
          (error) => error,
        );
        const log = String(failed?.message ?? "");
        if (!failed || !log.includes("intercepts pointer events")) return failed;
        const sent = log.lastIndexOf("performing click action");
        if (log.includes("click action done")) return failed;
        if (sent > log.lastIndexOf("intercepts pointer events")) return failed;
        if (await unless?.isVisible()) return failed;
      }
      return failed;
    };
    // The page draws a part again when a change reaches it: an element found just before is then gone
    // from a page that stays (T5771). The log shows that nothing was clicked, so the part is found as
    // it is now, and clicked. Nothing comes back when the form showing (`unless`) ended the wait.
    const neverSent = (error) => {
      const log = String(error?.message ?? "");
      return log.includes("not attached to the DOM") && !log.includes("performing click action");
    };
    const clickSelecting = async (target, options, root, unless) => {
      let element = await markSelecting(target, root, unless);
      for (let tries = 1; element; tries++) {
        const failed = await clickBelowHeader(element, options, unless);
        if (tries === 5 || !neverSent(failed)) return { element, failed };
        element = await markSelecting(target, SELECTING, unless);
      }
    };
    // Cancel closes the form once its changes are undone. One that could not be undone leaves it
    // open with the reason above its buttons: the reason goes into the failure.
    const cancelForm = async () => {
      await sectionForm.getByRole("button", { name: "Cancel", exact: true }).click();
      await sectionForm.waitFor({ state: "hidden" }).catch(async (error) => {
        const said = await sectionForm.getByRole("alert").allTextContents();
        throw new Error(
          `Cancel left the form open, saying ${JSON.stringify(said)}: ${error.message}`,
        );
      });
    };
    // After a change the preview reloads, and the outgoing page can still show Select on (T1767):
    // a click on it opens nothing. The clicked page is marked, so a second click goes only to a
    // new page; a click lost on the same page, or on the new one, fails.
    const pickAfterChange = async (target, opened, options) => {
      // The click is bound to the element of the document it marks: after a reload in between, the
      // element is gone, and the page then marked and clicked is the new one (T1778).
      // A click that failed is named when nothing opens.
      let { element, failed } = await clickSelecting(target, options);
      const shown = () =>
        opened.waitFor({ timeout: 5000 }).then(
          () => true,
          () => false,
        );
      if (await shown()) return;
      // Drawn again as it was clicked, in a page that stays (T5771): pressed on the old element and let
      // go on the new, the click is their parent's, or the choice went with the old one. The part as
      // it is now is clicked. A page that went away answers nothing here: it is looked at below.
      for (let tries = 1; tries <= 3; tries++) {
        const redrawn = await element.evaluate((node) => !node.isConnected).catch(() => false);
        if (!redrawn) break;
        ({ element, failed } = await clickSelecting(target, options));
        if (await shown()) return;
      }
      const fresh = livePreview(page).locator(UNCLICKED);
      // Whichever comes first: the form, late, or a new page to click again on.
      const next = await Promise.any([
        // The preview has opened before, so a reload takes the shorter wait.
        opened.waitFor({ timeout: 60000 }).then(() => "opened"),
        fresh.waitFor({ timeout: 60000 }).then(() => "reloaded"),
      ]).catch(() => "nothing");
      assert.notEqual(
        next,
        "nothing",
        `A click opened nothing, and the preview did not reload: ${opened}${
          // Playwright's call log says why the click could not land (T3283): kept whole.
          failed ? ` (the click failed: ${String(failed.message)})` : ""
        }`,
      );
      if (next === "opened") return;
      // The form can still come while the second click waits to act: it is not clicked over
      // (T1778), and it ends the wait for a page to click.
      if (await opened.isVisible()) return;
      // A form come over the target takes the click instead (nothing is clicked), and ends the
      // tries; it is then found by the look below.
      const again = await clickSelecting(target, options, UNCLICKED, opened);
      if (!again || (await opened.isVisible())) return;
      if (again.failed) throw again.failed;
      await opened.waitFor({ timeout: 60000 }).catch(() => {
        throw new Error(`A click on the reloaded preview opened nothing either: ${opened}`);
      });
    };
    await selectOn();
    await livePreview(page).locator("html[data-sm-selecting]").waitFor();
    await link.click();
    await form.waitFor();
    assert.equal(await form.evaluate((element) => element.closest("[data-guide=change]")), null);
    const selectedLink = hero.locator("a[data-sm-selected]");
    await selectedLink.waitFor();
    const overlay = page.locator('[data-studio-overlay="selection"]');
    const move = form.getByRole("button", { name: "Move selection", exact: true });
    await move.press("Enter");
    await form.getByRole("button", { name: "Top left", exact: true }).press("Enter");
    assert.ok((await overlay.boundingBox()).x <= 16);
    const closeLinkSelection = async () => {
      await form.getByRole("button", { name: "Close selection", exact: true }).click();
      await form.waitFor({ state: "hidden" });
      // Studio closes its form before the frame handles its clear-selection message. The next
      // press can select this same link, so let the previous mark go before pressing it again.
      await selectedLink.waitFor({ state: "detached" });
    };
    await closeLinkSelection();
    // Closing the form leaves Select on: only Escape or Select again end it (T1684).
    assert.equal(await select.getAttribute("aria-pressed"), "true");
    await livePreview(page).locator("html[data-sm-selecting]").waitFor();
    // The page moves between the press and the release, as when its scroll is put back after a load
    // or a bar above the preview goes away (T6115): what was pressed is picked, not the section
    // around it. On a page that stays, or with a pointer that itself moves off, it is not.
    const pressed = async (target, move) => {
      const box = await target.boundingBox();
      const at = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
      await page.mouse.move(at.x, at.y);
      await page.mouse.down();
      await move(at, box.height);
      await page.mouse.up();
    };
    const scrolled = (by) =>
      link.evaluate((node, by) => {
        const view = node.ownerDocument.defaultView;
        const from = view.scrollY;
        view.scrollBy({ top: by, behavior: "instant" });
        return Math.abs(view.scrollY - from);
      }, by);
    const shown = page.locator('iframe[title="App preview"]');
    const shifted = (transform) =>
      shown.evaluate((node, transform) => {
        const from = node.getBoundingClientRect().top;
        node.style.transform = transform;
        return Math.abs(node.getBoundingClientRect().top - from);
      }, transform);
    for (const moved of [
      (height) => scrolled(height * 2),
      (height) => shifted(`translateY(-${height * 2}px)`),
    ]) {
      await pressed(link, async (_, height) =>
        assert.ok((await moved(height)) > height, "the page did not move under the pointer"),
      );
      await form.waitFor();
      await selectedLink.waitFor();
      await shifted("");
      await closeLinkSelection();
    }
    // A link that is pressed and moved further is dragged, with no click at all: so the button's
    // edge, let go two pixels below it on a page that stays, and then the heading.
    const heading = hero.getByRole("heading", { level: 1 });
    for (const leave of [
      async () => {
        const { x, y, width, height } = await link.boundingBox();
        await page.mouse.move(x + width / 2, y + height - 1);
        await page.mouse.down();
        await page.mouse.move(x + width / 2, y + height + 1);
        await page.mouse.up();
      },
      () =>
        pressed(heading, async ({ x, y }, height) => {
          await scrolled(20);
          await page.mouse.move(x, y + height);
        }),
      // Off and back again, onto the text that came under it.
      () =>
        pressed(heading, async ({ x, y }, height) => {
          await page.mouse.move(x, y + height);
          assert.ok((await scrolled(height)) > height / 2, "the page did not move");
          await page.mouse.move(x, y);
        }),
    ]) {
      await scrolled(-10000);
      // Text the last one left marked would be dragged, too.
      await heading.evaluate((node) => node.ownerDocument.getSelection().removeAllRanges());
      await leave();
      await frame.locator("[data-hero][data-sm-selected]").waitFor();
      assert.equal(await heading.evaluate((node) => node.isContentEditable), false);
      await page
        .getByRole("dialog")
        .and(overlay)
        .getByRole("button", { name: "Cancel", exact: true })
        .click();
      await frame.locator("[data-hero][data-sm-selected]").waitFor({ state: "hidden" });
    }
    await scrolled(-10000);
    assert.equal(await select.getAttribute("aria-pressed"), "true");
    await link.click();
    await form.waitFor();
    await page.waitForFunction(() => {
      const bounds = document
        .querySelector('[data-studio-overlay="selection"]')
        ?.getBoundingClientRect();
      return bounds && bounds.x <= 16;
    });
    await move.press("Enter");
    await form.getByRole("button", { name: "Reset position", exact: true }).press("Enter");
    const text = form.getByRole("tab", { name: "Text", exact: true });
    const look = form.getByRole("tab", { name: "Look", exact: true });
    const behavior = form.getByRole("tab", { name: "What it does", exact: true });
    const cancel = form.getByRole("button", { name: "Cancel", exact: true });
    const apply = form.getByRole("button", { name: "Apply", exact: true });
    const applyOperation = async (name) => {
      const { answer: operation } = await answerTo(page, `${base}/api/op`, name);
      await loadedAnew(async () => {
        await apply.click();
        assert.equal((await (await operation).json()).ok, true);
      });
      await form.waitFor({ state: "hidden" });
    };
    await text.click();
    const buttonText = form.getByRole("textbox", { name: "Button text", exact: true });
    await buttonText.fill("Abandoned draft");
    await openSmith(page);
    await page
      .locator("[data-guide=change]")
      .getByRole("form", { name: "See the schedule", exact: true })
      .waitFor();
    assert.equal(await buttonText.inputValue(), "Abandoned draft");
    const discard = page.getByRole("dialog", { name: "Discard selection draft?", exact: true });
    await cancel.click();
    await discard.waitFor();
    await page.keyboard.press("Escape");
    await discard.waitFor({ state: "hidden" });
    assert.equal(await buttonText.inputValue(), "Abandoned draft");
    await buttonText.press("Escape");
    await discard.getByRole("button", { name: "Discard changes", exact: true }).click();
    await form.waitFor({ state: "hidden" });
    assert.equal(await link.getAttribute("href"), originalHref);
    await hero.locator("[data-sm-selected]").waitFor({ state: "hidden" });
    // Cancel left Select on: Select again ends it, for the Shift-click without it.
    assert.equal(await select.getAttribute("aria-pressed"), "true");
    await select.click();
    await frame.locator("html[data-sm-selecting]").waitFor({ state: "hidden" });
    assert.equal(await select.getAttribute("aria-pressed"), "false");
    // The hidden wait can pass while the preview reloads: the Shift-click's link is there first.
    await link.waitFor();

    await page.locator('iframe[title="App preview"]').focus();
    await page.keyboard.down("Shift");
    await link.click({ modifiers: ["Shift"], position: { x: 2, y: 2 } });
    await page.keyboard.up("Shift");
    await form.waitFor();
    assert.ok(await form.evaluate((element) => Boolean(element.closest("[data-guide=change]"))));
    await hero.locator("a[data-sm-selected]").waitFor();
    await frame.locator("html[data-sm-selecting]").waitFor({ state: "hidden" });
    await look.click();
    await form.getByRole("combobox", { name: "Hero layout", exact: true }).selectOption("plain");
    await applyOperation("setSectionLook");
    await frame.locator('[data-hero][data-layout="plain"]').waitFor();

    await selectOn();
    await pickAfterChange(link, form);
    await behavior.click();
    await form.getByRole("combobox", { name: "Opens", exact: true }).selectOption("blog");
    await applyOperation("setHeroButtons");
    await hero
      .getByRole("link", { name: "See the schedule", exact: true })
      .and(hero.locator('a[href="/blog"]'))
      .waitFor();

    await selectOn();
    await pickAfterChange(link, form);
    await text.click();
    await form.getByRole("textbox", { name: "Button text", exact: true }).fill("Browse classes");
    await applyOperation("setText");
    const renamed = hero.getByRole("link", { name: "Browse classes", exact: true });
    await renamed.waitFor();
    assert.equal(await renamed.getAttribute("href"), "/blog");

    // A whole section, picked where none of its parts is marked (T1145): its box inside its own
    // edges, so all four sides show; its form beside it on the screen; a choice is one setSectionLook.
    await selectOn();
    const sectionForm = page.getByRole("dialog").and(overlay);
    await pickAfterChange(hero, sectionForm, { position: { x: 4, y: 4 } });
    await sectionForm.waitFor();
    await frame.locator("[data-hero][data-sm-selected]").waitFor();
    const outline = await frame
      .locator("[data-hero][data-sm-selected]")
      .evaluate((element) => getComputedStyle(element).outlineOffset);
    assert.equal(outline, "-2px", "a section's selection box is drawn outside its edges");
    const formBox = await sectionForm.boundingBox();
    const viewport = page.viewportSize();
    assert.ok(
      formBox.x >= 0 && formBox.y >= 56 && formBox.x + formBox.width <= viewport.width,
      `a section's form is off the screen: ${JSON.stringify(formBox)}`,
    );
    const choose = async (name) => {
      const { answer: operation } = await answerTo(page, `${base}/api/op`, "setSectionLook");
      // Together, so a click that cannot land says why rather than the wait for its answer.
      const [response] = await Promise.all([
        operation,
        sectionForm.getByRole("button", { name, exact: true }).click(),
      ]);
      assert.equal((await response.json()).ok, true);
    };
    // Its choices are drawn (T1196), and tried on in the preview: Cancel undoes them, the section
    // back as it was and the selection closed.
    assert.ok(
      (await sectionForm.locator("[data-sketch]").count()) >= 3,
      "a section's choices are drawn",
    );
    await loadedAnew(() => choose("Text over picture"));
    await frame.locator('[data-hero][data-layout="centered"]').waitFor();
    await loadedAnew(cancelForm);
    // Back as it was, not only rid of what was tried.
    await frame.locator('[data-hero][data-layout="plain"]').waitFor();
    await frame.locator('[data-hero][data-layout="centered"]').waitFor({ state: "hidden" });
    await frame.locator("[data-hero]").first().waitFor();
    await selectOn();
    await pickAfterChange(hero, sectionForm, { position: { x: 4, y: 4 } });
    // The shapes behind a text-only hero's headline (T4144): a plain layout and a field in one
    // change (one batch), shown chosen with the picture still the hero's; Cancel takes both back.
    {
      const shapes = '[data-hero][data-layout="plain"] [data-field-layer="shapes-horizon"]';
      const { answer: batch } = await answerTo(page, `${base}/api/op`, "batch");
      const [response] = await Promise.all([
        batch,
        sectionForm.getByRole("button", { name: "Shapes: Horizon", exact: true }).click(),
      ]);
      assert.equal((await response.json()).ok, true);
      await frame.locator(shapes).waitFor();
      // Its shapes may be drawn just after the layer itself (T4520), and the preview may redraw
      // between a wait and a count (T4879), or load again
      // during a read (T4972): read until one read finds three drawn, all visible.
      const drawn = frame.locator(shapes).locator("i");
      const until = Date.now() + 60000;
      let seen;
      do {
        await page.waitForTimeout(100);
        const read = drawn.evaluateAll((all) => {
          const visible = all.filter((shape) => {
            const box = shape.getBoundingClientRect();
            return (
              box.width > 0 && box.height > 0 && getComputedStyle(shape).visibility !== "hidden"
            );
          });
          return `${all.length} drawn, ${visible.length} visible`;
        });
        seen = await read.catch((error) => {
          if (!/Execution context was destroyed/.test(error?.message)) throw error;
          return "no answer: the preview loaded again during the read";
        });
      } while (seen !== "3 drawn, 3 visible" && Date.now() < until);
      assert.equal(seen, "3 drawn, 3 visible", "the hero's shapes");
      await sectionForm
        .getByRole("button", { name: "Shapes: Horizon", exact: true })
        .and(sectionForm.locator('[aria-pressed="true"]'))
        .waitFor();
      // The other shapes and Text only are beside it, one change each.
      for (const name of ["Shapes: Slopes", "Shapes: Fan", "Text only"])
        await sectionForm.getByRole("button", { name, exact: true }).waitFor();
      await checkBackgroundPreview(page, frame, sectionForm);
      await cancelForm();
      await frame.locator("[data-hero] [data-field-layer]").waitFor({ state: "hidden" });
      await frame.locator("[data-hero]").first().waitFor();
      await selectOn();
      await pickAfterChange(hero, sectionForm, { position: { x: 4, y: 4 } });
    }
    await choose("Full width photo");
    await frame.locator('[data-hero][data-layout="photo"]').waitFor();
    await sectionForm
      .getByRole("button", { name: "Full width photo", exact: true })
      .and(sectionForm.locator('[aria-pressed="true"]'))
      .waitFor();
    // Drawn again in its new layout, it is still the one selected, its form still open.
    await frame.locator('[data-hero][data-layout="photo"][data-sm-selected]').waitFor();
    await sectionForm.getByRole("button", { name: "Describe another change", exact: true }).click();
    await page.locator("[data-guide=change]").first().waitFor();
    // Escape keeps what was tried on, as Apply and the X do.
    await sectionForm
      .getByText("Closing keeps changes. Cancel puts the section back as it was.", { exact: true })
      .waitFor();
    await sectionForm
      .getByRole("button", { name: "Keep and close selection", exact: true })
      .waitFor();
    await sectionForm.focus();
    await page.keyboard.press("Escape");
    await sectionForm.waitFor({ state: "hidden" });
    await frame.locator("[data-sm-selected]").waitFor({ state: "hidden" });
    await frame.locator('[data-hero][data-layout="photo"]').waitFor();
    // Its picture (T1183): shown in the kept photo layout, Remove is tried on like a layout, and Cancel brings the picture back.
    const heroPicture = frame.locator("[data-hero] img").first();
    await heroPicture.waitFor();
    await selectOn();
    await pickAfterChange(hero, sectionForm, { position: { x: 4, y: 4 } });
    const { answer: removed } = await answerTo(page, `${base}/api/op`, "setSectionPicture");
    await sectionForm
      .locator("[data-section-picture]")
      .getByRole("button", { name: "Remove", exact: true })
      .click();
    assert.equal((await (await removed).json()).ok, true);
    await heroPicture.waitFor({ state: "detached" });
    await cancelForm();
    await frame.locator("[data-hero] img").first().waitFor();
    // The media library (T1458, T1814): a dialog named for the slot it fills. Locally it lists the
    // project's pictures and marks the one in use. Escape changes nothing and gives focus back to
    // Choose media; choosing another is tried on like any change, and Cancel puts the first back.
    await selectOn();
    await pickAfterChange(hero, sectionForm, { position: { x: 4, y: 4 } });
    const chooseMedia = sectionForm
      .locator("[data-section-picture]")
      .first()
      .getByRole("button", { name: "Choose media", exact: true });
    await chooseMedia.click();
    const library = page.getByRole("dialog", { name: /^Choose a picture for / });
    await library.getByText("hero.webp (here now)", { exact: true }).waitFor();
    // The arrow keys move between the tiles, the one here now included, once the form is no
    // longer busy (its tiles are disabled then).
    await library
      .getByRole("button", { name: "Use picture: logo.webp", exact: true })
      .and(page.locator(":enabled"))
      .waitFor();
    await library.locator("[data-library-tile]").first().focus();
    const tileFocused = () =>
      page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? "");
    const firstTile = await tileFocused();
    await page.keyboard.press("ArrowRight");
    const tiles = await library
      .locator("[data-library-tile]")
      .evaluateAll((all) => all.map((tile) => tile.getAttribute("aria-label")));
    assert.notEqual(
      await tileFocused(),
      firstTile,
      `ArrowRight did not move to the next tile: from ${firstTile} among ${JSON.stringify(tiles)}`,
    );
    await page.keyboard.press("Escape");
    await library.waitFor({ state: "detached" });
    assert.equal(
      await chooseMedia.evaluate((button) => button === document.activeElement),
      true,
      "Escape did not give focus back to Choose media",
    );
    await sectionForm.waitFor();
    await chooseMedia.click();
    await library.getByText("hero.webp (here now)", { exact: true }).waitFor();
    // It asks what the new picture shows, and does not send the old picture's words (T4795).
    await library.getByRole("button", { name: "Use picture: logo.webp", exact: true }).click();
    const newWords = sectionForm.getByLabel("What the new picture shows", { exact: true });
    await newWords.waitFor();
    assert.equal(await newWords.inputValue(), "");
    const useNew = sectionForm.getByRole("button", { name: "Use the new picture", exact: true });
    assert(await useNew.isDisabled(), "a new picture went in without words of its own");
    await newWords.fill("The studio's mark");
    const { answer: chosen } = await answerTo(page, `${base}/api/op`, "setSectionPicture");
    await useNew.click();
    const op = await chosen;
    assert.equal(op.request().postDataJSON()?.args?.src, "images/logo.webp");
    assert.equal(op.request().postDataJSON()?.args?.alt, "The studio's mark");
    assert.equal((await op.json()).ok, true);
    await library.waitFor({ state: "detached" });
    await frame.locator('[data-hero] img[src*="logo"]').first().waitFor();
    await cancelForm();
    await frame.locator('[data-hero] img[src*="hero"]').first().waitFor();
    // The top bar's library opens a file's section only after closing the current editor safely.
    await selectOn();
    const renamedForm = page.getByRole("form", { name: "Browse classes", exact: true });
    await pickAfterChange(renamed, renamedForm);
    await renamedForm.getByRole("tab", { name: "Text", exact: true }).click();
    const mediaDraft = renamedForm.getByRole("textbox", { name: "Button text", exact: true });
    await mediaDraft.fill("Draft before opening from Media");
    const managing = page.getByRole("dialog", { name: "Media library", exact: true });
    const uses = managing.locator("[data-library-uses]");
    const use = uses.getByRole("button", { name: /^the picture of hero on / });
    const showHeroUse = async () => {
      await page.getByRole("button", { name: "Media library", exact: true }).click();
      await managing.getByRole("button", { name: "Picture: hero.webp", exact: true }).click();
      await uses.getByText("Used in this project", { exact: true }).waitFor();
      assert.equal(await use.count(), 1, "hero.webp should be used once, in the hero");
      await use.click();
      await managing.waitFor({ state: "detached" });
      await discard.waitFor();
    };
    await showHeroUse();
    await page.keyboard.press("Escape");
    await discard.waitFor({ state: "hidden" });
    assert.equal(await mediaDraft.inputValue(), "Draft before opening from Media");
    await showHeroUse();
    await discard.getByRole("button", { name: "Discard changes", exact: true }).click();
    await sectionForm.waitFor();
    await frame.locator("[data-hero][data-sm-selected]").waitFor();
    assert.equal(await renamedForm.count(), 0);
    await cancelForm();
    // Bulk import (T1890), against a stand-in for the hosted library: three files at once, one
    // refused while the others are made ready; a retry sends only that one, under the import id it
    // kept; the list is still there when the panel is opened again, and nothing was placed.
    const stored = new Map();
    const importIds = [];
    let refuse = true;
    await page.route(/\/_smithable\/media(\/|\?|$)/, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const json = (status, body) =>
        route.fulfill({ status, contentType: "application/json", body: JSON.stringify(body) });
      if (request.method() === "POST" && url.pathname === "/_smithable/media") {
        const name = decodeURIComponent(request.headers()["x-file-name"] ?? "");
        const importId = request.headers()["x-import-id"];
        importIds.push(`${name}:${importId}`);
        if (name === "big.jpg" && refuse) return json(413, { error: "This file is too large." });
        const id = `m_01hz8k3q4r5s6t7v8w9x0y1z${String(stored.size).padStart(2, "0")}`;
        if (![...stored.values()].some((f) => f.importId === importId))
          stored.set(id, { id, name, kind: "image", state: "ready", here: false, importId });
        return json(202, { id: [...stored.values()].find((f) => f.importId === importId).id });
      }
      const one = url.pathname.match(/^\/_smithable\/media\/(m_\w+)$/)?.[1];
      if (one && stored.has(one)) return json(200, stored.get(one));
      if (url.pathname === "/_smithable/media/status")
        return json(200, { files: [...stored.values()] });
      if (url.pathname === "/_smithable/media") return json(200, { assets: [...stored.values()] });
      return route.fulfill({ status: 404, body: "" });
    });
    await page.getByRole("button", { name: "Media library", exact: true }).click();
    const hosted = page.getByRole("dialog", { name: "Media library", exact: true });
    const jpeg = (name) => ({ name, mimeType: "image/jpeg", buffer: Buffer.from("x") });
    await hosted
      .locator('input[type="file"]')
      .setInputFiles([jpeg("one.jpg"), jpeg("big.jpg"), jpeg("two.jpg")]);
    const row = (name) => hosted.locator("[data-library-imports] li").filter({ hasText: name });
    await row("one.jpg").and(hosted.locator('[data-import-state="ready"]')).waitFor();
    await row("two.jpg").and(hosted.locator('[data-import-state="ready"]')).waitFor();
    await row("big.jpg").and(hosted.locator('[data-import-state="failed"]')).waitFor();
    await hosted
      .getByRole("alert")
      .filter({ hasText: "big.jpg: This file is too large." })
      .waitFor();
    refuse = false;
    await hosted.getByRole("button", { name: "Try the failed file again", exact: true }).click();
    await row("big.jpg").and(hosted.locator('[data-import-state="ready"]')).waitFor();
    const sentBig = importIds.filter((i) => i.startsWith("big.jpg:"));
    assert.equal(sentBig.length, 2, "big.jpg should be sent twice");
    assert.equal(sentBig[0], sentBig[1], "a retry should keep its import id");
    assert.equal(importIds.length, 4, "only the failed file should be sent again");
    assert.equal(stored.size, 3);
    await hosted.getByRole("button", { name: "Close", exact: true }).click();
    await hosted.waitFor({ state: "detached" });
    await page.getByRole("button", { name: "Media library", exact: true }).click();
    // Studio reads the project's latest files before it shows the dialog; a count does not wait.
    await hosted.waitFor();
    assert.equal(await row(".jpg").count(), 3, "the batch should still be listed when reopened");
    await hosted.getByRole("button", { name: "Clear this list", exact: true }).click();
    await hosted.locator("[data-library-imports]").waitFor({ state: "detached" });
    await hosted.getByRole("button", { name: "Close", exact: true }).click();
    await hosted.waitFor({ state: "detached" });
    await page.unroute(/\/_smithable\/media(\/|\?|$)/);
    assert.equal(
      await frame.locator('img[src*="m_01hz8k3q"]').count(),
      0,
      "importing places nothing",
    );
    // A gallery's pictures, several at once (T1818): picks in order (an unpick moves a file
    // to the end), at most one per place, what each shows required, one batch for all, and Cancel takes them all back.
    const gallery = frame.locator('[data-kit=section][data-section="gallery"]');
    await selectOn();
    await pickAfterChange(gallery, sectionForm, { position: { x: 4, y: 4 } });
    await sectionForm.getByRole("button", { name: "Place several pictures", exact: true }).click();
    const several = page.getByRole("dialog", { name: /^Pictures for / });
    const tile = (name) =>
      several.getByRole("button", {
        name: new RegExp(`^Picture: ${name.replaceAll(".", "\\.")}(, number \\d+)?$`),
      });
    // The app's own pictures, a starter's gallery folder too. A pick past the places is refused,
    // and an unpick makes room.
    await tile("gallery/studio.webp").click();
    await tile("gallery/coast.webp").click();
    await tile("gallery/studio.webp").click();
    await tile("gallery/studio.webp").click();
    await tile("gallery/class.webp").click();
    await tile("hero.webp").click();
    await several.getByText(/^All 3 places have a picture\./).waitFor();
    await tile("gallery/class.webp").click();
    const order = several.locator("[data-library-several] li");
    assert.equal(await order.count(), 2);
    assert.match(await order.first().innerText(), /^1\. gallery\/coast\.webp → Picture 1/);
    assert.match(await order.nth(1).innerText(), /^2\. gallery\/studio\.webp → Picture 2/);
    await several.getByRole("button", { name: "Place 2 pictures", exact: true }).click();
    await several.getByText("Say first what each picture shows.", { exact: true }).waitFor();
    for (const name of ["gallery/coast.webp", "gallery/studio.webp"])
      await several.getByLabel(`What ${name} shows`, { exact: true }).fill(`The ${name}`);
    const { answer: placed } = await answerTo(page, `${base}/api/op`, "batch");
    // Where the form stands, each frame until it is asked for: see below.
    const stood = await sectionForm.evaluateHandle((form) => {
      const places = new Set();
      const look = () => {
        if (!form.isConnected) return places.add("replaced");
        const { left, top } = form.getBoundingClientRect();
        places.add(`${Math.round(left)},${Math.round(top)}`);
        requestAnimationFrame(look);
      };
      look();
      return places;
    });
    await several.getByRole("button", { name: "Place 2 pictures", exact: true }).click();
    const batch = await placed;
    const sent = batch.request().postDataJSON().args;
    assert.equal((await batch.json()).ok, true, "the batch should apply");
    assert.deepEqual(
      sent.operations.map((step) => [step.op, step.args.item, step.args.src]),
      [
        ["setSectionPicture", 0, "images/gallery/coast.webp"],
        ["setSectionPicture", 1, "images/gallery/studio.webp"],
      ],
    );
    await several.waitFor({ state: "detached" });
    // Placed: the class picture (place 2) gave way to the studio's; Cancel brings it back.
    const classPicture = frame.locator('[data-section="gallery"] img[src*="class"]');
    await classPicture.first().waitFor({ state: "detached" });
    // The page loads again, at its top until it has scrolled back to the section: the form stays
    // where it is meanwhile, so a click on its Cancel cannot miss it (T4715).
    await frame
      .locator(`${UNCLICKED} [data-section="gallery"][data-sm-selected]`)
      .waitFor({ timeout: 60000 });
    // Scrolled back: the section shows. The form hears of it in the page's next frames.
    await frame.locator('[data-section="gallery"][data-sm-selected]').evaluate(async (section) => {
      const shows = () => {
        const { top, bottom } = section.getBoundingClientRect();
        return bottom > 0 && top < innerHeight;
      };
      for (let i = 0; i < 100 && !shows(); i++) await new Promise((r) => setTimeout(r, 100));
      if (!shows()) throw new Error("the page loaded again did not scroll back to the gallery");
    });
    await page.waitForTimeout(500);
    const places = await stood.evaluate((seen) => [...seen]);
    assert.equal(places.length, 1, `the form moved across the screen: ${places.join(" ")}`);
    // A Cancel that is refused says so where it shows, not below the form's scrolled part (T3988).
    const undoRefused = { ok: false, output: "The undo was refused here." };
    await page.route("**/api/undo", (route) => route.fulfill({ json: undoRefused }), { times: 1 });
    await sectionForm.getByRole("button", { name: "Cancel", exact: true }).click();
    const cancelSaid = sectionForm.getByRole("alert").filter({ hasText: undoRefused.output });
    await cancelSaid.waitFor();
    assert.ok(
      await cancelSaid.evaluate((said) => {
        const { left, top, bottom } = said.getBoundingClientRect();
        return [top + 2, bottom - 2].every((y) =>
          said.contains(document.elementFromPoint(left + 20, y)),
        );
      }),
      "the refused Cancel's message is out of view",
    );
    await cancelForm();
    await classPicture.first().waitFor();
    // Its film (T1278): a file that breaks a rule is refused with the rule named; one within them is
    // tried on, and Cancel takes it away again.
    await selectOn();
    await pickAfterChange(hero, sectionForm, { position: { x: 4, y: 4 } });
    const filmRow = sectionForm.locator("[data-section-film]");
    const sendFilm = async (buffer) => {
      // The form is busy until the last change is read back: a file chosen then is not taken.
      await filmRow.locator('input[type="file"]:enabled').waitFor({ state: "attached" });
      const { answer: sent } = await answerTo(page, `${base}/api/op`, "setSectionFilm");
      await filmRow
        .locator('input[type="file"]')
        .setInputFiles({ name: "loop.mp4", mimeType: "video/mp4", buffer });
      const response = await sent;
      return { ...(await response.json()), src: response.request().postDataJSON()?.args?.src };
    };
    const loud = await sendFilm(mp4Boxes({ sound: true }));
    assert.equal(loud.ok, false);
    assert.match(loud.output, /^Sound: it has a sound track/);
    await sectionForm
      .getByRole("alert")
      .filter({ hasText: "Sound: it has a sound track" })
      .waitFor();
    const tried = await sendFilm(mp4Boxes());
    assert.equal(tried.ok, true);
    // "Replace" is the file input's label, not a button.
    await filmRow.getByText("Replace", { exact: true }).waitFor();
    // The picture stays: it is what shows until a film plays, and when it cannot.
    await frame.locator("[data-hero] img").first().waitFor();
    // Its file is in the app while it is tried on, and Cancel takes it out again with its change.
    const preview = await page.locator('iframe[title="App preview"]').getAttribute("src");
    const filmServed = async (src) => {
      const response = await page.request.get(new URL(`/${src}`, new URL(preview, base)).href, {
        maxRetries: 1,
      });
      return response.ok() && (response.headers()["content-type"] ?? "").startsWith("video/mp4");
    };
    assert.equal(await filmServed(tried.src), true, "the film tried on is not in the app");
    // A second film replaces the first: both files are Cancel's to take out.
    const again = await sendFilm(mp4Boxes());
    assert.equal(again.ok, true);
    assert.notEqual(again.src, tried.src);
    assert.equal(await filmServed(again.src), true, "the second film is not in the app");
    // Remove is tried on too: with a film tried on, it undoes that change (the section had none),
    // and the row says there is none.
    const { answer: filmUndone } = await answerTo(page, `${base}/api/undo`);
    await filmRow.getByRole("button", { name: "Remove", exact: true }).click();
    const filmAnswer = await (await filmUndone).json();
    assert.equal(
      filmAnswer.ok,
      true,
      `Remove was refused: ${JSON.stringify(filmAnswer).slice(0, 600)}`,
    );
    await filmRow.getByText("No video: the picture stands still.", { exact: true }).waitFor();
    await cancelForm();
    for (const { src } of [tried, again])
      assert.equal(await filmServed(src), false, `Cancel left ${src} in the app`);
    await selectOn();
    await pickAfterChange(hero, sectionForm, { position: { x: 4, y: 4 } });
    await filmRow.getByText("No video: the picture stands still.", { exact: true }).waitFor();
    await cancelForm();
    // Select stays on after a form closes (T1684): with it on, the link is selected, not followed.
    if ((await select.getAttribute("aria-pressed")) === "true") await select.click();
    await frame.locator("html[data-sm-selecting]").waitFor({ state: "hidden" });
    // The undo of the film reloads the preview: a click on the page going out follows nothing
    // (T3401), and Select is off there too. The page of the very link that is clicked is marked, so
    // it is clicked again only on a new page; on the same page, a link that is not followed fails.
    const href = await renamed.getAttribute("href");
    let refused;
    const followed = async () => {
      const until = Date.now() + 60000;
      while (Date.now() < until) {
        if (page.frames().some((at) => URL.parse(at.url())?.pathname === href)) return true;
        const marked = await frame.locator("html[data-sm-followed]").count();
        if (!marked && (await renamed.isVisible())) return false;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      throw new Error(`The link to ${href} was clicked and not followed`, { cause: refused });
    };
    let clicks = 0;
    do {
      assert.ok(
        clicks++ < 5,
        "The preview was loaded or drawn anew at each of five clicks on the link",
      );
      await frame.locator("body[data-hydrated=true]").waitFor();
      const link = await renamed.elementHandle();
      refused = await link
        .evaluate((a) => a.ownerDocument.documentElement.setAttribute("data-sm-followed", ""))
        .then(() => link.click())
        .then(
          () => undefined,
          (error) => error,
        );
      // A link drawn again before the click went out was not clicked: the new one is.
    } while (neverSent(refused) || !(await followed()));
    await hero.waitFor({ state: "hidden" });
  } catch (error) {
    if (shot) await wide.page.screenshot({ path: shot }).catch(() => {});
    for (const note of await failureNotes(wide.page, base)) console.error(note);
    throw error;
  } finally {
    await wide.context.close();
  }
  const phone = await open(true);
  try {
    const { page, hero, select, form } = phone;
    const renamed = hero.getByRole("link", { name: "Browse classes", exact: true });
    const sheet = page.getByRole("form", { name: "Browse classes", exact: true });
    assert.equal(await form.count(), 0);
    await select.tap();
    await renamed.tap();
    await sheet.waitFor();
    const panel = await sheet.boundingBox();
    assert.ok(panel && panel.y >= 200 && panel.x < 12);
    const iframe = page.locator('iframe[title="App preview"]');
    const framePosition = await iframe.boundingBox();
    const preview = await (await iframe.elementHandle()).contentFrame();
    await preview.waitForFunction((bottom) => {
      const selected = document.querySelector("[data-sm-selected]");
      return selected && selected.getBoundingClientRect().bottom <= bottom;
    }, panel.y - framePosition.y);
    assert.equal(
      await sheet.getByRole("button", { name: "Move selection", exact: true }).count(),
      0,
    );
    await sheet.getByRole("button", { name: "Close selection", exact: true }).tap();
    await sheet.waitFor({ state: "hidden" });
    await renamed.waitFor();
  } catch (error) {
    if (shot) await phone.page.screenshot({ path: shot }).catch(() => {});
    for (const note of await failureNotes(phone.page, base)) console.error(note);
    throw error;
  } finally {
    await phone.context.close();
  }
  console.log(
    "  ✓ Studio selection: click, Shift and tap, both form positions, cancel and apply; a section beside its form",
  );
}

/**
 * An MP4 of boxes alone (ISO/IEC 14496-12), enough for Studio's check of a film's rules: five
 * seconds of 1280×720 H.264, with a sound track when asked. Nothing in it decodes.
 */
function mp4Boxes({ sound = false } = {}) {
  const u32 = (n) => {
    const b = Buffer.alloc(4);
    b.writeInt32BE(n);
    return b;
  };
  const box = (type, ...content) => {
    const body = Buffer.concat(content);
    return Buffer.concat([u32(body.length + 8), Buffer.from(type, "latin1"), body]);
  };
  const zeros = (n) => Buffer.alloc(n);
  const one = 0x10000;
  const matrix = [one, 0, 0, 0, one, 0, 0, 0, 0x40000000].map(u32);
  const hdlr = (kind) => box("hdlr", u32(0), zeros(4), Buffer.from(kind, "latin1"), zeros(13));
  const video = box(
    "trak",
    box("tkhd", u32(0), zeros(36), ...matrix, u32(1280 * one), u32(720 * one)),
    box(
      "mdia",
      hdlr("vide"),
      box("minf", box("stbl", box("stsd", u32(0), u32(1), box("avc1", zeros(78))))),
    ),
  );
  const moov = box(
    "moov",
    box("mvhd", u32(0), zeros(8), u32(1000), u32(5000), zeros(80)),
    video,
    ...(sound ? [box("trak", box("mdia", hdlr("soun")))] : []),
  );
  return Buffer.concat([
    box("ftyp", Buffer.from("isom", "latin1"), u32(0), Buffer.from("isom", "latin1")),
    moov,
    box("mdat", zeros(1000)),
  ]);
}
