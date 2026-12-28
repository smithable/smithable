// How a click on the look editor's Apply ended, read from its status lines.
import { P } from "./patience.mjs";

const OUTCOME = /^(?:Applied:|Not applied:|Saved, but|Apply did not answer)/;

/**
 * Notes every status line that comes after this call, so call it before the click. A line already
 * there (an earlier action's "Applied:") is not this click's outcome. By its text, wherever it is
 * drawn: a redrawn earlier line is never taken for this one (a repeat of the same text fails
 * closed, by the time limit).
 */
export const watchLookStatuses = (page) =>
  page.evaluate(() => {
    const lines = () =>
      [...document.querySelectorAll("[role=status]")].map((el) => el.textContent.trim());
    const before = new Set(lines());
    const seen = new Set();
    window.__lookStatuses = seen;
    new MutationObserver(() => {
      for (const text of lines()) if (text && !before.has(text)) seen.add(text);
    }).observe(document.body, { subtree: true, childList: true, characterData: true });
  });

/**
 * The outcome once the apply is over: an outcome line came and the button no longer says
 * "Applying…". A line that says it failed is the outcome whatever else was said, and wherever it
 * is drawn: one click never fails and succeeds.
 */
export async function lookOutcome(page, timeout = 60000 * P) {
  let ended = false;
  try {
    await page.waitForFunction(
      (source) =>
        [...window.__lookStatuses].some((text) => new RegExp(source).test(text)) &&
        ![...document.querySelectorAll("button")].some(
          (button) => button.textContent.trim() === "Applying…",
        ),
      OUTCOME.source,
      { timeout },
    );
    ended = true;
  } finally {
    if (!ended)
      console.error(
        `Apply look: statuses seen ${JSON.stringify(await page.evaluate(() => [...window.__lookStatuses]))}`,
      );
  }
  const outcomes = (await page.evaluate(() => [...window.__lookStatuses])).filter((text) =>
    OUTCOME.test(text),
  );
  return outcomes.find((text) => !text.startsWith("Applied:")) ?? outcomes[0];
}
