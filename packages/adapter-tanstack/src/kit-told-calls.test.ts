import { expect, test } from "vitest";
import { TEMPLATES } from "./templates.gen.js";

// The places where the page changes without the focus moving write to the live region.
test.each([
  ["Reserve", "announce(after.own.length ? bookedLabel : w.placesLeft(after.left, after.max))"],
  ["Thread", "announce(w.messageSent)"],
  ["Slots", "announce(found.times.length ? w.timesFound(found.times.length) : w.noFreeTimes)"],
  ["ModelTable", 'announce(pager.current?.querySelector("span")?.textContent ?? "")'],
  ["MoreOnScroll", "announce(w.shownOf(shown, total))"],
  ["ModelForm", "announce(`${field.label}: ${message}`)"],
])("%s tells what changed", (file, call) => {
  expect(TEMPLATES[`src/kit/${file}.tsx`]).toContain(call);
});
