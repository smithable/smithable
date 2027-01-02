import { expect, test } from "vitest";
import { keptDraftText, pausedText } from "./paused.js";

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

test("an app kept from an uncorrected first draft is said to be made, never not started (T7319)", () => {
  const until = "2027-01-03T00:00:00Z";
  const credit = keptDraftText({ reason: "day", until, expected: 0.1, left: 0 });
  expect(credit).toMatch(/^Your app is made, but the AI ran out/);
  expect(credit).toContain("and nothing is left. Your credit is filled again on");
  for (const text of [credit, keptDraftText({ reason: "change", until })])
    expect(text).not.toMatch(/not started|stopped before|as it was before/);
  expect(keptDraftText({ reason: "change", until })).toContain(
    "It used as much AI as one change may. Look the app over",
  );
});
