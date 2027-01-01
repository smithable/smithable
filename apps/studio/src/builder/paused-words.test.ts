import { expect, test } from "vitest";
import { pausedWords } from "./ProposalView";

test("a pause, a change that was not started and one stopped at its most are told apart", () => {
  const until = "2027-01-02T03:04:00.000Z";
  expect(pausedWords({ reason: "day", until })).toMatch(
    /^You have used this day's free building with a model\. It continues .* Changes I can make by rule/,
  );
  const short = { reason: "day", until, expected: 0.04, left: 0.01 } as const;
  expect(pausedWords(short)).toMatch(
    /^This change is expected to use about €0\.04 of your AI credit, and €0\.01 is left\. Nothing was started\. Your credit is filled again .* Changes I can make by rule/,
  );
  expect(pausedWords({ ...short, left: 0 })).toContain("and nothing is left");
  expect(pausedWords({ ...short, reason: "shared" })).toMatch(/^Free building .* for everyone/);
  expect(pausedWords({ reason: "change", until })).toMatch(/^This change used as much AI/);
});

test("a fault names its scope, and only a fault promises no credit was taken", () => {
  const until = "2027-01-02T03:04:00.000Z";
  expect(pausedWords({ reason: "day", fault: true, until })).toMatch(
    /for this account.*No credit was taken/,
  );
  expect(pausedWords({ reason: "shared", fault: true, until })).toMatch(
    /for everyone.*No credit was taken/,
  );
  expect(pausedWords({ reason: "change", fault: true, until })).toMatch(
    /We have been told.*No credit was taken/,
  );
  const ended = pausedWords({ reason: "change", creditEnded: true, until });
  expect(ended).toContain("Your credit ended");
  expect(ended).not.toContain("No credit");
});
