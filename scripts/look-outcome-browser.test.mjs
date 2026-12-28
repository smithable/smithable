import assert from "node:assert/strict";
import test from "node:test";
import { chromium } from "playwright";
import { lookOutcome, watchLookStatuses } from "./look-outcome-checks.mjs";

test("Apply look's outcome is read when the apply is over, wherever its line is drawn", async (t) => {
  const browser = await chromium.launch();
  t.after(() => browser.close());
  const page = await browser.newPage();
  /** Draws each step's status lines and button in turn, and answers the outcome read meanwhile. */
  const outcome = async (before, steps, timeout) => {
    await page.setContent("<header><button>Apply look</button></header><main></main>");
    await page.evaluate(() => {
      window.draw = ({ lines, busy }) => {
        document.querySelector("button").textContent = busy ? "Applying…" : "Apply look";
        document.querySelector("main").replaceChildren(
          ...lines.map((line) => {
            const el = document.createElement("p");
            el.setAttribute("role", "status");
            el.textContent = line;
            return el;
          }),
        );
      };
    });
    await page.evaluate((lines) => window.draw({ lines }), before);
    await watchLookStatuses(page);
    await page.evaluate((steps) => {
      window.draw(steps[0]);
      steps.slice(1).forEach((step, i) => {
        setTimeout(() => window.draw(step), 300 * (i + 1));
      });
    }, steps);
    return lookOutcome(page, timeout);
  };

  await t.test("a success", async () => {
    const steps = [{ lines: ["Updating preview…"], busy: true }, { lines: ["Applied: new"] }];
    assert.equal(await outcome([], steps), "Applied: new");
  });
  await t.test("a failure that comes after a success, while the apply still runs", async () => {
    const steps = [{ lines: ["Applied: new"], busy: true }, { lines: ["Not applied: refused"] }];
    assert.equal(await outcome([], steps), "Not applied: refused");
  });
  await t.test("a failure drawn above a success", async () => {
    const steps = [
      { lines: ["Applied: new"], busy: true },
      { lines: ["Saved, but its preview was not confirmed.", "Applied: new"] },
    ];
    assert.equal(await outcome([], steps), "Saved, but its preview was not confirmed.");
  });
  await t.test("a line from before the click is no outcome", async () => {
    const steps = [{ lines: ["Applied: old"], busy: true }, { lines: ["Applied: old"] }];
    await assert.rejects(outcome(["Applied: old"], steps, 1000), /Timeout/);
  });
});
