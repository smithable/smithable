// @vitest-environment jsdom
import { expect, test } from "vitest";
import {
  currentCoverage,
  keepCoverage,
  openedWidths,
  readCoverage,
  recordVisit,
} from "./preview-coverage";

test("preview coverage stays with its project, page version and width", () => {
  const desk = recordVisit(new Map(), { page: "home", width: "desktop" }, "1");
  expect(recordVisit(desk, { page: "home", width: "desktop" }, "1")).toBe(desk);
  const phone = recordVisit(desk, { page: "home", width: "phone" }, "1");
  const both = recordVisit(phone, { page: "shop", width: "tablet" }, "1");
  keepCoverage("first", both);
  expect(readCoverage("second").size).toBe(0);
  const read = readCoverage("first");
  expect(openedWidths(read, "home", "1")).toEqual(["desktop", "phone"]);
  const current = currentCoverage(
    read,
    new Map([
      ["home", "2"],
      ["shop", "1"],
    ]),
  );
  expect(openedWidths(current, "home", "1")).toEqual([]);
  expect(openedWidths(current, "shop", "1")).toEqual(["tablet"]);
});
