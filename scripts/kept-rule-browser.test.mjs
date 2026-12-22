import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";
import { chromium } from "playwright";
import { P } from "./patience.mjs";
import { checkPorts } from "./ports.mjs";
import { seenPage, startStudio, stop, studioEnv } from "./studio-fixture.mjs";

// The walk of docs/design/keep-checking.md §9, on a real Booking app whose rule is really tried:
// keep it, take the deadline out, read the failure, undo, see it pass again; and at no step a pass
// shown before the server had one. KEPT_WALK_PICTURES=<folder> keeps a picture of each step.
const PASSED = /still as you confirmed \(3 of 3\)/;

test("a kept rule is asked, tried, seen to fail and to pass again", {
  timeout: 900000 * P,
}, async () => {
  const repo = resolve(import.meta.dirname, "..");
  const root = mkdtempSync(join(tmpdir(), "smithable-kept-walk-"));
  const dir = join(root, "booking");
  const cli = join(repo, "packages/cli/dist/bin.js");
  const port = Number(process.env.KEPT_WALK_PORT ?? 5940);
  checkPorts("Kept rule walk", [port, port + 1]);
  const pictures = process.env.KEPT_WALK_PICTURES;
  if (pictures) mkdirSync(pictures, { recursive: true });
  const env = studioEnv(root);
  let studio;
  let browser;
  let page;
  let passed = false;
  try {
    execFileSync(
      process.execPath,
      [cli, "new", dir, "--starter", "booking", "--admin", "studio-test@example.invalid"],
      { cwd: repo, env, timeout: 240000 * P, stdio: "pipe" },
    );
    studio = await startStudio({ dir, port, env });
    browser = await chromium.launch();
    page = await browser.newPage({ viewport: { width: 1920, height: 1100 } });
    page.setDefaultTimeout(20000 * P);
    await seenPage(page, studio.project.name);
    await page.addInitScript(() => {
      localStorage.setItem(
        "smithable:windows",
        JSON.stringify({
          layout: "three",
          slots: ["manual", "preview", "smith+changes"],
          manual: "nocode",
        }),
      );
      localStorage.setItem("smithable:smith", "docked");
      // What the server said of each change's rules, and what its line then showed, in order.
      window.keptSeen = [];
      const ask = window.fetch;
      window.fetch = async (...args) => {
        const response = await ask(...args);
        if (String(args[0]?.url ?? args[0]).includes("/api/verified")) {
          const all = await response
            .clone()
            .json()
            .catch(() => ({}));
          for (const [id, v] of Object.entries(all))
            window.keptSeen.push({
              id,
              said: v?.checks?.find((c) => c.id === "kept")?.state,
            });
        }
        return response;
      };
      new MutationObserver(() => {
        for (const row of document.querySelectorAll("[data-change]")) {
          const shown = row.querySelector("[data-verified]")?.textContent;
          if (shown && row.dataset.shownBefore !== shown) {
            row.dataset.shownBefore = shown;
            window.keptSeen.push({ id: row.dataset.change, shown });
          }
        }
      }).observe(document, { childList: true, subtree: true, characterData: true });
    });
    await page.goto(`${studio.base}?guide=off`);
    const picture = async (name) => {
      if (pictures) await page.screenshot({ path: join(pictures, `${name}.png`) });
    };

    const form = page.getByRole("region", { name: "What the app does", exact: true });
    await form.waitFor();
    // The preview's own page must not move the form under the walk.
    const following = page.getByRole("button", {
      name: "Link the editors to the preview",
      exact: true,
    });
    if ((await following.getAttribute("aria-pressed")) === "true") await following.click();
    const booking = form.locator(`details[data-path='["models","Booking"]']`);
    const capacity = booking.getByRole("group", { name: "Edit Capacity references", exact: true });
    const reveal = async (locator) => {
      const parents = locator.locator("xpath=ancestor-or-self::details");
      for (let index = 0; index < (await parents.count()); index++) {
        const parent = parents.nth(index);
        if (!(await parent.evaluate((element) => element.open)))
          await parent.locator(":scope > summary").click();
      }
    };
    await reveal(booking);
    const card = booking.getByRole("region", { name: "Keep checking this", exact: true });
    await reveal(card);

    const trace = page.getByRole("list", { name: "Change trace", exact: true });
    const newest = trace.locator(":scope > li").first();
    // A new app has no change yet, and no list.
    const newestId = async () =>
      (await newest.count()) ? newest.getAttribute("data-change") : undefined;
    /**
     * The change after this one, once its line says what the run found. An undo's result comes late,
     * after the preview is back, and may then have the run's answer already.
     */
    const tried = async (before, says, undone = false) => {
      await page.waitForFunction(
        (before) => {
          const row = document.querySelector('[aria-label="Change trace"] > li');
          return row && row.dataset.change !== before;
        },
        before,
        { timeout: 60000 * P },
      );
      const line = newest.locator("[data-verified]");
      await line
        .getByText(says)
        .first()
        .waitFor({ timeout: 240000 * P });
      const id = await newestId();
      const seen = (await page.evaluate(() => window.keptSeen)).filter((s) => s.id === id);
      // First the server had no answer, and the line said so.
      if (!undone) {
        assert.equal(seen.find((s) => s.said)?.said, "not-run", JSON.stringify(seen));
        const first = seen.find((s) => s.shown)?.shown ?? "";
        assert.match(
          first,
          /Rules you keep: (Not checked since your last change|Being checked now)\./,
        );
      }
      const had = seen.findIndex((s) => s.said === "passed");
      const showed = seen.findIndex((s) => PASSED.test(s.shown ?? ""));
      if (showed >= 0 || says === PASSED)
        assert.ok(had >= 0 && had < showed, `A pass before its run: ${JSON.stringify(seen)}`);
      return line.innerText();
    };

    // Kept: the owner answers first, and nothing is filled in for them.
    let before = await newestId();
    await card.getByRole("button", { name: "Keep checking this", exact: true }).click();
    const questions = card.getByRole("listitem");
    assert.equal(await questions.count(), 3);
    assert.equal(await card.getByRole("radio", { checked: true }).count(), 0);
    const keep = card.getByRole("button", { name: "Yes, keep checking this", exact: true });
    assert.ok(await keep.isDisabled());
    for (const [index, answer] of ["Yes", "No", "No"].entries())
      await questions.nth(index).getByRole("radio", { name: answer, exact: true }).check();
    const words = card.getByRole("textbox", { name: "The rule in your words", exact: true });
    const rule = await words.inputValue();
    assert.match(rule, /can cancel until .*, and not after\.$/);
    await picture("1-asked");
    await keep.click();
    await card.getByText("You asked to keep:", { exact: true }).waitFor({ timeout: 60000 * P });
    console.log("kept:", await tried(before, PASSED));
    await picture("2-kept");

    // The deadline taken out: the change is made, and the rule is seen not to hold.
    before = await newestId();
    const until = capacity.locator('[data-key="cancelUntil"]');
    await reveal(until);
    // Taken out, it folds away among what is not set: nothing is left there to read as unticked.
    await until.getByRole("checkbox", { name: "Set a deadline", exact: true }).click();
    await until.waitFor({ state: "hidden" });
    await capacity.getByRole("button", { name: "Save Capacity", exact: true }).click();
    const anyway = page.getByRole("button", { name: "Apply anyway", exact: true });
    await Promise.race([
      anyway.waitFor({ timeout: 60000 * P }).then(async () => {
        await picture("3-asked-again");
        await anyway.click();
      }),
      page.waitForFunction(
        (before) =>
          document.querySelector('[aria-label="Change trace"] > li')?.dataset.change !== before,
        before,
        { timeout: 60000 * P },
      ),
    ]);
    const failure = await tried(before, /Rules you keep failed: /);
    console.log("failed:", failure);
    // What happened and what the owner said, moment by moment (§5).
    assert.match(failure, /As the session starts, a member could cancel\. You said they may not\./);
    assert.doesNotMatch(failure, PASSED);
    await picture("4-failed");

    // The release review names it, and it is not among what holds up publishing.
    await page
      .locator("[data-studio-header]")
      .getByRole("button", { name: /^Review/ })
      .click();
    const part = page.locator('[data-review-part="kept"]');
    await part.getByText(rule).first().waitFor();
    assert.equal(await part.getAttribute("data-review-state"), "suggestion");
    await picture("5-review");
    await page.keyboard.press("Escape");
    await part.waitFor({ state: "hidden" });

    // Undone, it is tried again and holds.
    before = await newestId();
    await newest.getByRole("button", { name: /^Undo: / }).click();
    console.log("undone:", await tried(before, PASSED, true));
    await picture("6-undone");
    passed = true;
  } catch (error) {
    if (page) {
      await page.screenshot({ path: join(root, "failure.png"), fullPage: true }).catch(() => {});
      console.error("Seen", await page.evaluate(() => window.keptSeen?.slice(-12)).catch(() => {}));
    }
    console.error(`Fixture retained: ${root}\n${studio?.log ?? ""}`);
    throw error;
  } finally {
    try {
      await browser?.close();
    } finally {
      await stop(studio);
      if (passed) rmSync(root, { recursive: true, force: true });
    }
  }
});
