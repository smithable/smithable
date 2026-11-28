import { describe, expect, it } from "vitest";
import { changeLine, changeTiming, during, installing, lapped } from "./change-timing.js";

describe("a change's timing line", () => {
  it("names each stage, and the stages add up to the total", () => {
    const timing = { ...changeTiming("setSectionPicture"), since: 1000, mark: 1000 };
    during(timing, () => {
      lapped("start", 1005);
      lapped("apply and validate", 1025);
      // Another change in between has its own clock and its own laps.
      during(changeTiming("redo"), () => lapped("generate", 9000));
      lapped("generate", 1125);
      installing("node_modules is missing");
      lapped("install", 2025);
      lapped("commit", 2055);
    });
    expect(lapped("commit", 9000)).toBeUndefined(); // outside a change: nobody's
    const after = { change: "abc1234", devServer: 850, previewReady: 400, mediaSync: 60 };
    expect(changeLine(timing, { ...after, mediaFiles: 2 }, 1000 + 2400)).toBe(
      '[time] change {"change":"abc1234","operation":"setSectionPicture","ms":{"apply":25,' +
        '"snapshot":0,"generate":100,"install":900,"tools":0,"check":0,"commit":30,' +
        '"devServer":850,"previewReady":400,"mediaSync":60,"other":35,"total":2400},' +
        '"mediaFiles":2,"install":"node_modules is missing"}',
    );
  });

  it("warns over five seconds, says what the preview did, and writes no odd name", () => {
    const timing = { ...changeTiming('x"}\n[time] forged'), since: 0 };
    const line = changeLine(timing, { previewTimedOut: true, previewRestarted: true }, 5001);
    expect(line.startsWith('[warn] [time] change {"operation":"unknown",')).toBe(true);
    expect(line).toContain('"previewTimedOut":true,"previewRestarted":true');
    expect(line).not.toContain("\n");
    expect(changeLine(timing, {}, 5000).startsWith("[time]")).toBe(true);
  });
});
