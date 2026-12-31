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
