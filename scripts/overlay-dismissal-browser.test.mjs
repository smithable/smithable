import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import test from "node:test";
import { pathToFileURL } from "node:url";
import { chromium } from "playwright";
import { TEMPLATES } from "../packages/adapter-tanstack/dist/templates.gen.js";
import { generate } from "../packages/cli/dist/generate.js";

const cross = (window) => window.locator('[data-part="dialog-close"]').first();
const top = (page) => page.locator("dialog:modal").last();
const focusOn = (locator) => locator.and(locator.page().locator(":focus")).waitFor();
const gone = (locator) => locator.waitFor({ state: "hidden" });
const saved = (page) => page.locator('[data-fixture="saved"]').innerText();

async function headingBesideClose(dialog, name) {
  const heading = await dialog.getByRole("heading", { name, exact: true }).boundingBox();
  const button = await cross(dialog).boundingBox();
  const box = await dialog.boundingBox();
  assert.ok(heading && button && box);
  assert.ok(heading.x + heading.width < button.x);
  assert.ok(Math.abs(heading.y + heading.height / 2 - button.y - button.height / 2) <= 8);
  assert.ok(box.x + box.width - button.x - button.width <= 8);
}

async function shot(page, name) {
  const directory = process.env.OVERLAY_EVIDENCE;
  if (!directory) return;
  mkdirSync(directory, { recursive: true });
  await page.screenshot({ path: join(directory, `${name}.png`), animations: "disabled" });
}

test("generated overlays dismiss only the active layer at both widths", {
  timeout: 240_000,
}, async (t) => {
  const root = mkdtempSync(join(tmpdir(), "smithable-overlay-"));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  writeFileSync(
    join(root, "smithable.yml"),
    "smithable: 0.1\napp: { name: Workshop }\npages:\n  home:\n    route: /\n    landing: { hero: {} }\n",
  );
  writeFileSync(
    join(root, "smithable.auth.yml"),
    "smithableAuth: 0.1\nsignIn: none\npublic: { pages: [home] }\n",
  );
  const io = { out: (message) => t.diagnostic(message), err: (message) => t.diagnostic(message) };
  assert.equal(await generate(root, io, { tools: false, force: false }), 0);
  // One fixture needs components that otherwise belong to different models and app types.
  for (const [file, contents] of Object.entries(TEMPLATES)) {
    if (!/^src\/(kit|components)\//.test(file)) continue;
    const target = join(root, file);
    if (existsSync(target)) continue;
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, contents);
  }
  execFileSync("pnpm", ["install", "--ignore-scripts"], { cwd: root, timeout: 120_000 });
  writeFileSync(
    join(root, "overlay.html"),
    '<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1"><div id="root"></div><script type="module" src="/overlay.tsx"></script>',
  );
  writeFileSync(
    join(root, "fixture.svg"),
    '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="100"><rect width="100" height="100" fill="#326365"/></svg>',
  );
  copyFileSync(
    new URL("./fixtures/overlay-dismissal.tsx", import.meta.url),
    join(root, "overlay.tsx"),
  );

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
    server: { host: "127.0.0.1", port: Number(process.env.OVERLAY_PORT ?? 0), strictPort: true },
    logLevel: "warn",
  });
  t.after(() => server.close());
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/overlay.html`;
  const browser = await chromium.launch();
  t.after(() => browser.close());

  for (const [size, viewport] of [
    ["desktop", { width: 1440, height: 900 }],
    ["phone", { width: 390, height: 720 }],
  ]) {
    await t.test(size, async (device) => {
      const page = await browser.newPage({
        viewport,
        hasTouch: size === "phone",
        reducedMotion: "reduce",
      });
      const dismissWithPointer = (element) => (size === "phone" ? element.tap() : element.click());
      device.after(() => page.close());
      page.setDefaultTimeout(7500);
      const errors = [];
      page.on("pageerror", (error) => errors.push(error.message));
      page.on("response", (response) => {
        if (response.status() >= 500) errors.push(`${response.status()} ${response.url()}`);
      });
      const openFixture = async () => {
        errors.length = 0;
        await page.goto(url);
        await page
          .getByRole("heading", { name: "Workshop" })
          .waitFor({ timeout: 5000 })
          .catch((error) => {
            throw new Error(errors.join("\n") || error.message, { cause: error });
          });
      };
      await openFixture();
      device.beforeEach(openFixture);

      await device.test(
        "More keeps its underlying layer and a dirty action keeps its draft",
        async () => {
          const menu = page.locator('[data-part="more-actions"]').first();
          const summary = menu.locator("summary");
          await summary.click();
          const edit = menu.getByRole("button", { name: "Edit record", exact: true });
          await edit.click();
          const dialog = top(page);
          const field = dialog.getByRole("textbox", { name: "Record name" });
          await field.fill("Draft record");
          await dialog.evaluate((box) => box.scrollTo(0, box.scrollHeight));
          const header = await cross(dialog).boundingBox();
          const box = await dialog.boundingBox();
          assert.ok(header && box && header.y >= box.y && header.y < box.y + 75);
          assert.ok(header.width >= 44 && header.height >= 44);
          await headingBesideClose(dialog, "Edit record");
          const radii = await dialog.evaluate((window) => [
            getComputedStyle(window).borderTopRightRadius,
            getComputedStyle(window.firstElementChild).borderTopRightRadius,
          ]);
          assert.ok(radii.every((radius) => Number.parseFloat(radius) > 0));
          await shot(page, `${size}-editor-scrolled`);
          await dismissWithPointer(cross(dialog));
          const discard = page.getByRole("dialog", { name: "Leave without saving?" });
          await discard.waitFor();
          await headingBesideClose(discard, "Leave without saving?");
          await shot(page, `${size}-discard`);
          await page.keyboard.press("Escape");
          await gone(discard);
          assert.equal(await field.inputValue(), "Draft record");
          await focusOn(cross(dialog));
          assert.equal(await saved(page), "Original");

          // Repeated requests used to eventually bypass the browser's cancel handler.
          for (let i = 0; i < 3; i++) {
            await page.keyboard.press("Escape");
            await discard.waitFor();
            await page.keyboard.press("Escape");
            await gone(discard);
            assert.equal(await field.inputValue(), "Draft record");
          }
          // A platform request that closes the native window without a cancelable event.
          await dialog.evaluate((window) => window.close());
          await discard.waitFor();
          await cross(discard).click();
          assert.equal(await field.inputValue(), "Draft record");

          await dialog.getByRole("button", { name: "Edit record", exact: true }).click();
          await dialog.getByRole("status").filter({ hasText: "Wait for the changes" }).waitFor();
          for (let i = 0; i < 3; i++) {
            await page.keyboard.press("Escape");
            assert.ok(await dialog.isVisible());
          }
          await dialog.evaluate((window) => window.close());
          await dialog.waitFor();
          assert.ok(await cross(dialog).isDisabled());
          await page.evaluate(() => window.finishOverlayWrite(false));
          await dialog.getByRole("alert").waitFor();
          assert.equal(await field.inputValue(), "Draft record");
          assert.equal(await saved(page), "Original");

          await page.keyboard.press("Escape");
          await discard.getByRole("button", { name: "Discard changes", exact: true }).click();
          await gone(dialog);
          await focusOn(edit);
          assert.equal(await menu.getAttribute("open"), "");
          await page.keyboard.press("Escape");
          await focusOn(summary);
          assert.equal(await menu.getAttribute("open"), null);
          assert.equal(page.url(), url);

          await summary.click();
          await edit.click();
          assert.equal(await field.inputValue(), "Original");
          await cross(dialog).click();
          await gone(dialog);
          await page.getByRole("heading", { name: "Workshop" }).click();
          assert.equal(await menu.getAttribute("open"), null);
        },
      );

      await device.test("an action can navigate to the record it copied while saving", async () => {
        await page.getByRole("button", { name: "Copy record", exact: true }).click();
        const dialog = page.getByRole("dialog", { name: "Copy record", exact: true });
        await dialog.getByRole("textbox", { name: "Record name" }).fill("Copied record");
        await dialog.getByRole("button", { name: "Copy record", exact: true }).click();
        await dialog.getByRole("status").filter({ hasText: "Wait for the changes" }).waitFor();
        await page.evaluate(() => window.finishOverlayWrite(true));
        await page.waitForURL("**/copied/2");
        await gone(dialog);
      });

      await device.test("confirmation paths never perform the offered operation", async () => {
        const menu = page.locator('[data-part="more-actions"]').nth(1);
        await menu.locator("summary").click();
        const send = menu.getByRole("button", { name: "Send notice" });
        await send.click();
        await cross(top(page)).click();
        await gone(top(page));
        await focusOn(send);
        await page.keyboard.press("Escape");

        for (const label of ["Ask to remove", "Show related records"]) {
          const opener = page.getByRole("button", { name: label });
          for (const by of ["cross", "Escape"]) {
            await opener.click();
            await top(page).waitFor();
            if (by === "cross") await cross(top(page)).click();
            else await page.keyboard.press("Escape");
            await gone(top(page));
            await focusOn(opener);
          }
        }
        await page.getByRole("button", { name: "Review save", exact: true }).click();
        const editor = page.getByRole("dialog", { name: "Review save", exact: true });
        const review = page.getByRole("dialog", { name: "Save the change?", exact: true });
        const text = editor.getByRole("textbox", { name: "Record name" });
        await text.fill("Changed draft");
        for (const by of ["cross", "Escape"]) {
          await editor.getByRole("button", { name: "Review save", exact: true }).click();
          await review.getByText("This save would tell someone.").waitFor();
          if (by === "cross") await cross(review).click();
          else await page.keyboard.press("Escape");
          await gone(review);
          assert.equal(await text.inputValue(), "Changed draft");
          await focusOn(editor.getByRole("button", { name: "Review save", exact: true }));
        }
        assert.equal(await saved(page), "Original");
        assert.equal(page.url(), url);
      });

      await device.test(
        "name and time drafts survive declining dismissal and a failed save",
        async () => {
          const opener = page.getByRole("button", { name: "Edit name" });
          await opener.click();
          const editor = page.getByRole("dialog", { name: "Person name" });
          const field = editor.getByRole("textbox");
          await field.fill("Draft person");
          await editor.getByRole("button", { name: "Save changes" }).click();
          await editor.getByRole("status").waitFor();
          await page.keyboard.press("Escape");
          assert.ok(await editor.isVisible());
          await page.evaluate(() => window.finishOverlayWrite(false));
          await editor.getByRole("alert").waitFor();
          assert.equal(await field.inputValue(), "Draft person");
          await cross(editor).click();
          const discard = page.getByRole("dialog", { name: "Leave without saving?" });
          await discard.waitFor();
          await cross(discard).click();
          assert.equal(await field.inputValue(), "Draft person");
          await editor.getByRole("button", { name: "Cancel" }).click();
          await discard.getByRole("button", { name: "Discard changes", exact: true }).click();
          await gone(editor);
          await focusOn(opener);

          const settings = page.getByRole("button", { name: "Settings", exact: true });
          await settings.click();
          const window = page.getByRole("dialog", { name: "Settings", exact: true });
          const clock = window.getByLabel("Your clock");
          await clock.selectOption("24h");
          await page.keyboard.press("Escape");
          await discard.getByRole("button", { name: "Keep editing" }).click();
          assert.equal(await clock.inputValue(), "24h");
          await cross(window).click();
          await discard.getByRole("button", { name: "Discard changes", exact: true }).click();
          await gone(window);
          await focusOn(settings);
          assert.equal(await saved(page), "Original");
        },
      );

      await device.test(
        "calendar close and Back agree, and direct links close in place",
        async () => {
          const entry = page.getByRole("button", { name: /Calendar entry/ });
          for (const by of ["cross", "Escape", "Back"]) {
            await entry.click();
            await top(page).waitFor();
            assert.equal(new URL(page.url()).searchParams.get("open"), "1");
            if (by === "cross") await cross(top(page)).click();
            if (by === "Escape") await page.keyboard.press("Escape");
            if (by === "Back") await page.goBack();
            await page.waitForURL(url);
            await gone(top(page));
            await focusOn(entry);
          }
          await page.goto(`${url}?open=1`);
          await cross(top(page)).click();
          await page.waitForURL(url);
          await gone(top(page));
          assert.equal(await saved(page), "Original");
        },
      );

      await device.test(
        "picture permits outside dismissal and filters return to their trigger",
        async () => {
          const picture = page.getByRole("button", { name: "Open picture" });
          for (const by of ["cross", "Escape", "outside"]) {
            await picture.click();
            await top(page).getByRole("img").click();
            assert.ok(await top(page).isVisible());
            if (by === "cross") await cross(top(page)).click();
            if (by === "Escape") await page.keyboard.press("Escape");
            if (by === "outside") await page.mouse.click(1, 1);
            await gone(top(page));
            await focusOn(picture);
          }
          const filter = page.getByRole("button", { name: "Filters", exact: true });
          await filter.click();
          const panel = page.getByRole("dialog", { name: "Filters", exact: true });
          await dismissWithPointer(cross(panel));
          await gone(panel);
          await focusOn(filter);
          await filter.press("Enter");
          await panel.waitFor().catch(async (error) => {
            const expanded = await filter.getAttribute("aria-expanded");
            const sheet = await page.locator('[data-part="filter-sheet"][open]').count();
            throw new Error(`Filter expanded=${expanded}, native sheet open=${sheet}`, {
              cause: error,
            });
          });
          await page.keyboard.press("Escape");
          await gone(panel);
          await focusOn(filter);
          assert.equal(page.url(), url);
        },
      );

      await device.test(
        "import preview, merge picker and review, and split close without writes",
        async () => {
          const importer = page.getByRole("button", { name: /Import/ }).first();
          await importer.click();
          const file = top(page).locator("input[type=file]");
          await file.setInputFiles({
            name: "test.csv",
            mimeType: "text/csv",
            buffer: Buffer.from("name\nRow\n"),
          });
          await top(page)
            .getByRole("button", { name: /Import 1/ })
            .waitFor();
          await cross(top(page)).click();
          await gone(top(page));
          await focusOn(importer);

          const merge = page.getByRole("button", { name: "Merge into…", exact: true });
          await merge.click();
          await top(page).waitFor();
          await page.keyboard.press("Escape");
          await gone(top(page));
          await focusOn(merge);
          await merge.click();
          await top(page).getByRole("combobox").selectOption("2");
          await top(page).getByRole("button", { name: "Next" }).click();
          const review = page.getByRole("dialog", { name: "Merge record" });
          await cross(review).click();
          await gone(review);
          await focusOn(merge);

          const split = page.getByRole("button", { name: "Split…" });
          await split.click();
          await top(page).getByRole("checkbox", { name: "First" }).check();
          await cross(top(page)).click();
          await gone(top(page));
          await focusOn(split);
          assert.equal(await saved(page), "Original");
        },
      );

      await device.test(
        "a pending import stays open and closing its result keeps the import",
        async () => {
          await page.getByRole("button", { name: "Import", exact: true }).click();
          await top(page)
            .locator("input[type=file]")
            .setInputFiles({
              name: "test.csv",
              mimeType: "text/csv",
              buffer: Buffer.from("name\nRow\n"),
            });
          await top(page)
            .getByRole("button", { name: /Import 1/ })
            .click();
          await top(page).getByRole("status").filter({ hasText: "Wait for the changes" }).waitFor();
          await page.keyboard.press("Escape");
          assert.ok(await top(page).isVisible());
          assert.ok(await cross(top(page)).isDisabled());
          assert.equal(await saved(page), "Original");
          await page.evaluate(() => window.finishOverlayWrite(true));
          await top(page).getByRole("status").filter({ hasText: "1 record was added." }).waitFor();
          await cross(top(page)).click();
          await gone(top(page));
          assert.equal(await saved(page), "Imported");
        },
      );

      await device.test("Ask keeps the outer panel and draft when the notice closes", async () => {
        await page.goto(`${url}?chat`);
        const hint = page.locator('[data-chat="hint"]');
        const launcher = page.locator('[data-kit="ask-launch"]');
        const panel = page.getByRole("region", { name: "Ask" });
        await hint.waitFor({ state: "attached" });
        if (size === "desktop") {
          await hint.click();
          await gone(hint);
          await gone(panel);
          await focusOn(launcher);
        } else {
          assert.equal(await hint.isVisible(), false);
        }
        await launcher.click();
        const field = panel.getByLabel("Question");
        await field.fill("A draft question");
        const which = panel.locator('[data-part="which-ai"]');
        const notice = panel.locator('[data-part="which-ai-overlay"]');
        for (const by of ["cross", "Escape", "outside"]) {
          await which.click();
          await notice.waitFor();
          if (by === "cross") await notice.getByRole("button", { name: /Close/ }).click();
          if (by === "Escape") await page.keyboard.press("Escape");
          if (by === "outside") await page.mouse.click(1, 1);
          await gone(notice);
          assert.equal(await field.inputValue(), "A draft question");
          await focusOn(which);
        }
        await dismissWithPointer(cross(panel));
        await gone(panel);
        await focusOn(launcher);
        await launcher.click();
        assert.equal(await field.inputValue(), "A draft question");
        await page.keyboard.press("Escape");
        await gone(panel);
        assert.equal(await saved(page), "Original");
      });

      await device.test("landing menus close their current layer", async () => {
        for (const menu of ["group", "plain"]) {
          await page.goto(`${url}?menu=${menu}`);
          if (size === "phone") {
            const trigger = page.locator('button[aria-controls="site-menu"]');
            await trigger.click();
            const sheet = page.locator("#site-menu");
            await sheet.waitFor();
            if (menu === "group") {
              const summary = sheet.locator("summary");
              if ((await summary.locator("..").getAttribute("open")) === null)
                await summary.click();
              await summary.focus();
              await page.keyboard.press("Escape");
              assert.ok(await sheet.isVisible());
              await focusOn(summary);
            } else await sheet.getByRole("link", { name: "Home" }).focus();
            await page.keyboard.press("Escape");
            await gone(sheet);
            await focusOn(trigger);
          } else if (menu === "group") {
            const group = page.locator('details[data-part="menu-group"] summary').first();
            await group.click();
            await page.keyboard.press("Escape");
            await focusOn(group);
            assert.equal(await group.locator("..").getAttribute("open"), null);
          }
          assert.equal(page.url(), `${url}?menu=${menu}`);
        }
      });

      await device.test("drawer and settings return focus through both layers", async () => {
        await page.goto(`${url}?drawer`);
        const opener = page.locator('[data-part="open-menu"]:visible');
        const drawer = page.locator('[data-kit="drawer"]');
        await opener.click();
        await drawer.waitFor();
        const settings = drawer.getByRole("button", { name: "Settings", exact: true });
        await settings.click();
        const personal = page.locator('dialog[data-kit="settings"]');
        await personal.waitFor();
        await page.keyboard.press("Escape");
        await gone(personal);
        assert.ok(await drawer.isVisible());
        await focusOn(settings);
        await dismissWithPointer(cross(drawer));
        await gone(drawer);
        await focusOn(opener);
        assert.equal(page.url(), `${url}?drawer`);
      });

      await device.test(
        "reading closes like Back and suggestions close without choosing",
        async () => {
          const read = page.getByRole("button", { name: "Read", exact: true });
          for (const by of ["cross", "Escape"]) {
            await read.click();
            const reading = page.getByRole("dialog", { name: "Fixture reading" });
            await reading.waitFor();
            if (by === "cross") await cross(reading).click();
            else await page.keyboard.press("Escape");
            await gone(reading);
            await page.waitForURL(url);
            await focusOn(read);
          }
          const reference = page.getByRole("combobox", { name: "Reference" });
          await reference.click();
          await reference.fill("");
          await page.getByRole("option", { name: "Second choice" }).waitFor();
          await page.keyboard.press("Escape");
          assert.equal(await reference.inputValue(), "First choice");
          await focusOn(reference);

          if (size === "phone") await page.getByRole("button", { name: "Find records" }).click();
          const search = page.getByRole("searchbox", { name: "Find records" });
          await search.fill("Sample query");
          await page.keyboard.press("Escape");
          if (size === "phone") await focusOn(page.getByRole("button", { name: "Find records" }));
          else assert.equal(await search.inputValue(), "");
          assert.equal(await saved(page), "Original");
        },
      );

      await device.test("consent requires a choice and a chat hint can time out", async () => {
        const offer = page.getByRole("button", { name: "Offer consent" });
        await offer.click();
        const consent = page.locator('[data-part="consent"]');
        await consent.waitFor();
        await page.keyboard.press("Escape");
        assert.ok(await consent.isVisible());
        assert.equal(await saved(page), "Original");
        assert.equal(await page.evaluate(() => localStorage.getItem("consent")), null);
        assert.equal(await consent.locator('[data-part="dialog-close"]').count(), 0);

        await page.evaluate(() => localStorage.removeItem("ask:hint-seen"));
        await page.clock.install();
        await page.goto(`${url}?chat`);
        const hint = page.locator('[data-chat="hint"]');
        await hint.waitFor({ state: "attached" });
        if (size === "desktop") await hint.focus();
        await page.clock.fastForward(8001);
        await hint.waitFor({ state: "detached" });
        if (size === "desktop") await focusOn(page.locator('[data-kit="ask-launch"]'));
        assert.equal(await page.getByRole("region", { name: "Ask" }).count(), 0);
      });

      await device.test("live notices dismiss on their own control", async () => {
        await page.route("**/api/live", (route) =>
          route.fulfill({
            contentType: "text/event-stream",
            body: 'event: notice\ndata: {"entry":"fixture","model":"record","id":1,"title":"Fixture notice"}\n\n',
          }),
        );
        await page.goto(`${url}?exceptions`);
        const notice = page.locator('[data-kit="live-notice"]');
        await notice.getByText("Fixture notice").waitFor();
        await page.keyboard.press("Escape");
        assert.ok(await notice.isVisible());
        await notice.getByRole("button", { name: "Close", exact: true }).click();
        await gone(notice);
        assert.equal(await saved(page), "Original");
      });
    });
  }
});
