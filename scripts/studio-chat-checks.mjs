// The shared chat log in Studio's Smith panel (chat/Chat.tsx ChatLog, T3977): it follows what
// grows in it only while the reader is at its end, keeps the end when the log shrinks (a phone
// keyboard), and stays reachable and inside the window on a phone.
import assert from "node:assert/strict";

export async function checkStudioChatLog(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  try {
    await page.goto(`${base}/?guide=off`);
    const log = page.getByRole("log", { name: "Conversation with Smith" });
    await log.waitFor();
    const state = () =>
      log.evaluate((el) => ({
        top: el.scrollTop,
        gap: el.scrollHeight - el.scrollTop - el.clientHeight,
        room: el.scrollHeight - el.clientHeight,
      }));
    // A long answer arrives: the log is at its end, so it follows.
    const grow = (lines) =>
      log.evaluate(async (el, n) => {
        for (let i = 0; i < n; i++) {
          const p = document.createElement("p");
          p.textContent = `A long answer, line ${i}. `.repeat(6);
          el.append(p);
          await new Promise((done) => requestAnimationFrame(done));
        }
        await new Promise((done) => setTimeout(done, 100));
      }, lines);
    await grow(30);
    let now = await state();
    assert.ok(now.room > 200, "the test answer did not make the log scroll");
    assert.ok(now.gap <= 24, `following the end: ${now.gap}px short of it`);
    // Scrolled back: more arrives and the reader stays where they are.
    await log.evaluate((el) => {
      el.scrollTop = 0;
    });
    await page.waitForTimeout(150);
    await grow(10);
    now = await state();
    assert.ok(now.top <= 2, `scrolled back, yet the log moved to ${now.top}`);
    // Back at the end: it follows again.
    await log.evaluate((el) => {
      el.scrollTop = el.scrollHeight;
    });
    await page.waitForTimeout(150);
    await grow(5);
    assert.ok((await state()).gap <= 24, "back at the end, the log did not follow");
    // The window shrinks (a phone keyboard) while at the end: the end stays in view.
    await page.setViewportSize({ width: 1280, height: 420 });
    await page.waitForTimeout(400);
    assert.ok((await state()).gap <= 24, "a shorter window lost the end of the log");
    // A phone: the log is reachable by keyboard and nothing sticks out sideways.
    await page.setViewportSize({ width: 390, height: 700 });
    await page.waitForTimeout(400);
    assert.equal(await log.getAttribute("tabindex"), "0");
    assert.ok(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1),
      "the page overflows sideways at 390 px",
    );
    console.log(
      "  ✓ Chat log: follows the end, stays when scrolled back, keeps the end when it shrinks",
    );
  } finally {
    await page.close();
  }
}

/**
 * Studio's floating Smith by keyboard: the toolbar's Smith opens it and the focus goes in; Escape
 * in the quiet panel closes it and the focus is back on the toolbar's Smith. SmithLayer stays the
 * one owner of both (T3977).
 */
export async function checkStudioSmithKeyboard(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  try {
    await page.addInitScript(() => {
      try {
        localStorage.setItem("smithable:smith", "floating");
      } catch {}
    });
    await page.goto(`${base}/?guide=off`);
    const face = page.locator('button[aria-pressed][aria-label^="Smith"]');
    await face.waitFor();
    const layer = page.locator('[data-smith-layer="panel"]');
    assert.equal(await layer.isVisible(), false, "the floating Smith was open before it was asked");
    await face.focus();
    await page.keyboard.press("Enter");
    await layer.waitFor({ state: "visible" });
    assert.equal(await face.isVisible(), false, "the badge is hidden while Smith is open");
    const inside = () =>
      page.evaluate(() => !!document.activeElement?.closest("[data-smith-layer]"));
    assert.ok(await inside(), "opened by keyboard, the focus did not go into Smith");
    await page.keyboard.press("Escape");
    await layer.waitFor({ state: "hidden" });
    assert.equal(await face.isVisible(), true, "the badge returns when Smith closes");
    await page.waitForTimeout(100);
    assert.equal(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("aria-label")?.startsWith("Smith"),
      ),
      true,
      "closed by Escape, the focus did not go back to the toolbar's Smith",
    );
    // Open again and close with the Close button: the focus goes back the same way.
    await page.keyboard.press("Enter");
    await layer.waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Close Smith", exact: true }).click();
    await layer.waitFor({ state: "hidden" });
    await page.waitForTimeout(100);
    assert.equal(
      await page.evaluate(() =>
        document.activeElement?.getAttribute("aria-label")?.startsWith("Smith"),
      ),
      true,
      "closed with Close Smith, the focus did not go back to the toolbar's Smith",
    );
    console.log(
      "  ✓ Studio Smith by keyboard: opens with the focus in, Escape and Close put it back",
    );
  } finally {
    await page.close();
  }
}

/**
 * Studio's docked Smith and Escape (App.tsx, T6442): the voice settings inside take the key first
 * and close alone; Escape again closes the panel, and the focus is on the toolbar's Smith.
 */
export async function checkStudioSmithDockedEscape(browser, base) {
  const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
  try {
    await page.addInitScript(() => {
      try {
        localStorage.setItem("smithable:smith", "docked");
      } catch {}
      // A headless browser has no voice, and Studio shows Voice settings only where one can speak.
      window.speechSynthesis.getVoices = () => [
        { name: "Daniel", lang: "en-GB", localService: true },
      ];
      // The browser's own take no stand-in voice, and Smith speaks as the page opens.
      window.speechSynthesis.speak = (utterance) => queueMicrotask(() => utterance.onend?.());
      window.SpeechSynthesisUtterance = class {
        constructor(text) {
          this.text = text;
        }
      };
    });
    await page.goto(`${base}/?guide=off`);
    const title = page.getByRole("heading", { name: "Ask Smith", exact: true });
    await title.waitFor();
    // Docked: its own window's Undock is there, and the floating layer, which has an Escape of its own, is not.
    await page.getByRole("button", { name: "Undock Smith", exact: true }).waitFor();
    assert.equal(await page.locator("[data-smith-layer]:visible").count(), 0, "Smith is floating");
    const settings = page.getByRole("button", { name: "Voice settings", exact: true });
    const expanded = (open) =>
      page.locator(`button[aria-label="Voice settings"][aria-expanded="${open}"]`).waitFor();
    await settings.click();
    await expanded(true);
    await page.keyboard.press("Escape");
    await expanded(false);
    assert.ok(await title.isVisible(), "Escape closed the docked Smith with the voice settings");
    // The focus is still inside the panel, so the next Escape is the panel's.
    await page.waitForFunction(() =>
      document.activeElement?.matches('button[aria-label="Voice settings"]'),
    );
    await page.keyboard.press("Escape");
    await title.waitFor({ state: "hidden" });
    await page.waitForFunction(() =>
      document.activeElement?.matches('button[aria-pressed="false"][aria-label^="Smith"]'),
    );
    console.log("  ✓ Docked Smith: Escape closes the voice settings first, then the panel");
  } finally {
    await page.close();
  }
}
