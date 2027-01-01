import { expect, test } from "vitest";
import { pausedText } from "./paused.js";

test("the server's pause message names the time zone of the resume time", () => {
  const until = "2027-01-02T03:04:00.000Z";
  const zone = new Intl.DateTimeFormat([], { timeZoneName: "short" })
    .formatToParts(new Date(until))
    .find((part) => part.type === "timeZoneName")?.value;

  expect(zone).toBeTruthy();
  expect(pausedText({ reason: "shared", until })).toContain(zone);
});

test("a change that was not started says the two amounts, and one stopped at its most says that", () => {
  const until = "2027-01-02T03:04:00.000Z";
  const short = { reason: "day", until, expected: 0.04, left: 0.01 } as const;
  expect(pausedText(short)).toMatch(
    /^This change is expected to use about €0\.04 of your AI credit, and €0\.01 is left, so it was not started\. Your credit is filled again on .* Changes made by rule/,
  );
  expect(pausedText({ ...short, left: 0 })).toContain("and nothing is left");
  expect(pausedText({ ...short, left: 0.002 })).toContain("less than €0.01 is left");
  // The pause for everyone keeps its own words.
  expect(pausedText({ ...short, reason: "shared" })).toMatch(
    /^Free building is paused for everyone/,
  );
  expect(pausedText({ reason: "change", until })).toBe(
    "This change used as much AI as one change may, so it was stopped before it was done. Your app is as it was before.",
  );
});

test("a fault names its scope, and only a fault promises no credit was taken", () => {
  const until = "2027-01-02T03:04:00.000Z";
  expect(pausedText({ reason: "day", fault: true, until })).toMatch(
    /for this account.*No credit was taken/,
  );
  expect(pausedText({ reason: "shared", fault: true, until })).toMatch(
    /for everyone.*No credit was taken/,
  );
  expect(pausedText({ reason: "change", fault: true, until })).toMatch(
    /We have been told.*No credit was taken/,
  );
  const ended = pausedText({ reason: "change", creditEnded: true, until });
  expect(ended).toContain("Your credit ended");
  expect(ended).not.toContain("No credit");
});
